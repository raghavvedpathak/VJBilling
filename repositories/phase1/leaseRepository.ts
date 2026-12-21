// repositories/phase1/leaseRepository.ts — Phase 1 v8.2
// Strict DB access layer for writer_leases table.
// Synchronous JSI execution under Repository Sync Contract.
// FIX-V82-1: Bind ISO-8601 now() instead of SQLite datetime('now').

import { eq, sql } from 'drizzle-orm';
import db, { db as dbNamed } from '@/db/client';
import { writerLeases } from '@/db/schema';
import { now } from '@/utils/now';

type DbOrTx = any;

function getDb(customTx?: any): DbOrTx {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

export const leaseRepository = {
  /**
   * Synchronous insert for writer_leases.
   * Supports both (tx, data) and (data, tx).
   */
  insert(arg1: any, arg2?: any): void {
    let tx: DbOrTx = db;
    let data: any = {};

    if (arg1 && typeof arg1 === 'object' && 'leaseType' in arg1) {
      data = arg1;
      tx = arg2 || db;
    } else {
      tx = arg1 || db;
      data = arg2 || {};
    }

    const targetTx = getDb(tx);
    targetTx.insert(writerLeases).values(data).run();
  },

  /**
   * Extends lease TTL for heartbeat execution.
   */
  extendTTL(leaseId: string, newExpiresAt: string): { changes: number } {
    const targetTx = getDb();
    const result = targetTx
      .update(writerLeases)
      .set({ expiresAt: newExpiresAt })
      .where(eq(writerLeases.id, leaseId))
      .run();

    return { changes: result?.changes ?? 0 };
  },

  /**
   * Returns the first active (non-expired) lease from DB using bound ISO-8601 now() (FIX-V82-1).
   */
  getActiveLease(tx?: DbOrTx): any {
    const targetTx = getDb(tx);
    const nowIso = now();
    const result = targetTx
      .select()
      .from(writerLeases)
      .where(sql`${writerLeases.expiresAt} > ${nowIso}`)
      .limit(1)
      .get();

    return result ?? null;
  },

  /**
   * Deletes a lease by ID. Supports both (leaseId, tx) and (tx, leaseId).
   */
  delete(arg1: any, arg2?: any): void {
    let tx: DbOrTx = db;
    let leaseId: string = '';

    if (typeof arg1 === 'string') {
      leaseId = arg1;
      tx = arg2 || db;
    } else {
      tx = arg1 || db;
      leaseId = arg2;
    }

    if (!leaseId) return;

    const targetTx = getDb(tx);
    targetTx.delete(writerLeases).where(eq(writerLeases.id, leaseId)).run();
  },

  /**
   * Deletes all leases (used during app boot cleanup).
   */
  deleteAll(tx?: DbOrTx): void {
    const targetTx = getDb(tx);
    targetTx.delete(writerLeases).run();
  },
};

export const insert = leaseRepository.insert.bind(leaseRepository);
export const extendTTL = leaseRepository.extendTTL.bind(leaseRepository);
export const getActiveLease = leaseRepository.getActiveLease.bind(leaseRepository);
export const deleteLease = leaseRepository.delete.bind(leaseRepository);
export const deleteAll = leaseRepository.deleteAll.bind(leaseRepository);
export default leaseRepository;
