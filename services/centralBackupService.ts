// services/centralBackupService.ts
// Central Backup Coordinator across Phases 1–4.
// Registers all phase backup exporters in deterministic dependency order (Phase 2 -> Phase 3 -> Phase 4),
// owns cross-phase full payload assembly (without polluting individual phase backup files),
// and delegates encrypted .vjb creation to Phase 1 backupService.

import quickCrypto from 'react-native-quick-crypto';
import db, { db as dbNamed } from '@/db/client';
import { BACKUP_SCHEMA_VERSION } from '@/constants';
import {
  backupService,
  exportPhase1Data,
  createBackup,
  pruneAutoBackups,
  getBackupExporters,
  getOrCreateSafFolder,
  safLeafName,
  type BackupResult,
  type BackupOptions,
  type BackupInnerPayload,
  type BackupEnvelope,
} from '@/services/phase1/backupService';
import {
  autoBackupService,
  isAutoBackupDue,
  runAutoBackupIfDue,
  registerAutoBackupTask,
  unregisterAutoBackupTask,
  setAutoBackupEnabled,
} from '@/services/phase1/autoBackupService';
import {
  inventoryBackupService,
  exportInventoryData,
  getInventoryRecordCounts,
} from '@/services/phase2/inventoryBackupService';
import {
  billingBackupService,
  exportBillingData,
} from '@/services/phase3/billingBackupService';
import {
  goldIntelligenceBackupService,
  metalIntelligenceBackupService,
  exportGoldIntelligenceData,
  getGoldIntelligenceRecordCounts,
} from '@/services/phase4/goldIntelligenceBackupService';

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

export function getRegisteredBackupExporterIds(): string[] {
  return Array.from(getBackupExporters().keys());
}

export function getAllBackupRecordCounts(tx?: any): {
  phase2: Record<string, number>;
  phase4: Record<string, number>;
} {
  return {
    phase2: getInventoryRecordCounts(tx),
    phase4: getGoldIntelligenceRecordCounts(tx),
  };
}

/**
 * Assembles the canonical flat camelCase STEP 21 plaintext backup payload across Phases 1–4.
 * Collects Phase 1 data from exportPhase1Data() and all registered Phase 2–4 exporters.
 */
export function assembleFullBackupPayload(
  tx?: any,
  _defaultFirmId?: string
): Record<string, any> {
  const targetTx = getDb(tx);
  const exportedAt = new Date().toISOString();
  const { writerLeases: _ignoredLeases, ...phase1Data } = exportPhase1Data(targetTx);

  const payload: Record<string, any> = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt,
    ...phase1Data,
  };

  for (const [id, exporter] of getBackupExporters().entries()) {
    try {
      Object.assign(payload, exporter(targetTx));
    } catch (err) {
      console.warn(`[CentralBackup] Extension '${id}' assemble skipped:`, err);
    }
  }

  const checksum = quickCrypto
    .createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('hex');

  return {
    schemaVersion: payload.schemaVersion,
    exportedAt: payload.exportedAt,
    checksum,
    ...payload,
  };
}

export const centralBackupService = {
  createBackup,
  pruneAutoBackups,
  getOrCreateSafFolder,
  safLeafName,
  isAutoBackupDue,
  runAutoBackupIfDue,
  registerAutoBackupTask,
  unregisterAutoBackupTask,
  setAutoBackupEnabled,
  getRegisteredExporterIds: getRegisteredBackupExporterIds,
  exportPhase1Data,
  exportInventoryData,
  exportBillingData,
  exportGoldIntelligenceData,
  assembleFullBackupPayload,
  assembleBackupPayload: assembleFullBackupPayload,
  assembleGoldIntelligenceBackupPayload: assembleFullBackupPayload,
  assembleMetalIntelligenceBackupPayload: assembleFullBackupPayload,
  getAllBackupRecordCounts,
  phases: {
    phase1: backupService,
    phase1Auto: autoBackupService,
    phase2: inventoryBackupService,
    phase3: billingBackupService,
    phase4: goldIntelligenceBackupService,
    phase4Alias: metalIntelligenceBackupService,
  },
};

export type { BackupResult, BackupOptions, BackupInnerPayload, BackupEnvelope };
export default centralBackupService;
