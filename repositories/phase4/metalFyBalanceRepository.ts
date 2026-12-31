// repositories/phase4/metalFyBalanceRepository.ts
// Phase 4: Metal Intelligence Layer v1.38 — Persisted FY Carry-Forward (STEP 11, 11A, 11B)
// APPEND-ONLY: written solely by the Phase 4 FY-close hook inside closeFY()'s transaction.

import { eq, and, lt, desc } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import db, { db as dbNamed } from '@/db/client';
import { financialYears } from '@/db/schema/phase1_core';
import { metalFyBalances } from '@/db/schema/phase4_gold_intelligence';
import type { DrizzleTransaction } from '@/types/phase2/phase2.types';
import type {
  MetalFyBalance,
  NewMetalFyBalance,
  Phase4Metal,
} from '@/types/phase4/phase4.types';
import { now } from '@/utils/now';

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

export const metalFyBalanceRepository = {
  /**
   * STEP 11A / 11B (FIX-P4-OPENBAL-1):
   * Append-only insert inside closeFY()'s synchronous transaction.
   */
  insertTx(
    tx: DrizzleTransaction,
    data: Omit<NewMetalFyBalance, 'id' | 'createdAt'> & { id?: string; createdAt?: string }
  ): MetalFyBalance {
    const conn = getDb(tx);
    const id = data.id || Crypto.randomUUID();
    const createdAt = data.createdAt || now();

    conn
      .insert(metalFyBalances)
      .values({
        ...data,
        id,
        createdAt,
      } as NewMetalFyBalance)
      .run();

    return conn
      .select()
      .from(metalFyBalances)
      .where(eq(metalFyBalances.id, id))
      .get() as MetalFyBalance;
  },

  /**
   * STEP 11 (FIX-P4-OPENBAL-2 / FIX-P4-ITEMCARRY-1 / D24):
   * Returns IN-HAND opening balance (openLotFineMg + openItemFineMg) from the latest closed FY
   * whose end_date precedes the target FY's start_date. Returns 0 for the firm's first FY.
   */
  getOpeningFineMgTx(
    tx: DrizzleTransaction | null,
    firmId: string,
    fyId: string,
    metal: Phase4Metal
  ): number {
    const conn = getDb(tx);

    const targetFy = conn
      .select({ startDate: financialYears.startDate })
      .from(financialYears)
      .where(eq(financialYears.id, fyId))
      .get() as { startDate: string } | undefined;

    if (!targetFy?.startDate) {
      return 0;
    }

    const priorRow = conn
      .select({
        openLotFineMg: metalFyBalances.openLotFineMg,
        openItemFineMg: metalFyBalances.openItemFineMg,
      })
      .from(metalFyBalances)
      .innerJoin(financialYears, eq(financialYears.id, metalFyBalances.fyId))
      .where(
        and(
          eq(metalFyBalances.firmId, firmId),
          eq(metalFyBalances.metal, metal),
          lt(financialYears.endDate, targetFy.startDate)
        )
      )
      .orderBy(desc(financialYears.endDate))
      .limit(1)
      .get() as { openLotFineMg: number; openItemFineMg: number } | undefined;

    if (!priorRow) {
      return 0;
    }

    return Number(priorRow.openLotFineMg ?? 0) + Number(priorRow.openItemFineMg ?? 0);
  },

  findByFirmFyMetal(
    firmId: string,
    fyId: string,
    metal: Phase4Metal,
    customTx?: DrizzleTransaction
  ): MetalFyBalance | null {
    const conn = getDb(customTx);
    return (
      (conn
        .select()
        .from(metalFyBalances)
        .where(
          and(
            eq(metalFyBalances.firmId, firmId),
            eq(metalFyBalances.fyId, fyId),
            eq(metalFyBalances.metal, metal)
          )
        )
        .get() as MetalFyBalance | undefined) ?? null
    );
  },

  listByFirm(firmId: string, customTx?: DrizzleTransaction): MetalFyBalance[] {
    const conn = getDb(customTx);
    return (
      (conn
        .select()
        .from(metalFyBalances)
        .where(eq(metalFyBalances.firmId, firmId))
        .orderBy(desc(metalFyBalances.closedAt))
        .all() as MetalFyBalance[]) || []
    );
  },
};
