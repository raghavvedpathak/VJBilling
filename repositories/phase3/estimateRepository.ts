// repositories/phase3/estimateRepository.ts — Phase 3 Estimate Data Access Layer (v5.80)
// STEP 7B: DRAFT -> SAVED -> CONVERTED -> EXPIRED.
// Strictly SYNCHRONOUS (FIX-P3-SYNCTX-1). Supports FIX-ESTIMATE-COLUMNS-1,
// FIX-P3-ESTIMATE-SVC-1, and FIX-P3-DISCARD-1 (reopenByConvertedInvoiceId).

import { eq, and, desc } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import db, { db as dbNamed } from '@/db/client';
import { estimateInvoices, estimateItems } from '@/db/schema/phase3_money_truth';
import type {
  EstimateInvoice,
  NewEstimateInvoice,
  EstimateItem,
  NewEstimateItem,
  EstimateWithItems,
  EstimateStatus,
} from '@/types/phase3/phase3.types';
import { now } from '@/utils/now';
import { ERR } from '@/constants/errorCodes';

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

export const estimateRepository = {
  /**
   * Creates a new DRAFT estimate with all v5.80 columns.
   */
  createDraft(
    data: Omit<NewEstimateInvoice, 'id' | 'status' | 'estimateNumber' | 'createdAt' | 'updatedAt'>,
    customTx?: any
  ): EstimateInvoice {
    const conn = getDb(customTx);
    const id = Crypto.randomUUID();
    const timestamp = now();

    const record: NewEstimateInvoice = {
      id,
      firmId: data.firmId,
      fyId: data.fyId,
      customerId: data.customerId ?? null,
      estimateNumber: null,
      estimateDate: data.estimateDate,
      status: 'DRAFT',
      metalRatePaisePerGram: data.metalRatePaisePerGram,
      silverRatePaisePerGram: data.silverRatePaisePerGram ?? null,
      isManualRate: data.isManualRate ?? 0,
      makingChargesMode: data.makingChargesMode ?? 'FLAT',
      makingChargesPaise: data.makingChargesPaise ?? 0,
      makingRatePerGramPaise: data.makingRatePerGramPaise ?? 0,
      discountPaise: data.discountPaise ?? 0,
      taxGroupId: data.taxGroupId ?? null,
      netPayablePaise: data.netPayablePaise ?? 0,
      notes: data.notes ?? null,
      convertedInvoiceId: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    conn.insert(estimateInvoices).values(record).run();
    return this.getById(id, data.firmId, conn)!;
  },

  /**
   * Adds a line item (SERIALIZED_ITEM or LOOSE_LOT) to an estimate.
   */
  addItem(itemData: Omit<NewEstimateItem, 'id'>, customTx?: any): EstimateItem {
    const conn = getDb(customTx);
    const id = Crypto.randomUUID();

    const record: NewEstimateItem = {
      id,
      estimateId: itemData.estimateId,
      stockLotId: itemData.stockLotId,
      sku: itemData.sku ?? null,
      itemName: itemData.itemName,
      metal: itemData.metal,
      purityPct: itemData.purityPct,
      grossWeightMg: itemData.grossWeightMg ?? null,
      netWeightMg: itemData.netWeightMg ?? null,
      fineWeightMg: itemData.fineWeightMg ?? null,
      hsnCode: itemData.hsnCode ?? null,
      stoneAmountPaise: itemData.stoneAmountPaise ?? 0,
      lineType: itemData.lineType ?? 'SERIALIZED_ITEM',
      qtySold: itemData.qtySold ?? null,
      weightSoldMg: itemData.weightSoldMg ?? null,
      metalValuePaise: itemData.metalValuePaise ?? 0,
      makingChargesPaise: itemData.makingChargesPaise ?? 0,
      lineTotalPaise: itemData.lineTotalPaise ?? 0,
    };

    conn.insert(estimateItems).values(record).run();
    return this.getItemById(id, conn)!;
  },

  /**
   * Updates fields on an estimate line item (e.g. stoneAmountPaise, computed totals).
   */
  updateItem(
    estimateId: string,
    itemId: string,
    updates: Partial<Omit<NewEstimateItem, 'id' | 'estimateId'>>,
    customTx?: any
  ): EstimateItem | null {
    const conn = getDb(customTx);
    conn
      .update(estimateItems)
      .set(updates)
      .where(and(eq(estimateItems.estimateId, estimateId), eq(estimateItems.id, itemId)))
      .run();
    return this.getItemById(itemId, conn);
  },

  /**
   * Removes a line item from an estimate.
   */
  removeItem(itemId: string, customTx?: any): void {
    const conn = getDb(customTx);
    conn.delete(estimateItems).where(eq(estimateItems.id, itemId)).run();
  },

  /**
   * Gets an estimate by ID, optionally scoped to firmId.
   */
  getById(estimateId: string, firmId?: string, customTx?: any): EstimateInvoice | null {
    if (!estimateId) return null;
    const conn = getDb(customTx);
    const conditions = [eq(estimateInvoices.id, estimateId)];
    if (firmId) conditions.push(eq(estimateInvoices.firmId, firmId));

    const row = conn
      .select()
      .from(estimateInvoices)
      .where(and(...conditions))
      .get();
    return (row as EstimateInvoice) || null;
  },

  /**
   * Gets an estimate line item by ID.
   */
  getItemById(itemId: string, customTx?: any): EstimateItem | null {
    if (!itemId) return null;
    const conn = getDb(customTx);
    const row = conn
      .select()
      .from(estimateItems)
      .where(eq(estimateItems.id, itemId))
      .get();
    return (row as EstimateItem) || null;
  },

  /**
   * Gets all line items for an estimate.
   */
  getItemsByEstimateId(estimateId: string, customTx?: any): EstimateItem[] {
    const conn = getDb(customTx);
    return conn
      .select()
      .from(estimateItems)
      .where(eq(estimateItems.estimateId, estimateId))
      .all() as EstimateItem[];
  },

  /**
   * Gets an estimate with all attached line items.
   */
  getWithItems(estimateId: string, firmId?: string, customTx?: any): EstimateWithItems | null {
    const estimate = this.getById(estimateId, firmId, customTx);
    if (!estimate) return null;
    const items = this.getItemsByEstimateId(estimateId, customTx);
    return { ...estimate, items };
  },

  /**
   * Updates editable fields on a DRAFT estimate. Throws ESTIMATE_NOT_DRAFT otherwise.
   */
  updateDraft(
    estimateId: string,
    updates: Partial<Omit<NewEstimateInvoice, 'id' | 'firmId' | 'status' | 'createdAt'>>,
    customTx?: any
  ): EstimateInvoice {
    const conn = getDb(customTx);
    const current = this.getById(estimateId, undefined, conn);
    if (!current) throw new Error(ERR.ESTIMATE_NOT_FOUND);
    if (current.status !== 'DRAFT') throw new Error(ERR.ESTIMATE_NOT_DRAFT);

    conn
      .update(estimateInvoices)
      .set({ ...updates, updatedAt: now() })
      .where(eq(estimateInvoices.id, estimateId))
      .run();

    return this.getById(estimateId, undefined, conn)!;
  },

  /**
   * Transitions estimate DRAFT -> SAVED with assigned estimateNumber and estimated netPayablePaise.
   */
  saveEstimate(
    estimateId: string,
    estimateNumber: string,
    netPayablePaise?: number,
    customTx?: any
  ): EstimateInvoice {
    const conn = getDb(customTx);
    const current = this.getById(estimateId, undefined, conn);
    if (!current) throw new Error(ERR.ESTIMATE_NOT_FOUND);
    if (current.status !== 'DRAFT') throw new Error(ERR.ESTIMATE_NOT_DRAFT);

    conn
      .update(estimateInvoices)
      .set({
        status: 'SAVED',
        estimateNumber,
        ...(netPayablePaise !== undefined ? { netPayablePaise } : {}),
        updatedAt: now(),
      })
      .where(eq(estimateInvoices.id, estimateId))
      .run();

    return this.getById(estimateId, undefined, conn)!;
  },

  /**
   * Transitions estimate SAVED -> CONVERTED and links convertedInvoiceId.
   */
  markConverted(
    estimateId: string,
    firmId: string,
    convertedInvoiceId: string,
    customTx?: any
  ): EstimateInvoice {
    const conn = getDb(customTx);
    const current = this.getById(estimateId, firmId, conn);
    if (!current) throw new Error(ERR.ESTIMATE_NOT_FOUND);

    conn
      .update(estimateInvoices)
      .set({
        status: 'CONVERTED',
        convertedInvoiceId,
        updatedAt: now(),
      })
      .where(and(eq(estimateInvoices.id, estimateId), eq(estimateInvoices.firmId, firmId)))
      .run();

    return this.getById(estimateId, firmId, conn)!;
  },

  /**
   * FIX-P3-DISCARD-1 (v5.68 ADDENDUM 1):
   * Reopens a CONVERTED estimate back to SAVED with convertedInvoiceId = NULL when its
   * converted draft invoice is discarded. Returns true if an estimate was reopened.
   */
  reopenByConvertedInvoiceId(tx: any, invoiceId: string, firmId: string): boolean {
    const conn = getDb(tx);
    const linked = conn
      .select({ id: estimateInvoices.id })
      .from(estimateInvoices)
      .where(
        and(
          eq(estimateInvoices.firmId, firmId),
          eq(estimateInvoices.convertedInvoiceId, invoiceId)
        )
      )
      .get();

    if (!linked) return false;

    conn
      .update(estimateInvoices)
      .set({
        status: 'SAVED',
        convertedInvoiceId: null,
        updatedAt: now(),
      })
      .where(
        and(eq(estimateInvoices.id, linked.id), eq(estimateInvoices.firmId, firmId))
      )
      .run();

    return true;
  },

  /**
   * Transitions estimate to EXPIRED.
   */
  markExpired(estimateId: string, customTx?: any): EstimateInvoice {
    const conn = getDb(customTx);
    const current = this.getById(estimateId, undefined, conn);
    if (!current) throw new Error(ERR.ESTIMATE_NOT_FOUND);

    conn
      .update(estimateInvoices)
      .set({ status: 'EXPIRED', updatedAt: now() })
      .where(eq(estimateInvoices.id, estimateId))
      .run();

    return this.getById(estimateId, undefined, conn)!;
  },

  /**
   * Deletes a DRAFT estimate and its items.
   */
  deleteDraft(estimateId: string, customTx?: any): void {
    const conn = getDb(customTx);
    const current = this.getById(estimateId, undefined, conn);
    if (!current) throw new Error(ERR.ESTIMATE_NOT_FOUND);
    if (current.status !== 'DRAFT') throw new Error(ERR.ESTIMATE_NOT_DRAFT);

    conn.delete(estimateItems).where(eq(estimateItems.estimateId, estimateId)).run();
    conn.delete(estimateInvoices).where(eq(estimateInvoices.id, estimateId)).run();
  },

  /**
   * Lists estimates for a firm, optionally filtered by status.
   */
  listByFirm(
    firmId: string,
    status?: EstimateStatus,
    customTx?: any
  ): EstimateInvoice[] {
    const conn = getDb(customTx);
    const condition = status
      ? and(eq(estimateInvoices.firmId, firmId), eq(estimateInvoices.status, status))
      : eq(estimateInvoices.firmId, firmId);

    return conn
      .select()
      .from(estimateInvoices)
      .where(condition)
      .orderBy(desc(estimateInvoices.createdAt))
      .all() as EstimateInvoice[];
  },
};
