// services/phase4/goldIntelligenceBackupService.ts
// Phase 4 v1.38 STEP 21: Metal Intelligence Backup Extension Service
// Exports ONLY the 8 Phase 4 tables (flat camelCase keys).
// Cross-phase full payload assembly lives in centralBackupService.ts.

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
import { registerBackupExporter } from '@/services/phase1/backupService';
import db, { db as dbNamed } from '@/db/client';

type DbOrTx = any;

function getDb(customTx?: any): DbOrTx {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

function safeSelectAll<T>(targetTx: any, schemaTable: any): T[] {
  try {
    return targetTx.select().from(schemaTable).all() || [];
  } catch {
    return [];
  }
}

export interface MetalIntelligenceBackupPayload {
  refineryBatches: (typeof refineryBatches.$inferSelect)[];
  refineryBatchLots: (typeof refineryBatchLots.$inferSelect)[];
  refineryOutputLots: (typeof refineryOutputLots.$inferSelect)[];
  meltBatches: (typeof meltBatches.$inferSelect)[];
  meltBatchInputs: (typeof meltBatchInputs.$inferSelect)[];
  karigarIssues: (typeof karigarIssues.$inferSelect)[];
  karigarReturns: (typeof karigarReturns.$inferSelect)[];
  metalFyBalances: (typeof metalFyBalances.$inferSelect)[];
}

export type GoldIntelligenceBackupPayload = MetalIntelligenceBackupPayload;

/**
 * Reads all 8 Phase 4 Metal Intelligence tables synchronously inside the active backup transaction.
 * Flat camelCase keys matching STEP 21 (FIX-P4-BACKUP-3 / FIX-P4-OPENBAL-1).
 */
export function exportGoldIntelligenceData(tx: DbOrTx): MetalIntelligenceBackupPayload {
  const targetTx = getDb(tx);

  return {
    refineryBatches: safeSelectAll(targetTx, refineryBatches),
    refineryBatchLots: safeSelectAll(targetTx, refineryBatchLots),
    refineryOutputLots: safeSelectAll(targetTx, refineryOutputLots),
    meltBatches: safeSelectAll(targetTx, meltBatches),
    meltBatchInputs: safeSelectAll(targetTx, meltBatchInputs),
    karigarIssues: safeSelectAll(targetTx, karigarIssues),
    karigarReturns: safeSelectAll(targetTx, karigarReturns),
    metalFyBalances: safeSelectAll(targetTx, metalFyBalances),
  };
}

export const exportMetalIntelligenceData = exportGoldIntelligenceData;

/**
 * Returns record counts for all 8 Phase 4 tables.
 */
export function getGoldIntelligenceRecordCounts(tx?: DbOrTx): Record<string, number> {
  const data = exportGoldIntelligenceData(tx);
  return {
    refineryBatches: data.refineryBatches.length,
    refineryBatchLots: data.refineryBatchLots.length,
    refineryOutputLots: data.refineryOutputLots.length,
    meltBatches: data.meltBatches.length,
    meltBatchInputs: data.meltBatchInputs.length,
    karigarIssues: data.karigarIssues.length,
    karigarReturns: data.karigarReturns.length,
    metalFyBalances: data.metalFyBalances.length,
  };
}

export const getMetalIntelligenceRecordCounts = getGoldIntelligenceRecordCounts;

// Automatically register Phase 4 extension with Phase 1 backupService
registerBackupExporter('phase4_gold_intelligence', exportGoldIntelligenceData);

export const goldIntelligenceBackupService = {
  exportGoldIntelligenceData,
  exportMetalIntelligenceData,
  getGoldIntelligenceRecordCounts,
  getMetalIntelligenceRecordCounts,
};

export const metalIntelligenceBackupService = goldIntelligenceBackupService;

export default goldIntelligenceBackupService;
