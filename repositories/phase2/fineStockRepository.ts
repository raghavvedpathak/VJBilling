// repositories/phase2/fineStockRepository.ts — Phase 2 v2.62 Canonical Repository (STEP 12.16)
// Implements FIX-P2-FINESTOCK-1 (v2.60, seam P2-17) & FIX-P2-PURCHFINE-1 (v2.61).
// APPEND-ONLY: No update and no delete methods exist. Every *Tx method is strictly synchronous.

import { and, asc, eq, gte, lt, lte, sql } from 'drizzle-orm';
import { db } from '@/db/client';
import { fineStockMovements } from '@/db/schema';
import type {
  DrizzleTransaction,
  FineStockMovement,
  FineStockMovementWithBalance,
  Metal,
  NewFineStockMovement,
} from '@/types/phase2/phase2.types';

export interface FineStockRepository {
  insertTx(tx: DrizzleTransaction, row: NewFineStockMovement): void;
  balanceTx(tx: DrizzleTransaction, firmId: string, metal: Metal, asOfDate?: string): number;
  getByIdTx(tx: DrizzleTransaction, id: string): FineStockMovement | null;
  isReversedTx(tx: DrizzleTransaction, openingMovementId: string): boolean;
  list(
    firmId: string,
    metal: Metal,
    range?: { from?: string; to?: string }
  ): Promise<FineStockMovementWithBalance[]>;
}

export const fineStockRepository: FineStockRepository = {
  insertTx(tx: DrizzleTransaction, row: NewFineStockMovement): void {
    tx.insert(fineStockMovements).values(row).run();
  },

  balanceTx(tx: DrizzleTransaction, firmId: string, metal: Metal, asOfDate?: string): number {
    const conditions = [
      eq(fineStockMovements.firmId, firmId),
      eq(fineStockMovements.metal, metal),
    ];
    if (asOfDate) {
      conditions.push(lte(fineStockMovements.movementDate, asOfDate));
    }

    const row = tx
      .select({
        balance: sql<number>`COALESCE(SUM(CASE ${fineStockMovements.direction} WHEN 'IN' THEN ${fineStockMovements.fineWeightMg} ELSE -${fineStockMovements.fineWeightMg} END), 0)`,
      })
      .from(fineStockMovements)
      .where(and(...conditions))
      .get();

    return Number(row?.balance) || 0;
  },

  getByIdTx(tx: DrizzleTransaction, id: string): FineStockMovement | null {
    const row = tx
      .select()
      .from(fineStockMovements)
      .where(eq(fineStockMovements.id, id))
      .limit(1)
      .get();
    return (row as FineStockMovement | undefined) ?? null;
  },

  isReversedTx(tx: DrizzleTransaction, openingMovementId: string): boolean {
    const row = tx
      .select({ id: fineStockMovements.id })
      .from(fineStockMovements)
      .where(
        and(
          eq(fineStockMovements.movementType, 'OPENING_REVERSAL'),
          eq(fineStockMovements.refId, openingMovementId)
        )
      )
      .limit(1)
      .get();
    return Boolean(row);
  },

  async list(
    firmId: string,
    metal: Metal,
    range?: { from?: string; to?: string }
  ): Promise<FineStockMovementWithBalance[]> {
    let runningBalance = 0;

    if (range?.from) {
      const prior = await db
        .select({
          balance: sql<number>`COALESCE(SUM(CASE ${fineStockMovements.direction} WHEN 'IN' THEN ${fineStockMovements.fineWeightMg} ELSE -${fineStockMovements.fineWeightMg} END), 0)`,
        })
        .from(fineStockMovements)
        .where(
          and(
            eq(fineStockMovements.firmId, firmId),
            eq(fineStockMovements.metal, metal),
            lt(fineStockMovements.movementDate, range.from)
          )
        );
      runningBalance = Number(prior[0]?.balance) || 0;
    }

    const conditions = [
      eq(fineStockMovements.firmId, firmId),
      eq(fineStockMovements.metal, metal),
    ];
    if (range?.from) {
      conditions.push(gte(fineStockMovements.movementDate, range.from));
    }
    if (range?.to) {
      conditions.push(lte(fineStockMovements.movementDate, range.to));
    }

    const chronological = await db
      .select()
      .from(fineStockMovements)
      .where(and(...conditions))
      .orderBy(
        asc(fineStockMovements.movementDate),
        asc(fineStockMovements.createdAt),
        asc(fineStockMovements.id)
      );

    const withBalance: FineStockMovementWithBalance[] = chronological.map((m) => {
      runningBalance += m.direction === 'IN' ? m.fineWeightMg : -m.fineWeightMg;
      return {
        ...(m as FineStockMovement),
        runningBalanceMg: runningBalance,
      };
    });

    // STEP 12.16: Newest first with running balance column
    return withBalance.reverse();
  },
};
