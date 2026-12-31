// services/phase4/bootstrapPhase4.ts
// Phase 4 FY Close Hook Registration (GAP-FY-HOOK-TYPE v1.8, aligned with Phase 3 v5.80)
//
// HOOK REGISTRATION ORDER IN bootstrapDatabase() IS MANDATORY:
// 1. Phase 4 registers karigar + refinery balance hook (reads from karigar_ledger, refinery_batches)
// 2. FY_CLOSE_FINE_BALANCE audit event written using accumulated hook results
// 3. Phase 7 WAC snapshot hook registered LAST (reads FY_CLOSE_FINE_BALANCE payload)
// NEVER reorder. Phase 4 hook MUST execute before Phase 7 WAC hook.

import { registerFYCloseHook, type FYCloseHookResult } from '@/services/phase1/fyService';
import { karigarLedgerRepository } from '@/repositories/phase3/karigarLedgerRepository';
import { refineryBatchRepository } from '@/repositories/phase4/refineryBatchRepository';

let phase4HookRegistered = false;

/**
 * Registers Phase 4 FY Close hook with the FY service.
 * Returns accumulated karigar and refinery outstanding fine balances synchronously
 * inside closeFY()'s safeTransaction() callback (FIX-SAFETX-1).
 */
export function registerPhase4FYCloseHook(force: boolean = false): void {
  if (phase4HookRegistered && !force) {
    return;
  }

  registerFYCloseHook((tx, firmId, _fyId): FYCloseHookResult => {
    const byMetal = karigarLedgerRepository.getMetalBalanceByMetal(firmId, undefined, tx);
    const k = byMetal.GOLD + byMetal.SILVER;
    const batches = refineryBatchRepository.listBatches(tx, firmId);
    const r = batches
      .filter((b: any) => b.status === 'SENT' || b.status === 'RECEIVED')
      .reduce((sum: number, b: any) => sum + (b.totalInputFineMg || 0), 0);
    return { karigarOutstandingFineMg: k, refineryOutstandingFineMg: r };
  });

  phase4HookRegistered = true;
}

export function resetPhase4FYCloseHookRegistration(): void {
  phase4HookRegistered = false;
}
