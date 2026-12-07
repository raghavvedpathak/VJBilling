// services/phase1/fyService.ts — Phase 1 v8.1 & Phase 2 v2.59 Financial Year Core Service
// Implements Step 5 (RESOLVE-TRANSACTION-FYID), Step 5.5 (CLOSE-FY-FLOW), FIX-V710-3/4,
// FIX-V715-15, and Phase 2 FIX-HOOKIDEM-1 (v2.41: idempotent registerFYCloseHook).

import db, { db as dbNamed } from '@/db/client';
import { eq, and, lte, gte } from 'drizzle-orm';
import { financialYears, FYStatus } from '@/db/schema';
import { fyRepository } from '@/repositories/phase1/fyRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { auditArchiveIndexRepository } from '@/repositories/phase1/auditArchiveIndexRepository';
import { now } from '@/utils/now';
import * as Crypto from 'expo-crypto';
import type {
  DrizzleTransaction,
  FinancialYear,
  FYCloseHook,
  FYCloseHookResult,
} from '@/types/phase1/fy.types';
import { ERR } from '@/constants/errorCodes';

export type { FYCloseHook, FYCloseHookResult };

type DbOrTx = any;

function getDb(customTx?: any): DbOrTx {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

export const fyCloseHooks: Array<FYCloseHook> = [];

// FIX-HOOKIDEM-1 (v2.41): Idempotent — registering the same hook function twice is a no-op
export function registerFYCloseHook(fn: FYCloseHook): void {
  if (!fyCloseHooks.includes(fn)) {
    fyCloseHooks.push(fn);
  }
}

export function clearFYCloseHooks(): void {
  fyCloseHooks.length = 0;
}

/**
 * Core Phase 1/2 Year-End status finalizer (runs inside caller's safeTransaction).
 * Updates FY status to CLOSED, logs FY_CLOSED, inserts audit_archive_index, and logs FY_ARCHIVE_INDEXED.
 * NOTE (FIX-V710-4 / FIX-CLOSEFY-AUDITGATE-1): Never runs DELETE FROM audit_logs inside tx.
 * The async closeFY() orchestrator calls purgeExpiredAuditLogs() after commit & lease release.
 */
export function closeCoreFY(
  tx: DrizzleTransaction,
  firmId: string,
  fyId: string,
  resolvedDeviceId?: string,
  skipHooks: boolean = false
): void {
  const targetTx = getDb(tx);
  const fy =
    fyRepository.getById(targetTx, firmId, fyId) ??
    fyRepository.getById(targetTx, fyId, firmId) ??
    fyRepository.getById(targetTx, fyId);

  if (!fy || fy.firmId !== firmId) throw new Error(ERR.FY_OWNERSHIP_MISMATCH);
  if (fy.status !== 'ACTIVE') throw new Error(ERR.FY_NOT_ACTIVE);

  if (typeof (fyRepository as any).close === 'function') {
    (fyRepository as any).close(targetTx, fyId, firmId);
  } else if ((fyRepository as any).updateStatus.length >= 4) {
    (fyRepository as any).updateStatus(targetTx, fyId, firmId, 'CLOSED');
  } else {
    (fyRepository as any).updateStatus(targetTx, fyId, 'CLOSED');
  }

  if (!skipHooks) {
    for (const hook of fyCloseHooks) {
      try {
        hook(targetTx, firmId, fyId);
      } catch (err) {
        console.error('[closeCoreFY] FY close hook error:', err);
      }
    }
  }

  const deviceId = resolvedDeviceId || 'DEV-DEVICE-ID';
  const closedAt = now();

  auditRepository.log(targetTx, {
    eventType: 'FY_CLOSED',
    firmId,
    entityId: fyId,
    deviceId,
    payload: { fyId, fyLabel: fy.label, closedAt },
  });

  const auditRowCount = auditArchiveIndexRepository.countByFirmAndFY(targetTx, firmId, fyId, fy);
  auditArchiveIndexRepository.insert(targetTx, {
    id: Crypto.randomUUID(),
    firmId,
    fyId,
    fyLabel: fy.label,
    archiveDate: closedAt,
    rowCount: auditRowCount,
    storageRef: null,
  });

  auditRepository.log(targetTx, {
    eventType: 'FY_ARCHIVE_INDEXED',
    firmId,
    entityId: fyId,
    deviceId,
    payload: { fyId, fyLabel: fy.label, rowCount: auditRowCount },
  });
}

export function resolveTransactionFyId(
  firmId: string,
  entryDate: string,
  dbOrTx?: any
): string {
  if (typeof (fyRepository as any).resolveTransactionFyId === 'function') {
    return (fyRepository as any).resolveTransactionFyId(firmId, entryDate, dbOrTx);
  }

  const target = getDb(dbOrTx);
  const cleanDate = entryDate.length > 10 ? entryDate.slice(0, 10) : entryDate;
  const rows =
    target
      .select()
      .from(financialYears)
      .where(
        and(
          eq(financialYears.firmId, firmId),
          eq(financialYears.status, FYStatus.ACTIVE),
          lte(financialYears.startDate, cleanDate),
          gte(financialYears.endDate, cleanDate)
        )
      )
      .limit(1)
      .all?.() ?? [];

  if (!rows || rows.length === 0) {
    throw new Error(ERR.ENTRY_DATE_IN_CLOSED_FY);
  }

  return rows[0].id;
}

export async function getActiveFY(firmId: string): Promise<FinancialYear | null> {
  return fyRepository.getActiveFY(firmId);
}

export function createInitialFY(firmId: string, tx?: any): FinancialYear {
  return fyRepository.createInitialFY(firmId, tx);
}

export const fyCoreService = {
  getActiveFY,
  createInitialFY,
  resolveTransactionFyId,
  registerFYCloseHook,
  clearFYCloseHooks,
  closeCoreFY,
};

export const fyService = fyCoreService;
export default fyService;
