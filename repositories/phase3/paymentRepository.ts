// repositories/phase3/paymentRepository.ts — Phase 3 Payment Data Access Layer (v5.80)
// STEP 11 / 11B / 11C / 11D / 11E / 12A / 12B: Strictly APPEND-ONLY & SYNCHRONOUS.
// NO update or delete methods exist in this repository.

import { eq, and, desc, asc, isNull, inArray, sql } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import db, { db as dbNamed } from '@/db/client';
import { payments } from '@/db/schema/phase3_money_truth';
import {
  Payment,
  NewPayment,
  PaymentPartyType,
} from '@/types/phase3/phase3.types';
import { now } from '@/utils/now';

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

export const paymentRepository = {
  /**
   * Inserts a new payment row inside safeTransaction() (APPEND-ONLY).
   */
  insert(tx: any, data: NewPayment): Payment {
    const conn = getDb(tx);
    const record: Payment = {
      id: data.id ?? Crypto.randomUUID(),
      firmId: data.firmId,
      fyId: data.fyId,
      partyId: data.partyId,
      partyType: data.partyType,
      type: data.type,
      amountPaise: Math.round(data.amountPaise),
      mode: data.mode,
      bankAccountId: data.bankAccountId ?? null,
      status: data.status ?? 'PAID',
      reason: data.reason ?? null,
      linkedInvoiceId: data.linkedInvoiceId ?? null,
      linkedPaymentId: data.linkedPaymentId ?? null,
      reversesPaymentId: data.reversesPaymentId ?? null,
      linkedRefineryBatchId: data.linkedRefineryBatchId ?? null,
      receiptNumber: data.receiptNumber ?? null,
      linkedBookingId: data.linkedBookingId ?? null,
      reference: data.reference ?? null,
      paymentDate: data.paymentDate ?? null,
      refundVoucherNumber: data.refundVoucherNumber ?? null,
      refundOfPaymentId: data.refundOfPaymentId ?? null,
      notes: data.notes ?? null,
      createdAt: data.createdAt ?? now(),
    };

    conn.insert(payments).values(record).run();
    return record;
  },

  /**
   * Firm-scoped lookup by (firmId, id).
   */
  findById(tx: any, firmId: string, id: string): Payment | null {
    if (!firmId || !id) return null;
    const conn = getDb(tx);
    const row = conn
      .select()
      .from(payments)
      .where(and(eq(payments.firmId, firmId), eq(payments.id, id)))
      .get();
    return (row as Payment) || null;
  },

  /**
   * Finds a payment by UUID (with optional firmId filter).
   */
  getById(tx: any, id: string, firmId?: string): Payment | null {
    if (!id) return null;
    if (firmId) return this.findById(tx, firmId, id);
    const conn = getDb(tx);
    const row = conn.select().from(payments).where(eq(payments.id, id)).get();
    return (row as Payment) || null;
  },

  /**
   * STEP 11B (FIX-MONEYOUT-SETTLE-1):
   * Returns all settlement rows linked to a PENDING MONEY_OUT row.
   */
  findByLinkedPaymentId(tx: any, firmId: string, pendingPaymentId: string): Payment[] {
    if (!firmId || !pendingPaymentId) return [];
    const conn = getDb(tx);
    return conn
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.firmId, firmId),
          eq(payments.linkedPaymentId, pendingPaymentId)
        )
      )
      .orderBy(asc(payments.createdAt))
      .all() as Payment[];
  },

  /**
   * STEP 11C / 11E / 12B:
   * Returns the reversal row pointing at paymentId, or null if not yet reversed.
   */
  findReversalOf(tx: any, firmId: string, paymentId: string): Payment | null {
    if (!firmId || !paymentId) return null;
    const conn = getDb(tx);
    const row = conn
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.firmId, firmId),
          eq(payments.reversesPaymentId, paymentId)
        )
      )
      .get();
    return (row as Payment) || null;
  },

  /**
   * STEP 11E (FEAT-RATEBOOK-1):
   * Returns all BOOKING_REFUND rows referencing a specific customer receipt paymentId.
   */
  findRefundsOfPayment(tx: any, firmId: string, receiptPaymentId: string): Payment[] {
    if (!firmId || !receiptPaymentId) return [];
    const conn = getDb(tx);
    return conn
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.firmId, firmId),
          eq(payments.refundOfPaymentId, receiptPaymentId)
        )
      )
      .orderBy(asc(payments.createdAt))
      .all() as Payment[];
  },

  /**
   * STEP 12B (FIX-URD-CANCEL-P3-2 v5.67):
   * Finds the original URD purchase MONEY_OUT row by (firmId, customerId, urdNumber).
   */
  findUrdMoneyOut(
    tx: any,
    firmId: string,
    customerId: string,
    urdNumber: string
  ): Payment | null {
    if (!firmId || !customerId || !urdNumber) return null;
    const conn = getDb(tx);
    const row = conn
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.firmId, firmId),
          eq(payments.type, 'MONEY_OUT'),
          eq(payments.reason, 'URD_PURCHASE'),
          eq(payments.partyId, customerId),
          eq(payments.notes, urdNumber),
          isNull(payments.reversesPaymentId)
        )
      )
      .get();
    return (row as Payment) || null;
  },

  /**
   * Retrieves payments for a party ordered newest first.
   */
  getByParty(
    tx: any,
    firmId: string,
    partyId: string,
    partyType: PaymentPartyType
  ): Payment[] {
    const conn = getDb(tx);
    return conn
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.firmId, firmId),
          eq(payments.partyId, partyId),
          eq(payments.partyType, partyType)
        )
      )
      .orderBy(desc(payments.createdAt))
      .all() as Payment[];
  },

  /**
   * Retrieves all payments linked to a specific invoice (chronological).
   */
  getByLinkedInvoice(tx: any, firmId: string, linkedInvoiceId: string): Payment[] {
    const conn = getDb(tx);
    return conn
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.firmId, firmId),
          eq(payments.linkedInvoiceId, linkedInvoiceId)
        )
      )
      .orderBy(asc(payments.createdAt))
      .all() as Payment[];
  },

  /**
   * Retrieves all payments linked to a specific metal_bookings row (chronological).
   */
  getByBookingId(tx: any, firmId: string, bookingId: string): Payment[] {
    if (!firmId || !bookingId) return [];
    const conn = getDb(tx);
    return conn
      .select()
      .from(payments)
      .where(
        and(eq(payments.firmId, firmId), eq(payments.linkedBookingId, bookingId))
      )
      .orderBy(asc(payments.createdAt))
      .all() as Payment[];
  },

  /**
   * STEP 11C Netting Rule:
   * Computes net cash/bank money paid against an invoice, netting reversal rows.
   */
  getNetPaidForInvoice(
    tx: any,
    firmId: string,
    invoiceId: string,
    partyType: PaymentPartyType
  ): number {
    const rows = this.getByLinkedInvoice(tx, firmId, invoiceId).filter(
      (p) => p.partyType === partyType && p.status === 'PAID'
    );

    let net = 0;
    for (const p of rows) {
      if (partyType === 'CUSTOMER') {
        if (p.type === 'MONEY_IN' && p.reason !== 'URD_PURCHASE_REVERSAL') {
          net += p.amountPaise;
        } else if (
          p.type === 'MONEY_OUT' &&
          (p.reason === 'PAYMENT_REVERSAL' || p.reason === 'BOOKING_REFUND')
        ) {
          net -= p.amountPaise;
        }
      } else {
        if (p.type === 'MONEY_OUT') {
          net += p.amountPaise;
        } else if (p.type === 'MONEY_IN' && p.reason === 'PAYMENT_REVERSAL') {
          net -= p.amountPaise;
        }
      }
    }
    return net;
  },

  /**
   * STEP 11E (FEAT-RATEBOOK-1):
   * Net money paid on a booking: paying-direction money minus refunds minus reversals.
   */
  getBookingNetMoneyPaid(
    tx: any,
    firmId: string,
    bookingId: string,
    partyType: PaymentPartyType
  ): number {
    const rows = this.getByBookingId(tx, firmId, bookingId).filter(
      (p) => p.partyType === partyType && p.status === 'PAID'
    );

    let net = 0;
    for (const p of rows) {
      if (partyType === 'CUSTOMER') {
        if (p.type === 'MONEY_IN') {
          net += p.amountPaise;
        } else if (
          p.type === 'MONEY_OUT' &&
          (p.reason === 'BOOKING_REFUND' || p.reason === 'PAYMENT_REVERSAL')
        ) {
          net -= p.amountPaise;
        }
      } else {
        if (p.type === 'MONEY_OUT') {
          net += p.amountPaise;
        } else if (
          p.type === 'MONEY_IN' &&
          (p.reason === 'BOOKING_REFUND' || p.reason === 'PAYMENT_REVERSAL')
        ) {
          net -= p.amountPaise;
        }
      }
    }
    return net;
  },

  /**
   * STEP 11E Cash Limit (a) + FIX-P3-CASHGSTIN-DOC-2:
   * Sums net CUSTOMER CASH receipts on a given calendar date (YYYY-MM-DD), using
   * COALESCE(payment_date, date(created_at)) and excluding reversed receipts.
   */
  sumCustomerCashOnDate(
    tx: any,
    firmId: string,
    customerId: string,
    paymentDate: string
  ): number {
    const datePrefix = paymentDate.slice(0, 10);
    const conn = getDb(tx);
    const rows = conn
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.firmId, firmId),
          eq(payments.partyType, 'CUSTOMER'),
          eq(payments.partyId, customerId),
          eq(payments.mode, 'CASH'),
          eq(payments.status, 'PAID'),
          sql`substr(COALESCE(${payments.paymentDate}, ${payments.createdAt}), 1, 10) = ${datePrefix}`
        )
      )
      .all() as Payment[];

    let total = 0;
    for (const p of rows) {
      if (p.type === 'MONEY_IN' && p.receiptNumber !== null) {
        if (!this.findReversalOf(tx, firmId, p.id)) {
          total += p.amountPaise;
        }
      }
    }
    return total;
  },

  /**
   * STEP 11E Cash Limit (b) + FIX-P3-CASHGSTIN-DOC-2:
   * Sums net CUSTOMER CASH receipts across a booking together with all sale invoices
   * that fulfil that booking, excluding reversed receipts.
   */
  sumBookingAndFulfillingInvoicesCash(
    tx: any,
    firmId: string,
    bookingId: string,
    fulfillingInvoiceIds: string[]
  ): number {
    const conn = getDb(tx);
    const seen = new Map<string, Payment>();

    const bookingRows = conn
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.firmId, firmId),
          eq(payments.partyType, 'CUSTOMER'),
          eq(payments.mode, 'CASH'),
          eq(payments.status, 'PAID'),
          eq(payments.linkedBookingId, bookingId)
        )
      )
      .all() as Payment[];

    for (const r of bookingRows) seen.set(r.id, r);

    if (fulfillingInvoiceIds.length > 0) {
      const invRows = conn
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.firmId, firmId),
            eq(payments.partyType, 'CUSTOMER'),
            eq(payments.mode, 'CASH'),
            eq(payments.status, 'PAID'),
            inArray(payments.linkedInvoiceId, fulfillingInvoiceIds)
          )
        )
        .all() as Payment[];

      for (const r of invRows) seen.set(r.id, r);
    }

    let total = 0;
    for (const p of seen.values()) {
      if (p.type === 'MONEY_IN' && p.receiptNumber !== null) {
        if (!this.findReversalOf(tx, firmId, p.id)) {
          total += p.amountPaise;
        }
      }
    }
    return total;
  },

  /**
   * Filterable listing of payments within a firm.
   */
  list(
    tx: any,
    firmId: string,
    options?: {
      partyId?: string;
      partyType?: PaymentPartyType;
      mode?: string;
      linkedBookingId?: string;
      limit?: number;
      offset?: number;
    }
  ): Payment[] {
    const conn = getDb(tx);
    const conditions = [eq(payments.firmId, firmId)];

    if (options?.partyId) conditions.push(eq(payments.partyId, options.partyId));
    if (options?.partyType) conditions.push(eq(payments.partyType, options.partyType));
    if (options?.mode) conditions.push(eq(payments.mode, options.mode as any));
    if (options?.linkedBookingId) {
      conditions.push(eq(payments.linkedBookingId, options.linkedBookingId));
    }

    let query = conn
      .select()
      .from(payments)
      .where(and(...conditions))
      .orderBy(desc(payments.createdAt));

    if (options?.limit) query = query.limit(options.limit);
    if (options?.offset) query = query.offset(options.offset);

    return query.all() as Payment[];
  },
};
