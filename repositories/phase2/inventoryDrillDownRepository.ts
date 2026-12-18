// repositories/phase2/inventoryDrillDownRepository.ts — Phase 2 v2.62 Canonical Repository
// FEAT-DRILL-DOWN-1 (v1.65), FIX-LOWSTOCK-PURITYGRAIN-1 (v2.13), FEAT-SCREEN-C-SIZE-1 (v2.13),
// FIX-INVSUMMARY-LOOSE-1 + FIX-DRILLDOWN-LOOSE-1 + FIX-LOWSTOCK-LOOSE-1 (v2.38),
// FIX-SCREENC-COLS-1 + FIX-ITEMDETAIL-REPRINT-1 + FIX-TIMELINE-FANOUT-1 (v2.41),
// FIX-OLDMETAL-STAGES-1 (v2.55), and FIX-P2-FINESTOCK-1 QUERY 3 (v2.60). All methods are strictly read-only.

import { sql, eq, and, or, gt, desc, asc, inArray, isNull } from 'drizzle-orm';
import { db, expoDb } from '@/db/client';
import {
  categories,
  items,
  designs,
  designPurityThresholds,
  itemEvents,
  auditLogs,
  oldMetalLots,
  looseStockLots,
  looseStockEvents,
  fineStockMovements,
} from '@/db/schema';
import { oldMetalLotRepository } from '@/repositories/phase2/oldMetalLotRepository';
import type {
  ItemSearchResult,
  DesignCategoryStockResult,
  ItemDetail,
  ItemTimelineEvent,
  MetalSourceStockResult,
  StockStatus,
  LowStockDesignPurityVariant,
  KarigarIssuedItem,
  OldMetalLot,
  OldMetalStage,
  LooseStockEvent,
  LooseStockLot,
  Metal,
} from '@/types/phase2/phase2.types';

export interface OldMetalStageSummaryRow {
  metal: Metal;
  stage: OldMetalStage;
  grossWeightMg: number;
  fineWeightMg: number;
  lotCount: number;
}

export interface InventoryExtraStockSummary {
  looseGold: { pieceCount: number; totalWeightMg: number; lotCount: number };
  looseSilver: { pieceCount: number; totalWeightMg: number; lotCount: number };
  oldMetalByStage: OldMetalStageSummaryRow[];
  oldGold: { grossWeightMg: number; fineWeightMg: number; lotCount: number };
  oldSilver: { grossWeightMg: number; fineWeightMg: number; lotCount: number };
  meltedGold: { grossWeightMg: number; fineWeightMg: number; lotCount: number };
  meltedSilver: { grossWeightMg: number; fineWeightMg: number; lotCount: number };
  fineGold: { grossWeightMg: number; fineWeightMg: number; lotCount: number };
  fineSilver: { grossWeightMg: number; fineWeightMg: number; lotCount: number };
  // FIX-P2-FINESTOCK-1 (v2.60, QUERY 3): perpetual fine stock balance from fine_stock_movements only
  fineStockGold: { fineWeightMg: number };
  fineStockSilver: { fineWeightMg: number };
  totalOldMetalGrossWeightMg: number;
  totalOldMetalFineWeightMg: number;
  totalOldMetalLotCount: number;
}

export interface LooseStockCategorySummary {
  categoryId: string | null;
  categoryName: string;
  lotCount: number;
  totalPieceCount: number;
  totalWeightMg: number;
}

export interface LooseLotCategoryItem {
  lotId: string;
  designId: string;
  designName: string;
  categoryId: string | null;
  metal: Metal;
  purityPercent: number;
  purityKarat: number;
  pieceCount: number;
  totalWeightMg: number;
  hsnCode: string;
  status: 'ACTIVE' | 'DEPLETED';
  updatedAt: string;
}

export interface LooseLotDetail extends LooseStockLot {
  designName: string;
  categoryName: string;
  events: LooseStockEvent[];
}

function toOldMetalStage(metalSource: string): OldMetalStage {
  if (metalSource === 'REFINERY_OUTPUT') return 'FINE';
  if (metalSource === 'MELT_OUTPUT') return 'MELTED';
  return 'OLD';
}

/**
 * FIX-TIMELINE-FANOUT-1 (v2.41): Pairs item_events with audit_logs in chronological order
 * per eventType without SQL cartesian fan-out, so repeated edits/karigar cycles each get
 * their own matching payload instead of cloning the first audit row.
 */
function buildTimelineFromRows(
  eventRows: Array<{
    id: string;
    eventType: string;
    severity: string;
    timestamp: string;
    oldValue: string | null;
    newValue: string | null;
    reason: string | null;
    performedBy: string;
    karigarId: string | null;
  }>,
  auditRows: Array<{ eventType: string; payload: string | null }>
): ItemTimelineEvent[] {
  const auditQueues = new Map<string, Array<string | null>>();
  for (const a of auditRows) {
    const list = auditQueues.get(a.eventType) ?? [];
    list.push(a.payload);
    auditQueues.set(a.eventType, list);
  }
  const auditCursors = new Map<string, number>();

  return eventRows.map((r) => {
    const queue = auditQueues.get(r.eventType);
    const idx = auditCursors.get(r.eventType) ?? 0;
    const rawPayload = queue && idx < queue.length ? queue[idx] : null;
    if (queue && idx < queue.length) {
      auditCursors.set(r.eventType, idx + 1);
    }

    let karigarName: string | undefined;
    let parsedKarigarId: string | null = null;
    let outcome: string | undefined;
    let changes: Record<string, { old: unknown; new: unknown }> | undefined;

    if (rawPayload) {
      try {
        const parsed = typeof rawPayload === 'string' ? JSON.parse(rawPayload) : rawPayload;
        if (r.eventType === 'ITEM_SENT_TO_KARIGAR' || r.eventType === 'ITEM_RETURNED_FROM_KARIGAR') {
          if (parsed.karigarName) karigarName = parsed.karigarName;
          if (parsed.karigarId) parsedKarigarId = parsed.karigarId;
          if (parsed.outcome) outcome = parsed.outcome;
        } else if (r.eventType === 'ITEM_EDITED' && parsed.changes) {
          changes = parsed.changes;
        }
      } catch {
        // Ignore malformed legacy payload JSON
      }
    }

    return {
      id: r.id,
      eventType: r.eventType as ItemTimelineEvent['eventType'],
      severity: r.severity as 'INFO' | 'WARNING' | 'ERROR',
      timestamp: r.timestamp,
      oldValue: r.oldValue,
      newValue: r.newValue,
      reason: r.reason,
      performedBy: r.performedBy,
      karigarId: r.karigarId ?? parsedKarigarId ?? null,
      ...(karigarName !== undefined ? { karigarName } : {}),
      ...(outcome !== undefined ? { outcome } : {}),
      ...(changes !== undefined ? { changes } : {}),
    };
  });
}

export const inventoryDrillDownRepository = {
  // --- Synchronous Fast Helpers (strictly inside repository layer) ---

  getDraftCountSync(firmId: string): number {
    try {
      const res = expoDb.getFirstSync<{ count: number }>(
        `SELECT COUNT(*) AS count FROM items WHERE firm_id = ? AND status = 'DRAFT'`,
        [firmId]
      );
      return Number(res?.count) || 0;
    } catch {
      return 0;
    }
  },

  getItemDetailSync(firmId: string, itemId: string): ItemDetail | null {
    const item = expoDb.getFirstSync<any>(
      `
      SELECT
        i.id,
        i.sku,
        i.barcode,
        i.barcode_reprint_required AS barcodeReprintRequired,
        i.huid,
        i.design_id AS designId,
        i.category_id AS categoryId,
        i.firm_id AS firmId,
        i.primary_stone_id AS primaryStoneId,
        i.metal,
        i.purity_percent AS purityPercent,
        i.purity_karat AS purityKarat,
        i.gross_weight_mg AS grossWeightMg,
        i.stone_weight_mg AS stoneWeightMg,
        i.beads_weight_mg AS beadsWeightMg,
        i.net_weight_mg AS netWeightMg,
        i.fine_weight_mg AS fineWeightMg,
        i.purity_rounding_delta_mg AS purityRoundingDeltaMg,
        i.wastage_percent AS wastagePercent,
        i.fine_gold_charged_mg AS fineGoldChargedMg,
        i.purchase_rate_paise AS purchaseRatePaise,
        i.making_charge_paise AS makingChargePaise,
        i.stone_cost_paise AS stoneCostPaise,
        i.location,
        i.sale_invoice_id AS saleInvoiceId,
        i.purchase_invoice_id AS purchaseInvoiceId,
        i.phantom_stock_id AS phantomStockId,
        i.hsn_code AS hsnCode,
        i.size_value AS sizeValue,
        i.size_unit AS sizeUnit,
        i.metal_source AS metalSource,
        i.status,
        i.created_at AS createdAt,
        i.updated_at AS updatedAt,
        d.name AS designName,
        c.name AS categoryName
      FROM items i
      JOIN designs d ON i.design_id = d.id AND d.firm_id = i.firm_id
      JOIN categories c ON i.category_id = c.id AND c.firm_id = i.firm_id
      WHERE i.id = ? AND i.firm_id = ?
      LIMIT 1
      `,
      [itemId, firmId]
    );

    if (!item) return null;

    // FIX-TIMELINE-FANOUT-1 (v2.41): 2 indexed queries paired in order — zero cartesian join
    const eventRows = expoDb.getAllSync<any>(
      `
      SELECT
        id,
        event_type AS eventType,
        severity,
        timestamp,
        old_value AS oldValue,
        new_value AS newValue,
        reason,
        performed_by AS performedBy,
        karigar_id AS karigarId
      FROM item_events
      WHERE item_id = ? AND firm_id = ?
      ORDER BY timestamp ASC
      `,
      [itemId, firmId]
    );

    const auditRows = expoDb.getAllSync<any>(
      `
      SELECT event_type AS eventType, payload
      FROM audit_logs
      WHERE entity_id = ? AND firm_id = ?
      ORDER BY created_at ASC
      `,
      [itemId, firmId]
    );

    return {
      ...item,
      barcodeReprintRequired: Boolean(item.barcodeReprintRequired),
      timeline: buildTimelineFromRows(eventRows, auditRows),
    };
  },

  // --- Inventory Header Extra Stock Summary (v2.38 + v2.55 + v2.60 QUERY 3) ---
  // QUERY 1: loose lots holding any pieces or weight.
  // QUERY 2: on-hand old_metal_lots (RECEIVED, PENDING) grouped by metal + stage.
  // QUERY 3: perpetual fine_stock_movements balance per metal (legacy REFINERY_OUTPUT lots NOT added here).
  async getInventoryExtraStockSummary(firmId: string): Promise<InventoryExtraStockSummary> {
    const [looseRows, onHandLots, fineStockRows] = await Promise.all([
      db
        .select({
          metal: looseStockLots.metal,
          pieceCount: sql<number>`SUM(${looseStockLots.pieceCount})`,
          totalWeightMg: sql<number>`SUM(${looseStockLots.totalWeightMg})`,
          lotCount: sql<number>`COUNT(${looseStockLots.id})`,
        })
        .from(looseStockLots)
        .where(
          and(
            eq(looseStockLots.firmId, firmId),
            or(gt(looseStockLots.pieceCount, 0), gt(looseStockLots.totalWeightMg, 0))
          )
        )
        .groupBy(looseStockLots.metal),

      db
        .select({
          metal: oldMetalLots.metal,
          metalSource: oldMetalLots.metalSource,
          grossWeightMg: oldMetalLots.grossWeightMg,
          fineWeightMg: oldMetalLots.fineWeightMg,
        })
        .from(oldMetalLots)
        .where(
          and(
            eq(oldMetalLots.firmId, firmId),
            inArray(oldMetalLots.status, ['RECEIVED', 'PENDING'])
          )
        ),

      db
        .select({
          metal: fineStockMovements.metal,
          fineWeightMg: sql<number>`COALESCE(SUM(CASE ${fineStockMovements.direction} WHEN 'IN' THEN ${fineStockMovements.fineWeightMg} ELSE -${fineStockMovements.fineWeightMg} END), 0)`,
        })
        .from(fineStockMovements)
        .where(eq(fineStockMovements.firmId, firmId))
        .groupBy(fineStockMovements.metal),
    ]);

    const looseGold = { pieceCount: 0, totalWeightMg: 0, lotCount: 0 };
    const looseSilver = { pieceCount: 0, totalWeightMg: 0, lotCount: 0 };

    for (const r of looseRows) {
      const entry = {
        pieceCount: Number(r.pieceCount) || 0,
        totalWeightMg: Number(r.totalWeightMg) || 0,
        lotCount: Number(r.lotCount) || 0,
      };
      if (r.metal === 'GOLD') Object.assign(looseGold, entry);
      else if (r.metal === 'SILVER') Object.assign(looseSilver, entry);
    }

    const buckets: Record<`${Metal}_${OldMetalStage}`, OldMetalStageSummaryRow> = {
      GOLD_OLD: { metal: 'GOLD', stage: 'OLD', grossWeightMg: 0, fineWeightMg: 0, lotCount: 0 },
      SILVER_OLD: { metal: 'SILVER', stage: 'OLD', grossWeightMg: 0, fineWeightMg: 0, lotCount: 0 },
      GOLD_MELTED: { metal: 'GOLD', stage: 'MELTED', grossWeightMg: 0, fineWeightMg: 0, lotCount: 0 },
      SILVER_MELTED: {
        metal: 'SILVER',
        stage: 'MELTED',
        grossWeightMg: 0,
        fineWeightMg: 0,
        lotCount: 0,
      },
      GOLD_FINE: { metal: 'GOLD', stage: 'FINE', grossWeightMg: 0, fineWeightMg: 0, lotCount: 0 },
      SILVER_FINE: { metal: 'SILVER', stage: 'FINE', grossWeightMg: 0, fineWeightMg: 0, lotCount: 0 },
    };

    let totalOldMetalGrossWeightMg = 0;
    let totalOldMetalFineWeightMg = 0;

    for (const lot of onHandLots) {
      const metal = lot.metal as Metal;
      const stage = toOldMetalStage(lot.metalSource);
      const key = `${metal}_${stage}` as keyof typeof buckets;
      const gross = Number(lot.grossWeightMg) || 0;
      const fine = Number(lot.fineWeightMg) || 0;

      buckets[key].grossWeightMg += gross;
      buckets[key].fineWeightMg += fine;
      buckets[key].lotCount += 1;

      totalOldMetalGrossWeightMg += gross;
      totalOldMetalFineWeightMg += fine;
    }

    const fineStockGold = { fineWeightMg: 0 };
    const fineStockSilver = { fineWeightMg: 0 };

    for (const r of fineStockRows) {
      const val = Number(r.fineWeightMg) || 0;
      if (r.metal === 'GOLD') fineStockGold.fineWeightMg = val;
      else if (r.metal === 'SILVER') fineStockSilver.fineWeightMg = val;
    }

    // Old Gold & Old Silver always shown; Melted & legacy Fine lots shown only while lotCount > 0
    const oldMetalByStage: OldMetalStageSummaryRow[] = [
      buckets.GOLD_OLD,
      buckets.SILVER_OLD,
      ...(buckets.GOLD_MELTED.lotCount > 0 ? [buckets.GOLD_MELTED] : []),
      ...(buckets.SILVER_MELTED.lotCount > 0 ? [buckets.SILVER_MELTED] : []),
      ...(buckets.GOLD_FINE.lotCount > 0 ? [buckets.GOLD_FINE] : []),
      ...(buckets.SILVER_FINE.lotCount > 0 ? [buckets.SILVER_FINE] : []),
    ];

    return {
      looseGold,
      looseSilver,
      oldMetalByStage,
      oldGold: {
        grossWeightMg: buckets.GOLD_OLD.grossWeightMg,
        fineWeightMg: buckets.GOLD_OLD.fineWeightMg,
        lotCount: buckets.GOLD_OLD.lotCount,
      },
      oldSilver: {
        grossWeightMg: buckets.SILVER_OLD.grossWeightMg,
        fineWeightMg: buckets.SILVER_OLD.fineWeightMg,
        lotCount: buckets.SILVER_OLD.lotCount,
      },
      meltedGold: {
        grossWeightMg: buckets.GOLD_MELTED.grossWeightMg,
        fineWeightMg: buckets.GOLD_MELTED.fineWeightMg,
        lotCount: buckets.GOLD_MELTED.lotCount,
      },
      meltedSilver: {
        grossWeightMg: buckets.SILVER_MELTED.grossWeightMg,
        fineWeightMg: buckets.SILVER_MELTED.fineWeightMg,
        lotCount: buckets.SILVER_MELTED.lotCount,
      },
      fineGold: {
        grossWeightMg: buckets.GOLD_FINE.grossWeightMg,
        fineWeightMg: buckets.GOLD_FINE.fineWeightMg,
        lotCount: buckets.GOLD_FINE.lotCount,
      },
      fineSilver: {
        grossWeightMg: buckets.SILVER_FINE.grossWeightMg,
        fineWeightMg: buckets.SILVER_FINE.fineWeightMg,
        lotCount: buckets.SILVER_FINE.lotCount,
      },
      fineStockGold,
      fineStockSilver,
      totalOldMetalGrossWeightMg,
      totalOldMetalFineWeightMg,
      totalOldMetalLotCount: onHandLots.length,
    };
  },

  // --- Screen A: Serialized Categories with Stock ---
  async getCategoriesWithStock(firmId: string) {
    const results = await db
      .select({
        id: categories.id,
        name: categories.name,
        availableCount: sql<number>`COUNT(${items.id})`,
        totalNetWeightMg: sql<number>`SUM(${items.netWeightMg})`,
      })
      .from(categories)
      .innerJoin(
        items,
        and(
          eq(items.categoryId, categories.id),
          eq(items.status, 'AVAILABLE'),
          eq(items.firmId, firmId)
        )
      )
      .where(and(eq(categories.firmId, firmId), eq(categories.isActive, 1)))
      .groupBy(categories.id)
      .orderBy(sql`${categories.name} COLLATE NOCASE ASC`);

    return results.map((r) => ({
      id: r.id,
      name: r.name,
      availableCount: Number(r.availableCount) || 0,
      totalNetWeightMg: Number(r.totalNetWeightMg) || 0,
    }));
  },

  // --- Screen A Merge: Loose Stock Grouped by Category (FIX-DRILLDOWN-LOOSE-1, v2.38) ---
  // Lots created before v2.38 with categoryId = NULL appear under 'Uncategorised'.
  async getLooseStockByCategory(firmId: string): Promise<LooseStockCategorySummary[]> {
    const rows = await db
      .select({
        categoryId: looseStockLots.categoryId,
        categoryName: categories.name,
        lotCount: sql<number>`COUNT(${looseStockLots.id})`,
        totalPieceCount: sql<number>`SUM(${looseStockLots.pieceCount})`,
        totalWeightMg: sql<number>`SUM(${looseStockLots.totalWeightMg})`,
      })
      .from(looseStockLots)
      .leftJoin(
        categories,
        and(
          eq(categories.id, looseStockLots.categoryId),
          eq(categories.firmId, looseStockLots.firmId)
        )
      )
      .where(and(eq(looseStockLots.firmId, firmId), eq(looseStockLots.status, 'ACTIVE')))
      .groupBy(looseStockLots.categoryId, categories.name)
      .orderBy(sql`COALESCE(${categories.name}, 'Uncategorised') COLLATE NOCASE ASC`);

    return rows.map((r) => ({
      categoryId: r.categoryId ?? null,
      categoryName: r.categoryName ?? 'Uncategorised',
      lotCount: Number(r.lotCount) || 0,
      totalPieceCount: Number(r.totalPieceCount) || 0,
      totalWeightMg: Number(r.totalWeightMg) || 0,
    }));
  },

  // --- Screen B Merge: Loose Lots Under a Category (FIX-DRILLDOWN-LOOSE-1, v2.38) ---
  async getLooseLotsByCategory(
    firmId: string,
    categoryId: string | null
  ): Promise<LooseLotCategoryItem[]> {
    const categoryCondition =
      categoryId === null
        ? isNull(looseStockLots.categoryId)
        : eq(looseStockLots.categoryId, categoryId);

    const rows = await db
      .select({
        lotId: looseStockLots.id,
        designId: looseStockLots.designId,
        designName: designs.name,
        categoryId: looseStockLots.categoryId,
        metal: looseStockLots.metal,
        purityPercent: looseStockLots.purityPercent,
        purityKarat: looseStockLots.purityKarat,
        pieceCount: looseStockLots.pieceCount,
        totalWeightMg: looseStockLots.totalWeightMg,
        hsnCode: looseStockLots.hsnCode,
        status: looseStockLots.status,
        updatedAt: looseStockLots.updatedAt,
      })
      .from(looseStockLots)
      .innerJoin(
        designs,
        and(eq(designs.id, looseStockLots.designId), eq(designs.firmId, looseStockLots.firmId))
      )
      .where(
        and(
          eq(looseStockLots.firmId, firmId),
          eq(looseStockLots.status, 'ACTIVE'),
          categoryCondition
        )
      )
      .orderBy(sql`${designs.name} COLLATE NOCASE ASC`, desc(looseStockLots.purityPercent));

    return rows.map((r) => ({
      lotId: r.lotId,
      designId: r.designId,
      designName: r.designName,
      categoryId: r.categoryId ?? null,
      metal: r.metal as Metal,
      purityPercent: Number(r.purityPercent),
      purityKarat: Number(r.purityKarat) || 0,
      pieceCount: Number(r.pieceCount) || 0,
      totalWeightMg: Number(r.totalWeightMg) || 0,
      hsnCode: r.hsnCode,
      status: r.status as 'ACTIVE' | 'DEPLETED',
      updatedAt: r.updatedAt,
    }));
  },

  // --- Screen E: Loose Lot Detail + Events Timeline (STEP 16.5, FIX-DRILLDOWN-LOOSE-1 v2.38) ---
  async getLooseLotDetail(firmId: string, lotId: string): Promise<LooseLotDetail | null> {
    const [row] = await db
      .select({
        lot: looseStockLots,
        designName: designs.name,
        categoryName: categories.name,
      })
      .from(looseStockLots)
      .innerJoin(
        designs,
        and(eq(designs.id, looseStockLots.designId), eq(designs.firmId, looseStockLots.firmId))
      )
      .leftJoin(
        categories,
        and(
          eq(categories.id, looseStockLots.categoryId),
          eq(categories.firmId, looseStockLots.firmId)
        )
      )
      .where(and(eq(looseStockLots.id, lotId), eq(looseStockLots.firmId, firmId)))
      .limit(1);

    if (!row) return null;

    const events = await db
      .select()
      .from(looseStockEvents)
      .where(and(eq(looseStockEvents.lotId, lotId), eq(looseStockEvents.firmId, firmId)))
      .orderBy(desc(looseStockEvents.timestamp));

    return {
      ...(row.lot as LooseStockLot),
      designName: row.designName,
      categoryName: row.categoryName ?? 'Uncategorised',
      events: events as LooseStockEvent[],
    };
  },

  // --- Low Stock at (Design, Purity) Grain Including Loose Stock (v2.13 + FIX-LOWSTOCK-LOOSE-1 v2.38) ---
  async getLowStockDesignPurityVariants(firmId: string): Promise<LowStockDesignPurityVariant[]> {
    const results = await db
      .select({
        designId: designPurityThresholds.designId,
        designName: designs.name,
        purityPercent: designPurityThresholds.purityPercent,
        lowStockThreshold: designPurityThresholds.lowStockThreshold,
        availableCount: sql<number>`COUNT(DISTINCT ${items.id}) + COALESCE(MAX(${looseStockLots.pieceCount}), 0)`,
      })
      .from(designPurityThresholds)
      .innerJoin(
        designs,
        and(
          eq(designs.id, designPurityThresholds.designId),
          eq(designs.firmId, firmId),
          eq(designs.isActive, 1)
        )
      )
      .leftJoin(
        items,
        and(
          eq(items.designId, designPurityThresholds.designId),
          eq(items.purityPercent, designPurityThresholds.purityPercent),
          eq(items.status, 'AVAILABLE'),
          eq(items.firmId, firmId)
        )
      )
      .leftJoin(
        looseStockLots,
        and(
          eq(looseStockLots.designId, designPurityThresholds.designId),
          eq(looseStockLots.purityPercent, designPurityThresholds.purityPercent),
          eq(looseStockLots.firmId, firmId),
          eq(looseStockLots.status, 'ACTIVE')
        )
      )
      .where(eq(designs.firmId, firmId))
      .groupBy(designPurityThresholds.designId, designPurityThresholds.purityPercent)
      .having(({ availableCount, lowStockThreshold }) => sql`${availableCount} <= ${lowStockThreshold}`)
      .orderBy(({ availableCount }) => asc(availableCount));

    return results.map((r) => ({
      designId: r.designId,
      designName: r.designName,
      purityPercent: Number(r.purityPercent),
      lowStockThreshold: Number(r.lowStockThreshold),
      availableCount: Number(r.availableCount) || 0,
    }));
  },

  async getLowStockDesigns(firmId: string): Promise<LowStockDesignPurityVariant[]> {
    return this.getLowStockDesignPurityVariants(firmId);
  },

  async getFirmThresholds(
    firmId: string
  ): Promise<Array<{ designId: string; purityPercent: number; lowStockThreshold: number }>> {
    const rows = await db
      .select({
        designId: designPurityThresholds.designId,
        purityPercent: designPurityThresholds.purityPercent,
        lowStockThreshold: designPurityThresholds.lowStockThreshold,
      })
      .from(designPurityThresholds)
      .innerJoin(designs, eq(designs.id, designPurityThresholds.designId))
      .where(eq(designs.firmId, firmId));

    return rows.map((r) => ({
      designId: r.designId,
      purityPercent: Number(r.purityPercent),
      lowStockThreshold: Number(r.lowStockThreshold),
    }));
  },

  // FEAT-GAP4-METALSOURCE-1 (v1.66) + FIX-METALSOURCE-LOOSE-1 (v2.38: serialized-only by decision)
  async getStockByMetalSource(firmId: string): Promise<MetalSourceStockResult[]> {
    const results = await db
      .select({
        metalSource: items.metalSource,
        metal: items.metal,
        totalNetWeightMg: sql<number>`SUM(${items.netWeightMg})`,
        itemCount: sql<number>`COUNT(*)`,
      })
      .from(items)
      .where(and(eq(items.firmId, firmId), eq(items.status, 'AVAILABLE')))
      .groupBy(items.metalSource, items.metal)
      .orderBy(asc(items.metal), desc(sql`SUM(${items.netWeightMg})`));

    return results.map((r) => ({
      metalSource: r.metalSource as string,
      metal: r.metal as Metal,
      totalNetWeightMg: Number(r.totalNetWeightMg) || 0,
      itemCount: Number(r.itemCount) || 0,
    }));
  },

  // Delegated to canonical oldMetalLotRepository (eliminates duplicate query)
  async getPendingRefineryLots(firmId: string): Promise<OldMetalLot[]> {
    return oldMetalLotRepository.getPendingRefineryLots(firmId);
  },

  async getKarigarIssuedItems(firmId: string): Promise<KarigarIssuedItem[]> {
    const rows = await db
      .select({
        id: items.id,
        sku: items.sku,
        barcode: items.barcode,
        designName: designs.name,
        metal: items.metal,
        purityPercent: items.purityPercent,
        purityKarat: items.purityKarat,
        grossWeightMg: items.grossWeightMg,
        netWeightMg: items.netWeightMg,
        updatedAt: items.updatedAt,
        karigarId: itemEvents.karigarId,
        payload: auditLogs.payload,
      })
      .from(items)
      .innerJoin(designs, and(eq(designs.id, items.designId), eq(designs.firmId, items.firmId)))
      .leftJoin(
        auditLogs,
        and(
          eq(auditLogs.entityId, items.id),
          eq(auditLogs.eventType, 'ITEM_SENT_TO_KARIGAR'),
          eq(auditLogs.firmId, items.firmId),
          eq(
            auditLogs.createdAt,
            sql`(SELECT MAX(al2.created_at) FROM audit_logs al2 WHERE al2.entity_id = ${items.id} AND al2.event_type = 'ITEM_SENT_TO_KARIGAR' AND al2.firm_id = ${items.firmId})`
          )
        )
      )
      .leftJoin(
        itemEvents,
        and(
          eq(itemEvents.itemId, items.id),
          eq(itemEvents.eventType, 'ITEM_SENT_TO_KARIGAR'),
          eq(itemEvents.firmId, items.firmId),
          eq(
            itemEvents.timestamp,
            sql`(SELECT MAX(ie2.timestamp) FROM item_events ie2 WHERE ie2.item_id = ${items.id} AND ie2.event_type = 'ITEM_SENT_TO_KARIGAR' AND ie2.firm_id = ${items.firmId})`
          )
        )
      )
      .where(and(eq(items.firmId, firmId), eq(items.status, 'SENT_TO_KARIGAR')))
      .orderBy(desc(items.updatedAt));

    const seen = new Set<string>();
    const result: KarigarIssuedItem[] = [];

    for (const r of rows) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);

      let karigarName: string | null = null;
      let payloadKarigarId: string | null = null;
      if (r.payload) {
        try {
          const p = typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload;
          if (p.karigarName) karigarName = p.karigarName;
          if (p.karigarId) payloadKarigarId = p.karigarId;
        } catch {
          // ignore payload parse errors
        }
      }

      result.push({
        id: r.id,
        sku: r.sku,
        barcode: r.barcode,
        designName: r.designName,
        metal: r.metal as Metal,
        purityPercent: Number(r.purityPercent),
        purityKarat: Number(r.purityKarat) || 0,
        grossWeightMg: Number(r.grossWeightMg),
        netWeightMg: Number(r.netWeightMg),
        karigarName,
        karigarId: r.karigarId ?? payloadKarigarId ?? null,
        updatedAt: r.updatedAt,
      });
    }

    return result;
  },

  // Screen B: Serialized Designs Under Category
  async getDesignsByCategory(first: string, second: string): Promise<DesignCategoryStockResult[]> {
    const results = await db
      .select({
        designId: designs.id,
        designName: designs.name,
        metal: designs.metal,
        purityPercent: items.purityPercent,
        purityKarat: items.purityKarat,
        availableCount: sql<number>`COUNT(${items.id})`,
        totalNetWeightMg: sql<number>`SUM(${items.netWeightMg})`,
      })
      .from(designs)
      .innerJoin(
        items,
        and(
          eq(items.designId, designs.id),
          eq(items.status, 'AVAILABLE'),
          or(
            and(eq(items.firmId, first), eq(items.categoryId, second)),
            and(eq(items.firmId, second), eq(items.categoryId, first))
          )
        )
      )
      .where(
        and(or(eq(designs.firmId, first), eq(designs.firmId, second)), eq(designs.isActive, 1))
      )
      .groupBy(designs.id, items.purityPercent)
      .orderBy(sql`${designs.name} COLLATE NOCASE ASC`, desc(items.purityPercent));

    return results.map((r) => ({
      designId: r.designId,
      designName: r.designName,
      metal: r.metal as Metal,
      purityPercent: Number(r.purityPercent),
      purityKarat: Number(r.purityKarat) || 0,
      availableCount: Number(r.availableCount) || 0,
      totalNetWeightMg: Number(r.totalNetWeightMg) || 0,
    }));
  },

  // Screen C: Individual Serialized Items Under Design (excludes phantoms)
  async getItemsByDesign(
    first: string,
    second: string,
    purityPercent?: number
  ): Promise<ItemSearchResult[]> {
    const conditions = [
      or(
        and(eq(items.firmId, first), eq(items.designId, second)),
        and(eq(items.firmId, second), eq(items.designId, first))
      ),
      eq(items.status, 'AVAILABLE'),
    ];

    if (purityPercent !== undefined && purityPercent !== null && !isNaN(purityPercent)) {
      conditions.push(sql`ABS(${items.purityPercent} - ${purityPercent}) < 0.05`);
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
      .innerJoin(designs, and(eq(designs.id, items.designId), eq(designs.firmId, items.firmId)))
      .innerJoin(
        categories,
        and(eq(categories.id, items.categoryId), eq(categories.firmId, items.firmId))
      )
      .where(and(...conditions))
      .orderBy(desc(items.purityPercent), asc(items.sizeValue), desc(items.createdAt));

    return results.map((r) => ({
      ...r,
      metal: r.metal as Metal,
      status: r.status as 'AVAILABLE' | 'PHANTOM_AVAILABLE',
      sizeUnit: r.sizeUnit as 'INCH' | 'MM' | 'CM' | 'RING_SIZE' | null,
    }));
  },

  async getDraftItems(firmId: string): Promise<ItemSearchResult[]> {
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
      .leftJoin(designs, and(eq(designs.id, items.designId), eq(designs.firmId, items.firmId)))
      .leftJoin(
        categories,
        and(eq(categories.id, items.categoryId), eq(categories.firmId, items.firmId))
      )
      .where(and(eq(items.firmId, firmId), eq(items.status, 'DRAFT')))
      .orderBy(desc(items.createdAt));

    return results.map((r) => ({
      ...r,
      designName: r.designName || 'Unknown Design',
      categoryName: r.categoryName || 'Unknown Category',
      metal: r.metal as Metal,
      status: r.status as 'AVAILABLE' | 'PHANTOM_AVAILABLE' | 'DRAFT',
      sizeUnit: r.sizeUnit as 'INCH' | 'MM' | 'CM' | 'RING_SIZE' | null,
    }));
  },

  async getItemWithNames(
    firmId: string,
    itemId: string
  ): Promise<Omit<ItemDetail, 'timeline'> | null> {
    const [result] = await db
      .select({
        item: items,
        designName: designs.name,
        categoryName: categories.name,
      })
      .from(items)
      .innerJoin(designs, and(eq(designs.id, items.designId), eq(designs.firmId, items.firmId)))
      .innerJoin(
        categories,
        and(eq(categories.id, items.categoryId), eq(categories.firmId, items.firmId))
      )
      .where(and(eq(items.id, itemId), eq(items.firmId, firmId)))
      .limit(1);

    if (!result) return null;

    return {
      ...result.item,
      metal: result.item.metal as Metal,
      status: result.item.status as StockStatus,
      designName: result.designName,
      categoryName: result.categoryName,
      saleInvoiceId: result.item.saleInvoiceId ?? null,
      purchaseInvoiceId: result.item.purchaseInvoiceId ?? null,
      barcodeReprintRequired: Boolean(result.item.barcodeReprintRequired),
    };
  },

  // FIX-TIMELINE-FANOUT-1 (v2.41): Two indexed queries paired per eventType — zero cartesian fan-out
  async getItemTimeline(firmId: string, itemId: string): Promise<ItemTimelineEvent[]> {
    const [eventRows, auditRows] = await Promise.all([
      db
        .select({
          id: itemEvents.id,
          eventType: itemEvents.eventType,
          severity: itemEvents.severity,
          timestamp: itemEvents.timestamp,
          oldValue: itemEvents.oldValue,
          newValue: itemEvents.newValue,
          reason: itemEvents.reason,
          performedBy: itemEvents.performedBy,
          karigarId: itemEvents.karigarId,
        })
        .from(itemEvents)
        .where(and(eq(itemEvents.itemId, itemId), eq(itemEvents.firmId, firmId)))
        .orderBy(asc(itemEvents.timestamp)),
      db
        .select({
          eventType: auditLogs.eventType,
          payload: auditLogs.payload,
        })
        .from(auditLogs)
        .where(and(eq(auditLogs.entityId, itemId), eq(auditLogs.firmId, firmId)))
        .orderBy(asc(auditLogs.createdAt)),
    ]);

    return buildTimelineFromRows(eventRows, auditRows);
  },

  async getItemDetail(firmId: string, itemId: string): Promise<ItemDetail | null> {
    const item = await this.getItemWithNames(firmId, itemId);
    if (!item) return null;
    const timeline = await this.getItemTimeline(firmId, itemId);
    return { ...item, timeline };
  },
};
