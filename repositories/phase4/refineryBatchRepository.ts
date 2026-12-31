// repositories/phase4/refineryBatchRepository.ts
// Phase 4: Metal Intelligence Layer v1.38 — Refinery Batch Data Access Layer
// Strictly synchronous tx cores (FIX-P4-SYNC-1)

import { eq, and, desc, inArray, ne, sql } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import db, { db as dbNamed } from '@/db/client';
import { oldMetalLots } from '@/db/schema/phase2_inventory';
import {
  refineryBatches,
  refineryBatchLots,
  refineryOutputLots,
} from '@/db/schema/phase4_gold_intelligence';
import type { DrizzleTransaction, OldMetalLot } from '@/types/phase2/phase2.types';
import type {
  RefineryBatch,
  NewRefineryBatch,
  RefineryBatchLot,
  NewRefineryBatchLot,
  RefineryOutputLot,
  NewRefineryOutputLot,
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

function getBatchById(id: string, firmId?: string): RefineryBatch | null;
function getBatchById(tx: DrizzleTransaction, id: string, firmId?: string): RefineryBatch | null;
function getBatchById(
  first: DrizzleTransaction | string,
  second?: string,
  third?: string
): RefineryBatch | null {
  const isTx = typeof first !== 'string';
  const conn = isTx ? getDb(first) : getDb();
  const id = isTx ? second! : first;
  const firmId = isTx ? third : second;

  const condition = firmId
    ? and(eq(refineryBatches.id, id), eq(refineryBatches.firmId, firmId))
    : eq(refineryBatches.id, id);

  return (
    (conn.select().from(refineryBatches).where(condition).get() as RefineryBatch | undefined) ?? null
  );
}

function listBatches(firmId: string, metal?: Phase4Metal): RefineryBatch[];
function listBatches(tx: DrizzleTransaction, firmId: string, metal?: Phase4Metal): RefineryBatch[];
function listBatches(
  first: DrizzleTransaction | string,
  second?: string,
  third?: Phase4Metal
): RefineryBatch[] {
  const isTx = typeof first !== 'string';
  const conn = isTx ? getDb(first) : getDb();
  const firmId = isTx ? second! : first;
  const metal = isTx ? third : (second as Phase4Metal | undefined);

  const condition = metal
    ? and(eq(refineryBatches.firmId, firmId), eq(refineryBatches.metal, metal))
    : eq(refineryBatches.firmId, firmId);

  return (
    (conn
      .select()
      .from(refineryBatches)
      .where(condition)
      .orderBy(desc(refineryBatches.createdAt))
      .all() as RefineryBatch[]) || []
  );
}

function getBatchLots(batchId: string): RefineryBatchLot[];
function getBatchLots(tx: DrizzleTransaction, batchId: string): RefineryBatchLot[];
function getBatchLots(first: DrizzleTransaction | string, second?: string): RefineryBatchLot[] {
  const isTx = typeof first !== 'string';
  const conn = isTx ? getDb(first) : getDb();
  const batchId = isTx ? second! : first;

  return (
    (conn
      .select()
      .from(refineryBatchLots)
      .where(eq(refineryBatchLots.batchId, batchId))
      .all() as RefineryBatchLot[]) || []
  );
}

function getBatchLotByLotId(batchId: string, lotId: string): RefineryBatchLot | null;
function getBatchLotByLotId(
  tx: DrizzleTransaction,
  batchId: string,
  lotId: string
): RefineryBatchLot | null;
function getBatchLotByLotId(
  first: DrizzleTransaction | string,
  second: string,
  third?: string
): RefineryBatchLot | null {
  const isTx = typeof first !== 'string';
  const conn = isTx ? getDb(first) : getDb();
  const batchId = isTx ? second : first;
  const lotId = isTx ? third! : second;

  return (
    (conn
      .select()
      .from(refineryBatchLots)
      .where(and(eq(refineryBatchLots.batchId, batchId), eq(refineryBatchLots.lotId, lotId)))
      .get() as RefineryBatchLot | undefined) ?? null
  );
}

function getOutputLots(batchId: string): RefineryOutputLot[];
function getOutputLots(tx: DrizzleTransaction, batchId: string): RefineryOutputLot[];
function getOutputLots(first: DrizzleTransaction | string, second?: string): RefineryOutputLot[] {
  const isTx = typeof first !== 'string';
  const conn = isTx ? getDb(first) : getDb();
  const batchId = isTx ? second! : first;

  return (
    (conn
      .select()
      .from(refineryOutputLots)
      .where(eq(refineryOutputLots.batchId, batchId))
      .all() as RefineryOutputLot[]) || []
  );
}

export const refineryBatchRepository = {
  // ─── REFINERY BATCHES ────────────────────────────────────────────────────────

  insertBatch(
    tx: DrizzleTransaction,
    data: Omit<NewRefineryBatch, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
  ): RefineryBatch {
    const conn = getDb(tx);
    const id = data.id || Crypto.randomUUID();
    const timestamp = now();

    conn
      .insert(refineryBatches)
      .values({
        ...data,
        id,
        createdAt: timestamp,
        updatedAt: timestamp,
      } as NewRefineryBatch)
      .run();

    return conn
      .select()
      .from(refineryBatches)
      .where(eq(refineryBatches.id, id))
      .get() as RefineryBatch;
  },

  getBatchById,

  updateBatch(
    tx: DrizzleTransaction,
    id: string,
    firmId: string,
    data: Partial<NewRefineryBatch>
  ): void {
    const conn = getDb(tx);
    conn
      .update(refineryBatches)
      .set({
        ...data,
        updatedAt: now(),
      })
      .where(and(eq(refineryBatches.id, id), eq(refineryBatches.firmId, firmId)))
      .run();
  },

  listBatches,

  /**
   * STEP 3 / STEP 5 / D17 (SOLE PERMITTED direct read of Phase 2 old_metal_lots):
   * Atomic in-transaction eligibility check for createRefineryBatch().
   * FIX-P4-REFPATH-1 + FIX-P4-MELTREFINE-1:
   *   firm_id = ? AND metal = ? AND status IN ('RECEIVED', 'PENDING') AND metal_source != 'REFINERY_OUTPUT'
   * (MELT_OUTPUT lots are ELIGIBLE; REFINERY_OUTPUT lots are excluded.)
   */
  findEligibleLotsTx(
    tx: DrizzleTransaction,
    firmId: string,
    metal: Phase4Metal,
    lotIds?: string[]
  ): OldMetalLot[] {
    const conn = getDb(tx);
    const conditions = [
      eq(oldMetalLots.firmId, firmId),
      eq(oldMetalLots.metal, metal),
      inArray(oldMetalLots.status, ['RECEIVED', 'PENDING']),
      ne(oldMetalLots.metalSource, 'REFINERY_OUTPUT'),
    ];
    if (lotIds && lotIds.length > 0) {
      conditions.push(inArray(oldMetalLots.id, lotIds));
    }
    return (
      (conn
        .select()
        .from(oldMetalLots)
        .where(and(...conditions))
        .all() as OldMetalLot[]) || []
    );
  },

  // ─── REFINERY BATCH LOTS ─────────────────────────────────────────────────────

  insertBatchLot(
    tx: DrizzleTransaction,
    data: Omit<NewRefineryBatchLot, 'id' | 'createdAt'> & { id?: string }
  ): RefineryBatchLot {
    const conn = getDb(tx);
    const id = data.id || Crypto.randomUUID();
    const timestamp = now();

    conn
      .insert(refineryBatchLots)
      .values({
        ...data,
        id,
        createdAt: timestamp,
      } as NewRefineryBatchLot)
      .run();

    return conn
      .select()
      .from(refineryBatchLots)
      .where(eq(refineryBatchLots.id, id))
      .get() as RefineryBatchLot;
  },

  getBatchLots,
  getBatchLotByLotId,

  getBatchLotByLot(lotId: string): RefineryBatchLot | null {
    const conn = getDb();
    return (
      (conn
        .select()
        .from(refineryBatchLots)
        .where(eq(refineryBatchLots.lotId, lotId))
        .get() as RefineryBatchLot | undefined) ?? null
    );
  },

  updateBatchLot(
    tx: DrizzleTransaction,
    id: string,
    data: Partial<NewRefineryBatchLot>
  ): void {
    const conn = getDb(tx);
    conn
      .update(refineryBatchLots)
      .set(data)
      .where(eq(refineryBatchLots.id, id))
      .run();
  },

  /**
   * STEP 11A (FIX-P4-HOOKFIGURE-1 v1.22 / v1.31):
   * SUM(refinery_batch_lots.input_fine_mg) for lots in batches of this metal
   * with status IN ('CREATED', 'SENT') only.
   */
  sumOutstandingInputFineByMetalTx(
    tx: DrizzleTransaction,
    firmId: string,
    metal: Phase4Metal
  ): number {
    const conn = getDb(tx);
    const row = conn
      .select({
        total: sql<number>`COALESCE(SUM(${refineryBatchLots.inputFineMg}), 0)`,
      })
      .from(refineryBatchLots)
      .innerJoin(refineryBatches, eq(refineryBatchLots.batchId, refineryBatches.id))
      .where(
        and(
          eq(refineryBatches.firmId, firmId),
          eq(refineryBatches.metal, metal),
          inArray(refineryBatches.status, ['CREATED', 'SENT'])
        )
      )
      .get();
    return Number(row?.total ?? 0);
  },

  // ─── REFINERY OUTPUT LOTS ────────────────────────────────────────────────────

  insertOutputLot(
    tx: DrizzleTransaction,
    data: Omit<NewRefineryOutputLot, 'id' | 'createdAt'> & { id?: string }
  ): RefineryOutputLot {
    const conn = getDb(tx);
    const id = data.id || Crypto.randomUUID();
    const timestamp = now();

    conn
      .insert(refineryOutputLots)
      .values({
        ...data,
        id,
        createdAt: timestamp,
      } as NewRefineryOutputLot)
      .run();

    return conn
      .select()
      .from(refineryOutputLots)
      .where(eq(refineryOutputLots.id, id))
      .get() as RefineryOutputLot;
  },

  getOutputLots,
};
