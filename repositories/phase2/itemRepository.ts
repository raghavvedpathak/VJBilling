// repositories/phase2/itemRepository.ts — Phase 2 v2.62 Canonical Repository
// Aligned with SEARCH-1 (v1.13), RED-7 (LIMIT 20), FEAT-STOCK-SUMMARY-1 (v1.63),
// FEAT-PHANTOM-INVENTORY-1 (v1.67), Step P2-BACKDATE-SIZE (v1.76),
// P2-8 getByIdWithDesign (v2.37), P2-11 setSaleInvoiceId (v2.39),
// P2-18 findForKarigarReturn / getByIdForReturnTx (v2.60), and P2-19 sumFineInStockTx / sumFineCreatedTx (v2.60).

import { eq, and, sql, inArray, like, or, asc } from 'drizzle-orm';
import { db } from '@/db/client';
import { items, designs, categories } from '@/db/schema';
import type {
  DrizzleTransaction,
  Item,
  ItemWithDesign,
  Metal,
  MetalSource,
  NewItem,
  UpdateableItemFields,
  StockStatus,
  ItemSearchResult,
  StockWeightSummary,
} from '@/types/phase2/phase2.types';
import { now } from '@/utils/now';

export interface ItemRepository {
  getById(id: string): Promise<Item | null>;
  getById(firmId: string, id: string): Promise<Item | null>;
  getById(tx: DrizzleTransaction, id: string): Item | null;
  getById(tx: DrizzleTransaction, idOrFirmId: string, firmIdOrId: string): Item | null;

  // Seam P2-8 (FIX-ITEM-SALEVIEW-1, v2.37): firm-scoped read model joining designs.name as itemName
  getByIdWithDesign(tx: DrizzleTransaction, id: string, firmId: string): ItemWithDesign | null;

  // Seam P2-18 (FIX-P2-KRETURNITEM-1, v2.60): karigar return item lookup & in-tx re-check
  findForKarigarReturn(firmId: string, metal: Metal): Promise<ItemSearchResult[]>;
  getByIdForReturnTx(tx: DrizzleTransaction, itemId: string): Item | undefined;

  // Seam P2-19 (FIX-P2-ITEMFINESUM-1, v2.60): stored fine weight sums for Phase 4 carry-forward
  sumFineInStockTx(tx: DrizzleTransaction, firmId: string, metal: Metal): number;
  sumFineCreatedTx(
    tx: DrizzleTransaction,
    firmId: string,
    metal: Metal,
    source: MetalSource,
    from: string,
    to: string
  ): number;

  findBySku(firmId: string, sku: string): Promise<Item | null>;
  findBySku(tx: DrizzleTransaction, firmId: string, sku: string): Item | null;

  findByHUID(huid: string): Promise<Item | null>;
  findByHUID(tx: DrizzleTransaction, huid: string): Item | null;

  findByStatus(firmId: string, status: StockStatus): Promise<Item[]>;
  findByStatus(tx: DrizzleTransaction, firmId: string, status: StockStatus): Item[];
  findByStatusTx(tx: DrizzleTransaction, firmId: string, status: StockStatus): Item[];

  findByCategoryId(categoryId: string, firmId: string): Promise<Item[]>;
  findByCategoryId(tx: DrizzleTransaction, categoryId: string, firmId: string): Item[];

  findByDesignId(designId: string, firmId: string): Promise<Item[]>;
  findByDesignId(tx: DrizzleTransaction, designId: string, firmId: string): Item[];
  findByDesignIdTx(tx: DrizzleTransaction, designId: string, firmId: string): Item[];

  findByFirmId(firmId: string): Promise<Item[]>;

  insert(tx: DrizzleTransaction, data: NewItem): Item;

  update(tx: DrizzleTransaction, id: string, data: UpdateableItemFields | Partial<Item>): void;
  update(tx: DrizzleTransaction, firmId: string, id: string, data: UpdateableItemFields | Partial<Item>): void;

  updateStatus(tx: DrizzleTransaction, id: string, status: StockStatus): void;
  updateStatus(tx: DrizzleTransaction, firmId: string, id: string, status: StockStatus): void;

  // Seam P2-11 (FIX-P2-SALELINK-1, v2.39): sole writer path for items.sale_invoice_id
  setSaleInvoiceId(
    tx: DrizzleTransaction,
    firmId: string,
    id: string,
    saleInvoiceId: string | null
  ): void;

  updateBarcodeReprintFlag(tx: DrizzleTransaction, itemId: string, required: boolean): void;
  updateBarcodeReprintFlag(tx: DrizzleTransaction, firmId: string, itemId: string, required: boolean): void;

  updateCreatedAt(tx: DrizzleTransaction, itemId: string, createdAt: string): void;
  updateSkuAndDate(
    tx: DrizzleTransaction,
    itemId: string,
    fields: { sku: string; barcode: string; createdAt: string; barcodeReprintRequired: boolean }
  ): void;

  delete(tx: DrizzleTransaction, id: string): void;
  delete(tx: DrizzleTransaction, firmId: string, id: string): void;

  getAvailableStockForDesign(designId: string, firmId: string): Promise<{ totalNetWeightMg: number; count: number }>;
  getStockWeightSummary(firmId: string): Promise<StockWeightSummary>;
  search(firmId: string, query: string): Promise<ItemSearchResult[]>;
}

export const itemRepository: ItemRepository = {
  getById(first: DrizzleTransaction | string, second?: string, third?: string): any {
    if (typeof first === 'string') {
      if (second !== undefined) {
        return db
          .select()
          .from(items)
          .where(
            or(
              and(eq(items.id, second), eq(items.firmId, first)),
              and(eq(items.id, first), eq(items.firmId, second))
            )
          )
          .limit(1)
          .then((r) => r[0] || null);
      }
      return db
        .select()
        .from(items)
        .where(eq(items.id, first))
        .limit(1)
        .then((r) => r[0] || null);
    }

    const tx = first as DrizzleTransaction;
    if (third !== undefined) {
      const res = tx
        .select()
        .from(items)
        .where(
          or(
            and(eq(items.id, third), eq(items.firmId, second!)),
            and(eq(items.id, second!), eq(items.firmId, third))
          )
        )
        .get();
      return (res as Item) || null;
    }

    const res = tx.select().from(items).where(eq(items.id, second!)).get();
    return (res as Item) || null;
  },

  // Seam P2-8 (FIX-ITEM-SALEVIEW-1, v2.37)
  getByIdWithDesign(tx: DrizzleTransaction, id: string, firmId: string): ItemWithDesign | null {
    const row = tx
      .select({
        item: items,
        itemName: designs.name,
      })
      .from(items)
      .innerJoin(designs, and(eq(designs.id, items.designId), eq(designs.firmId, items.firmId)))
      .where(and(eq(items.id, id), eq(items.firmId, firmId)))
      .limit(1)
      .get();

    if (!row) return null;
    return { ...(row.item as Item), itemName: row.itemName };
  },

  // Seam P2-18 (FIX-P2-KRETURNITEM-1, v2.60): AVAILABLE JOB_WORK_RETURN items not yet booked in karigar_returns
  async findForKarigarReturn(firmId: string, metal: Metal): Promise<ItemSearchResult[]> {
    const runQuery = (excludeBookedReturns: boolean) => {
      const conditions = [
        eq(items.firmId, firmId),
        eq(items.status, 'AVAILABLE'),
        eq(items.metalSource, 'JOB_WORK_RETURN'),
        eq(designs.metal, metal),
      ];
      if (excludeBookedReturns) {
        conditions.push(
          sql`NOT EXISTS (SELECT 1 FROM karigar_returns WHERE item_id = ${items.id})`
        );
      }

      return db
        .select({
          itemId: items.id,
          sku: items.sku,
          designName: designs.name,
          categoryName: categories.name,
          metal: items.metal,
          grossWeightMg: items.grossWeightMg,
          purityPercent: items.purityPercent,
          huid: items.huid,
          status: items.status,
          location: items.location,
          barcode: items.barcode,
          netWeightMg: items.netWeightMg,
          purityKarat: items.purityKarat,
          sizeValue: items.sizeValue,
          sizeUnit: items.sizeUnit,
        })
        .from(items)
        .innerJoin(designs, and(eq(items.designId, designs.id), eq(designs.firmId, items.firmId)))
        .innerJoin(
          categories,
          and(eq(items.categoryId, categories.id), eq(categories.firmId, items.firmId))
        )
        .where(and(...conditions))
        .orderBy(asc(designs.name), asc(items.sku))
        .limit(20);
    };

    let rows;
    try {
      rows = await runQuery(true);
    } catch (err: unknown) {
      const msg = String((err as Error)?.message ?? err);
      if (/no such table:\s*karigar_returns/i.test(msg)) {
        rows = await runQuery(false);
      } else {
        throw err;
      }
    }

    return rows.map((r) => ({
      ...r,
      metal: r.metal as 'GOLD' | 'SILVER',
      status: r.status as 'AVAILABLE' | 'PHANTOM_AVAILABLE',
      sizeUnit: r.sizeUnit as 'INCH' | 'MM' | 'CM' | 'RING_SIZE' | null,
    }));
  },

  // Seam P2-18 (FIX-P2-KRETURNITEM-1, v2.60): synchronous tx read for in-transaction re-check
  getByIdForReturnTx(tx: DrizzleTransaction, itemId: string): Item | undefined {
    const res = tx.select().from(items).where(eq(items.id, itemId)).get();
    return res as Item | undefined;
  },

  // Seam P2-19 (FIX-P2-ITEMFINESUM-1, v2.60): stored fine weight of AVAILABLE + DAMAGED items
  sumFineInStockTx(tx: DrizzleTransaction, firmId: string, metal: Metal): number {
    const row = tx
      .select({
        total: sql<number>`COALESCE(SUM(${items.fineWeightMg}), 0)`,
      })
      .from(items)
      .innerJoin(designs, and(eq(designs.id, items.designId), eq(designs.firmId, items.firmId)))
      .where(
        and(
          eq(items.firmId, firmId),
          inArray(items.status, ['AVAILABLE', 'DAMAGED']),
          eq(designs.metal, metal)
        )
      )
      .get();

    return Number(row?.total) || 0;
  },

  // Seam P2-19 (FIX-P2-ITEMFINESUM-1, v2.60): stored fine weight of items by source & entry date range
  sumFineCreatedTx(
    tx: DrizzleTransaction,
    firmId: string,
    metal: Metal,
    source: MetalSource,
    from: string,
    to: string
  ): number {
    const row = tx
      .select({
        total: sql<number>`COALESCE(SUM(${items.fineWeightMg}), 0)`,
      })
      .from(items)
      .innerJoin(designs, and(eq(designs.id, items.designId), eq(designs.firmId, items.firmId)))
      .where(
        and(
          eq(items.firmId, firmId),
          eq(designs.metal, metal),
          eq(items.metalSource, source),
          sql`substr(${items.createdAt}, 1, 10) >= ${from}`,
          sql`substr(${items.createdAt}, 1, 10) <= ${to}`
        )
      )
      .get();

    return Number(row?.total) || 0;
  },

  findBySku(first: DrizzleTransaction | string, second: string, third?: string): any {
    if (typeof first === 'string') {
      return db
        .select()
        .from(items)
        .where(and(eq(items.sku, second), eq(items.firmId, first)))
        .limit(1)
        .then((r) => r[0] || null);
    }

    const tx = first as DrizzleTransaction;
    const res = tx
      .select()
      .from(items)
      .where(and(eq(items.sku, third!), eq(items.firmId, second)))
      .get();
    return (res as Item) || null;
  },

  findByHUID(first: DrizzleTransaction | string, second?: string): any {
    if (typeof first === 'string') {
      return db
        .select()
        .from(items)
        .where(eq(items.huid, first))
        .limit(1)
        .then((r) => r[0] || null);
    }

    const tx = first as DrizzleTransaction;
    const res = tx.select().from(items).where(eq(items.huid, second!)).get();
    return (res as Item) || null;
  },

  findByStatus(first: DrizzleTransaction | string, second: string, third?: StockStatus): any {
    if (typeof first === 'string') {
      return db
        .select()
        .from(items)
        .where(and(eq(items.firmId, first), eq(items.status, second as StockStatus)));
    }

    const tx = first as DrizzleTransaction;
    return tx
      .select()
      .from(items)
      .where(and(eq(items.firmId, second), eq(items.status, third!)))
      .all() as Item[];
  },

  findByStatusTx(tx: DrizzleTransaction, firmId: string, status: StockStatus): Item[] {
    return this.findByStatus(tx, firmId, status);
  },

  findByCategoryId(first: DrizzleTransaction | string, second: string, third?: string): any {
    if (typeof first === 'string') {
      return db
        .select()
        .from(items)
        .where(and(eq(items.categoryId, first), eq(items.firmId, second)));
    }

    const tx = first as DrizzleTransaction;
    return tx
      .select()
      .from(items)
      .where(and(eq(items.categoryId, second), eq(items.firmId, third!)))
      .all() as Item[];
  },

  findByDesignId(first: DrizzleTransaction | string, second: string, third?: string): any {
    if (typeof first === 'string') {
      return db
        .select()
        .from(items)
        .where(and(eq(items.designId, first), eq(items.firmId, second)));
    }

    const tx = first as DrizzleTransaction;
    return tx
      .select()
      .from(items)
      .where(and(eq(items.designId, second), eq(items.firmId, third!)))
      .all() as Item[];
  },

  findByDesignIdTx(tx: DrizzleTransaction, designId: string, firmId: string): Item[] {
    return this.findByDesignId(tx, designId, firmId);
  },

  async findByFirmId(firmId: string): Promise<Item[]> {
    return db.select().from(items).where(eq(items.firmId, firmId));
  },

  insert(tx: DrizzleTransaction, data: NewItem): Item {
    tx.insert(items).values(data).run();
    const result = tx.select().from(items).where(eq(items.id, data.id)).get();
    return result as Item;
  },

  update(tx: DrizzleTransaction, second: string, third: string | Partial<Item>, fourth?: Partial<Item>): void {
    if (typeof third === 'object' && third !== null) {
      tx.update(items).set(third).where(eq(items.id, second)).run();
    } else {
      tx.update(items)
        .set(fourth!)
        .where(
          or(
            and(eq(items.id, second), eq(items.firmId, third as string)),
            and(eq(items.id, third as string), eq(items.firmId, second))
          )
        )
        .run();
    }
  },

  updateStatus(tx: DrizzleTransaction, second: string, third: string | StockStatus, fourth?: StockStatus): void {
    if (fourth === undefined) {
      tx.update(items)
        .set({ status: third as StockStatus, updatedAt: now() })
        .where(eq(items.id, second))
        .run();
    } else {
      tx.update(items)
        .set({ status: fourth, updatedAt: now() })
        .where(
          or(
            and(eq(items.id, second), eq(items.firmId, third as string)),
            and(eq(items.id, third as string), eq(items.firmId, second))
          )
        )
        .run();
    }
  },

  // Seam P2-11 (FIX-P2-SALELINK-1, v2.39)
  setSaleInvoiceId(
    tx: DrizzleTransaction,
    firmId: string,
    id: string,
    saleInvoiceId: string | null
  ): void {
    tx.update(items)
      .set({ saleInvoiceId, updatedAt: now() })
      .where(and(eq(items.id, id), eq(items.firmId, firmId)))
      .run();
  },

  updateBarcodeReprintFlag(
    tx: DrizzleTransaction,
    second: string,
    third: string | boolean,
    fourth?: boolean
  ): void {
    if (typeof third === 'boolean') {
      tx.update(items)
        .set({ barcodeReprintRequired: third ? 1 : 0, updatedAt: now() })
        .where(eq(items.id, second))
        .run();
    } else {
      tx.update(items)
        .set({ barcodeReprintRequired: fourth! ? 1 : 0, updatedAt: now() })
        .where(
          or(
            and(eq(items.id, second), eq(items.firmId, third as string)),
            and(eq(items.id, third as string), eq(items.firmId, second))
          )
        )
        .run();
    }
  },

  updateCreatedAt(tx: DrizzleTransaction, itemId: string, createdAt: string): void {
    tx.update(items).set({ createdAt, updatedAt: now() }).where(eq(items.id, itemId)).run();
  },

  updateSkuAndDate(
    tx: DrizzleTransaction,
    itemId: string,
    fields: { sku: string; barcode: string; createdAt: string; barcodeReprintRequired: boolean }
  ): void {
    tx.update(items)
      .set({
        sku: fields.sku,
        barcode: fields.barcode,
        createdAt: fields.createdAt,
        barcodeReprintRequired: fields.barcodeReprintRequired ? 1 : 0,
        updatedAt: now(),
      })
      .where(eq(items.id, itemId))
      .run();
  },

  delete(tx: DrizzleTransaction, second: string, third?: string): void {
    if (third === undefined) {
      tx.delete(items).where(eq(items.id, second)).run();
    } else {
      tx.delete(items)
        .where(
          or(
            and(eq(items.id, second), eq(items.firmId, third)),
            and(eq(items.id, third), eq(items.firmId, second))
          )
        )
        .run();
    }
  },

  async getAvailableStockForDesign(
    designId: string,
    firmId: string
  ): Promise<{ totalNetWeightMg: number; count: number }> {
    const result = await db
      .select({
        totalNetWeightMg: sql<number>`SUM(${items.netWeightMg})`,
        count: sql<number>`COUNT(${items.id})`,
      })
      .from(items)
      .where(
        and(eq(items.designId, designId), eq(items.firmId, firmId), eq(items.status, 'AVAILABLE'))
      );
    return {
      totalNetWeightMg: Number(result[0]?.totalNetWeightMg) || 0,
      count: Number(result[0]?.count) || 0,
    };
  },

  async getStockWeightSummary(firmId: string): Promise<StockWeightSummary> {
    const rows = await db
      .select({
        metal: items.metal,
        availableNetWeightMg: sql<number>`SUM(CASE WHEN ${items.status} = 'AVAILABLE' THEN ${items.netWeightMg} ELSE 0 END)`,
        phantomDebtMg: sql<number>`SUM(CASE WHEN ${items.status} IN ('PHANTOM_AVAILABLE','PHANTOM_SOLD') AND ${items.phantomStockId} IS NULL THEN ${items.netWeightMg} ELSE 0 END)`,
      })
      .from(items)
      .where(
        and(
          eq(items.firmId, firmId),
          inArray(items.status, ['AVAILABLE', 'PHANTOM_AVAILABLE', 'PHANTOM_SOLD'])
        )
      )
      .groupBy(items.metal);

    const summary: StockWeightSummary = {
      goldNetWeightMg: 0,
      goldPhantomDebtMg: 0,
      goldBalanceMg: 0,
      silverNetWeightMg: 0,
      silverPhantomDebtMg: 0,
      silverBalanceMg: 0,
    };

    for (const row of rows) {
      const avail = Number(row.availableNetWeightMg) || 0;
      const debt = Number(row.phantomDebtMg) || 0;
      const balance = avail - debt;

      if (row.metal === 'GOLD') {
        summary.goldNetWeightMg = avail;
        summary.goldPhantomDebtMg = debt;
        summary.goldBalanceMg = balance;
      } else if (row.metal === 'SILVER') {
        summary.silverNetWeightMg = avail;
        summary.silverPhantomDebtMg = debt;
        summary.silverBalanceMg = balance;
      }
    }

    return summary;
  },

  async search(firmId: string, query: string): Promise<ItemSearchResult[]> {
    const trimmedQuery = query.trim();
    const tokens = trimmedQuery.split(/\s+/).filter((t) => t.length > 0);
    const sizeToken = tokens.find((t) => /^\d+(\.\d+)?$/.test(t));
    const textQuery = tokens.filter((t) => t !== sizeToken).join(' ');

    const conditions: any[] = [
      eq(items.firmId, firmId),
      inArray(items.status, ['AVAILABLE', 'PHANTOM_AVAILABLE']),
    ];

    if (textQuery.length > 0) {
      const safeText = `%${textQuery}%`;
      conditions.push(
        or(
          like(items.sku, safeText),
          like(items.barcode, safeText),
          like(items.huid, safeText),
          like(designs.name, safeText),
          like(categories.name, safeText)
        )
      );
      if (sizeToken) {
        conditions.push(eq(items.sizeValue, Number(sizeToken)));
      }
    } else if (sizeToken) {
      const safeToken = `%${sizeToken}%`;
      conditions.push(
        or(
          like(items.sku, safeToken),
          like(items.barcode, safeToken),
          like(items.huid, safeToken),
          like(designs.name, safeToken),
          eq(items.sizeValue, Number(sizeToken))
        )
      );
    }

    const results = await db
      .select({
        itemId: items.id,
        sku: items.sku,
        designName: designs.name,
        categoryName: categories.name,
        metal: items.metal,
        grossWeightMg: items.grossWeightMg,
        purityPercent: items.purityPercent,
        huid: items.huid,
        status: items.status,
        location: items.location,
        barcode: items.barcode,
        netWeightMg: items.netWeightMg,
        purityKarat: items.purityKarat,
        sizeValue: items.sizeValue,
        sizeUnit: items.sizeUnit,
      })
      .from(items)
      .innerJoin(designs, and(eq(items.designId, designs.id), eq(designs.firmId, items.firmId)))
      .innerJoin(categories, and(eq(items.categoryId, categories.id), eq(categories.firmId, items.firmId)))
      .where(and(...conditions))
      .orderBy(asc(designs.name), asc(items.sku))
      .limit(20);

    return results.map((r) => ({
      ...r,
      metal: r.metal as 'GOLD' | 'SILVER',
      status: r.status as 'AVAILABLE' | 'PHANTOM_AVAILABLE',
      sizeUnit: r.sizeUnit as 'INCH' | 'MM' | 'CM' | 'RING_SIZE' | null,
    }));
  },
};
