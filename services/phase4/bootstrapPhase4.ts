// services/phase4/bootstrapPhase4.ts
// Phase 4 v1.38 FY Close Hook Registration (STEP 11A & STEP 11B)
// Enforces: FIX-P4-FYHOOK-1, FIX-P4-OPENBAL-1, FIX-P4-OPENBAL-2, FIX-P4-ITEMCARRY-1,
//           FIX-P4-HOOKFIGURE-1, FIX-P4-MELTHOOK-1, FIX-P4-FYCREDIT-1, FIX-P4-SYNC-1
//
// HOOK REGISTRATION ORDER IN bootstrapDatabase() IS MANDATORY:
// 1. Phase 4 registers this synchronous per-metal hook
// 2. Phase 2 closeFY() writes FY_CLOSE_FINE_BALANCE from the collected results
// 3. Phase 7 WAC snapshot hook is registered LAST (reads FY_CLOSE_FINE_BALANCE)
// NEVER reorder.

import { registerFYCloseHook } from '@/services/phase2/fyInventoryService';
import { oldMetalLotRepository } from '@/repositories/phase2/oldMetalLotRepository';
import { itemRepository } from '@/repositories/phase2/itemRepository';
import { metalFyBalanceRepository } from '@/repositories/phase4/metalFyBalanceRepository';
import { fineStockService } from '@/services/phase2/fineStockService';
import { karigarFlowService } from '@/services/phase4/karigarFlowService';
import { refineryBatchService } from '@/services/phase4/refineryBatchService';
import { now } from '@/utils/now';
import type { DrizzleTransaction, OldMetalLot } from '@/types/phase2/phase2.types';
import type { Phase4Metal } from '@/types/phase4/phase4.types';

export type Phase4FYCloseHookResult = Record<
  Phase4Metal,
  { karigarOutstandingFineMg: number; refineryOutstandingFineMg: number }
>;

let phase4HookRegistered = false;

/**
 * Registers the synchronous Phase 4 FY-close hook.
 * Writes append-only metal_fy_balances rows for GOLD and SILVER inside closeFY()'s transaction,
 * and returns per-metal processor/karigar outstanding totals to Phase 2's closeFY().
 */
export function registerPhase4FYCloseHook(force: boolean = false): void {
  if (phase4HookRegistered && !force) {
    return;
  }

  registerFYCloseHook(((tx: DrizzleTransaction, firmId: string, fyId: string): Phase4FYCloseHookResult => {
    const out: Phase4FYCloseHookResult = {
      GOLD: { karigarOutstandingFineMg: 0, refineryOutstandingFineMg: 0 },
      SILVER: { karigarOutstandingFineMg: 0, refineryOutstandingFineMg: 0 },
    };

    const timestamp = now();
    const firmLots = oldMetalLotRepository.findByFirmId(tx, firmId) as OldMetalLot[];

    for (const metal of ['GOLD', 'SILVER'] as const) {
      // Per-karigar floored at 0 (FIX-P4-FYCREDIT-1 v1.35)
      const k = karigarFlowService.getTotalOutstandingFineMgTx(tx, firmId, metal);

      // CREATED/SENT refinery lots + CREATED melt inputs (FIX-P4-HOOKFIGURE-1 + FIX-P4-MELTHOOK-1)
      const r = refineryBatchService.getTotalOutstandingFineMgTx(tx, firmId, metal);

      // Lots physically in hand: RECEIVED / PENDING (Phase 2 repository interface — D17)
      const lotFineMg = firmLots
        .filter((l) => l.metal === metal && (l.status === 'RECEIVED' || l.status === 'PENDING'))
        .reduce((sum, l) => sum + Number(l.fineWeightMg ?? 0), 0);

      // Fine metal stock balance at FY close (D23 / D24)
      const stockFineMg = fineStockService.getBalanceTx(tx, firmId, metal);
      const openLotFineMg = lotFineMg + stockFineMg;

      // Items still in stock at FY close: AVAILABLE / DAMAGED (Phase 2 seam P2-19 / FIX-P4-ITEMCARRY-1)
      const openItemFineMg = itemRepository.sumFineInStockTx(tx, firmId, metal);

      metalFyBalanceRepository.insertTx(tx, {
        firmId,
        fyId,
        metal,
        karigarOutstandingFineMg: k,
        refineryOutstandingFineMg: r,
        openLotFineMg,
        openItemFineMg,
        totalOpeningFineMg: k + r + openLotFineMg,
        closedAt: timestamp,
        createdAt: timestamp,
      });

      out[metal] = {
        karigarOutstandingFineMg: k,
        refineryOutstandingFineMg: r,
      };
    }

    return out;
  }) as any);

  phase4HookRegistered = true;
}

export function resetPhase4FYCloseHookRegistration(): void {
  phase4HookRegistered = false;
}
