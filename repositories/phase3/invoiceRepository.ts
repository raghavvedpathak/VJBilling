// repositories/phase3/invoiceRepository.ts — Phase 3 Sale Invoice Data Access Layer (v5.80)
// STEP 6 / STEP 7 / STEP 9: DRAFT -> POSTED -> VOID.
// Strictly SYNCHRONOUS (FIX-P3-SYNCTX-1). Whole-value single taxGroupId, snapshotJson,
// oldMetalLinesJson, invoiceType, per-line metalRatePaisePerGram & booking columns.

import { eq, and, desc, sql } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import db, { db as dbNamed } from '@/db/client';
import { saleInvoices, saleInvoiceItems } from '@/db/schema/phase3_money_truth';
import { ERR } from '@/constants/errorCodes';
import {
  SaleInvoice,
  NewSaleInvoice,
  SaleInvoiceItem,
  NewSaleInvoiceItem,
  SaleInvoiceWithItems,
  SaleInvoiceStatus,
  InvoiceType,
} from '@/types/phase3/phase3.types';
import { now } from '@/utils/now';

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

export interface MarkInvoicePostedPayload {
  invoiceNumber: string;
  fyId?: string;
  postedAt?: string;
  metalRatePaisePerGram?: number;
  silverRatePaisePerGram?: number | null;
  makingChargesPaise?: number;
  makingRatePerGramPaise?: number;
  taxableValuePaise: number;
  taxGroupId: string | null;
  cgstPaise: number;
  sgstPaise: number;
  stoneAmtPaise: number;
  oldMetalDeductionPaise: number;
  discountPaise: number;
  roundOffPaise: number;
  netPayablePaise: number;
  oldMetalLinesJson?: string | null;
  snapshotJson: string;
  invoiceType: InvoiceType;
}

export const invoiceRepository = {
  /**
   * Checks if a SALE invoice number already exists for this firm.
   */
  existsByNumber(tx: any, firmId: string, invoiceNumber: string): boolean {
    if (!firmId || !invoiceNumber) return false;
    const conn = getDb(tx);
    return Boolean(
      conn
        .select({ id: saleInvoices.id })
        .from(saleInvoices)
        .where(
          and(eq(saleInvoices.firmId, firmId), eq(saleInvoices.invoiceNumber, invoiceNumber))
        )
        .get()
    );
  },

  /**
   * Creates a new DRAFT sale invoice.
   */
  createDraft(
    invoiceData: Omit<NewSaleInvoice, 'id' | 'status' | 'createdAt'>,
    customTx?: any
  ): SaleInvoice {
    const conn = getDb(customTx);
    const id = Crypto.randomUUID();
    const timestamp = now();

    const record: NewSaleInvoice = {
      id,
      firmId: invoiceData.firmId,
      fyId: invoiceData.fyId,
      customerId: invoiceData.customerId ?? null,
      invoiceNumber: null,
      invoiceDate: invoiceData.invoiceDate,
      status: 'DRAFT',
      metalRatePaisePerGram: invoiceData.metalRatePaisePerGram,
      silverRatePaisePerGram: invoiceData.silverRatePaisePerGram ?? null,
      isManualRate: invoiceData.isManualRate ?? 0,
      makingChargesMode: invoiceData.makingChargesMode ?? 'FLAT',
      makingChargesPaise: invoiceData.makingChargesPaise ?? 0,
      makingRatePerGramPaise: invoiceData.makingRatePerGramPaise ?? 0,
      taxableValuePaise: 0,
      taxGroupId: invoiceData.taxGroupId ?? null,
      cgstPaise: 0,
      sgstPaise: 0,
      stoneAmtPaise: 0,
      oldMetalDeductionPaise: invoiceData.oldMetalDeductionPaise ?? 0,
      discountPaise: invoiceData.discountPaise ?? 0,
      roundOffPaise: 0,
      netPayablePaise: 0,
      oldMetalLinesJson: invoiceData.oldMetalLinesJson ?? null,
      snapshotJson: null,
      invoiceType: null,
      notes: invoiceData.notes ?? null,
      createdAt: timestamp,
      postedAt: null,
    };

    conn.insert(saleInvoices).values(record).run();
    return this.getById(id, invoiceData.firmId, conn)!;
  },

  /**
   * Adds a line item to a DRAFT invoice.
   */
  addItem(itemData: Omit<NewSaleInvoiceItem, 'id'>, customTx?: any): SaleInvoiceItem {
    const conn = getDb(customTx);
    const id = Crypto.randomUUID();

    const record: NewSaleInvoiceItem = {
      id,
      invoiceId: itemData.invoiceId,
      stockLotId: itemData.stockLotId,
      sku: itemData.sku ?? null,
      itemName: itemData.itemName,
      metal: itemData.metal,
      purityPct: itemData.purityPct,
      grossWeightMg: itemData.grossWeightMg ?? null,
      stoneWeightMg: itemData.stoneWeightMg ?? 0,
      netWeightMg: itemData.netWeightMg ?? null,
      fineWeightMg: itemData.fineWeightMg ?? null,
      hsnCode: itemData.hsnCode ?? null,
      huid: itemData.huid ?? null,
      stoneAmountPaise: itemData.stoneAmountPaise ?? 0,
      metalValuePaise: itemData.metalValuePaise ?? 0,
      makingChargesPaise: itemData.makingChargesPaise ?? 0,
      lineDiscountPaise: itemData.lineDiscountPaise ?? 0,
      lineGstPaise: itemData.lineGstPaise ?? 0,
      lineTotalPaise: itemData.lineTotalPaise ?? 0,
      taxGroupId: itemData.taxGroupId ?? null,
      metalRatePaisePerGram: itemData.metalRatePaisePerGram ?? null,
      bookingId: itemData.bookingId ?? null,
      bookedFineMg: itemData.bookedFineMg ?? 0,
      bookedMetalValuePaise: itemData.bookedMetalValuePaise ?? 0,
      lineType: itemData.lineType ?? 'SERIALIZED_ITEM',
      qtySold: itemData.qtySold ?? null,
      weightSoldMg: itemData.weightSoldMg ?? null,
    };

    conn.insert(saleInvoiceItems).values(record).run();
    return this.getItemById(id, conn)!;
  },

  /**
   * Removes a single line item from a DRAFT invoice.
   */
  removeItem(itemId: string, customTx?: any): void {
    const conn = getDb(customTx);
    conn.delete(saleInvoiceItems).where(eq(saleInvoiceItems.id, itemId)).run();
  },

  /**
   * Gets a sale invoice by ID (optionally scoped by firmId).
   * Supports (invoiceId, firmId?, customTx?) and (invoiceId, customTx).
   */
  getById(invoiceId: string, firmIdOrTx?: string | any, customTx?: any): SaleInvoice | null {
    if (!invoiceId) return null;
    const hasFirmId = typeof firmIdOrTx === 'string';
    const firmId = hasFirmId ? firmIdOrTx : undefined;
    const conn = getDb(hasFirmId ? customTx : (firmIdOrTx ?? customTx));

    const conditions = [eq(saleInvoices.id, invoiceId)];
    if (firmId) conditions.push(eq(saleInvoices.firmId, firmId));

    const row = conn
      .select()
      .from(saleInvoices)
      .where(and(...conditions))
      .get();
    return (row as SaleInvoice) || null;
  },

  /**
   * Gets an invoice line item by ID.
   */
  getItemById(itemId: string, customTx?: any): SaleInvoiceItem | null {
    if (!itemId) return null;
    const conn = getDb(customTx);
    const row = conn
      .select()
      .from(saleInvoiceItems)
      .where(eq(saleInvoiceItems.id, itemId))
      .get();
    return (row as SaleInvoiceItem) || null;
  },

  /**
   * Gets a line item verified to belong to a specific invoice (FIX-DRAFT-ENGINE-1).
   */
  getItemByIdAndInvoice(
    invoiceId: string,
    lineId: string,
    customTx?: any
  ): SaleInvoiceItem | null {
    if (!invoiceId || !lineId) return null;
    const conn = getDb(customTx);
    const row = conn
      .select()
      .from(saleInvoiceItems)
      .where(
        and(eq(saleInvoiceItems.invoiceId, invoiceId), eq(saleInvoiceItems.id, lineId))
      )
      .get();
    return (row as SaleInvoiceItem) || null;
  },

  /**
   * Checks if a serialized stockLotId is already present on this draft (ITEM_ALREADY_ON_DRAFT).
   */
  findDuplicateSerializedLine(
    invoiceId: string,
    stockLotId: string,
    customTx?: any
  ): SaleInvoiceItem | null {
    const conn = getDb(customTx);
    const row = conn
      .select()
      .from(saleInvoiceItems)
      .where(
        and(
          eq(saleInvoiceItems.invoiceId, invoiceId),
          eq(saleInvoiceItems.stockLotId, stockLotId),
          eq(saleInvoiceItems.lineType, 'SERIALIZED_ITEM')
        )
      )
      .get();
    return (row as SaleInvoiceItem) || null;
  },

  /**
   * Counts line items belonging to an invoice (FIX-P3-DISCARD-1).
   */
  countByInvoiceId(invoiceId: string, customTx?: any): number {
    const conn = getDb(customTx);
    const res = conn
      .select({ c: sql<number>`count(*)` })
      .from(saleInvoiceItems)
      .where(eq(saleInvoiceItems.invoiceId, invoiceId))
      .get();
    return Number(res?.c ?? 0);
  },

  /**
   * Gets all line items belonging to an invoice.
   */
  getItemsByInvoiceId(invoiceId: string, customTx?: any): SaleInvoiceItem[] {
    const conn = getDb(customTx);
    return conn
      .select()
      .from(saleInvoiceItems)
      .where(eq(saleInvoiceItems.invoiceId, invoiceId))
      .all() as SaleInvoiceItem[];
  },

  /**
   * Gets full invoice with all line items attached.
   */
  getWithItems(
    invoiceId: string,
    firmIdOrTx?: string | any,
    customTx?: any
  ): SaleInvoiceWithItems | null {
    const hasFirmId = typeof firmIdOrTx === 'string';
    const tx = hasFirmId ? customTx : (firmIdOrTx ?? customTx);
    const invoice = this.getById(invoiceId, firmIdOrTx, customTx);
    if (!invoice) return null;
    const items = this.getItemsByInvoiceId(invoiceId, tx);
    return { ...invoice, items };
  },

  /**
   * Updates editable fields on a DRAFT invoice. Throws INVOICE_NOT_DRAFT otherwise.
   */
  updateDraft(
    invoiceId: string,
    updates: Partial<Omit<NewSaleInvoice, 'id' | 'firmId' | 'status' | 'createdAt'>>,
    customTx?: any
  ): SaleInvoice {
    const conn = getDb(customTx);
    const current = this.getById(invoiceId, conn);
    if (!current) throw new Error(ERR.INVOICE_NOT_FOUND);
    if (current.status !== 'DRAFT') throw new Error(ERR.INVOICE_NOT_DRAFT);

    conn.update(saleInvoices).set(updates).where(eq(saleInvoices.id, invoiceId)).run();
    return this.getById(invoiceId, conn)!;
  },

  /**
   * Updates fields on a line item (draft stoneAmountPaise, bookingId/bookedFineMg, or POST snapshot).
   */
  updateItemSnapshot(
    itemId: string,
    snapshot: Partial<NewSaleInvoiceItem>,
    customTx?: any
  ): void {
    const conn = getDb(customTx);
    conn.update(saleInvoiceItems).set(snapshot).where(eq(saleInvoiceItems.id, itemId)).run();
  },

  /**
   * Deletes all line items for a draft invoice (FIX-P3-DISCARD-1 Step 6).
   */
  deleteItemsByInvoiceId(invoiceId: string, customTx?: any): void {
    const conn = getDb(customTx);
    conn.delete(saleInvoiceItems).where(eq(saleInvoiceItems.invoiceId, invoiceId)).run();
  },

  /**
   * Hard-deletes a DRAFT invoice header by (invoiceId, firmId) (FIX-P3-DISCARD-1 Step 6).
   */
  hardDelete(invoiceId: string, firmId: string, customTx?: any): void {
    const conn = getDb(customTx);
    conn
      .delete(saleInvoices)
      .where(and(eq(saleInvoices.id, invoiceId), eq(saleInvoices.firmId, firmId)))
      .run();
  },

  /**
   * Deletes a DRAFT invoice and its items. Throws INVOICE_NOT_DRAFT if not DRAFT.
   */
  deleteDraft(invoiceId: string, firmId?: string, customTx?: any): void {
    const hasFirm = typeof firmId === 'string';
    const conn = getDb(hasFirm ? customTx : firmId);
    const current = this.getById(invoiceId, hasFirm ? firmId : undefined, conn);
    if (!current) throw new Error(ERR.INVOICE_NOT_FOUND);
    if (current.status !== 'DRAFT') throw new Error(ERR.INVOICE_NOT_DRAFT);

    this.deleteItemsByInvoiceId(invoiceId, conn);
    this.hardDelete(invoiceId, current.firmId, conn);
  },

  /**
   * Transitions invoice from DRAFT -> POSTED with all immutable v5.80 snapshot columns.
   */
  markPosted(
    invoiceId: string,
    payload: MarkInvoicePostedPayload,
    customTx?: any
  ): SaleInvoice {
    const conn = getDb(customTx);
    const current = this.getById(invoiceId, conn);
    if (!current) throw new Error(ERR.INVOICE_NOT_FOUND);
    if (current.status !== 'DRAFT') throw new Error(ERR.INVOICE_NOT_DRAFT);

    conn
      .update(saleInvoices)
      .set({
        ...payload,
        status: 'POSTED',
        postedAt: payload.postedAt || now(),
      })
      .where(eq(saleInvoices.id, invoiceId))
      .run();

    return this.getById(invoiceId, conn)!;
  },

  /**
   * Transitions invoice from POSTED -> VOID (called ONLY by closing Credit Note, FIX-PARTIALCN-STATUS-1).
   */
  markVoid(invoiceId: string, customTx?: any): SaleInvoice {
    const conn = getDb(customTx);
    const current = this.getById(invoiceId, conn);
    if (!current) throw new Error(ERR.INVOICE_NOT_FOUND);
    if (current.status !== 'POSTED') throw new Error(ERR.INVOICE_NOT_POSTED);

    conn
      .update(saleInvoices)
      .set({ status: 'VOID' })
      .where(eq(saleInvoices.id, invoiceId))
      .run();

    return this.getById(invoiceId, conn)!;
  },

  /**
   * Lists sale invoices for a firm with optional status filter.
   */
  listByFirm(
    firmId: string,
    status?: SaleInvoiceStatus,
    customTx?: any
  ): SaleInvoice[] {
    const conn = getDb(customTx);
    const condition = status
      ? and(eq(saleInvoices.firmId, firmId), eq(saleInvoices.status, status))
      : eq(saleInvoices.firmId, firmId);

    return conn
      .select()
      .from(saleInvoices)
      .where(condition)
      .orderBy(desc(saleInvoices.createdAt))
      .all() as SaleInvoice[];
  },
};

// Thin synchronous facades matching spec pseudocode names (saleInvoiceRepo / saleInvoiceItemRepo)
export const saleInvoiceRepo = {
  insert(tx: any, data: NewSaleInvoice): SaleInvoice {
    return invoiceRepository.createDraft(data, tx);
  },

  getById(tx: any, invoiceId: string, firmId?: string): SaleInvoice | null {
    return invoiceRepository.getById(invoiceId, firmId, tx);
  },

  update(tx: any, invoiceId: string, updates: Partial<SaleInvoice>): void {
    const conn = getDb(tx);
    conn.update(saleInvoices).set(updates).where(eq(saleInvoices.id, invoiceId)).run();
  },

  hardDelete(tx: any, invoiceId: string, firmId: string): void {
    invoiceRepository.hardDelete(invoiceId, firmId, tx);
  },
};

export const saleInvoiceItemRepo = {
  insert(tx: any, data: Omit<NewSaleInvoiceItem, 'id'>): SaleInvoiceItem {
    return invoiceRepository.addItem(data, tx);
  },

  getByInvoiceId(tx: any, invoiceId: string): SaleInvoiceItem[] {
    return invoiceRepository.getItemsByInvoiceId(invoiceId, tx);
  },

  countByInvoiceId(tx: any, invoiceId: string): number {
    return invoiceRepository.countByInvoiceId(invoiceId, tx);
  },

  deleteByInvoiceId(tx: any, invoiceId: string): void {
    invoiceRepository.deleteItemsByInvoiceId(invoiceId, tx);
  },
};
