// services/phase4/goldIntelligenceRestoreService.ts
// Phase 4 v1.38 STEP 21: Metal Intelligence Restore Extension Service
// RESTORE — Delete order (reverse FK, 8 Phase 4 tables):
//   metal_fy_balances -> karigar_returns -> karigar_issues -> melt_batch_inputs ->
//   melt_batches -> refinery_output_lots -> refinery_batch_lots -> refinery_batches
// RESTORE — Insert order (FK-safe, 8 Phase 4 tables; fine_stock_movements restored BEFORE these):
//   refinery_batches -> refinery_batch_lots -> refinery_output_lots -> melt_batches ->
//   melt_batch_inputs -> karigar_issues -> karigar_returns -> metal_fy_balances
// Decision D10: NEVER calls assertNotInSafeMode().
// FIX-P4-BACKUP-GST-1: Legacy gstConfig key in schemaVersion 9 backups is accepted and skipped.

import {
  refineryBatches,
  refineryBatchLots,
  refineryOutputLots,
  meltBatches,
  meltBatchInputs,
  karigarIssues,
  karigarReturns,
  metalFyBalances,
} from '@/db/schema/phase4_gold_intelligence';
import {
  registerRestoreHandler,
  registerRestoreWarningProvider,
} from '@/services/phase1/backupService';
import db, { db as dbNamed } from '@/db/client';

type DbOrTx = any;
const INSERT_CHUNK_SIZE = 100;

function getDb(customTx?: any): DbOrTx {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

function resolveRows(
  payload: Record<string, any>,
  camelKey: string,
  snakeKey: string
): any[] {
  const tables = payload?.tables || {};
  const rows = payload?.[camelKey] ?? payload?.[snakeKey] ?? tables?.[camelKey] ?? tables?.[snakeKey];
  return Array.isArray(rows) ? rows : [];
}

/**
 * Returns Phase 4 schema version restore warning per STEP 21 (v1.38).
 */
export function getPhase4RestoreWarning(schemaVersion: number): string | null {
  if (schemaVersion === 5) {
    return (
      'This backup was created before Metal Intelligence features were available.\n' +
      'Refinery batches, melt batches, and karigar issue history will NOT be in this backup.\n' +
      'All current Phase 4 data will be permanently lost on restore.'
    );
  }
  if (schemaVersion < 5) {
    return (
      `This backup was created before Metal Intelligence features were available (schema v${schemaVersion} < 5).\n` +
      'Earlier phase warning escalation applies; refinery batches, melt batches, and karigar issue history will NOT be in this backup.\n' +
      'All current Phase 4 data will be permanently lost on restore.'
    );
  }
  if (schemaVersion <= 9) {
    return 'Opening metal balances are not in this backup. They will show as 0 for the current financial year.';
  }
  if (schemaVersion === 10) {
    return 'Refinery, melt and karigar metal records are not in this backup. They start empty.';
  }
  return null;
}

/**
 * Clears all 8 Phase 4 tables in strict reverse-FK order:
 * metal_fy_balances -> karigar_returns -> karigar_issues -> melt_batch_inputs ->
 * melt_batches -> refinery_output_lots -> refinery_batch_lots -> refinery_batches
 */
export function clearGoldIntelligenceData(tx: DbOrTx): void {
  const targetTx = getDb(tx);

  const deleteOrder = [
    metalFyBalances,
    karigarReturns,
    karigarIssues,
    meltBatchInputs,
    meltBatches,
    refineryOutputLots,
    refineryBatchLots,
    refineryBatches,
  ];

  for (const table of deleteOrder) {
    try {
      targetTx.delete(table).run();
    } catch {
      // Table may not exist yet on pre-Phase-4 test fixtures
    }
  }
}

export const clearMetalIntelligenceData = clearGoldIntelligenceData;

/**
 * Restores all 8 Phase 4 tables in strict FK-safe insert order:
 * refinery_batches -> refinery_batch_lots -> refinery_output_lots -> melt_batches ->
 * melt_batch_inputs -> karigar_issues -> karigar_returns -> metal_fy_balances
 *
 * Accepts flat camelCase keys (v1.22–v1.38) with legacy snake_case / nested fallback.
 * Silently ignores any legacy gstConfig key present in schemaVersion 9 backups (FIX-P4-BACKUP-GST-1).
 */
export function restoreGoldIntelligenceData(tx: DbOrTx, payload: Record<string, any>): void {
  const targetTx = getDb(tx);
  if (!payload || typeof payload !== 'object') return;

  const insertOrder: Array<{ table: any; camelKey: string; snakeKey: string }> = [
    { table: refineryBatches, camelKey: 'refineryBatches', snakeKey: 'refinery_batches' },
    { table: refineryBatchLots, camelKey: 'refineryBatchLots', snakeKey: 'refinery_batch_lots' },
    { table: refineryOutputLots, camelKey: 'refineryOutputLots', snakeKey: 'refinery_output_lots' },
    { table: meltBatches, camelKey: 'meltBatches', snakeKey: 'melt_batches' },
    { table: meltBatchInputs, camelKey: 'meltBatchInputs', snakeKey: 'melt_batch_inputs' },
    { table: karigarIssues, camelKey: 'karigarIssues', snakeKey: 'karigar_issues' },
    { table: karigarReturns, camelKey: 'karigarReturns', snakeKey: 'karigar_returns' },
    { table: metalFyBalances, camelKey: 'metalFyBalances', snakeKey: 'metal_fy_balances' },
  ];

  for (const entry of insertOrder) {
    const rows = resolveRows(payload, entry.camelKey, entry.snakeKey);
    for (let i = 0; i < rows.length; i += INSERT_CHUNK_SIZE) {
      targetTx.insert(entry.table).values(rows.slice(i, i + INSERT_CHUNK_SIZE)).run();
    }
  }
}

export const restoreMetalIntelligenceData = restoreGoldIntelligenceData;

// Automatically register Phase 4 extension with Phase 1 restoreService
registerRestoreHandler('phase4_gold_intelligence', {
  clear: clearGoldIntelligenceData,
  restore: restoreGoldIntelligenceData,
});
registerRestoreWarningProvider('phase4_gold_intelligence', getPhase4RestoreWarning);

export const goldIntelligenceRestoreService = {
  clearGoldIntelligenceData,
  clearMetalIntelligenceData,
  restoreGoldIntelligenceData,
  restoreMetalIntelligenceData,
  getPhase4RestoreWarning,
};

export const metalIntelligenceRestoreService = goldIntelligenceRestoreService;

export default goldIntelligenceRestoreService;
