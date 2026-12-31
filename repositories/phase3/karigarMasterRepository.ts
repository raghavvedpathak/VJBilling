// repositories/phase3/karigarMasterRepository.ts — Phase 3 Karigar Master Data Access Layer (v5.80)
// STEP 3: Independent job-work party. Uses isArchived only, returns archived rows in findById,
// excludes Phase 4 wastage columns from Phase 3 updates (FIX-P3-KEDIT-1), and supports
// zero-transaction hard delete (FIX-PARTY-HARDDELETE-1 / FIX-PARTY-COUNT-1).

import * as Crypto from 'expo-crypto';
import { eq, and, or, like, asc, sql } from 'drizzle-orm';
import db, { db as dbNamed } from '@/db/client';
import { karigar, karigarLedger } from '@/db/schema/phase3_money_truth';
import { Karigar, NewKarigar, UpdateKarigarInput } from '@/types/phase3/phase3.types';
import { now } from '@/utils/now';

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

export const karigarMasterRepository = {
  /**
   * Inserts a new karigar record (Phase 3 columns only; Phase 4 wastage columns use DB defaults).
   * Supports (karigar, tx?) and (tx, karigar).
   */
  insert(arg1: any, arg2?: any): Karigar {
    let karigarData: NewKarigar;
    let customTx: any;

    if (arg1 && typeof arg1 === 'object' && 'name' in arg1 && 'firmId' in arg1) {
      karigarData = arg1;
      customTx = arg2;
    } else {
      customTx = arg1;
      karigarData = arg2;
    }

    const conn = getDb(customTx);
    const timestamp = now();
    const id = karigarData.id || Crypto.randomUUID();

    conn
      .insert(karigar)
      .values({
        id,
        firmId: karigarData.firmId,
        name: karigarData.name,
        mobile: karigarData.mobile ?? null,
        address: karigarData.address ?? null,
        speciality: karigarData.speciality ?? null,
        bankName: karigarData.bankName ?? null,
        bankAccount: karigarData.bankAccount ?? null,
        ifsc: karigarData.ifsc ?? null,
        isArchived: karigarData.isArchived ?? 0,
        createdAt: karigarData.createdAt || timestamp,
        updatedAt: karigarData.updatedAt || timestamp,
      })
      .run();

    const created = this.findById(karigarData.firmId, id, customTx);
    if (!created) throw new Error('KARIGAR_NOT_FOUND');
    return created;
  },

  /**
   * FIX-PARTY-INPUT-1 (v5.52): Returns karigar by ID within firm INCLUDING archived rows
   * (no isArchived filter) — required by reactivateKarigar(), deleteKarigar(), and historical reads.
   * Supports (firmId, id, tx?) and (tx, firmId, id).
   */
  findById(arg1: any, arg2: any, arg3?: any): Karigar | null {
    let firmId: string;
    let id: string;
    let customTx: any;

    if (typeof arg1 === 'string' && typeof arg2 === 'string') {
      firmId = arg1;
      id = arg2;
      customTx = arg3;
    } else {
      customTx = arg1;
      firmId = arg2;
      id = arg3;
    }

    if (!firmId || !id) return null;

    const conn = getDb(customTx);
    const res = conn
      .select()
      .from(karigar)
      .where(and(eq(karigar.firmId, firmId), eq(karigar.id, id)))
      .get();

    return (res as Karigar) || null;
  },

  /**
   * Finds an active karigar by mobile number within a firm.
   * Supports (firmId, mobile, tx?) and (tx, firmId, mobile).
   */
  findByMobile(arg1: any, arg2: any, arg3?: any): Karigar | null {
    let firmId: string;
    let mobile: string;
    let customTx: any;

    if (typeof arg1 === 'string' && typeof arg2 === 'string') {
      firmId = arg1;
      mobile = arg2;
      customTx = arg3;
    } else {
      customTx = arg1;
      firmId = arg2;
      mobile = arg3;
    }

    if (!firmId || !mobile) return null;

    const conn = getDb(customTx);
    const res = conn
      .select()
      .from(karigar)
      .where(
        and(eq(karigar.firmId, firmId), eq(karigar.mobile, mobile), eq(karigar.isArchived, 0))
      )
      .get();

    return (res as Karigar) || null;
  },

  /**
   * Karigar name/mobile typeahead search (active only: is_archived = 0, limit 20).
   */
  searchByNameOrMobile(firmId: string, query: string, customTx?: any): Karigar[] {
    if (!firmId) return [];
    const trimmed = query.trim();
    if (!trimmed) return [];

    const conn = getDb(customTx);
    const results = conn
      .select()
      .from(karigar)
      .where(
        and(
          eq(karigar.firmId, firmId),
          eq(karigar.isArchived, 0),
          or(like(karigar.name, `%${trimmed}%`), like(karigar.mobile, `%${trimmed}%`))
        )
      )
      .orderBy(asc(karigar.name))
      .limit(20)
      .all();

    return (results as Karigar[]) || [];
  },

  /**
   * Lists karigars for a firm ordered by name ASC.
   */
  listByFirm(firmId: string, customTx?: any, includeArchived = false): Karigar[] {
    if (!firmId) return [];
    const conn = getDb(customTx);
    const condition = includeArchived
      ? eq(karigar.firmId, firmId)
      : and(eq(karigar.firmId, firmId), eq(karigar.isArchived, 0));

    const results = conn
      .select()
      .from(karigar)
      .where(condition)
      .orderBy(asc(karigar.name))
      .all();

    return (results as Karigar[]) || [];
  },

  /**
   * Updates Phase 3 whitelisted fields ONLY (FIX-P3-KEDIT-1: never touches Phase 4 wastage columns).
   * Supports (firmId, id, updates, tx?) and (tx, firmId, id, updates).
   */
  update(arg1: any, arg2: any, arg3: any, arg4?: any): Karigar {
    let firmId: string;
    let id: string;
    let updates: UpdateKarigarInput;
    let customTx: any;

    if (typeof arg1 === 'string' && typeof arg2 === 'string') {
      firmId = arg1;
      id = arg2;
      updates = arg3;
      customTx = arg4;
    } else {
      customTx = arg1;
      firmId = arg2;
      id = arg3;
      updates = arg4;
    }

    const conn = getDb(customTx);
    const patch: Record<string, unknown> = { updatedAt: now() };

    if (updates.name !== undefined) patch.name = updates.name.trim();
    if (updates.mobile !== undefined) patch.mobile = updates.mobile?.trim() || null;
    if (updates.address !== undefined) patch.address = updates.address?.trim() || null;
    if (updates.speciality !== undefined) patch.speciality = updates.speciality?.trim() || null;
    if (updates.bankName !== undefined) patch.bankName = updates.bankName?.trim() || null;
    if (updates.bankAccount !== undefined) patch.bankAccount = updates.bankAccount?.trim() || null;
    if (updates.ifsc !== undefined) patch.ifsc = updates.ifsc?.trim()?.toUpperCase() || null;

    conn
      .update(karigar)
      .set(patch)
      .where(and(eq(karigar.firmId, firmId), eq(karigar.id, id)))
      .run();

    const updated = this.findById(firmId, id, customTx);
    if (!updated) throw new Error('KARIGAR_NOT_FOUND');
    return updated;
  },

  /**
   * Sets isArchived flag (1 = deactivated, 0 = active).
   * Supports (firmId, id, isArchived, tx?) and (tx, firmId, id, isArchived).
   */
  setArchived(arg1: any, arg2: any, arg3: any, arg4?: any): void {
    let firmId: string;
    let id: string;
    let isArchived: 0 | 1;
    let customTx: any;

    if (typeof arg1 === 'string' && typeof arg2 === 'string') {
      firmId = arg1;
      id = arg2;
      isArchived = arg3;
      customTx = arg4;
    } else {
      customTx = arg1;
      firmId = arg2;
      id = arg3;
      isArchived = arg4;
    }

    const conn = getDb(customTx);
    conn
      .update(karigar)
      .set({ isArchived, updatedAt: now() })
      .where(and(eq(karigar.firmId, firmId), eq(karigar.id, id)))
      .run();
  },

  /**
   * Soft-archives a karigar (delegates to setArchived).
   * Supports (firmId, id, tx?) and (tx, firmId, id).
   */
  archive(arg1: any, arg2: any, arg3?: any): boolean {
    if (typeof arg1 === 'string' && typeof arg2 === 'string') {
      this.setArchived(arg1, arg2, 1, arg3);
    } else {
      this.setArchived(arg1, arg2, arg3, 1);
    }
    return true;
  },

  /**
   * FIX-PARTY-COUNT-1 (v5.52):
   * Counts Phase 3 karigar_ledger entries across ALL FYs for this karigar.
   * Note: Phase 2 itemEventRepository.countByKarigarId() and Phase 4 karigar_issues count
   * are combined in karigarMasterService.deleteKarigar() before hardDelete.
   * Supports (firmId, karigarId, tx?) and (tx, firmId, karigarId).
   */
  countTransactions(arg1: any, arg2: any, arg3?: any): number {
    let firmId: string;
    let karigarId: string;
    let customTx: any;

    if (typeof arg1 === 'string' && typeof arg2 === 'string') {
      firmId = arg1;
      karigarId = arg2;
      customTx = arg3;
    } else {
      customTx = arg1;
      firmId = arg2;
      karigarId = arg3;
    }

    const conn = getDb(customTx);
    return (
      conn
        .select({ c: sql<number>`count(*)` })
        .from(karigarLedger)
        .where(and(eq(karigarLedger.firmId, firmId), eq(karigarLedger.karigarId, karigarId)))
        .get()?.c ?? 0
    );
  },

  /**
   * FIX-PARTY-HARDDELETE-1 (v5.50): Hard-deletes a karigar by (firmId, id).
   * MUST ONLY be invoked by karigarMasterService.deleteKarigar() after zero-transaction check & audit.
   * Supports (firmId, id, tx?) and (tx, firmId, id).
   */
  hardDelete(arg1: any, arg2: any, arg3?: any): void {
    let firmId: string;
    let id: string;
    let customTx: any;

    if (typeof arg1 === 'string' && typeof arg2 === 'string') {
      firmId = arg1;
      id = arg2;
      customTx = arg3;
    } else {
      customTx = arg1;
      firmId = arg2;
      id = arg3;
    }

    const conn = getDb(customTx);
    conn
      .delete(karigar)
      .where(and(eq(karigar.firmId, firmId), eq(karigar.id, id)))
      .run();
  },
};
