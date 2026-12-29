// services/phase2/urdPurchaseService.ts — Phase 2 v2.66 Canonical Service
// Implements STEP 12.11–12.11A, P2-1 countByCustomerId (v2.37), P2-10 confirmURDPurchaseTx (v2.39),
// FIX-URD-AMOUNTCAP-SYNC-1 (v2.53: 99999999999 paise), P2-15 cancelURDPurchaseTx / cancelURDPurchase (v2.57),
// FIX-URD-CONFIRM-FYGUARD-1 + FIX-URD-CANCEL-TXCHECK-1 (v2.58),
// FIX-P2-LINKEDVOID-1 & FIX-P2-WEIGHTGUARD-2 (v2.66).

import * as Crypto from 'expo-crypto';
import { ERR } from '@/constants/errorCodes';
import { safeTransaction } from '@/db/safeTransaction';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { fyRepository } from '@/repositories/phase1/fyRepository';
import { sequenceCounterRepository } from '@/repositories/phase1/sequenceCounterRepository';
import { oldMetalLotRepository } from '@/repositories/phase2/oldMetalLotRepository';
import { urdPurchaseRepository } from '@/repositories/phase2/urdPurchaseRepository';
import { customerRepository } from '@/repositories/phase3/customerRepository';
import { fyService } from '@/services/phase1/fyService';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { updateOldMetalLotStatusTx } from '@/services/phase2/oldMetalLotService';
import { urdPrintService } from '@/services/phase2/urdPrintService';
import type {
  CreateURDPurchaseInput,
  DrizzleTransaction,
  URDPurchase,
} from '@/types/phase2/phase2.types';
import { getDeviceId } from '@/utils/deviceId';
import { now } from '@/utils/now';
import { resolveFineWeightMg, computeURDTotalValuePaise } from '@/utils/purity.constants';
import { sanitizeText } from '@/utils/sanitize';

// FIX-URD-AMOUNTCAP-SYNC-1 (v2.53): matches Phase 1 v7.42 amountToWords() cap (₹99,99,99,999.99)
export const URD_MAX_TOTAL_PAISE = 99999999999;

// PUBLIC EXPORT — Phase 3 cross-phase seam (URD-SERVICE-SEAM-1 v1.72)
export async function getById(id: string, firmId: string): Promise<URDPurchase | null> {
  return urdPurchaseRepository.getById(id, firmId);
}

// Seam P2-1 (FIX-P3SEAM-COUNTS-1, v2.37) — consumed by Phase 3 deleteCustomer()
export async function countByCustomerId(firmId: string, customerId: string): Promise<number> {
  return urdPurchaseRepository.countByCustomerId(firmId, customerId);
}

// --- createURDPurchase (Step 12.11 / v2.26 / v2.31 / v2.50 / v2.53 / FIX-P2-WEIGHTGUARD-2 v2.66) ---
export async function createURDPurchase(
  input: CreateURDPurchaseInput,
  firmId: string
): Promise<URDPurchase> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  if (!input.customerName?.trim()) throw new Error(ERR.URD_CUSTOMER_NAME_REQUIRED);
  // FIX-P2-WEIGHTGUARD-2 (v2.66 Addendum 1): reject fractional or non-positive weight
  if (!Number.isInteger(input.grossWeightMg) || input.grossWeightMg <= 0) {
    throw new Error(ERR.URD_GROSS_WEIGHT_INVALID);
  }
  if (input.purityPercent <= 0 || input.purityPercent > 100) {
    throw new Error(ERR.URD_PURITY_PERCENT_INVALID);
  }
  if (input.ratePerGramPaise <= 0) throw new Error(ERR.URD_RATE_INVALID);

  if ((input.paymentMode === 'BANK' || input.paymentMode === 'UPI') && !input.bankAccountId) {
    throw new Error(ERR.URD_BANK_ACCOUNT_REQUIRED);
  }
  if (input.paymentMode === 'CASH' && input.bankAccountId) {
    throw new Error(ERR.URD_BANK_ACCOUNT_MUST_BE_NULL_FOR_CASH);
  }

  const sanitizedCustomerName = sanitizeText(input.customerName);
  const sanitizedCustomerAddress = input.customerAddress ? sanitizeText(input.customerAddress) : null;
  const sanitizedNotes = input.notes ? sanitizeText(input.notes) : null;

  const { fineWeightMg, purityRoundingDeltaMg } = resolveFineWeightMg(
    input.grossWeightMg,
    input.purityPercent,
    input.metalType
  );

  const totalValuePaise =
    input.totalValuePaise ??
    computeURDTotalValuePaise(fineWeightMg, input.ratePerGramPaise, input.adjustmentPaise ?? 0);

  if (totalValuePaise > URD_MAX_TOTAL_PAISE) {
    throw new Error(ERR.URD_AMOUNT_EXCEEDS_MAX);
  }

  const fyId = await fyService.resolveTransactionFyId(firmId, input.purchaseDate);
  const deviceId = getDeviceId();
  const urdId = Crypto.randomUUID();

  return safeTransaction((tx) => {
    const timestamp = now();

    // 1. Insert parent old_metal_lots row FIRST (FK-ON safe: urd_purchases.old_metal_lot_id references it)
    // STEP 12.8 & 12.11: URD lots carry canonical metalSource = 'CUSTOMER'
    const lot = oldMetalLotRepository.insert(tx, {
      id: Crypto.randomUUID(),
      firmId,
      metal: input.metalType,
      receivedFrom: sanitizedCustomerName,
      customerId: input.customerId ?? null,
      receivedDate: input.purchaseDate,
      grossWeightMg: input.grossWeightMg,
      purityPercent: input.purityPercent,
      metalSource: 'CUSTOMER',
      fineWeightMg,
      purityRoundingDeltaMg,
      purchaseRatePaise: input.ratePerGramPaise ?? null,
      totalAmountPaise: totalValuePaise,
      saleInvoiceId: null,
      urdPurchaseId: urdId,
      notes: sanitizedNotes,
      status: 'RECEIVED',
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    // Preserved Phase 3 snapshot rule: capture customer KYC fields if linked and not explicitly supplied
    let snapshotAadhaar = input.customerAadhaar ?? null;
    let snapshotPAN = input.customerPAN ?? null;
    if (input.customerId && (!snapshotAadhaar || !snapshotPAN)) {
      try {
        const cust = customerRepository.findById(tx, firmId, input.customerId);
        if (cust) {
          if (!snapshotAadhaar && cust.aadhaarNumber) snapshotAadhaar = cust.aadhaarNumber;
          if (!snapshotPAN && cust.panNumber) snapshotPAN = cust.panNumber;
        }
      } catch {
        // Non-fatal if customer lookup unavailable in isolated Phase 2 tests
      }
    }

    // 2. Insert child urd_purchases row using pre-generated urdId
    const urd = urdPurchaseRepository.insert(tx, {
      id: urdId,
      firmId,
      fyId,
      urdNumber: null,
      purchaseDate: input.purchaseDate,
      customerId: input.customerId ?? null,
      customerName: sanitizedCustomerName,
      customerAddress: sanitizedCustomerAddress,
      customerMobile: input.customerMobile ?? null,
      customerAadhaar: snapshotAadhaar,
      customerPAN: snapshotPAN,
      metalType: input.metalType,
      grossWeightMg: input.grossWeightMg,
      purityPercent: input.purityPercent,
      fineWeightMg,
      purityRoundingDeltaMg,
      ratePerGramPaise: input.ratePerGramPaise,
      totalValuePaise,
      paymentMode: input.paymentMode,
      bankAccountId: input.bankAccountId ?? null,
      oldMetalLotId: lot.id,
      status: 'DRAFT',
      cancelledAt: null,
      cancelReason: null,
      notes: sanitizedNotes,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    auditRepository.log(tx, {
      eventType: 'URD_PURCHASE_CREATED',
      firmId,
      entityId: urd.id,
      deviceId,
      payload: {
        urdId: urd.id,
        lotId: lot.id,
        metalType: input.metalType,
        customerName: urd.customerName,
        customerId: urd.customerId,
        grossWeightMg: input.grossWeightMg,
        purityPercent: input.purityPercent,
        fineWeightMg,
        purityRoundingDeltaMg,
        totalValuePaise,
      },
    });

    return urd;
  });
}

// --- confirmURDPurchaseTx (Seam P2-10 — v2.39 + v2.53 + v2.57 + v2.58 + FIX-P2-LINKEDVOID-1 v2.66) ---
// Synchronous transaction-scoped core. Caller holds Dual Guard & safeTransaction().
// Consumed by Phase 3 recordURDPayment() (STEP 12A) so confirm + MONEY_OUT commit atomically.
export function confirmURDPurchaseTx(
  tx: DrizzleTransaction,
  urdId: string,
  firmId: string
): URDPurchase {
  const urd = urdPurchaseRepository.getById(tx, urdId);
  if (!urd || urd.firmId !== firmId) throw new Error(ERR.URD_NOT_FOUND_OR_WRONG_FIRM);
  if (urd.status === 'CANCELLED') throw new Error(ERR.URD_ALREADY_CANCELLED);
  if (urd.status !== 'DRAFT') throw new Error(ERR.URD_ALREADY_CONFIRMED);

  // FIX-URD-CONFIRM-FYGUARD-1 (v2.58): read and guard FY BEFORE consuming sequence counter
  const fy = fyRepository.getById(tx, urd.fyId);
  if (!fy || fy.firmId !== firmId) throw new Error(ERR.FY_OWNERSHIP_MISMATCH);
  if (fy.status === 'CLOSED') throw new Error(ERR.ENTRY_DATE_IN_CLOSED_FY);

  // FIX-P2-LINKEDVOID-1 (v2.66): refuse confirming if the linked lot is missing or VOIDED
  const lot = oldMetalLotRepository.getById(tx, urd.oldMetalLotId, firmId);
  if (!lot) throw new Error(ERR.OLD_METAL_LOT_NOT_FOUND_OR_WRONG_FIRM);
  if (lot.status === 'VOIDED') {
    throw new Error(`${ERR.INVALID_LOT_TRANSITION}: cannot confirm URD with a VOIDED lot`);
  }

  // Defence-in-depth cap check (FIX-URD-AMOUNTCAP-SYNC-1 v2.53)
  if (urd.totalValuePaise > URD_MAX_TOTAL_PAISE) {
    throw new Error(ERR.URD_AMOUNT_EXCEEDS_MAX);
  }

  const seq = sequenceCounterRepository.nextVal(tx, firmId, urd.fyId, 'URD');
  const urdNumber = `URD/${fy.label}/${String(seq).padStart(4, '0')}`;
  const timestamp = now();

  urdPurchaseRepository.update(tx, firmId, urdId, {
    status: 'CONFIRMED',
    urdNumber,
    updatedAt: timestamp,
  });

  auditRepository.log(tx, {
    eventType: 'URD_PURCHASE_CONFIRMED',
    firmId,
    entityId: urdId,
    deviceId: getDeviceId(),
    payload: { urdId, urdNumber, totalValuePaise: urd.totalValuePaise },
  });

  return { ...urd, status: 'CONFIRMED', urdNumber, updatedAt: timestamp };
}

// --- confirmURDPurchase (Guarded Wrapper — Step 12.11) ---
export async function confirmURDPurchase(urdId: string, firmId: string): Promise<URDPurchase> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2
  return safeTransaction((tx) => confirmURDPurchaseTx(tx, urdId, firmId));
}

// --- cancelURDPurchaseTx (Seam P2-15 — STEP 12.11A, FIX-URD-CANCEL-1 v2.57 + v2.58) ---
// Synchronous transaction-scoped core. Caller holds Dual Guard & safeTransaction().
// Consumed by Phase 3 reverseURDPurchase() (STEP 12B) for CONFIRMED URDs.
export function cancelURDPurchaseTx(
  tx: DrizzleTransaction,
  urdId: string,
  firmId: string,
  reason: string
): URDPurchase {
  const urd = urdPurchaseRepository.getById(tx, urdId);
  if (!urd || urd.firmId !== firmId) throw new Error(ERR.URD_NOT_FOUND_OR_WRONG_FIRM);
  if (urd.status === 'CANCELLED') throw new Error(ERR.URD_ALREADY_CANCELLED);

  // FIX-URD-CANCEL-FYGUARD-1 + FIX-URD-CANCEL-FYNULL-1 (v2.57): fail closed on missing/foreign/closed FY
  const fy = fyRepository.getById(tx, urd.fyId);
  if (!fy || fy.firmId !== firmId) throw new Error(ERR.FY_OWNERSHIP_MISMATCH);
  if (fy.status === 'CLOSED') throw new Error(ERR.ENTRY_DATE_IN_CLOSED_FY);

  const rawReason = (reason ?? '').trim();
  if (rawReason.length < 1 || rawReason.length > 200) {
    throw new Error(ERR.URD_CANCEL_REASON_REQUIRED);
  }
  const cleanReason = sanitizeText(rawReason).trim();
  if (cleanReason.length < 1 || cleanReason.length > 200) {
    throw new Error(ERR.URD_CANCEL_REASON_REQUIRED);
  }

  const lot = oldMetalLotRepository.getById(tx, urd.oldMetalLotId, firmId);
  if (!lot || (lot.status !== 'RECEIVED' && lot.status !== 'PENDING')) {
    throw new Error(ERR.URD_NOT_CANCELLABLE);
  }

  updateOldMetalLotStatusTx(
    tx,
    lot.id,
    firmId,
    'VOIDED',
    `URD ${urd.urdNumber ?? 'draft'} cancelled: ${cleanReason}`
  );

  const cancelledAt = now();
  urdPurchaseRepository.update(tx, urdId, {
    status: 'CANCELLED',
    cancelledAt,
    cancelReason: cleanReason,
    updatedAt: cancelledAt,
  });

  auditRepository.log(tx, {
    eventType: 'URD_PURCHASE_CANCELLED',
    firmId,
    entityId: urdId,
    deviceId: getDeviceId(),
    payload: {
      urdId,
      urdNumber: urd.urdNumber,
      lotId: lot.id,
      previousStatus: urd.status,
      totalValuePaise: urd.totalValuePaise,
      reason: cleanReason,
    },
  });

  return {
    ...urd,
    status: 'CANCELLED',
    cancelledAt,
    cancelReason: cleanReason,
    updatedAt: cancelledAt,
  };
}

// --- cancelURDPurchase (Public Guarded Wrapper — DRAFT only; STEP 12.11A) ---
export async function cancelURDPurchase(
  urdId: string,
  firmId: string,
  reason: string
): Promise<URDPurchase> {
  await leaseService.assertNoActiveLease(); // GUARD 1 (FIX-URD-CANCEL-GUARD-1)
  safeModeService.assertNotInSafeMode();     // GUARD 2

  return safeTransaction((tx) => {
    // FIX-URD-CANCEL-TXCHECK-1 (v2.58): CONFIRMED refusal runs inside transaction
    const urd = urdPurchaseRepository.getById(tx, urdId);
    if (urd && urd.firmId === firmId && urd.status === 'CONFIRMED') {
      throw new Error(ERR.URD_CANCEL_VIA_PHASE3);
    }
    return cancelURDPurchaseTx(tx, urdId, firmId, reason);
  });
}

// --- updateURDPurchase (Preserved for edit-urd.tsx; aligned with v2.58 + FIX-P2-WEIGHTGUARD-2 v2.66) ---
export async function updateURDPurchase(
  urdId: string,
  firmId: string,
  input: Partial<CreateURDPurchaseInput>
): Promise<URDPurchase>;
export async function updateURDPurchase(
  urdId: string,
  input: Partial<CreateURDPurchaseInput>,
  firmId: string
): Promise<URDPurchase>;
export async function updateURDPurchase(
  urdId: string,
  second: string | Partial<CreateURDPurchaseInput>,
  third: string | Partial<CreateURDPurchaseInput>
): Promise<URDPurchase> {
  const firmId = typeof second === 'string' ? second : (third as string);
  const input = typeof second === 'string' ? (third as Partial<CreateURDPurchaseInput>) : second;

  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  // Validate new purchaseDate against open FY BEFORE opening safeTransaction()
  let resolvedFyId: string | undefined;
  if (input.purchaseDate) {
    resolvedFyId = await fyService.resolveTransactionFyId(firmId, input.purchaseDate);
  }

  const deviceId = getDeviceId();

  return safeTransaction((tx) => {
    const urd = urdPurchaseRepository.getById(tx, firmId, urdId);
    if (!urd || urd.firmId !== firmId) throw new Error(ERR.URD_NOT_FOUND_OR_WRONG_FIRM);
    if (urd.status === 'CANCELLED') throw new Error(ERR.URD_ALREADY_CANCELLED);
    if (urd.status !== 'DRAFT') throw new Error(ERR.URD_ALREADY_CONFIRMED);

    // Fail closed if the URD's existing FY is closed
    const existingFy = fyRepository.getById(tx, urd.fyId);
    if (!existingFy || existingFy.firmId !== firmId) throw new Error(ERR.FY_OWNERSHIP_MISMATCH);
    if (existingFy.status === 'CLOSED') throw new Error(ERR.ENTRY_DATE_IN_CLOSED_FY);

    const customerName = input.customerName ? sanitizeText(input.customerName) : urd.customerName;
    const customerAddress =
      input.customerAddress !== undefined
        ? input.customerAddress
          ? sanitizeText(input.customerAddress)
          : null
        : urd.customerAddress;
    const grossWeightMg = input.grossWeightMg ?? urd.grossWeightMg;
    const purityPercent = input.purityPercent ?? urd.purityPercent;
    const ratePerGramPaise = input.ratePerGramPaise ?? urd.ratePerGramPaise;
    const paymentMode = input.paymentMode ?? urd.paymentMode;
    const bankAccountId = paymentMode === 'CASH' ? null : (input.bankAccountId ?? urd.bankAccountId);
    const notes =
      input.notes !== undefined ? (input.notes ? sanitizeText(input.notes) : null) : urd.notes;

    if (!customerName?.trim()) throw new Error(ERR.URD_CUSTOMER_NAME_REQUIRED);
    // FIX-P2-WEIGHTGUARD-2 (v2.66 Addendum 1): reject fractional or non-positive weight
    if (!Number.isInteger(grossWeightMg) || grossWeightMg <= 0) {
      throw new Error(ERR.URD_GROSS_WEIGHT_INVALID);
    }
    if (purityPercent <= 0 || purityPercent > 100) throw new Error(ERR.URD_PURITY_PERCENT_INVALID);
    if (ratePerGramPaise <= 0) throw new Error(ERR.URD_RATE_INVALID);
    if ((paymentMode === 'BANK' || paymentMode === 'UPI') && !bankAccountId) {
      throw new Error(ERR.URD_BANK_ACCOUNT_REQUIRED);
    }

    const metalType = ((input.metalType ?? urd.metalType) as 'GOLD' | 'SILVER') || 'GOLD';
    const { fineWeightMg, purityRoundingDeltaMg } = resolveFineWeightMg(
      grossWeightMg,
      purityPercent,
      metalType
    );
    const totalValuePaise =
      input.totalValuePaise ??
      computeURDTotalValuePaise(fineWeightMg, ratePerGramPaise, input.adjustmentPaise ?? 0);

    if (totalValuePaise > URD_MAX_TOTAL_PAISE) {
      throw new Error(ERR.URD_AMOUNT_EXCEEDS_MAX);
    }

    const timestamp = now();
    if (urd.oldMetalLotId) {
      oldMetalLotRepository.update(tx, firmId, urd.oldMetalLotId, {
        metal: metalType,
        receivedFrom: customerName,
        customerId: input.customerId ?? urd.customerId,
        receivedDate: input.purchaseDate ?? urd.purchaseDate,
        grossWeightMg,
        purityPercent,
        fineWeightMg,
        purityRoundingDeltaMg,
        purchaseRatePaise: ratePerGramPaise,
        totalAmountPaise: totalValuePaise,
        notes,
        updatedAt: timestamp,
      });
    }

    const updatedFields = {
      fyId: resolvedFyId ?? urd.fyId,
      purchaseDate: input.purchaseDate ?? urd.purchaseDate,
      customerName,
      customerAddress,
      customerMobile: input.customerMobile !== undefined ? input.customerMobile : urd.customerMobile,
      customerAadhaar:
        input.customerAadhaar !== undefined ? input.customerAadhaar : urd.customerAadhaar,
      customerPAN: input.customerPAN !== undefined ? input.customerPAN : urd.customerPAN,
      metalType,
      grossWeightMg,
      purityPercent,
      fineWeightMg,
      purityRoundingDeltaMg,
      ratePerGramPaise,
      totalValuePaise,
      paymentMode,
      bankAccountId,
      notes,
      updatedAt: timestamp,
    };

    urdPurchaseRepository.update(tx, firmId, urdId, updatedFields);

    auditRepository.log(tx, {
      eventType: 'URD_PURCHASE_UPDATED' as any,
      firmId,
      entityId: urdId,
      deviceId,
      payload: { urdId, customerName, grossWeightMg, purityPercent, totalValuePaise },
    });

    return { ...urd, ...updatedFields };
  });
}

// --- deleteURDPurchase (Preserved for existing UI callers; prefer cancelURDPurchase() per v2.57) ---
export async function deleteURDPurchase(urdId: string, firmId: string): Promise<void> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  const deviceId = getDeviceId();

  safeTransaction((tx) => {
    const urd = urdPurchaseRepository.getById(tx, firmId, urdId);
    if (!urd || urd.firmId !== firmId) throw new Error(ERR.URD_NOT_FOUND_OR_WRONG_FIRM);
    if (urd.status === 'CANCELLED') throw new Error(ERR.URD_ALREADY_CANCELLED);
    if (urd.status !== 'DRAFT') throw new Error(ERR.URD_ALREADY_CONFIRMED);

    // Guard closed FY and lot custody identically to cancelURDPurchaseTx()
    const fy = fyRepository.getById(tx, urd.fyId);
    if (!fy || fy.firmId !== firmId) throw new Error(ERR.FY_OWNERSHIP_MISMATCH);
    if (fy.status === 'CLOSED') throw new Error(ERR.ENTRY_DATE_IN_CLOSED_FY);

    if (urd.oldMetalLotId) {
      const lot = oldMetalLotRepository.getById(tx, urd.oldMetalLotId, firmId);
      if (!lot || (lot.status !== 'RECEIVED' && lot.status !== 'PENDING')) {
        throw new Error(ERR.URD_NOT_CANCELLABLE);
      }
    }

    urdPurchaseRepository.delete(tx, firmId, urdId);
    if (urd.oldMetalLotId) {
      oldMetalLotRepository.delete(tx, firmId, urd.oldMetalLotId);
    }

    auditRepository.log(tx, {
      eventType: 'URD_PURCHASE_DELETED' as any,
      firmId,
      entityId: urdId,
      deviceId,
      payload: { urdId, urdNumber: urd.urdNumber },
    });
  });
}

export async function findURDByFirmId(firmId: string): Promise<URDPurchase[]> {
  return urdPurchaseRepository.findByFirmId(firmId);
}

export async function findURDByFyId(firmId: string, fyId: string): Promise<URDPurchase[]> {
  return urdPurchaseRepository.findByFyId(firmId, fyId);
}

export async function findURDByCustomerId(
  firmId: string,
  customerId: string
): Promise<URDPurchase[]> {
  return urdPurchaseRepository.findByCustomerId(firmId, customerId);
}

export const urdPurchaseService = {
  getById,
  countByCustomerId,
  createURDPurchase,
  updateURDPurchase,
  deleteURDPurchase,
  confirmURDPurchaseTx,
  confirmURDPurchase,
  cancelURDPurchaseTx,
  cancelURDPurchase,
  generateURDPurchaseBill: (
    urdId: string,
    firmId: string,
    templateId?: import('@/templates/urd').URDBillTemplateId
  ) => urdPrintService.generateURDPurchaseBill(urdId, firmId, templateId),
  generateURDCustomerDeclaration: (
    urdId: string,
    firmId: string,
    templateId?: import('@/templates/urd').URDDeclarationTemplateId
  ) => urdPrintService.generateURDCustomerDeclaration(urdId, firmId, templateId),
  printURDPurchaseBill: (
    urdId: string,
    firmId: string,
    templateId?: import('@/templates/urd').URDBillTemplateId
  ) => urdPrintService.printURDPurchaseBill(urdId, firmId, templateId),
  printURDCustomerDeclaration: (
    urdId: string,
    firmId: string,
    templateId?: import('@/templates/urd').URDDeclarationTemplateId
  ) => urdPrintService.printURDCustomerDeclaration(urdId, firmId, templateId),
  findByFirmId: findURDByFirmId,
  findByFyId: findURDByFyId,
  findByCustomerId: findURDByCustomerId,
};
