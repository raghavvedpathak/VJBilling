// services/phase2/inventoryRestoreService.ts — Phase 2 v2.62 Canonical Inventory Restore Service
// Handles atomic deletion and restoration of all 15 Phase 2 tables in strict FK dependency order
// (FIX-FKON-RESTORE-ORDER-1 v2.50, FIX-P2-FINESTOCK-1 v2.60).

import {
  categories,
  designs,
  designPurityThresholds,
  stones,
  hsnCodes,
  items,
  itemEvents,
  gemstoneLots,
  designCategoryMap,
  sequenceCounters,
  oldMetalLots,
  urdPurchases,
  looseStockLots,
  looseStockEvents,
  fineStockMovements,
} from '@/db/schema/phase2_inventory';
import { CANONICAL_HSN_CODES } from '@/db/seed';
import { registerRestoreHandler } from '@/services/phase1/backupService';
import db, { db as dbNamed } from '@/db/client';

type DbOrTx = any;

const INSERT_CHUNK_SIZE = 25;

function getDb(customTx?: any): DbOrTx {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

function getRows(payload: Record<string, any>, key: string): any[] {
  const direct = payload[key];
  if (Array.isArray(direct) && direct.length > 0) return direct;
  const nested = payload.tables?.[key];
  if (Array.isArray(nested) && nested.length > 0) return nested;
  return [];
}

function insertChunked(tx: DbOrTx, table: any, rows: any[]): void {
  if (!rows.length) return;
  for (let i = 0; i < rows.length; i += INSERT_CHUNK_SIZE) {
    tx.insert(table).values(rows.slice(i, i + INSERT_CHUNK_SIZE)).run();
  }
}

/**
 * Clears all 15 Phase 2 inventory tables in reverse dependency order (children first).
 */
export function clearInventoryData(tx: DbOrTx): void {
  const targetTx = getDb(tx);

  // Child tables deleted before parent tables to satisfy PRAGMA foreign_keys = ON
  targetTx.delete(fineStockMovements).run();
  targetTx.delete(looseStockEvents).run();
  targetTx.delete(looseStockLots).run();
  targetTx.delete(urdPurchases).run();
  targetTx.delete(oldMetalLots).run();
  targetTx.delete(sequenceCounters).run();
  targetTx.delete(designCategoryMap).run();
  targetTx.delete(gemstoneLots).run();
  targetTx.delete(itemEvents).run();
  targetTx.delete(items).run();
  targetTx.delete(designPurityThresholds).run();
  targetTx.delete(hsnCodes).run();
  targetTx.delete(stones).run();
  targetTx.delete(designs).run();
  targetTx.delete(categories).run();
}

/**
 * Inserts all 15 Phase 2 inventory tables in dependency order (parents first).
 * Chunks inserts to stay safely under SQLITE_MAX_VARIABLE_NUMBER on large inventories.
 */
export function restoreInventoryData(tx: DbOrTx, payload: Record<string, any>): void {
  const targetTx = getDb(tx);

  // 1. Categories & Designs
  insertChunked(targetTx, categories, getRows(payload, 'categories'));
  insertChunked(targetTx, designs, getRows(payload, 'designs'));
  insertChunked(targetTx, designPurityThresholds, getRows(payload, 'designPurityThresholds'));

  // 2. Loose stock lots (after designs & categories)
  insertChunked(targetTx, looseStockLots, getRows(payload, 'looseStockLots'));

  // 3. Stones & HSN codes (re-seed canonical Chapter 71 HSN codes if restoring a legacy backup without them)
  insertChunked(targetTx, stones, getRows(payload, 'stones'));
  const hsnRows = getRows(payload, 'hsnCodes');
  if (hsnRows.length > 0) {
    insertChunked(targetTx, hsnCodes, hsnRows);
  } else {
    const seededAt = new Date().toISOString();
    insertChunked(
      targetTx,
      hsnCodes,
      CANONICAL_HSN_CODES.map((h) => ({
        id: `hsn_${h.code}`,
        code: h.code,
        description: h.description,
        chapter: '71',
        isActive: 1,
        createdAt: seededAt,
      }))
    );
  }

  // 4. Items, Item Events, and Loose Stock Events
  insertChunked(targetTx, items, getRows(payload, 'items'));
  insertChunked(targetTx, itemEvents, getRows(payload, 'itemEvents'));
  insertChunked(targetTx, looseStockEvents, getRows(payload, 'looseStockEvents'));

  // 5. Gemstones, Cross-references, Sequence Counters
  insertChunked(targetTx, gemstoneLots, getRows(payload, 'gemstoneLots'));
  insertChunked(targetTx, designCategoryMap, getRows(payload, 'designCategoryMap'));
  insertChunked(targetTx, sequenceCounters, getRows(payload, 'sequenceCounters'));

  // 6. Old Metal Lots (supports backward compatibility with legacy 'oldGoldLots' backups)
  const lots = getRows(payload, 'oldMetalLots');
  insertChunked(targetTx, oldMetalLots, lots.length > 0 ? lots : getRows(payload, 'oldGoldLots'));

  // 7. URD Purchases (after old_metal_lots & financial_years) & Fine Stock Movements
  insertChunked(targetTx, urdPurchases, getRows(payload, 'urdPurchases'));
  insertChunked(targetTx, fineStockMovements, getRows(payload, 'fineStockMovements'));
}

const PHASE2_ARRAY_KEYS = [
  'categories',
  'designs',
  'designPurityThresholds',
  'stones',
  'hsnCodes',
  'items',
  'itemEvents',
  'gemstoneLots',
  'designCategoryMap',
  'sequenceCounters',
  'oldMetalLots',
  'oldGoldLots',
  'urdPurchases',
  'looseStockLots',
  'looseStockEvents',
  'fineStockMovements',
] as const;

/**
 * Validates that an inventory backup payload conforms to Phase 2 v2.62 expectations.
 */
export function validateInventoryPayload(payload: Record<string, any>): boolean {
  if (!payload || typeof payload !== 'object') return false;
  for (const key of PHASE2_ARRAY_KEYS) {
    if (payload[key] !== undefined && !Array.isArray(payload[key])) return false;
  }
  return true;
}

// Register Phase 2 extension with Phase 1 backupService / restoreService
registerRestoreHandler('phase2_inventory', {
  clear: clearInventoryData,
  restore: restoreInventoryData,
});

export const inventoryRestoreService = {
  clearInventoryData,
  restoreInventoryData,
  validateInventoryPayload,
};

export default inventoryRestoreService;
