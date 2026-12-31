// repositories/phase3/purchaseInvoiceRepository.ts — Phase 3 Purchase Invoice Repository (v5.80)
// STEP 15 / STEP 36.5–36.7: Strictly SYNCHRONOUS & APPEND-ONLY (FIX-P3-SYNCTX-1).
// Supports taxGroupId (FIX-PURCHASE-GST-1), createdItemId (FEAT-PURCHASE-AUTOSTOCK-1),
// and bookingId / toFineStock / fineStockMovementId (FEAT-RATEBOOK-1 v5.70).

import { eq, and, desc } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import db, { db as dbNamed } from '@/db/client';
import { purchaseInvoices, purchaseInvoiceItems } from '@/db/schema/phase3_money_truth';
import {
  PurchaseInvoice,
  NewPurchaseInvoice,
  PurchaseInvoiceItem,
  NewPurchaseInvoiceItem,
} from '@/types/phase3/phase3.types';
import { now } from '@/utils/now';

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

export const purchaseInvoiceRepository = {
  /**
   * Inserts a new POSTED purchase invoice header inside safeTransaction().
   */
  insert(tx: any, data: NewPurchaseInvoice): PurchaseInvoice {
    const conn = getDb(tx);
    const timestamp = now();

    const record: PurchaseInvoice = {
      id: data.id ?? Crypto.randomUUID(),
      firmId: data.firmId,
      fyId: data.fyId,
      supplierId: data.supplierId,
      supplierInvoiceNumber: data.supplierInvoiceNumber ?? null,
      supplierInvoiceDate: data.supplierInvoiceDate,
      invoiceNumber: data.invoiceNumber,
      status: data.status ?? 'POSTED',
      taxableAmountPaise: Math.round(data.taxableAmountPaise),
      cgstPaise: Math.round(data.cgstPaise ?? 0),
      sgstPaise: Math.round(data.sgstPaise ?? 0),
      totalAmountPaise: Math.round(data.totalAmountPaise),
      taxGroupId: data.taxGroupId ?? null,
      notes: data.notes ?? null,
      createdAt: data.createdAt ?? timestamp,
      postedAt: data.postedAt ?? timestamp,
    };

    conn.insert(purchaseInvoices).values(record).run();
    return record;
  },

  /**
   * Inserts a purchase invoice line item inside safeTransaction() (APPEND-ONLY).
   */
  insertItem(tx: any, data: NewPurchaseInvoiceItem): PurchaseInvoiceItem {
    const conn = getDb(tx);
    const record: PurchaseInvoiceItem = {
      id: data.id ?? Crypto.randomUUID(),
      invoiceId: data.invoiceId,
      itemDescription: data.itemDescription,
      metalType: data.metalType ?? null,
      grossWeightMg: Math.round(data.grossWeightMg ?? 0),
      purityPct: Number(data.purityPct ?? 0),
      fineWeightMg: Math.round(data.fineWeightMg ?? 0),
      ratePerGramPaise: Math.round(data.ratePerGramPaise ?? 0),
      taxableAmountPaise: Math.round(data.taxableAmountPaise),
      cgstPaise: Math.round(data.cgstPaise ?? 0),
      sgstPaise: Math.round(data.sgstPaise ?? 0),
      lineTotalPaise: Math.round(data.lineTotalPaise),
      hsnCode: data.hsnCode ?? null,
      createdItemId: data.createdItemId ?? null,
      bookingId: data.bookingId ?? null,
      toFineStock: data.toFineStock ?? 0,
      fineStockMovementId: data.fineStockMovementId ?? null,
    };

    conn.insert(purchaseInvoiceItems).values(record).run();
    return record;
  },

  /**
   * STEP 36.6(k): Back-links createdItemId onto a purchase_invoice_items row within the same POST tx.
   */
  updateItemCreatedItemId(tx: any, itemId: string, createdItemId: string): void {
    const conn = getDb(tx);
    conn
      .update(purchaseInvoiceItems)
      .set({ createdItemId })
      .where(eq(purchaseInvoiceItems.id, itemId))
      .run();
  },

  /**
   * STEP 36.7(b): Back-links fineStockMovementId onto a purchase_invoice_items row within the same POST tx.
   */
  updateItemFineStockMovementId(tx: any, itemId: string, fineStockMovementId: string): void {
    const conn = getDb(tx);
    conn
      .update(purchaseInvoiceItems)
      .set({ fineStockMovementId })
      .where(eq(purchaseInvoiceItems.id, itemId))
      .run();
  },

  /**
   * Firm-scoped lookup by (firmId, id).
   */
  findById(tx: any, firmId: string, id: string): PurchaseInvoice | null {
    if (!firmId || !id) return null;
    const conn = getDb(tx);
    const row = conn
      .select()
      .from(purchaseInvoices)
      .where(and(eq(purchaseInvoices.firmId, firmId), eq(purchaseInvoices.id, id)))
      .get();
    return (row as PurchaseInvoice) || null;
  },

  /**
   * Finds a purchase invoice by UUID (optionally firm-scoped).
   */
  getById(id: string, firmIdOrTx?: string | any, customTx?: any): PurchaseInvoice | null {
    if (!id) return null;
    if (typeof firmIdOrTx === 'string') {
      return this.findById(customTx, firmIdOrTx, id);
    }
    const conn = getDb(firmIdOrTx);
    const row = conn
      .select()
      .from(purchaseInvoices)
      .where(eq(purchaseInvoices.id, id))
      .get();
    return (row as PurchaseInvoice) || null;
  },

  /**
   * Finds a purchase invoice by its formatted PUR number within a firm.
   */
  findByInvoiceNumber(
    firmId: string,
    invoiceNumber: string,
    customTx?: any
  ): PurchaseInvoice | null {
    if (!firmId || !invoiceNumber) return null;
    const conn = getDb(customTx);
    const row = conn
      .select()
      .from(purchaseInvoices)
      .where(
        and(
          eq(purchaseInvoices.firmId, firmId),
          eq(purchaseInvoices.invoiceNumber, invoiceNumber)
        )
      )
      .get();
    return (row as PurchaseInvoice) || null;
  },

  /**
   * Lists all purchase invoices for a firm ordered newest first.
   */
  listByFirm(firmId: string, customTx?: any): PurchaseInvoice[] {
    if (!firmId) return [];
    const conn = getDb(customTx);
    return conn
      .select()
      .from(purchaseInvoices)
      .where(eq(purchaseInvoices.firmId, firmId))
      .orderBy(desc(purchaseInvoices.createdAt))
      .all() as PurchaseInvoice[];
  },

  /**
   * Lists all purchase invoices for a supplier within a firm.
   */
  listBySupplier(firmId: string, supplierId: string, customTx?: any): PurchaseInvoice[] {
    if (!firmId || !supplierId) return [];
    const conn = getDb(customTx);
    return conn
      .select()
      .from(purchaseInvoices)
      .where(
        and(
          eq(purchaseInvoices.firmId, firmId),
          eq(purchaseInvoices.supplierId, supplierId)
        )
      )
      .orderBy(desc(purchaseInvoices.createdAt))
      .all() as PurchaseInvoice[];
  },

  /**
   * Fetches all line items for a specific purchase invoice.
   */
  getItemsByInvoiceId(invoiceId: string, customTx?: any): PurchaseInvoiceItem[] {
    if (!invoiceId) return [];
    const conn = getDb(customTx);
    return conn
      .select()
      .from(purchaseInvoiceItems)
      .where(eq(purchaseInvoiceItems.invoiceId, invoiceId))
      .all() as PurchaseInvoiceItem[];
  },
};
