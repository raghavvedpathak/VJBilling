// repositories/phase2/hsnMasterRepository.ts — Phase 2 v2.59 Canonical Repository
// STEP 4.75 (FIX-HSN-MASTER-1 v1.46 + FIX-SYNC-HSN-1 v2.41)
// STRICTLY READ-ONLY repository. No Dual Guard, no DB writes.

import { eq, and } from 'drizzle-orm';
import { db } from '@/db/client';
import { hsnCodes } from '@/db/schema';
import type { DrizzleTransaction, HsnCode } from '@/types/phase2/phase2.types';
import { ERR } from '@/constants/errorCodes';

export interface HsnMasterRepository {
  // Synchronous inside safeTransaction() (FIX-SYNC-HSN-1 v2.41). Throws ERR.ITEM_HSN_MISSING.
  findByCode(tx: DrizzleTransaction, firmId: string, code: string): HsnCode;
  findByCode(tx: DrizzleTransaction, code: string): HsnCode;

  findAll(): Promise<HsnCode[]>;
  findByChapter(chapter: string): Promise<HsnCode[]>;
}

export const hsnMasterRepository: HsnMasterRepository = {
  findByCode(tx: DrizzleTransaction, second: string, third?: string): HsnCode {
    const code = third ?? second;

    const row = tx
      .select()
      .from(hsnCodes)
      .where(and(eq(hsnCodes.code, code), eq(hsnCodes.isActive, 1)))
      .limit(1)
      .get();

    if (!row) throw new Error(ERR.ITEM_HSN_MISSING);
    return row as HsnCode;
  },

  async findAll(): Promise<HsnCode[]> {
    return db
      .select()
      .from(hsnCodes)
      .where(eq(hsnCodes.isActive, 1))
      .orderBy(hsnCodes.code);
  },

  async findByChapter(chapter: string): Promise<HsnCode[]> {
    return db
      .select()
      .from(hsnCodes)
      .where(and(eq(hsnCodes.chapter, chapter), eq(hsnCodes.isActive, 1)))
      .orderBy(hsnCodes.code);
  },
};
