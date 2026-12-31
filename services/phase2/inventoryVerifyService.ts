// services/phase2/inventoryVerifyService.ts — Phase 2 v2.59 Canonical Implementation
// Aligned with STEP 5.5, Checks 1–8 (incl. Check 4b FIX-V192-CHECK4B-1/2, Check 6–7 phantoms,
// Check 8 SEQUENCE_COUNTER_BEHIND FIX-VERIFY-COUNTER-1 v2.53, FIX-VERIFY-COMMENT-1 v2.53).
// NOTE: Phase 1 runVerify() may call activateSafeMode()/clearSafeMode(), which write audit rows;
// Phase 2 inventory checks 1–8 themselves are strictly read-only.

import { inventoryVerifyRepository } from '@/repositories/phase2/inventoryVerifyRepository';
import { auditSequenceCounters } from '@/services/phase2/inventoryAuditService';
import {
  verifyService,
  registerVerifyGlobalCheck,
  registerVerifyFirmCheck,
  getRegisteredVerifyCheckIds,
  type VerifyFinding,
} from '@/services/phase1/verifyService';
import type { VerifyIssue } from '@/types/phase2/phase2.types';

export const inventoryVerifyService = {
  /**
   * Runs Phase 2 read-only inventory checks 1 to 8 (plus Step 19 structural checks) for a firm.
   */
  async runInventoryChecks(firmId: string): Promise<VerifyIssue[]> {
    const issues: VerifyIssue[] = [];

    // Check 1: Orphan items by design
    const orphanItemCount = await inventoryVerifyRepository.getOrphanItemDesignCount(firmId);
    if (orphanItemCount > 0) {
      issues.push({
        code: 'ORPHAN_ITEMS',
        severity: 'CRITICAL',
        message: `${orphanItemCount} item(s) reference non-existent designs`,
      });
    }

    // Check 2: Orphan items by category (FIX-CAT-ITEM-FK v1.42)
    const orphanItemCategoryCount =
      await inventoryVerifyRepository.getOrphanItemCategoryCount(firmId);
    if (orphanItemCategoryCount > 0) {
      issues.push({
        code: 'ORPHAN_ITEM_CATEGORIES',
        severity: 'CRITICAL',
        message: `${orphanItemCategoryCount} item(s) reference non-existent categories`,
      });
    }

    // Check 3: Zero gross weight
    const zeroWeightItems = await inventoryVerifyRepository.findZeroGrossWeightItemIds(firmId);
    if (zeroWeightItems.length > 0) {
      issues.push({
        code: 'ITEMS_ZERO_GROSS_WEIGHT',
        severity: 'CRITICAL',
        message: `${zeroWeightItems.length} item(s) have grossWeightMg = 0`,
      });
    }

    // Check 4: Purity over 100%
    const purityViolations = await inventoryVerifyRepository.findPurityOver100ItemIds(firmId);
    if (purityViolations.length > 0) {
      issues.push({
        code: 'ITEMS_PURITY_OVER_100',
        severity: 'CRITICAL',
        message: `${purityViolations.length} item(s) have fineWeightMg > grossWeightMg (effective purity > 100%)`,
      });
    }

    // Check 4b: Purity rounding accumulation (INFO) — sums items + old_metal_lots (FIX-V192-CHECK4B-2)
    const roundingDeltaMg =
      await inventoryVerifyRepository.getAccumulatedPurityRoundingDeltaMg(firmId);
    if (roundingDeltaMg > 0) {
      issues.push({
        code: 'PURITY_ROUNDING_ACCUMULATED',
        severity: 'INFO',
        message: `Accumulated purity-rounding gap across all items + old-metal lots: ${roundingDeltaMg}mg (expected, not an error — see FEAT-PURITY-ROUND-1)`,
      });
    }

    // Check 5: Stale active FY boundary (> 60 days)
    const sixtyDaysAgo = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    const staleFYs = await inventoryVerifyRepository.findStaleActiveFYIds(firmId, sixtyDaysAgo);
    if (staleFYs.length > 0) {
      issues.push({
        code: 'STALE_ACTIVE_FY',
        severity: 'WARNING',
        message: `${staleFYs.length} active FY boundary is > 60 days in the past — close the financial year`,
      });
    }

    // Check 6: Stale phantoms (> 30 days)
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const stalePhantoms = await inventoryVerifyRepository.findStalePhantomItemIds(
      firmId,
      thirtyDaysAgo
    );
    if (stalePhantoms.length > 0) {
      issues.push({
        code: 'STALE_PHANTOM_ITEMS',
        severity: 'WARNING',
        message: `${stalePhantoms.length} phantom item(s) have been unreconciled for > 30 days — add backdated stock and reconcile`,
      });
    }

    // Check 7: Open phantoms blocking FY close
    const openPhantoms = await inventoryVerifyRepository.findOpenPhantomItemIds(firmId);
    if (openPhantoms.length > 0) {
      issues.push({
        code: 'FY_CLOSE_BLOCKED_PHANTOM_ITEMS',
        severity: 'CRITICAL',
        message: `${openPhantoms.length} phantom item(s) must be reconciled before closing FY — add backdated stock entries and call reconcilePhantomItem()`,
      });
    }

    // Check 8 (FIX-VERIFY-COUNTER-1, v2.53): Sequence counter BEHIND highest used SKU/URD
    // WARNING (not CRITICAL) — repairSequenceCounter() fixes in one step without triggering Safe Mode.
    const counterAudits = await auditSequenceCounters(firmId);
    for (const r of counterAudits) {
      if (r.status === 'BEHIND') {
        issues.push({
          code: 'SEQUENCE_COUNTER_BEHIND',
          severity: 'WARNING',
          message: `Sequence counter ${r.counterId} (${r.scope} ${r.period}) is at ${r.currentSeq} but ${r.maxUsedSeq} is already in use — the next number would duplicate one. Repair it in Utilities > Sequence Counters.`,
        });
      }
    }

    // Step 19 structural checks
    const invalidStatusItems = await inventoryVerifyRepository.findInvalidStatusItemIds(firmId);
    if (invalidStatusItems.length > 0) {
      issues.push({
        code: 'ITEM_STATUS_INTEGRITY',
        severity: 'CRITICAL',
        message: `${invalidStatusItems.length} item(s) are in invalid status`,
      });
    }

    const orphanLots = await inventoryVerifyRepository.findOrphanLooseLots(firmId);
    if (orphanLots.length > 0) {
      issues.push({
        code: 'STOCK_LOT_WITHOUT_ITEM',
        severity: 'WARNING',
        message: `${orphanLots.length} loose stock lot(s) reference non-existent designs`,
      });
    }

    const orphanEvents = await inventoryVerifyRepository.findOrphanStockLotEvents(firmId);
    if (orphanEvents.length > 0) {
      issues.push({
        code: 'ORPHAN_STOCK_LOT_EVENT',
        severity: 'WARNING',
        message: `${orphanEvents.length} stock lot event(s) reference non-existent lots`,
      });
    }

    const huidFormatViolations = await inventoryVerifyRepository.findHuidFormatViolations(firmId);
    if (huidFormatViolations.length > 0) {
      issues.push({
        code: 'HUID_FORMAT_VIOLATION',
        severity: 'WARNING',
        message: `${huidFormatViolations.length} item(s) have invalid HUID format within firm`,
      });
    }

    return issues;
  },

  /**
   * Runs Phase 2 global cross-firm inventory checks (e.g., global duplicate HUID).
   */
  async runGlobalInventoryChecks(): Promise<VerifyFinding[]> {
    const dupHuids = await inventoryVerifyRepository.findGlobalDuplicateHuids();
    return dupHuids.map((dup) => ({
      severity: 'CRITICAL' as const,
      check: 'DUPLICATE_HUID',
      detail: `Duplicate HUID detected: '${dup.huid}' appears on ${dup.count} items across the database.`,
    }));
  },

  /**
   * Universal verify entry point: runs Phase 1 core checks (adapted VerifyFinding[] -> VerifyIssue[])
   * followed by Phase 2 inventory checks 1–8 when not already executed via registered hooks.
   */
  async runVerify(
    firmId: string,
    options?: { includeCoreChecks?: boolean }
  ): Promise<VerifyIssue[]> {
    const issues: VerifyIssue[] = [];
    const runCore = options?.includeCoreChecks !== false;

    if (runCore) {
      const p1Result = await verifyService.runVerify(firmId);
      for (const f of p1Result.findings) {
        if (f.severity === 'HEALTHY') continue;
        issues.push({
          code: f.check,
          severity: f.severity as 'CRITICAL' | 'WARNING' | 'INFO',
          message: f.detail,
        });
      }
    }

    if (!runCore || !getRegisteredVerifyCheckIds().firm.includes('phase2_inventory')) {
      const p2Issues = await this.runInventoryChecks(firmId);
      issues.push(...p2Issues);
    }

    return issues;
  },
};

registerVerifyGlobalCheck('phase2_global_huid', () =>
  inventoryVerifyService.runGlobalInventoryChecks()
);
registerVerifyFirmCheck('phase2_inventory', async (firmId: string) => {
  const p2Issues = await inventoryVerifyService.runInventoryChecks(firmId);
  return p2Issues.map((issue) => ({
    severity:
      issue.severity === 'CRITICAL'
        ? 'CRITICAL'
        : issue.severity === 'WARNING'
          ? 'WARNING'
          : 'INFO',
    check: issue.code,
    detail: issue.message,
    firmId,
  }));
});

export const phase2VerifyService = inventoryVerifyService;
export const runVerify = inventoryVerifyService.runVerify.bind(inventoryVerifyService);
