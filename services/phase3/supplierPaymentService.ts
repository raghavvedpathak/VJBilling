// services/phase3/supplierPaymentService.ts — Phase 3 Supplier Payment & Reversal Engine (v5.80)
// STEP 11A: recordSupplierPayment() wrapper + synchronous recordSupplierPaymentTx()
//           (MONEY / METAL / MIXED, fromFineStock v5.69, legacy sourceLotId v5.65, linkedBookingId v5.70)
// STEP 11C: reverseSupplierPayment() + reverseSupplierPaymentTx() + correctSupplierPayment()
//           (append-only reversal & atomic two-FY edit, FIX-SUPPAY-REVERSAL-1 / FIX-SUPPAY-FYID-1).

import * as Crypto from 'expo-crypto';
import { eq } from 'drizzle-orm';
import { safeTransaction } from '@/db/safeTransaction';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { fyService } from '@/services/phase1/fyService';
import { fineStockService } from '@/services/phase2/fineStockService';
import { oldMetalLotService } from '@/services/phase2/oldMetalLotService';
import { accountingTruthService } from '@/services/phase3/accountingTruthService';
import { recordPaymentTx } from '@/services/phase3/paymentService';
import { supplierRepository } from '@/repositories/phase3/supplierRepository';
import { paymentRepository } from '@/repositories/phase3/paymentRepository';
import { supplierMetalPaymentRepository } from '@/repositories/phase3/supplierMetalPaymentRepository';
import { metalBookingRepository } from '@/repositories/phase3/metalBookingRepository';
import { ledgerRepository } from '@/repositories/phase3/ledgerRepository';
import { oldMetalLotRepository } from '@/repositories/phase2/oldMetalLotRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { purchaseInvoices } from '@/db/schema/phase3_money_truth';
import { sanitizeText } from '@/utils/sanitize';
import { getDeviceId } from '@/utils/deviceId';
import { ERR } from '@/constants/errorCodes';
import type {
  RecordSupplierPaymentInput,
  RecordSupplierPaymentResult,
  SupplierMetalPayment,
  Payment,
  LedgerEntry,
  ReverseSupplierPaymentInput,
  CorrectSupplierPaymentInput,
  SupplierPaymentKind,
} from '@/types/phase3/phase3.types';

function normalizeKind(kind: SupplierPaymentKind | 'MONEY' | 'METAL'): SupplierPaymentKind {
  if (kind === 'MONEY' || kind === 'PAYMENT') return 'PAYMENT';
  return 'SUPPLIER_METAL_PAYMENT';
}

/**
 * STEP 11A — SYNCHRONOUS Tx-core (FIX-SUPPAY-TXCORE-1 / FIX-P3-FINESTOCK-1 / FIX-SMP-SOURCELOT-1):
 * Records a supplier MONEY / METAL / MIXED payment inside an active safeTransaction().
 */
export function recordSupplierPaymentTx(
  tx: any,
  input: RecordSupplierPaymentInput,
  fyId: string
): RecordSupplierPaymentResult {
  const supplier = supplierRepository.findById(tx, input.firmId, input.supplierId);
  if (!supplier) {
    throw new Error(ERR.SUPPLIER_NOT_FOUND);
  }

  const fromFineStock = Boolean(input.fromFineStock);
  const sourceLotId = input.sourceLotId?.trim() || null;

  if (fromFineStock && sourceLotId) {
    throw new Error(ERR.SUPPLIER_METAL_PAYMENT_INVALID);
  }

  let metalWeightMg = Math.round(input.metalWeightMg ?? 0);
  let metalPurityPct = input.metalPurityPct ?? 0;
  const metalRatePaisePerGram = Math.round(input.metalRatePaisePerGram ?? 0);
  const moneyAmountPaise = Math.round(input.moneyAmountPaise ?? 0);

  if (metalWeightMg < 0 || moneyAmountPaise < 0) {
    throw new Error(ERR.SUPPLIER_METAL_PAYMENT_INVALID);
  }

  // LEGACY path (v5.65): paying with a specific fine-stage old_metal_lots row (whole lot)
  if (sourceLotId) {
    const lot = oldMetalLotRepository.getById(tx, sourceLotId, input.firmId);
    if (
      !lot ||
      lot.firmId !== input.firmId ||
      lot.status !== 'RECEIVED' ||
      (lot.metalSource !== 'MELT_OUTPUT' && lot.metalSource !== 'REFINERY_OUTPUT')
    ) {
      throw new Error(ERR.SUPPLIER_METAL_PAYMENT_INVALID);
    }

    if (input.metalWeightMg !== undefined && Math.round(input.metalWeightMg) !== lot.grossWeightMg) {
      throw new Error(ERR.SUPPLIER_METAL_PAYMENT_INVALID);
    }
    if (
      input.metalPurityPct !== undefined &&
      Math.abs(input.metalPurityPct - lot.purityPercent) > 0.001
    ) {
      throw new Error(ERR.SUPPLIER_METAL_PAYMENT_INVALID);
    }

    metalWeightMg = lot.grossWeightMg;
    metalPurityPct = lot.purityPercent;
  }

  // v5.69 fromFineStock path: fine metal drawn by amount from Phase 2 fine stock (purity = 100)
  if (fromFineStock) {
    if (
      (input.metal !== 'GOLD' && input.metal !== 'SILVER') ||
      !Number.isInteger(metalWeightMg) ||
      metalWeightMg <= 0 ||
      metalPurityPct !== 100 ||
      metalRatePaisePerGram <= 0
    ) {
      throw new Error(ERR.SUPPLIER_METAL_PAYMENT_INVALID);
    }
  }

  if (metalWeightMg === 0 && moneyAmountPaise === 0) {
    throw new Error(ERR.SUPPLIER_PAYMENT_NOTHING_TO_PAY);
  }

  if (metalWeightMg > 0) {
    if (metalPurityPct <= 0 || metalPurityPct > 100 || metalRatePaisePerGram <= 0) {
      throw new Error(ERR.SUPPLIER_METAL_PAYMENT_INVALID);
    }
  }

  let bankAccountId: string | null = null;
  if (moneyAmountPaise > 0) {
    if (!input.moneyMode || !['CASH', 'BANK', 'UPI'].includes(input.moneyMode)) {
      throw new Error('INVALID_PAYMENT_MODE');
    }
    if (input.moneyMode === 'BANK' || input.moneyMode === 'UPI') {
      if (!input.bankAccountId || !input.bankAccountId.trim()) {
        throw new Error(ERR.BANK_ACCOUNT_REQUIRED);
      }
      bankAccountId = input.bankAccountId.trim();
    } else if (input.bankAccountId) {
      throw new Error('BANK_ACCOUNT_MUST_BE_NULL_FOR_CASH');
    }
  }

  // Purchase invoice linkage validation
  if (input.linkedPurchaseInvoiceId) {
    const purInv = tx
      .select()
      .from(purchaseInvoices)
      .where(eq(purchaseInvoices.id, input.linkedPurchaseInvoiceId))
      .get();
    if (!purInv || purInv.firmId !== input.firmId || purInv.supplierId !== input.supplierId) {
      throw new Error(ERR.PAYMENT_INVOICE_MISMATCH);
    }
  }

  // Booking linkage validation (v5.70)
  if (input.linkedBookingId) {
    const booking = metalBookingRepository.getById(input.firmId, input.linkedBookingId, tx);
    if (!booking) throw new Error(ERR.BOOKING_NOT_FOUND);
    if (booking.partyType !== 'SUPPLIER' || booking.partyId !== input.supplierId) {
      throw new Error(ERR.BOOKING_PARTY_MISMATCH);
    }
  }

  // Compute fine weight & valuation
  const metalFineWeightMg = fromFineStock
    ? metalWeightMg
    : metalWeightMg > 0
      ? Math.round((metalWeightMg * metalPurityPct) / 100)
      : 0;
  const metalValuePaise =
    metalFineWeightMg > 0
      ? Math.round((metalFineWeightMg / 1000) * metalRatePaisePerGram)
      : 0;
  const totalValuePaise = metalValuePaise + moneyAmountPaise;

  // Fix paymentId before fine-stock OUT so refId links atomically (FIX-P3-FINESTOCK-1)
  const paymentId = Crypto.randomUUID();
  let fineStockMovementId: string | null = null;

  if (fromFineStock && input.metal) {
    fineStockMovementId = fineStockService.recordOutTx(tx, {
      firmId: input.firmId,
      metal: input.metal,
      fineWeightMg: metalFineWeightMg,
      movementType: 'GIVEN_TO_SUPPLIER',
      movementDate: input.paymentDate,
      refType: 'SUPPLIER_PAYMENT',
      refId: paymentId,
    });
  }

  const payment = supplierMetalPaymentRepository.insert(tx, {
    id: paymentId,
    firmId: input.firmId,
    fyId,
    supplierId: input.supplierId,
    paymentDate: input.paymentDate,
    metalWeightMg,
    metalPurityPct,
    metalFineWeightMg,
    metalRatePaisePerGram,
    metalValuePaise,
    moneyAmountPaise,
    moneyMode: moneyAmountPaise > 0 ? input.moneyMode ?? null : null,
    bankAccountId,
    totalValuePaise,
    linkedPurchaseInvoiceId: input.linkedPurchaseInvoiceId ?? null,
    sourceLotId,
    fromFineStock: fromFineStock ? 1 : 0,
    fineStockMovementId,
    metal: fromFineStock ? input.metal ?? null : null,
    linkedBookingId: input.linkedBookingId ?? null,
    reference: input.reference?.trim() || null,
    reversesPaymentId: null,
    notes: input.notes ?? null,
  });

  const descParts: string[] = [];
  if (metalWeightMg > 0) {
    descParts.push(
      `Metal ${(metalWeightMg / 1000).toFixed(3)}g (${metalPurityPct}% @ ₹${(
        metalRatePaisePerGram / 100
      ).toFixed(2)}/g)`
    );
  }
  if (moneyAmountPaise > 0) {
    descParts.push(`Money ₹${(moneyAmountPaise / 100).toFixed(2)} via ${input.moneyMode || 'CASH'}`);
  }

  const ledgerEntry = ledgerRepository.insert(tx, {
    firmId: input.firmId,
    fyId,
    partyId: input.supplierId,
    partyType: 'SUPPLIER',
    type: 'DEBIT',
    amountPaise: totalValuePaise,
    linkedEntityType: 'SUPPLIER_METAL_PAYMENT',
    linkedEntityId: payment.id,
    description: `Supplier Payment: ${descParts.join(' + ')}`,
  });

  // LEGACY lot status transition AFTER ledger entry (FIX-SMP-SOURCELOT-1, seam P2-7)
  if (sourceLotId) {
    oldMetalLotService.updateOldMetalLotStatusTx(
      tx,
      sourceLotId,
      input.firmId,
      'GIVEN_TO_SUPPLIER',
      `supplier metal payment ${payment.id}`
    );
  }

  auditRepository.log(tx, {
    eventType: 'SUPPLIER_METAL_PAYMENT_RECORDED',
    firmId: input.firmId,
    entityId: payment.id,
    deviceId: getDeviceId(),
    payload: {
      supplierId: input.supplierId,
      totalValuePaise,
      metalWeightMg,
      metalRatePaisePerGram,
      moneyAmountPaise,
      linkedPurchaseInvoiceId: input.linkedPurchaseInvoiceId ?? null,
      sourceLotId,
      fromFineStock,
      fineStockMovementId,
    },
  });

  return { payment, ledgerEntry };
}

/**
 * STEP 11C — SYNCHRONOUS Tx-core (FIX-SUPPAY-REVERSAL-1 / FIX-SUPPAY-FYID-1 / FIX-P3-FINESTOCK-1):
 * Appends an equal-and-opposite reversal row + supplier ledger CREDIT + fine stock IN / lot return.
 */
export function reverseSupplierPaymentTx(
  tx: any,
  input: ReverseSupplierPaymentInput,
  reversalFyId: string,
  sanitizedReason: string
): { reversal: Payment | SupplierMetalPayment; ledgerEntry: LedgerEntry; supplierId: string } {
  const kind = normalizeKind(input.kind);
  const deviceId = getDeviceId();

  if (kind === 'PAYMENT') {
    const original = paymentRepository.findById(tx, input.firmId, input.paymentId);
    if (
      !original ||
      original.partyType !== 'SUPPLIER' ||
      original.type !== 'MONEY_OUT' ||
      original.status !== 'PAID' ||
      original.linkedPaymentId !== null ||
      original.reversesPaymentId !== null
    ) {
      throw new Error(ERR.PAYMENT_NOT_REVERSIBLE);
    }

    if (paymentRepository.findReversalOf(tx, input.firmId, original.id)) {
      throw new Error(ERR.PAYMENT_ALREADY_REVERSED);
    }

    const reversal = paymentRepository.insert(tx, {
      id: Crypto.randomUUID(),
      firmId: input.firmId,
      fyId: reversalFyId,
      partyId: original.partyId,
      partyType: 'SUPPLIER',
      type: 'MONEY_IN',
      amountPaise: original.amountPaise,
      mode: original.mode,
      bankAccountId: original.bankAccountId,
      status: 'PAID',
      reason: 'PAYMENT_REVERSAL',
      linkedInvoiceId: original.linkedInvoiceId,
      linkedPaymentId: null,
      reversesPaymentId: original.id,
      receiptNumber: null,
      linkedBookingId: original.linkedBookingId,
      reference: original.reference,
      paymentDate: input.reversalDate,
      notes: `Reversal: ${sanitizedReason}`,
    });

    const ledgerEntry = ledgerRepository.insert(tx, {
      firmId: input.firmId,
      fyId: reversalFyId,
      partyId: original.partyId,
      partyType: 'SUPPLIER',
      type: 'CREDIT',
      amountPaise: original.amountPaise,
      linkedEntityType: 'PAYMENT',
      linkedEntityId: reversal.id,
      description: `Reversal: ${sanitizedReason}`,
    });

    auditRepository.log(tx, {
      eventType: 'PAYMENT_REVERSED',
      firmId: input.firmId,
      entityId: reversal.id,
      deviceId,
      payload: {
        kind: 'MONEY',
        originalPaymentId: original.id,
        supplierId: original.partyId,
        amountPaise: original.amountPaise,
        sourceLotId: null,
        reason: sanitizedReason,
        reversalDate: input.reversalDate,
      },
    });

    return { reversal, ledgerEntry, supplierId: original.partyId };
  }

  // SUPPLIER_METAL_PAYMENT reversal
  const original = supplierMetalPaymentRepository.findById(tx, input.firmId, input.paymentId);
  if (!original || original.reversesPaymentId !== null) {
    throw new Error(ERR.PAYMENT_NOT_REVERSIBLE);
  }

  if (supplierMetalPaymentRepository.findReversalOf(tx, input.firmId, original.id)) {
    throw new Error(ERR.PAYMENT_ALREADY_REVERSED);
  }

  // Step 5 (legacy sourceLotId guard BEFORE any write)
  if (original.sourceLotId) {
    const lot = oldMetalLotRepository.getById(tx, original.sourceLotId, input.firmId);
    if (!lot || lot.firmId !== input.firmId || lot.status !== 'GIVEN_TO_SUPPLIER') {
      throw new Error(ERR.PAYMENT_NOT_REVERSIBLE);
    }
  }

  // Step 6: Append reversal row
  const reversal = supplierMetalPaymentRepository.insert(tx, {
    id: Crypto.randomUUID(),
    firmId: input.firmId,
    fyId: reversalFyId,
    supplierId: original.supplierId,
    paymentDate: input.reversalDate,
    metalWeightMg: original.metalWeightMg,
    metalPurityPct: original.metalPurityPct,
    metalFineWeightMg: original.metalFineWeightMg,
    metalRatePaisePerGram: original.metalRatePaisePerGram,
    metalValuePaise: original.metalValuePaise,
    moneyAmountPaise: original.moneyAmountPaise,
    moneyMode: original.moneyMode,
    bankAccountId: original.bankAccountId,
    totalValuePaise: original.totalValuePaise,
    linkedPurchaseInvoiceId: original.linkedPurchaseInvoiceId,
    sourceLotId: original.sourceLotId,
    fromFineStock: original.fromFineStock,
    fineStockMovementId: null,
    metal: original.metal,
    linkedBookingId: original.linkedBookingId,
    reference: original.reference,
    reversesPaymentId: original.id,
    notes: `Reversal: ${sanitizedReason}`,
  });

  // Step 7: Supplier ledger CREDIT restores payable
  const ledgerEntry = ledgerRepository.insert(tx, {
    firmId: input.firmId,
    fyId: reversalFyId,
    partyId: original.supplierId,
    partyType: 'SUPPLIER',
    type: 'CREDIT',
    amountPaise: original.totalValuePaise,
    linkedEntityType: 'SUPPLIER_METAL_PAYMENT',
    linkedEntityId: reversal.id,
    description: `Reversal: ${sanitizedReason}`,
  });

  // Step 5 (legacy lot return AFTER ledger row)
  if (original.sourceLotId) {
    oldMetalLotService.updateOldMetalLotStatusTx(
      tx,
      original.sourceLotId,
      input.firmId,
      'RECEIVED',
      `reversal of supplier metal payment ${original.id}`
    );
  }

  // Step 5B (v5.69 fine-stock IN movement AFTER ledger row)
  if (original.fromFineStock === 1 && original.metal && original.metalFineWeightMg > 0) {
    fineStockService.recordInTx(tx, {
      firmId: input.firmId,
      metal: original.metal,
      fineWeightMg: original.metalFineWeightMg,
      movementType: 'SUPPLIER_PAYMENT_REVERSAL',
      movementDate: input.reversalDate,
      refType: 'SUPPLIER_PAYMENT',
      refId: reversal.id,
    });
  }

  auditRepository.log(tx, {
    eventType: 'PAYMENT_REVERSED',
    firmId: input.firmId,
    entityId: reversal.id,
    deviceId,
    payload: {
      kind: 'METAL',
      originalPaymentId: original.id,
      supplierId: original.supplierId,
      totalValuePaise: original.totalValuePaise,
      sourceLotId: original.sourceLotId,
      reason: sanitizedReason,
      reversalDate: input.reversalDate,
    },
  });

  return { reversal, ledgerEntry, supplierId: original.supplierId };
}

export const supplierPaymentService = {
  recordSupplierPaymentTx,
  reverseSupplierPaymentTx,

  /**
   * STEP 11A — Public wrapper: Dual guard -> resolveTransactionFyId -> safeTransaction -> invalidateCache.
   */
  async recordSupplierPayment(
    input: RecordSupplierPaymentInput
  ): Promise<RecordSupplierPaymentResult> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    const fyId = await fyService.resolveTransactionFyId(input.firmId, input.paymentDate);
    const result = safeTransaction((tx) => recordSupplierPaymentTx(tx, input, fyId));

    accountingTruthService.invalidateCache(input.firmId, 'SUPPLIER', input.supplierId);
    return result;
  },

  /**
   * STEP 11C — reverseSupplierPayment() wrapper.
   */
  async reverseSupplierPayment(
    input: ReverseSupplierPaymentInput
  ): Promise<{ reversal: Payment | SupplierMetalPayment; ledgerEntry: LedgerEntry }> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    const sanitizedReason = sanitizeText(input.reason);
    if (!sanitizedReason || !sanitizedReason.trim()) {
      throw new Error(ERR.INVALID_TEXT_CONTENT);
    }

    const reversalFyId = await fyService.resolveTransactionFyId(
      input.firmId,
      input.reversalDate
    );

    const res = safeTransaction((tx) =>
      reverseSupplierPaymentTx(tx, input, reversalFyId, sanitizedReason.trim())
    );

    accountingTruthService.invalidateCache(input.firmId, 'SUPPLIER', res.supplierId);
    return { reversal: res.reversal, ledgerEntry: res.ledgerEntry };
  },

  /**
   * STEP 11C — correctSupplierPayment() (FIX-SUPPAY-REVERSAL-1 / FIX-SUPPAY-FYID-1):
   * Resolves BOTH reversalFyId and replacementFyId BEFORE safeTransaction(), then reverses
   * the original and posts the replacement atomically in ONE transaction.
   */
  async correctSupplierPayment(input: CorrectSupplierPaymentInput): Promise<{
    reversal: Payment | SupplierMetalPayment;
    replacement: Payment | SupplierMetalPayment;
  }> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    const sanitizedReason = sanitizeText(input.reason);
    if (!sanitizedReason || !sanitizedReason.trim()) {
      throw new Error(ERR.INVALID_TEXT_CONTENT);
    }

    const origKind = normalizeKind(input.kind);
    const replKind = normalizeKind(input.replacement.kind);
    if (origKind !== replKind) {
      throw new Error(ERR.PAYMENT_NOT_REVERSIBLE);
    }

    const replacementDate = input.replacement.input.paymentDate;
    const reversalFyId = await fyService.resolveTransactionFyId(
      input.firmId,
      input.reversalDate
    );
    const replacementFyId = await fyService.resolveTransactionFyId(
      input.firmId,
      replacementDate
    );
    const deviceId = getDeviceId();

    const res = safeTransaction((tx) => {
      const rev = reverseSupplierPaymentTx(
        tx,
        {
          kind: origKind,
          paymentId: input.originalPaymentId,
          firmId: input.firmId,
          reversalDate: input.reversalDate,
          reason: sanitizedReason.trim(),
        },
        reversalFyId,
        sanitizedReason.trim()
      );

      let replacementPayment: Payment | SupplierMetalPayment;
      let replacementSupplierId: string;

      if (input.replacement.kind === 'PAYMENT') {
        const repl = recordPaymentTx(
          tx,
          { ...input.replacement.input, partyType: 'SUPPLIER' },
          replacementFyId
        );
        replacementPayment = repl.payment;
        replacementSupplierId = repl.payment.partyId;
      } else {
        const repl = recordSupplierPaymentTx(tx, input.replacement.input, replacementFyId);
        replacementPayment = repl.payment;
        replacementSupplierId = repl.payment.supplierId;
      }

      auditRepository.log(tx, {
        eventType: 'PAYMENT_CORRECTED',
        firmId: input.firmId,
        entityId: replacementPayment.id,
        deviceId,
        payload: {
          kind: origKind === 'PAYMENT' ? 'MONEY' : 'METAL',
          originalPaymentId: input.originalPaymentId,
          reversalId: rev.reversal.id,
          replacementPaymentId: replacementPayment.id,
          reason: sanitizedReason.trim(),
        },
      });

      return {
        reversal: rev.reversal,
        replacement: replacementPayment,
        originalSupplierId: rev.supplierId,
        replacementSupplierId,
      };
    });

    // Post-commit cache invalidation for both original and replacement suppliers
    accountingTruthService.invalidateCache(input.firmId, 'SUPPLIER', res.originalSupplierId);
    if (res.replacementSupplierId !== res.originalSupplierId) {
      accountingTruthService.invalidateCache(input.firmId, 'SUPPLIER', res.replacementSupplierId);
    }

    return { reversal: res.reversal, replacement: res.replacement };
  },

  getSupplierPayments(firmId: string, supplierId: string): SupplierMetalPayment[] {
    return supplierMetalPaymentRepository.getBySupplier(null, firmId, supplierId);
  },

  getLinkedPurchasePayments(firmId: string, purchaseInvoiceId: string): SupplierMetalPayment[] {
    return supplierMetalPaymentRepository.getByLinkedInvoice(null, firmId, purchaseInvoiceId);
  },
};
