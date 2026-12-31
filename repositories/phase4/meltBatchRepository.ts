// repositories/phase4/meltBatchRepository.ts
// Phase 4: Metal Intelligence Layer v1.38 — Melt Batch Data Access Layer
// Strictly synchronous tx cores (FIX-P4-SYNC-1)

import { eq, and, desc, sql } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import db, { db as dbNamed } from '@/db/client';
import {
  meltBatches,
  meltBatchInputs,
} from '@/db/schema/phase4_gold_intelligence';
import type { DrizzleTransaction } from '@/types/phase2/phase2.types';
import type {
  MeltBatch,
  NewMeltBatch,
  MeltBatchInput,
  NewMeltBatchInput,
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

function getBatchById(id: string, firmId?: string): MeltBatch | null;
function getBatchById(tx: DrizzleTransaction, id: string, firmId?: string): MeltBatch | null;
function getBatchById(
  first: DrizzleTransaction | string,
  second?: string,
  third?: string
): MeltBatch | null {
  const isTx = typeof first !== 'string';
  const conn = isTx ? getDb(first) : getDb();
  const id = isTx ? second! : first;
  const firmId = isTx ? third : second;

  const condition = firmId
    ? and(eq(meltBatches.id, id), eq(meltBatches.firmId, firmId))
    : eq(meltBatches.id, id);

  return (conn.select().from(meltBatches).where(condition).get() as MeltBatch | undefined) ?? null;
}

function listBatches(firmId: string, metal?: Phase4Metal): MeltBatch[];
function listBatches(tx: DrizzleTransaction, firmId: string, metal?: Phase4Metal): MeltBatch[];
function listBatches(
  first: DrizzleTransaction | string,
  second?: string,
  third?: Phase4Metal
): MeltBatch[] {
  const isTx = typeof first !== 'string';
  const conn = isTx ? getDb(first) : getDb();
  const firmId = isTx ? second! : first;
  const metal = isTx ? third : (second as Phase4Metal | undefined);

  const condition = metal
    ? and(eq(meltBatches.firmId, firmId), eq(meltBatches.metal, metal))
    : eq(meltBatches.firmId, firmId);

  return (
    (conn
      .select()
      .from(meltBatches)
      .where(condition)
      .orderBy(desc(meltBatches.createdAt))
      .all() as MeltBatch[]) || []
  );
}

function getBatchInputs(batchId: string): MeltBatchInput[];
function getBatchInputs(tx: DrizzleTransaction, batchId: string): MeltBatchInput[];
function getBatchInputs(first: DrizzleTransaction | string, second?: string): MeltBatchInput[] {
  const isTx = typeof first !== 'string';
  const conn = isTx ? getDb(first) : getDb();
  const batchId = isTx ? second! : first;

  return (
    (conn
      .select()
      .from(meltBatchInputs)
      .where(eq(meltBatchInputs.batchId, batchId))
      .all() as MeltBatchInput[]) || []
  );
}

function getBatchInputByLotId(lotId: string): MeltBatchInput | null;
function getBatchInputByLotId(tx: DrizzleTransaction, lotId: string): MeltBatchInput | null;
function getBatchInputByLotId(
  first: DrizzleTransaction | string,
  second?: string
): MeltBatchInput | null {
  const isTx = typeof first !== 'string';
  const conn = isTx ? getDb(first) : getDb();
  const lotId = isTx ? second! : first;

  return (
    (conn
      .select()
      .from(meltBatchInputs)
      .where(eq(meltBatchInputs.lotId, lotId))
      .get() as MeltBatchInput | undefined) ?? null
  );
}

function getBatchByOutputLotId(outputLotId: string): MeltBatch | null;
function getBatchByOutputLotId(tx: DrizzleTransaction, outputLotId: string): MeltBatch | null;
function getBatchByOutputLotId(
  first: DrizzleTransaction | string,
  second?: string
): MeltBatch | null {
  const isTx = typeof first !== 'string';
  const conn = isTx ? getDb(first) : getDb();
  const outputLotId = isTx ? second! : first;

  return (
    (conn
      .select()
      .from(meltBatches)
      .where(eq(meltBatches.outputLotId, outputLotId))
      .get() as MeltBatch | undefined) ?? null
  );
}

export const meltBatchRepository = {
  // ─── MELT BATCHES ────────────────────────────────────────────────────────────

  insertBatch(
    tx: DrizzleTransaction,
    data: Omit<NewMeltBatch, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
  ): MeltBatch {
    const conn = getDb(tx);
    const id = data.id || Crypto.randomUUID();
    const timestamp = now();

    conn
      .insert(meltBatches)
      .values({
        ...data,
        id,
        createdAt: timestamp,
        updatedAt: timestamp,
      } as NewMeltBatch)
      .run();

    return conn
      .select()
      .from(meltBatches)
      .where(eq(meltBatches.id, id))
      .get() as MeltBatch;
  },

  getBatchById,
  getBatchByOutputLotId,

  updateBatch(
    tx: DrizzleTransaction,
    id: string,
    firmId: string,
    data: Partial<NewMeltBatch>
  ): void {
    const conn = getDb(tx);
    conn
      .update(meltBatches)
      .set({
        ...data,
        updatedAt: now(),
      })
      .where(and(eq(meltBatches.id, id), eq(meltBatches.firmId, firmId)))
      .run();
  },

  listBatches,

  // ─── MELT BATCH INPUTS ───────────────────────────────────────────────────────

  insertBatchInput(
    tx: DrizzleTransaction,
    data: Omit<NewMeltBatchInput, 'id' | 'createdAt'> & { id?: string }
  ): MeltBatchInput {
    const conn = getDb(tx);
    const id = data.id || Crypto.randomUUID();
    const timestamp = now();

    conn
      .insert(meltBatchInputs)
      .values({
        ...data,
        id,
        createdAt: timestamp,
      } as NewMeltBatchInput)
      .run();

    return conn
      .select()
      .from(meltBatchInputs)
      .where(eq(meltBatchInputs.id, id))
      .get() as MeltBatchInput;
  },

  getBatchInputs,
  getBatchInputByLotId,

  /**
   * STEP 11A (FIX-P4-MELTHOOK-1 v1.31):
   * SUM(melt_batch_inputs.input_fine_mg) for melt batches of this metal still CREATED at FY close.
   */
  sumOpenInputFineByMetalTx(tx: DrizzleTransaction, firmId: string, metal: Phase4Metal): number {
    const conn = getDb(tx);
    const row = conn
      .select({
        total: sql<number>`COALESCE(SUM(${meltBatchInputs.inputFineMg}), 0)`,
      })
      .from(meltBatchInputs)
      .innerJoin(meltBatches, eq(meltBatchInputs.batchId, meltBatches.id))
      .where(
        and(
          eq(meltBatches.firmId, firmId),
          eq(meltBatches.metal, metal),
          eq(meltBatches.status, 'CREATED')
        )
      )
      .get();
    return Number(row?.total ?? 0);
  },
};
