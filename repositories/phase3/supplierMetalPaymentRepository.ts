// repositories/phase3/supplierMetalPaymentRepository.ts — Phase 3 Supplier Metal Payment Repository (v5.80)
// STEP 11A / 11C / 11E: Strictly APPEND-ONLY & SYNCHRONOUS.
// Supports legacy sourceLotId (v5.65), reversals (v5.66), fromFineStock + fineStockMovementId + metal (v5.69),
// and linkedBookingId + reference (v5.70). NO update or delete methods exist.

import { eq, and, desc, asc } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import db, { db as dbNamed } from '@/db/client';
import { supplierMetalPayments } from '@/db/schema/phase3_money_truth';
import {
  SupplierMetalPayment,
  NewSupplierMetalPayment,
} from '@/types/phase3/phase3.types';
import { now } from '@/utils/now';

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

export const supplierMetalPaymentRepository = {
  /**
   * Inserts a new supplier_metal_payments row inside safeTransaction() (APPEND-ONLY).
   */
  insert(tx: any, data: NewSupplierMetalPayment): SupplierMetalPayment {
    const conn = getDb(tx);
    const record: SupplierMetalPayment = {
      id: data.id ?? Crypto.randomUUID(),
      firmId: data.firmId,
      fyId: data.fyId,
      supplierId: data.supplierId,
      paymentDate: data.paymentDate,
      metalWeightMg: Math.round(data.metalWeightMg ?? 0),
      metalPurityPct: data.metalPurityPct ?? 0,
      metalFineWeightMg: Math.round(data.metalFineWeightMg ?? 0),
      metalRatePaisePerGram: Math.round(data.metalRatePaisePerGram ?? 0),
      metalValuePaise: Math.round(data.metalValuePaise ?? 0),
      moneyAmountPaise: Math.round(data.moneyAmountPaise ?? 0),
      moneyMode: data.moneyMode ?? null,
      bankAccountId: data.bankAccountId ?? null,
      totalValuePaise: Math.round(data.totalValuePaise),
      linkedPurchaseInvoiceId: data.linkedPurchaseInvoiceId ?? null,
      sourceLotId: data.sourceLotId ?? null,
      fromFineStock: data.fromFineStock ?? 0,
      fineStockMovementId: data.fineStockMovementId ?? null,
      metal: data.metal ?? null,
      linkedBookingId: data.linkedBookingId ?? null,
      reference: data.reference ?? null,
      reversesPaymentId: data.reversesPaymentId ?? null,
      notes: data.notes ?? null,
      createdAt: data.createdAt ?? now(),
    };

    conn.insert(supplierMetalPayments).values(record).run();
    return record;
  },

  /**
   * Firm-scoped lookup by (firmId, id).
   */
  findById(tx: any, firmId: string, id: string): SupplierMetalPayment | null {
    if (!firmId || !id) return null;
    const conn = getDb(tx);
    const row = conn
      .select()
      .from(supplierMetalPayments)
      .where(
        and(
          eq(supplierMetalPayments.firmId, firmId),
          eq(supplierMetalPayments.id, id)
        )
      )
      .get();
    return (row as SupplierMetalPayment) || null;
  },

  /**
   * Finds a supplier metal payment by UUID (with optional firmId filter).
   */
  getById(tx: any, id: string, firmId?: string): SupplierMetalPayment | null {
    if (!id) return null;
    if (firmId) return this.findById(tx, firmId, id);
    const conn = getDb(tx);
    const row = conn
      .select()
      .from(supplierMetalPayments)
      .where(eq(supplierMetalPayments.id, id))
      .get();
    return (row as SupplierMetalPayment) || null;
  },

  /**
   * STEP 11C (FIX-SUPPAY-REVERSAL-1):
   * Returns the reversal row pointing at paymentId, or null if not yet reversed.
   */
  findReversalOf(tx: any, firmId: string, paymentId: string): SupplierMetalPayment | null {
    if (!firmId || !paymentId) return null;
    const conn = getDb(tx);
    const row = conn
      .select()
      .from(supplierMetalPayments)
      .where(
        and(
          eq(supplierMetalPayments.firmId, firmId),
          eq(supplierMetalPayments.reversesPaymentId, paymentId)
        )
      )
      .get();
    return (row as SupplierMetalPayment) || null;
  },

  /**
   * Retrieves payments for a supplier ordered newest first (idx_smp_firm_supplier).
   */
  getBySupplier(tx: any, firmId: string, supplierId: string): SupplierMetalPayment[] {
    const conn = getDb(tx);
    return conn
      .select()
      .from(supplierMetalPayments)
      .where(
        and(
          eq(supplierMetalPayments.firmId, firmId),
          eq(supplierMetalPayments.supplierId, supplierId)
        )
      )
      .orderBy(desc(supplierMetalPayments.createdAt))
      .all() as SupplierMetalPayment[];
  },

  /**
   * Retrieves all payments linked to a purchase invoice (idx_smp_invoice, T30(f)).
   */
  getByLinkedInvoice(
    tx: any,
    firmId: string,
    linkedPurchaseInvoiceId: string
  ): SupplierMetalPayment[] {
    const conn = getDb(tx);
    return conn
      .select()
      .from(supplierMetalPayments)
      .where(
        and(
          eq(supplierMetalPayments.firmId, firmId),
          eq(supplierMetalPayments.linkedPurchaseInvoiceId, linkedPurchaseInvoiceId)
        )
      )
      .orderBy(asc(supplierMetalPayments.createdAt))
      .all() as SupplierMetalPayment[];
  },

  /**
   * STEP 11E: Retrieves all supplier metal payments linked to a booking.
   */
  getByBookingId(tx: any, firmId: string, bookingId: string): SupplierMetalPayment[] {
    if (!firmId || !bookingId) return [];
    const conn = getDb(tx);
    return conn
      .select()
      .from(supplierMetalPayments)
      .where(
        and(
          eq(supplierMetalPayments.firmId, firmId),
          eq(supplierMetalPayments.linkedBookingId, bookingId)
        )
      )
      .orderBy(asc(supplierMetalPayments.createdAt))
      .all() as SupplierMetalPayment[];
  },

  /**
   * STEP 11C Netting Rule:
   * Sums net totalValuePaise paid against a purchase invoice (originals minus reversals).
   */
  getNetPaidForPurchaseInvoice(
    tx: any,
    firmId: string,
    linkedPurchaseInvoiceId: string
  ): number {
    const rows = this.getByLinkedInvoice(tx, firmId, linkedPurchaseInvoiceId);
    let net = 0;
    for (const row of rows) {
      net += row.reversesPaymentId ? -row.totalValuePaise : row.totalValuePaise;
    }
    return net;
  },

  /**
   * STEP 11E Netting Rule:
   * Sums net totalValuePaise paid in metal/mixed mode against a supplier booking.
   */
  getNetBookingMetalPaid(tx: any, firmId: string, bookingId: string): number {
    const rows = this.getByBookingId(tx, firmId, bookingId);
    let net = 0;
    for (const row of rows) {
      net += row.reversesPaymentId ? -row.totalValuePaise : row.totalValuePaise;
    }
    return net;
  },

  /**
   * Filterable listing of supplier metal payments within a firm.
   */
  list(
    tx: any,
    firmId: string,
    options?: {
      supplierId?: string;
      linkedBookingId?: string;
      limit?: number;
      offset?: number;
    }
  ): SupplierMetalPayment[] {
    const conn = getDb(tx);
    const conditions = [eq(supplierMetalPayments.firmId, firmId)];

    if (options?.supplierId) {
      conditions.push(eq(supplierMetalPayments.supplierId, options.supplierId));
    }
    if (options?.linkedBookingId) {
      conditions.push(eq(supplierMetalPayments.linkedBookingId, options.linkedBookingId));
    }

    let query = conn
      .select()
      .from(supplierMetalPayments)
      .where(and(...conditions))
      .orderBy(desc(supplierMetalPayments.createdAt));

    if (options?.limit) query = query.limit(options.limit);
    if (options?.offset) query = query.offset(options.offset);

    return query.all() as SupplierMetalPayment[];
  },
};
