// services/phase2/fyInventoryService.ts — Phase 2 v2.62 Canonical Inventory FY Service
// Implements STEP 5.5, P2-13 FY close hook summing + silver block (v2.39/v2.42/v2.49),
// FIX-CLOSEFY-PURGECALL-1 (v2.43), FIX-SAFETX-1 (v2.50), FIX-FYCLOSE-DRAFTURD-1 (v2.58),
// and FIX-P2-FINESTOCK-1 (v2.60: adds fine_stock_movements balance per metal to open-lot fine).

import db from '@/db/client';
import { safeTransaction } from '@/db/safeTransaction';
import { fyRepository } from '@/repositories/phase1/fyRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { fyInventoryRepository } from '@/repositories/phase2/fyInventoryRepository';
import { urdPurchaseRepository } from '@/repositories/phase2/urdPurchaseRepository';
import { fineStockService } from '@/services/phase2/fineStockService';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { phase2VerifyService } from '@/services/phase2/inventoryVerifyService';
import { fyCoreService, fyCloseHooks } from '@/services/phase1/fyService';
import { getDeviceId } from '@/utils/deviceId';
import { now } from '@/utils/now';
import type {
  DrizzleTransaction,
  FYCloseHookResult,
  VerifyIssue,
} from '@/types/phase2/phase2.types';
import { ERR } from '@/constants/errorCodes';

const PHANTOM_VERIFY_CODE = 'FY_CLOSE_BLOCKED_PHANTOM_ITEMS';

type NestedFYCloseHookResult = {
  GOLD?: { karigarOutstandingFineMg?: number; refineryOutstandingFineMg?: number };
  SILVER?: { karigarOutstandingFineMg?: number; refineryOutstandingFineMg?: number };
};

export function computeFYInventoryBalances(tx: DrizzleTransaction, firmId: string) {
  return fyInventoryRepository.getYearEndFineBalances(tx, firmId);
}

/**
 * Pre-close checks verifying FY ownership/status, zero DRAFT items, zero DRAFT URDs (v2.58),
 * zero unreconciled phantoms, and zero CRITICAL verify findings.
 */
export async function preCloseChecks(
  fyId: string,
  firmId: string
): Promise<{ canClose: boolean; issues: VerifyIssue[] }> {
  const issues: VerifyIssue[] = [];

  const fy =
    (await fyRepository.getById(fyId, firmId)) ??
    (await fyRepository.getById(firmId, fyId)) ??
    (await fyRepository.getById(fyId));

  if (!fy || fy.firmId !== firmId) {
    issues.push({
      code: ERR.FY_OWNERSHIP_MISMATCH,
      severity: 'CRITICAL',
      message: 'Financial year does not belong to this firm',
    });
    return { canClose: false, issues };
  }

  if (fy.status !== 'ACTIVE') {
    issues.push({
      code: ERR.FY_NOT_ACTIVE,
      severity: 'CRITICAL',
      message: 'Financial year is not in ACTIVE status',
    });
  }

  // Blocking condition 1: DRAFT items (resolve via publish or deleteItem())
  const draftCount = fyInventoryRepository.getDraftItemCount(db, firmId);
  if (draftCount > 0) {
    issues.push({
      code: ERR.FY_CLOSE_BLOCKED_DRAFT_ITEMS,
      severity: 'CRITICAL',
      message: `${draftCount} DRAFT item(s) exist. Publish or delete via deleteItem() before closing FY.`,
    });
  }

  // Blocking condition 2 (FIX-FYCLOSE-DRAFTURD-1, v2.58): DRAFT URD purchases in this FY
  const draftUrds = await urdPurchaseRepository.findDraftByFyId(firmId, fyId);
  if (draftUrds.length > 0) {
    issues.push({
      code: ERR.FY_CLOSE_BLOCKED_DRAFT_URDS,
      severity: 'CRITICAL',
      message: `${draftUrds.length} DRAFT URD purchase(s) exist in this FY. Confirm or cancel them before closing FY.`,
    });
  }

  // Blocking condition 3: Phantom items + other CRITICAL verify issues
  const verifyResult = await phase2VerifyService.runVerify(firmId);
  const criticalIssues = verifyResult.filter((i: VerifyIssue) => i.severity === 'CRITICAL');

  const phantomBlock = criticalIssues.find((i: VerifyIssue) => i.code === PHANTOM_VERIFY_CODE);
  if (phantomBlock) {
    issues.push({
      code: PHANTOM_VERIFY_CODE,
      severity: 'CRITICAL',
      message: phantomBlock.message,
    });
  }

  const remainingCritical = criticalIssues.filter((i: VerifyIssue) => i.code !== PHANTOM_VERIFY_CODE);
  if (remainingCritical.length > 0) {
    issues.push({
      code: ERR.FY_CLOSE_BLOCKED_CRITICAL_VERIFY,
      severity: 'CRITICAL',
      message: `${remainingCritical.length} CRITICAL verify issue(s) must be resolved first.`,
    });
  }

  // Non-blocking WARNING: karigar outstanding balances carry forward across FY
  try {
    const karigarBal = fyInventoryRepository.getKarigarOutstandingFineWeightMg(db, firmId);
    if (karigarBal > 0) {
      issues.push({
        code: 'KARIGAR_OUTSTANDING_BALANCE_CROSS_FY',
        severity: 'WARNING',
        message: `Karigars have ${karigarBal}mg fine metal outstanding. Balances will carry forward across FY.`,
      });
    }
  } catch {
    // Non-fatal advisory check
  }

  const hasCritical = issues.some((i: VerifyIssue) => i.severity === 'CRITICAL');
  return { canClose: !hasCritical, issues };
}

/**
 * Year-End Financial Year close orchestrator (STEP 5.5, v2.62).
 * Acquires LeaseType.WRITE, runs verify outside tx, executes all DB mutations synchronously inside
 * safeTransaction(), releases the lease, and runs one post-commit purgeExpiredAuditLogs() call.
 */
export async function closeFY(fyId: string, firmId: string): Promise<void> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  const leaseId = await leaseService.acquire('WRITE', firmId);
  let committed = false;

  try {
    // FIX-CLOSEFY-VERIFY-SYNC-1 (v1.82): async verify runs outside tx while WRITE lease is held
    const verifyIssues = await phase2VerifyService.runVerify(firmId);
    if (verifyIssues.some((i: VerifyIssue) => i.severity === 'CRITICAL')) {
      throw new Error(ERR.FY_CLOSE_BLOCKED_CRITICAL_VERIFY);
    }

    let deviceId: string;
    try {
      deviceId = getDeviceId();
    } catch {
      deviceId = 'DEV-DEVICE-ID';
    }

    // FIX-SAFETX-1 (v2.50): strictly synchronous safeTransaction() callback
    safeTransaction((tx) => {
      const fy =
        fyRepository.getById(tx, firmId, fyId) ??
        fyRepository.getById(tx, fyId, firmId) ??
        fyRepository.getById(tx, fyId);

      if (!fy || fy.firmId !== firmId) throw new Error(ERR.FY_OWNERSHIP_MISMATCH);
      if (fy.status !== 'ACTIVE') throw new Error(ERR.FY_NOT_ACTIVE);

      const draftCount = fyInventoryRepository.getDraftItemCount(tx, firmId);
      if (draftCount > 0) throw new Error(ERR.FY_CLOSE_BLOCKED_DRAFT_ITEMS);

      // FIX-FYCLOSE-DRAFTURD-1 (v2.58): block closing FY if any DRAFT URD exists in this year
      const draftUrds = urdPurchaseRepository.findDraftByFyId(tx, firmId, fyId);
      if (draftUrds.length > 0) throw new Error(ERR.FY_CLOSE_BLOCKED_DRAFT_URDS);

      // Open lot fine weights (RECEIVED + PENDING) + Fine Stock perpetual balance (FIX-P2-FINESTOCK-1 v2.60)
      const openGoldLotFineMg =
        fyInventoryRepository.getOpenGoldLotFineWeightMg(tx, firmId) +
        fineStockService.getBalanceTx(tx, firmId, 'GOLD');
      const openSilverLotFineMg =
        fyInventoryRepository.getOpenSilverLotFineWeightMg(tx, firmId) +
        fineStockService.getBalanceTx(tx, firmId, 'SILVER');

      // GAP-I4 + FIX-P2-FYHOOK-1 (v2.39) + FIX-KARIGAR-TESTGAP-1 (v2.19):
      // Supports both canonical v2.59 { GOLD, SILVER } and current Phase 4 flat hook return shapes.
      let karigarOutstandingFineMg = 0;
      let refineryOutstandingFineMg = 0;
      let silverKarigarOutstandingFineMg = 0;
      let silverRefineryOutstandingFineMg = 0;

      if (fyCloseHooks.length === 0) {
        console.warn(
          '[FY_CLOSE_NO_HOOKS] closeFY() running with zero registered FY close hooks — karigar/refinery opening fine balances default to 0.'
        );
      } else {
        for (const hook of fyCloseHooks) {
          const result = hook(tx as any, firmId, fyId) as
            | (FYCloseHookResult & NestedFYCloseHookResult)
            | void;
          if (!result || typeof result !== 'object') continue;

          if (result.GOLD || result.SILVER) {
            karigarOutstandingFineMg += Number(result.GOLD?.karigarOutstandingFineMg) || 0;
            refineryOutstandingFineMg += Number(result.GOLD?.refineryOutstandingFineMg) || 0;
            silverKarigarOutstandingFineMg += Number(result.SILVER?.karigarOutstandingFineMg) || 0;
            silverRefineryOutstandingFineMg +=
              Number(result.SILVER?.refineryOutstandingFineMg) || 0;
          } else {
            karigarOutstandingFineMg += Number(result.karigarOutstandingFineMg) || 0;
            refineryOutstandingFineMg += Number(result.refineryOutstandingFineMg) || 0;
            if (result.silver) {
              silverKarigarOutstandingFineMg += Number(result.silver.karigarOutstandingFineMg) || 0;
              silverRefineryOutstandingFineMg +=
                Number(result.silver.refineryOutstandingFineMg) || 0;
            }
          }
        }
      }

      const totalOpeningFineMg =
        karigarOutstandingFineMg + refineryOutstandingFineMg + openGoldLotFineMg;
      const silverTotalOpeningFineMg =
        silverKarigarOutstandingFineMg + silverRefineryOutstandingFineMg + openSilverLotFineMg;

      // FIX-FYCLOSE-AUDIT-SILVER-1 (v2.42) + FIX-STEPR-FYCLOSE-NAMES-1 (v2.49)
      auditRepository.log(tx, {
        eventType: 'FY_CLOSE_FINE_BALANCE',
        firmId,
        entityId: fyId,
        deviceId,
        payload: {
          fyId,
          closedAt: now(),
          fineBalanceComponents: {
            karigarOutstandingFineMg,
            refineryOutstandingFineMg,
            openGoldLotFineMg,
            totalOpeningFineMg,
            silver: {
              karigarOutstandingFineMg: silverKarigarOutstandingFineMg,
              refineryOutstandingFineMg: silverRefineryOutstandingFineMg,
              openLotFineMg: openSilverLotFineMg,
              totalOpeningFineMg: silverTotalOpeningFineMg,
            },
          },
        },
      });

      // Phase 1 status update -> CLOSED, FY_CLOSED log, audit_archive_index insert, FY_ARCHIVE_INDEXED log
      fyCoreService.closeCoreFY(tx as any, firmId, fyId, deviceId, true);
    });

    committed = true;
  } finally {
    await leaseService.release(leaseId);
  }

  // FIX-CLOSEFY-PURGECALL-1 (v2.43): ONE post-commit, post-lease call to purgeExpiredAuditLogs().
  // Non-fatal on error because app bootstrap retries it; never runs if FY close failed.
  if (committed) {
    try {
      const retentionMod = require('@/services/phase1/auditRetentionService');
      const purgeFn =
        retentionMod.purgeExpiredAuditLogs ??
        retentionMod.auditRetentionService?.purgeExpiredAuditLogs;
      if (typeof purgeFn === 'function') {
        await purgeFn();
      }
    } catch (err) {
      console.warn(
        '[closeFY] Post-commit purgeExpiredAuditLogs() failed (non-fatal; retries at bootstrap):',
        err
      );
    }
  }
}

export const registerFYCloseHook = fyCoreService.registerFYCloseHook;
export const clearFYCloseHooks = fyCoreService.clearFYCloseHooks;
export const resolveTransactionFyId = fyCoreService.resolveTransactionFyId;
export const getActiveFY = fyCoreService.getActiveFY;
export const createInitialFY = fyCoreService.createInitialFY;

export const fyInventoryService = {
  preCloseChecks,
  canCloseFY: preCloseChecks,
  computeFYInventoryBalances,
  closeFY,
  registerFYCloseHook,
  clearFYCloseHooks,
  resolveTransactionFyId,
  getActiveFY,
  createInitialFY,
};

export default fyInventoryService;
