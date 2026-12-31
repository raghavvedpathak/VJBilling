// repositories/phase4/karigarFlowRepository.ts
// Phase 4: Metal Intelligence Layer v1.38 — Karigar Flow Data Access Layer
// Manages karigar_issues and karigar_returns (strictly synchronous tx cores — FIX-P4-SYNC-1)

import { eq, and, desc, sql } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import db, { db as dbNamed } from '@/db/client';
import {
  karigarIssues,
  karigarReturns,
} from '@/db/schema/phase4_gold_intelligence';
import type { DrizzleTransaction } from '@/types/phase2/phase2.types';
import type {
  KarigarIssue,
  NewKarigarIssue,
  KarigarReturn,
  NewKarigarReturn,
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

function getIssueById(id: string, firmId?: string): KarigarIssue | null;
function getIssueById(tx: DrizzleTransaction, id: string, firmId?: string): KarigarIssue | null;
function getIssueById(
  first: DrizzleTransaction | string,
  second?: string,
  third?: string
): KarigarIssue | null {
  const isTx = typeof first !== 'string';
  const conn = isTx ? getDb(first) : getDb();
  const id = isTx ? second! : first;
  const firmId = isTx ? third : second;

  const condition = firmId
    ? and(eq(karigarIssues.id, id), eq(karigarIssues.firmId, firmId))
    : eq(karigarIssues.id, id);

  return (conn.select().from(karigarIssues).where(condition).get() as KarigarIssue | undefined) ?? null;
}

function listIssuesByFirm(firmId: string, metal?: Phase4Metal): KarigarIssue[];
function listIssuesByFirm(tx: DrizzleTransaction, firmId: string, metal?: Phase4Metal): KarigarIssue[];
function listIssuesByFirm(
  first: DrizzleTransaction | string,
  second?: string,
  third?: Phase4Metal
): KarigarIssue[] {
  const isTx = typeof first !== 'string';
  const conn = isTx ? getDb(first) : getDb();
  const firmId = isTx ? second! : first;
  const metal = isTx ? third : (second as Phase4Metal | undefined);

  const condition = metal
    ? and(eq(karigarIssues.firmId, firmId), eq(karigarIssues.metal, metal))
    : eq(karigarIssues.firmId, firmId);

  return (
    (conn
      .select()
      .from(karigarIssues)
      .where(condition)
      .orderBy(desc(karigarIssues.createdAt))
      .all() as KarigarIssue[]) || []
  );
}

function listIssuesByKarigar(firmId: string, karigarId: string, metal?: Phase4Metal): KarigarIssue[];
function listIssuesByKarigar(
  tx: DrizzleTransaction,
  firmId: string,
  karigarId: string,
  metal?: Phase4Metal
): KarigarIssue[];
function listIssuesByKarigar(
  first: DrizzleTransaction | string,
  second: string,
  third?: string,
  fourth?: Phase4Metal
): KarigarIssue[] {
  const isTx = typeof first !== 'string';
  const conn = isTx ? getDb(first) : getDb();
  const firmId = isTx ? second : first;
  const karigarId = isTx ? third! : second;
  const metal = isTx ? fourth : (third as Phase4Metal | undefined);

  const condition = metal
    ? and(
        eq(karigarIssues.firmId, firmId),
        eq(karigarIssues.karigarId, karigarId),
        eq(karigarIssues.metal, metal)
      )
    : and(eq(karigarIssues.firmId, firmId), eq(karigarIssues.karigarId, karigarId));

  return (
    (conn
      .select()
      .from(karigarIssues)
      .where(condition)
      .orderBy(desc(karigarIssues.createdAt))
      .all() as KarigarIssue[]) || []
  );
}

function getReturnsByIssueId(issueId: string): KarigarReturn[];
function getReturnsByIssueId(tx: DrizzleTransaction, issueId: string): KarigarReturn[];
function getReturnsByIssueId(first: DrizzleTransaction | string, second?: string): KarigarReturn[] {
  const isTx = typeof first !== 'string';
  const conn = isTx ? getDb(first) : getDb();
  const issueId = isTx ? second! : first;

  return (
    (conn
      .select()
      .from(karigarReturns)
      .where(eq(karigarReturns.issueId, issueId))
      .orderBy(desc(karigarReturns.createdAt))
      .all() as KarigarReturn[]) || []
  );
}

function getReturnByItemId(itemId: string): KarigarReturn | null;
function getReturnByItemId(tx: DrizzleTransaction, itemId: string): KarigarReturn | null;
function getReturnByItemId(
  first: DrizzleTransaction | string,
  second?: string
): KarigarReturn | null {
  const isTx = typeof first !== 'string';
  const conn = isTx ? getDb(first) : getDb();
  const itemId = isTx ? second! : first;

  return (
    (conn
      .select()
      .from(karigarReturns)
      .where(eq(karigarReturns.itemId, itemId))
      .get() as KarigarReturn | undefined) ?? null
  );
}

export const karigarFlowRepository = {
  // ─── KARIGAR ISSUES ──────────────────────────────────────────────────────────

  insertIssue(
    tx: DrizzleTransaction,
    data: Omit<NewKarigarIssue, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
  ): KarigarIssue {
    const conn = getDb(tx);
    const id = data.id || Crypto.randomUUID();
    const timestamp = now();

    conn
      .insert(karigarIssues)
      .values({
        ...data,
        id,
        createdAt: timestamp,
        updatedAt: timestamp,
      } as NewKarigarIssue)
      .run();

    return conn
      .select()
      .from(karigarIssues)
      .where(eq(karigarIssues.id, id))
      .get() as KarigarIssue;
  },

  getIssueById,

  updateIssue(
    tx: DrizzleTransaction,
    id: string,
    firmId: string,
    data: Partial<NewKarigarIssue>
  ): void {
    const conn = getDb(tx);
    conn
      .update(karigarIssues)
      .set({
        ...data,
        updatedAt: now(),
      })
      .where(and(eq(karigarIssues.id, id), eq(karigarIssues.firmId, firmId)))
      .run();
  },

  listIssuesByFirm,
  listIssuesByKarigar,

  /**
   * Phase 3 STEP 0 Handoff Seam (FIX-PARTY-COUNT-1):
   * Read-only count of all Phase 4 karigar_issues for a karigar across all statuses & FYs.
   * Prevents hard-deleting a karigar with Phase 4 job-work history.
   */
  countByKarigarId(firmId: string, karigarId: string, customTx?: any): number {
    if (!firmId || !karigarId) return 0;
    const conn = getDb(customTx);
    const row = conn
      .select({ count: sql<number>`count(*)` })
      .from(karigarIssues)
      .where(and(eq(karigarIssues.firmId, firmId), eq(karigarIssues.karigarId, karigarId)))
      .get();
    return Number(row?.count ?? 0);
  },

  // ─── KARIGAR RETURNS ─────────────────────────────────────────────────────────

  insertReturn(
    tx: DrizzleTransaction,
    data: Omit<NewKarigarReturn, 'id' | 'createdAt'> & { id?: string }
  ): KarigarReturn {
    const conn = getDb(tx);
    const id = data.id || Crypto.randomUUID();
    const timestamp = now();

    conn
      .insert(karigarReturns)
      .values({
        ...data,
        id,
        createdAt: timestamp,
      } as NewKarigarReturn)
      .run();

    return conn
      .select()
      .from(karigarReturns)
      .where(eq(karigarReturns.id, id))
      .get() as KarigarReturn;
  },

  getReturnsByIssueId,
  getReturnByItemId,

  /**
   * STEP 9 step 4 (v1.35): closedFine = SUM(returned fine + wastageMg) over an issue.
   * Used inside recordKarigarReturn() transaction to decide CLOSED vs PARTIAL_RETURN.
   */
  sumClosedFineForIssueTx(tx: DrizzleTransaction, issueId: string): number {
    const conn = getDb(tx);
    const row = conn
      .select({
        total: sql<number>`COALESCE(SUM(${karigarReturns.fineWeightMg} + ${karigarReturns.wastageMg}), 0)`,
      })
      .from(karigarReturns)
      .where(eq(karigarReturns.issueId, issueId))
      .get();
    return Number(row?.total ?? 0);
  },
};
