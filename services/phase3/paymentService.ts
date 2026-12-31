// services/phase3/paymentService.ts — Phase 3 Payment Engine Service (v5.80)
// Implements:
// - STEP 11: recordPayment() wrapper + synchronous recordPaymentTx() (REC numbering, booking cash limit)
// - STEP 11B: settleMoneyOut() (append-only PENDING MONEY_OUT settlement, VOID-invoice block)
// - STEP 11D: recordRefineryCashReceiptTx() (synchronous tx-only, NO ledger row)
// - STEP 12A: recordURDPayment() (confirmURDPurchaseTx + MONEY_OUT in one tx, NO ledger row)
// - STEP 12B: reverseURDPurchase() (cancelURDPurchaseTx + MONEY_IN reversal in one tx, NO ledger row)

import * as Crypto from 'expo-crypto';
import { eq, and, desc } from 'drizzle-orm';
import { safeTransaction } from '@/db/safeTransaction';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { fyService } from '@/services/phase1/fyService';
import { urdPurchaseService } from '@/services/phase2/urdPurchaseService';
import { accountingTruthService } from '@/services/phase3/accountingTruthService';
import { generateInvoiceNumber } from '@/services/phase3/invoiceNumberService';
import { paymentRepository } from '@/repositories/phase3/paymentRepository';
import { supplierMetalPaymentRepository } from '@/repositories/phase3/supplierMetalPaymentRepository';
import { ledgerRepository } from '@/repositories/phase3/ledgerRepository';
import { invoiceRepository } from '@/repositories/phase3/invoiceRepository';
import { metalBookingRepository } from '@/repositories/phase3/metalBookingRepository';
import { supplierRepository } from '@/repositories/phase3/supplierRepository';
import { bankAccountRepository } from '@/repositories/phase3/bankAccountRepository';
import { firmRepository } from '@/repositories/phase1/firmRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import {
  saleInvoices,
  saleInvoiceItems,
  purchaseInvoices,
} from '@/db/schema/phase3_money_truth';
import db, { db as dbNamed } from '@/db/client';
import { getDeviceId } from '@/utils/deviceId';
import { now } from '@/utils/now';
import { ERR } from '@/constants/errorCodes';
import type {
  RecordPaymentInput,
  RecordPaymentResult,
  SettleMoneyOutInput,
  RecordRefineryCashReceiptInput,
  RecordURDPaymentInput,
  ReverseURDPurchaseInput,
  Payment,
  LedgerEntry,
  InvoicePaymentSummary,
  OutstandingInvoice,
  PaymentMode,
} from '@/types/phase3/phase3.types';

const CASH_LIMIT_PAISE = 20_000_000; // ₹2,00,000 (STEP 11E)
const MAX_AMOUNT_PAISE = 99_999_999_999; // Phase 1 v7.42 cap

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

function validateModeAndBank(
  mode: PaymentMode,
  bankAccountId: string | null | undefined
): string | null {
  if (mode !== 'CASH' && mode !== 'BANK' && mode !== 'UPI') {
    throw new Error('INVALID_PAYMENT_MODE');
  }
  if (mode === 'BANK' || mode === 'UPI') {
    if (!bankAccountId || !bankAccountId.trim()) {
      throw new Error(ERR.BANK_ACCOUNT_REQUIRED);
    }
    return bankAccountId.trim();
  }
  if (bankAccountId !== null && bankAccountId !== undefined && bankAccountId !== '') {
    throw new Error('BANK_ACCOUNT_MUST_BE_NULL_FOR_CASH');
  }
  return null;
}

/**
 * Finds all booking IDs linked to a sale invoice's lines (for STEP 11E cash limit check).
 */
function getBookingIdsForSaleInvoice(tx: any, invoiceId: string): string[] {
  const conn = getDb(tx);
  const rows = conn
    .select({ bookingId: saleInvoiceItems.bookingId })
    .from(saleInvoiceItems)
    .where(eq(saleInvoiceItems.invoiceId, invoiceId))
    .all();

  const ids = new Set<string>();
  for (const r of rows) {
    if (r.bookingId) ids.add(r.bookingId);
  }
  return Array.from(ids);
}

/**
 * STEP 11 — SYNCHRONOUS Tx-core (FIX-SUPPAY-TXCORE-1 / FIX-RECEIPT-NUMBER-1 / FIX-P3-SYNCTX-1):
 * Records a money-only payment and its paired ledger entry inside an active safeTransaction().
 * Does NOT run dual guards, FY lookup, or cache invalidation — caller owns those.
 */
export function recordPaymentTx(
  tx: any,
  input: RecordPaymentInput,
  fyId: string
): RecordPaymentResult {
  if (!input.firmId) throw new Error(ERR.FIRM_ID_REQUIRED);

  if (
    !Number.isInteger(input.amountPaise) ||
    input.amountPaise <= 0 ||
    !Number.isFinite(input.amountPaise)
  ) {
    throw new Error('INVALID_PAYMENT_AMOUNT');
  }

  const bankAccountId = validateModeAndBank(input.mode, input.bankAccountId);

  // Step 4: Bill-linkage verification
  const conn = getDb(tx);
  if (input.linkedInvoiceId) {
    if (input.partyType === 'CUSTOMER') {
      const invoice = invoiceRepository.getById(input.linkedInvoiceId, undefined, tx);
      if (
        !invoice ||
        invoice.firmId !== input.firmId ||
        invoice.customerId !== input.partyId
      ) {
        throw new Error(ERR.PAYMENT_INVOICE_MISMATCH);
      }
    } else {
      const purInv = conn
        .select()
        .from(purchaseInvoices)
        .where(eq(purchaseInvoices.id, input.linkedInvoiceId))
        .get();
      if (
        !purInv ||
        purInv.firmId !== input.firmId ||
        purInv.supplierId !== input.partyId
      ) {
        throw new Error(ERR.PAYMENT_INVOICE_MISMATCH);
      }
    }
  }

  // Step 4B: Booking-linkage verification (v5.70)
  const targetBookingIds = new Set<string>();
  if (input.linkedBookingId) {
    const booking = metalBookingRepository.getById(input.firmId, input.linkedBookingId, tx);
    if (!booking) throw new Error(ERR.BOOKING_NOT_FOUND);
    if (booking.partyType !== input.partyType || booking.partyId !== input.partyId) {
      throw new Error(ERR.BOOKING_PARTY_MISMATCH);
    }
    targetBookingIds.add(booking.id);
  }

  if (input.partyType === 'CUSTOMER' && input.linkedInvoiceId) {
    for (const bId of getBookingIdsForSaleInvoice(tx, input.linkedInvoiceId)) {
      targetBookingIds.add(bId);
    }
  }

  // Step 4C: STEP 11E Cash Limit (FIX-P3-RATEBASIS-1 / FIX-P3-CASHSCOPE-DOC-1 / FIX-P3-CASHGSTIN-DOC-2)
  // Enforced ONLY for firms with a GSTIN on booking-linked CUSTOMER CASH receipts.
  if (
    input.partyType === 'CUSTOMER' &&
    input.mode === 'CASH' &&
    targetBookingIds.size > 0
  ) {
    const firm = firmRepository.findById(tx, input.firmId);
    const isRegistered = Boolean(firm?.gstin && firm.gstin.trim().length > 0);

    if (isRegistered) {
      const priorDateCash = paymentRepository.sumCustomerCashOnDate(
        tx,
        input.firmId,
        input.partyId,
        input.paymentDate
      );
      if (priorDateCash + input.amountPaise >= CASH_LIMIT_PAISE) {
        throw new Error(ERR.BOOKING_CASH_LIMIT);
      }

      for (const bId of targetBookingIds) {
        const fulfillingInvoiceIds = metalBookingRepository.getFulfillingSaleInvoiceIds(
          input.firmId,
          bId,
          tx
        );
        const priorBookingCash = paymentRepository.sumBookingAndFulfillingInvoicesCash(
          tx,
          input.firmId,
          bId,
          fulfillingInvoiceIds
        );
        if (priorBookingCash + input.amountPaise >= CASH_LIMIT_PAISE) {
          throw new Error(ERR.BOOKING_CASH_LIMIT);
        }
      }
    }
  }

  // Step 5: INSERT into payments (CUSTOMER -> MONEY_IN + REC number; SUPPLIER -> MONEY_OUT + null)
  const paymentType = input.partyType === 'CUSTOMER' ? 'MONEY_IN' : 'MONEY_OUT';
  const receiptNumber =
    input.partyType === 'CUSTOMER'
      ? generateInvoiceNumber(tx, input.firmId, fyId, 'REC')
      : null;

  const payment = paymentRepository.insert(tx, {
    firmId: input.firmId,
    fyId,
    partyId: input.partyId,
    partyType: input.partyType,
    type: paymentType,
    amountPaise: input.amountPaise,
    mode: input.mode,
    bankAccountId,
    status: 'PAID',
    reason: input.reason ?? null,
    linkedInvoiceId: input.linkedInvoiceId ?? null,
    linkedBookingId: input.linkedBookingId ?? null,
    reference: input.reference?.trim() || null,
    paymentDate: input.paymentDate,
    receiptNumber,
    notes: input.notes ?? null,
  });

  // Step 6: INSERT into ledger_entries (CUSTOMER -> CREDIT; SUPPLIER -> DEBIT)
  const ledgerType = input.partyType === 'CUSTOMER' ? 'CREDIT' : 'DEBIT';
  const description =
    input.reason ||
    (input.partyType === 'CUSTOMER'
      ? `Payment received via ${input.mode}`
      : `Payment made via ${input.mode}`);

  const ledgerEntry = ledgerRepository.insert(tx, {
    firmId: input.firmId,
    fyId,
    partyId: input.partyId,
    partyType: input.partyType,
    type: ledgerType,
    amountPaise: input.amountPaise,
    linkedEntityType: 'PAYMENT',
    linkedEntityId: payment.id,
    description,
  });

  // Step 8: Canonical audit log
  auditRepository.log(tx, {
    eventType: 'PAYMENT_RECORDED',
    firmId: input.firmId,
    entityId: payment.id,
    deviceId: getDeviceId(),
    payload: {
      partyId: input.partyId,
      partyType: input.partyType,
      amountPaise: input.amountPaise,
      mode: input.mode,
      linkedInvoiceId: input.linkedInvoiceId ?? null,
      linkedBookingId: input.linkedBookingId ?? null,
      receiptNumber,
    },
  });

  return { payment, ledgerEntry };
}

/**
 * STEP 11D — recordRefineryCashReceiptTx() (FIX-P3-REFCASH-1 + FIX-P3-REFCASH-LEDGER-1, v5.69).
 * SYNCHRONOUS & TX-ONLY: Called exclusively inside Phase 4 receiveRefineryOutput() safeTransaction().
 * Writes ONE payments row (SUPPLIER MONEY_IN, reason REFINERY_CASH_SETTLEMENT) and NO ledger row.
 * Returns the created payment id.
 */
export function recordRefineryCashReceiptTx(
  tx: any,
  input: RecordRefineryCashReceiptInput
): string {
  const supplier = supplierRepository.findById(tx, input.firmId, input.supplierId);
  if (!supplier) {
    throw new Error(ERR.SUPPLIER_NOT_FOUND);
  }
  if (supplier.type !== 'REFINERY') {
    throw new Error(ERR.REFINERY_SUPPLIER_REQUIRED);
  }

  if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
    throw new Error(ERR.REFINERY_CASH_AMOUNT_INVALID);
  }
  if (input.amountPaise > MAX_AMOUNT_PAISE) {
    throw new Error('AMOUNT_TOO_LARGE');
  }

  const bankAccountId = validateModeAndBank(input.mode, input.bankAccountId);
  if (bankAccountId) {
    const account = bankAccountRepository.getById(tx, input.firmId, bankAccountId);
    if (!account) {
      throw new Error(ERR.BANK_ACCOUNT_REQUIRED);
    }
  }

  const payment = paymentRepository.insert(tx, {
    id: Crypto.randomUUID(),
    firmId: input.firmId,
    fyId: input.fyId,
    partyId: input.supplierId,
    partyType: 'SUPPLIER',
    type: 'MONEY_IN',
    amountPaise: input.amountPaise,
    mode: input.mode,
    bankAccountId,
    status: 'PAID',
    reason: 'REFINERY_CASH_SETTLEMENT',
    linkedInvoiceId: null,
    linkedPaymentId: null,
    reversesPaymentId: null,
    linkedRefineryBatchId: input.refineryBatchId,
    receiptNumber: null,
    paymentDate: input.paymentDate,
    reference: input.reference?.trim() || null,
    notes: input.notes?.trim() || null,
  });

  // FIX-P3-REFCASH-LEDGER-1: NO ledger_entries row written (cash received in full on the spot)

  auditRepository.log(tx, {
    eventType: 'REFINERY_CASH_RECEIVED',
    firmId: input.firmId,
    entityId: payment.id,
    deviceId: getDeviceId(),
    payload: {
      paymentId: payment.id,
      supplierId: input.supplierId,
      refineryBatchId: input.refineryBatchId,
      amountPaise: input.amountPaise,
      mode: input.mode,
      paymentDate: input.paymentDate,
    },
  });

  return payment.id;
}

/**
 * STEP 12B — SYNCHRONOUS Tx-core for reversing a CONFIRMED URD purchase (FIX-URD-CANCEL-P3-1/2).
 */
export function reverseURDPurchaseTx(
  tx: any,
  input: ReverseURDPurchaseInput,
  reversalFyId: string
): { urdPurchaseId: string; paymentReversalId: string | null; customerId: string | null } {
  // Step 1: Phase 2 cancelURDPurchaseTx runs FIRST (guards lot state before touching money)
  const cancelled = urdPurchaseService.cancelURDPurchaseTx(
    tx,
    input.urdPurchaseId,
    input.firmId,
    input.reason
  );

  // Step 2: Anonymous legacy URD without customerId had no payments row
  if (!cancelled.customerId || !cancelled.urdNumber) {
    return {
      urdPurchaseId: input.urdPurchaseId,
      paymentReversalId: null,
      customerId: null,
    };
  }

  // Step 3: Locate original URD MONEY_OUT row
  const original = paymentRepository.findUrdMoneyOut(
    tx,
    input.firmId,
    cancelled.customerId,
    cancelled.urdNumber
  );
  if (!original) {
    throw new Error(ERR.PAYMENT_NOT_REVERSIBLE);
  }
  if (paymentRepository.findReversalOf(tx, input.firmId, original.id)) {
    throw new Error(ERR.PAYMENT_ALREADY_REVERSED);
  }

  // Step 4: Append MONEY_IN reversal row (receiptNumber NULL, NO ledger row per FIX-URD-LEDGER-1)
  const reversal = paymentRepository.insert(tx, {
    id: Crypto.randomUUID(),
    firmId: input.firmId,
    fyId: reversalFyId,
    partyId: cancelled.customerId,
    partyType: 'CUSTOMER',
    type: 'MONEY_IN',
    amountPaise: original.amountPaise,
    mode: original.mode,
    bankAccountId: original.bankAccountId,
    status: 'PAID',
    reason: 'URD_PURCHASE_REVERSAL',
    linkedInvoiceId: null,
    linkedPaymentId: null,
    reversesPaymentId: original.id,
    receiptNumber: null,
    paymentDate: input.reversalDate,
    notes: `Reversal of ${cancelled.urdNumber}`,
    createdAt: now(),
  });

  // Step 5: Audit URD_PURCHASE_MONEY_OUT_REVERSED
  auditRepository.log(tx, {
    eventType: 'URD_PURCHASE_MONEY_OUT_REVERSED',
    firmId: input.firmId,
    entityId: reversal.id,
    deviceId: getDeviceId(),
    payload: {
      urdPurchaseId: input.urdPurchaseId,
      urdNumber: cancelled.urdNumber,
      customerId: cancelled.customerId,
      originalPaymentId: original.id,
      reversalPaymentId: reversal.id,
      amountPaise: original.amountPaise,
      reason: input.reason,
      reversalDate: input.reversalDate,
    },
  });

  return {
    urdPurchaseId: input.urdPurchaseId,
    paymentReversalId: reversal.id,
    customerId: cancelled.customerId,
  };
}

export const paymentService = {
  recordPaymentTx,
  recordRefineryCashReceiptTx,
  reverseURDPurchaseTx,

  /**
   * STEP 11 — Public wrapper: Dual guard -> resolveTransactionFyId -> safeTransaction(recordPaymentTx)
   * -> post-commit MMKV cache invalidation.
   */
  async recordPayment(input: RecordPaymentInput): Promise<RecordPaymentResult> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    const fyId = await fyService.resolveTransactionFyId(input.firmId, input.paymentDate);
    const result = safeTransaction((tx) => recordPaymentTx(tx, input, fyId));

    accountingTruthService.invalidateCache(input.firmId, input.partyType, input.partyId);
    return result;
  },

  /**
   * STEP 11B — settleMoneyOut() (FIX-MONEYOUT-SETTLE-1 v5.53 + FIX-P3-REFUNDVOID-1 v5.73):
   * Settles a PENDING MONEY_OUT refund (in full or in part) by appending a linked PAID row
   * and customer ledger DEBIT. Never updates the PENDING row.
   */
  async settleMoneyOut(
    input: SettleMoneyOutInput
  ): Promise<{ payment: Payment; ledgerEntry: LedgerEntry; remainingPaise: number }> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    const fyId = await fyService.resolveTransactionFyId(input.firmId, input.settlementDate);
    const bankAccountId = validateModeAndBank(input.mode, input.bankAccountId);
    const deviceId = getDeviceId();

    const result = safeTransaction((tx) => {
      const pending = paymentRepository.findById(tx, input.firmId, input.pendingPaymentId);
      if (
        !pending ||
        pending.type !== 'MONEY_OUT' ||
        pending.status !== 'PENDING' ||
        pending.linkedPaymentId !== null
      ) {
        throw new Error(ERR.MONEY_OUT_NOT_PENDING);
      }

      // FIX-P3-REFUNDVOID-1 (v5.73): Closing CN voided the invoice -> unpaid refund is cancelled
      if (pending.linkedInvoiceId) {
        const linkedInv = invoiceRepository.getById(pending.linkedInvoiceId, input.firmId, tx);
        if (linkedInv && linkedInv.status === 'VOID') {
          throw new Error(ERR.MONEY_OUT_NOT_PENDING);
        }
      }

      const priorSettlements = paymentRepository.findByLinkedPaymentId(
        tx,
        input.firmId,
        pending.id
      );
      const settledSoFar = priorSettlements.reduce((sum, p) => sum + p.amountPaise, 0);
      const remaining = pending.amountPaise - settledSoFar;

      if (
        !Number.isInteger(input.amountPaise) ||
        input.amountPaise <= 0 ||
        input.amountPaise > remaining
      ) {
        throw new Error(ERR.MONEY_OUT_SETTLEMENT_INVALID);
      }

      const payment = paymentRepository.insert(tx, {
        firmId: input.firmId,
        fyId,
        partyId: pending.partyId,
        partyType: pending.partyType,
        type: 'MONEY_OUT',
        amountPaise: input.amountPaise,
        mode: input.mode,
        bankAccountId,
        status: 'PAID',
        reason: pending.reason,
        linkedInvoiceId: pending.linkedInvoiceId,
        linkedPaymentId: pending.id,
        receiptNumber: null,
        paymentDate: input.settlementDate,
        notes: input.notes ?? null,
      });

      const ledgerEntry = ledgerRepository.insert(tx, {
        firmId: input.firmId,
        fyId,
        partyId: pending.partyId,
        partyType: pending.partyType,
        type: 'DEBIT',
        amountPaise: input.amountPaise,
        linkedEntityType: 'PAYMENT',
        linkedEntityId: payment.id,
        description: 'MONEY_OUT settlement',
      });

      const remainingPaise = remaining - input.amountPaise;

      auditRepository.log(tx, {
        eventType: 'MONEY_OUT_SETTLED',
        firmId: input.firmId,
        entityId: payment.id,
        deviceId,
        payload: {
          pendingPaymentId: pending.id,
          amountPaise: input.amountPaise,
          remainingPaise,
        },
      });

      return { payment, ledgerEntry, remainingPaise, partyType: pending.partyType, partyId: pending.partyId };
    });

    accountingTruthService.invalidateCache(input.firmId, result.partyType, result.partyId);
    return {
      payment: result.payment,
      ledgerEntry: result.ledgerEntry,
      remainingPaise: result.remainingPaise,
    };
  },

  /**
   * STEP 12A — recordURDPayment() (FIX-P3-URDTX-1 / FIX-P3-URDTX-ARGS-1 / FIX-URD-SELLER-REQ-1 / FIX-URD-LEDGER-1):
   * Atomically confirms a DRAFT URD purchase (Phase 2 seam P2-10) and writes its MONEY_OUT payment row.
   * Refuses anonymous sellers with URD_SELLER_REQUIRED. Writes NO ledger_entries row.
   */
  async recordURDPayment(input: RecordURDPaymentInput): Promise<{ urdPurchase: any; payment: Payment }> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    const purchase = await Promise.resolve(
      urdPurchaseService.getById(input.urdPurchaseId, input.firmId)
    );
    if (!purchase) {
      throw new Error(ERR.URD_NOT_FOUND_OR_WRONG_FIRM);
    }

    // FIX-URD-SELLER-REQ-1: Refuse confirming URD without a linked customer record
    if (!purchase.customerId) {
      throw new Error(ERR.URD_SELLER_REQUIRED);
    }

    const fyId = await fyService.resolveTransactionFyId(input.firmId, purchase.purchaseDate);
    const deviceId = getDeviceId();

    const result = safeTransaction((tx) => {
      // Phase 2 P2-10 takes 3 arguments (tx, urdId, firmId) — FIX-P3-URDTX-ARGS-1
      const confirmed = urdPurchaseService.confirmURDPurchaseTx(
        tx,
        input.urdPurchaseId,
        input.firmId
      );

      const amountPaise = confirmed.totalValuePaise ?? purchase.totalValuePaise;
      const mode = (confirmed.paymentMode ?? purchase.paymentMode) as PaymentMode;
      const bankAccountId =
        mode === 'CASH' ? null : (confirmed.bankAccountId ?? purchase.bankAccountId ?? null);

      const payment = paymentRepository.insert(tx, {
        id: Crypto.randomUUID(),
        firmId: input.firmId,
        fyId,
        partyId: purchase.customerId!,
        partyType: 'CUSTOMER',
        type: 'MONEY_OUT',
        amountPaise,
        mode,
        bankAccountId,
        status: 'PAID',
        reason: 'URD_PURCHASE',
        linkedInvoiceId: null,
        receiptNumber: null,
        paymentDate: confirmed.purchaseDate ?? purchase.purchaseDate,
        // FIX-URD-NOTES-1: urdNumber comes from confirmed row returned by confirmURDPurchaseTx
        notes: confirmed.urdNumber ?? null,
        createdAt: now(),
      });

      // FIX-URD-LEDGER-1: NO ledger_entries row written

      auditRepository.log(tx, {
        eventType: 'URD_PURCHASE_MONEY_OUT_RECORDED',
        firmId: input.firmId,
        entityId: payment.id,
        deviceId,
        payload: {
          urdPurchaseId: purchase.id,
          customerId: purchase.customerId,
          amountPaise,
        },
      });

      return { urdPurchase: confirmed, payment };
    });

    accountingTruthService.invalidateCache(input.firmId, 'CUSTOMER', purchase.customerId);
    return result;
  },

  /**
   * STEP 12B — reverseURDPurchase() (FIX-URD-CANCEL-P3-1/2):
   * DRAFT URD -> cancels via Phase 2 cancelURDPurchase() with no money row.
   * CONFIRMED URD -> cancels lot via cancelURDPurchaseTx() and appends MONEY_IN reversal row
   * inside ONE synchronous safeTransaction(). Writes NO ledger_entries row.
   */
  async reverseURDPurchase(
    input: ReverseURDPurchaseInput
  ): Promise<{ urdPurchaseId: string; paymentReversalId: string | null }> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    const purchase = await Promise.resolve(
      urdPurchaseService.getById(input.urdPurchaseId, input.firmId)
    );
    if (!purchase) {
      throw new Error(ERR.URD_NOT_FOUND_OR_WRONG_FIRM);
    }

    if (purchase.status === 'DRAFT') {
      await urdPurchaseService.cancelURDPurchase(
        input.urdPurchaseId,
        input.firmId,
        input.reason
      );
      return { urdPurchaseId: input.urdPurchaseId, paymentReversalId: null };
    }

    const reversalFyId = await fyService.resolveTransactionFyId(
      input.firmId,
      input.reversalDate
    );

    const res = safeTransaction((tx) => reverseURDPurchaseTx(tx, input, reversalFyId));

    if (res.paymentReversalId && res.customerId) {
      accountingTruthService.invalidateCache(input.firmId, 'CUSTOMER', res.customerId);
    }

    return {
      urdPurchaseId: res.urdPurchaseId,
      paymentReversalId: res.paymentReversalId,
    };
  },

  /**
   * Derives net paid and remaining balance for a sale invoice (netting reversals per STEP 11C).
   */
  async getInvoicePaymentSummary(
    firmId: string,
    invoiceId: string
  ): Promise<InvoicePaymentSummary> {
    const invoice = invoiceRepository.getById(invoiceId, firmId);
    const linkedPayments = paymentRepository.getByLinkedInvoice(null, firmId, invoiceId);
    const invoiceTotalPaise = invoice?.netPayablePaise ?? 0;
    const paidPaise = paymentRepository.getNetPaidForInvoice(null, firmId, invoiceId, 'CUSTOMER');
    const remainingPaise = Math.max(0, invoiceTotalPaise - paidPaise);

    return {
      invoiceId,
      invoiceNumber: invoice?.invoiceNumber ?? null,
      invoiceTotalPaise,
      paidPaise,
      remainingPaise,
      paymentCount: linkedPayments.length,
      payments: linkedPayments,
    };
  },

  getLinkedPayments(firmId: string, invoiceId: string): Payment[] {
    return paymentRepository.getByLinkedInvoice(null, firmId, invoiceId);
  },

  async getOutstandingInvoicesForParty(
    firmId: string,
    partyId: string,
    partyType: 'CUSTOMER' | 'SUPPLIER'
  ): Promise<OutstandingInvoice[]> {
    const conn = getDb();
    const results: OutstandingInvoice[] = [];

    if (partyType === 'CUSTOMER') {
      const rows = conn
        .select()
        .from(saleInvoices)
        .where(
          and(
            eq(saleInvoices.firmId, firmId),
            eq(saleInvoices.customerId, partyId),
            eq(saleInvoices.status, 'POSTED')
          )
        )
        .orderBy(desc(saleInvoices.createdAt))
        .all();

      for (const inv of rows) {
        const paidPaise = paymentRepository.getNetPaidForInvoice(null, firmId, inv.id, 'CUSTOMER');
        const netPayablePaise = inv.netPayablePaise ?? 0;
        results.push({
          invoiceId: inv.id,
          invoiceNumber: inv.invoiceNumber || 'DRAFT',
          invoiceDate: inv.invoiceDate,
          netPayablePaise,
          paidPaise,
          remainingPaise: netPayablePaise - paidPaise,
        });
      }
    } else {
      const rows = conn
        .select()
        .from(purchaseInvoices)
        .where(
          and(
            eq(purchaseInvoices.firmId, firmId),
            eq(purchaseInvoices.supplierId, partyId),
            eq(purchaseInvoices.status, 'POSTED')
          )
        )
        .orderBy(desc(purchaseInvoices.createdAt))
        .all();

      for (const inv of rows) {
        const moneyPaid = paymentRepository.getNetPaidForInvoice(null, firmId, inv.id, 'SUPPLIER');
        const metalPaid = supplierMetalPaymentRepository.getNetPaidForPurchaseInvoice(
          null,
          firmId,
          inv.id
        );
        const totalPaid = moneyPaid + metalPaid;
        results.push({
          invoiceId: inv.id,
          invoiceNumber: inv.invoiceNumber,
          invoiceDate: inv.supplierInvoiceDate,
          netPayablePaise: inv.totalAmountPaise,
          paidPaise: totalPaid,
          remainingPaise: inv.totalAmountPaise - totalPaid,
        });
      }
    }

    return results;
  },
};
