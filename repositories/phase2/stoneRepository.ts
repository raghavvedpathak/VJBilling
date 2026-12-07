// repositories/phase2/stoneRepository.ts — Phase 2 v2.59 Canonical Repository
// STEP 4 (BLOCK-3 v1.15) + RED-9 mandatory firmId enforcement.

import { eq, and, sql } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import { db } from '@/db/client';
import { stones, items } from '@/db/schema';
import type { DrizzleTransaction, Stone, NewStone } from '@/types/phase2/phase2.types';
import { now } from '@/utils/now';

export interface StoneRepository {
  insert(tx: DrizzleTransaction, data: NewStone): Stone;

  getById(id: string, firmId: string): Promise<Stone | null>;
  getById(tx: DrizzleTransaction, id: string, firmId: string): Stone | null;

  findByFirmId(firmId: string): Promise<Stone[]>;
  findByFirmId(tx: DrizzleTransaction, firmId: string): Stone[];

  update(tx: DrizzleTransaction, id: string, firmId: string, data: Partial<NewStone>): Stone;
  softDelete(tx: DrizzleTransaction, id: string, firmId: string): void;
  isStoneUsedInItems(tx: DrizzleTransaction, stoneId: string, firmId: string): boolean;
}

export const stoneRepository: StoneRepository = {
  insert(tx: DrizzleTransaction, data: NewStone): Stone {
    const id = data.id ?? Crypto.randomUUID();
    tx.insert(stones).values({ ...data, id }).run();
    const result = tx
      .select()
      .from(stones)
      .where(and(eq(stones.id, id), eq(stones.firmId, data.firmId)))
      .get();
    return result as Stone;
  },

  getById(
    first: DrizzleTransaction | string,
    second: string,
    third?: string
  ): any {
    if (typeof first === 'string') {
      const id = first;
      const firmId = second;
      return db
        .select()
        .from(stones)
        .where(and(eq(stones.id, id), eq(stones.firmId, firmId)))
        .limit(1)
        .then((r) => r[0] ?? null);
    }

    const tx = first as DrizzleTransaction;
    const id = second;
    const firmId = third!;
    const res = tx
      .select()
      .from(stones)
      .where(and(eq(stones.id, id), eq(stones.firmId, firmId)))
      .get();
    return (res as Stone) ?? null;
  },

  findByFirmId(first: DrizzleTransaction | string, second?: string): any {
    if (typeof first === 'string') {
      return db
        .select()
        .from(stones)
        .where(and(eq(stones.firmId, first), eq(stones.isActive, 1)))
        .orderBy(sql`${stones.name} COLLATE NOCASE ASC`);
    }

    const tx = first as DrizzleTransaction;
    const firmId = second!;
    return tx
      .select()
      .from(stones)
      .where(and(eq(stones.firmId, firmId), eq(stones.isActive, 1)))
      .orderBy(sql`${stones.name} COLLATE NOCASE ASC`)
      .all() as Stone[];
  },

  update(tx: DrizzleTransaction, id: string, firmId: string, data: Partial<NewStone>): Stone {
    tx.update(stones)
      .set({ ...data, updatedAt: now() })
      .where(and(eq(stones.id, id), eq(stones.firmId, firmId)))
      .run();
    const result = tx
      .select()
      .from(stones)
      .where(and(eq(stones.id, id), eq(stones.firmId, firmId)))
      .get();
    return result as Stone;
  },

  softDelete(tx: DrizzleTransaction, id: string, firmId: string): void {
    tx.update(stones)
      .set({ isActive: 0, updatedAt: now() })
      .where(and(eq(stones.id, id), eq(stones.firmId, firmId)))
      .run();
  },

  isStoneUsedInItems(tx: DrizzleTransaction, stoneId: string, firmId: string): boolean {
    const res = tx
      .select({ id: items.id })
      .from(items)
      .where(and(eq(items.primaryStoneId, stoneId), eq(items.firmId, firmId)))
      .limit(1)
      .get();
    return !!res;
  },
};
