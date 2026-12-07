// repositories/phase2/gemstoneLotRepository.ts — Phase 2 v2.59 Canonical Repository
// STEP 4.5 (GEMSTONE-1 v1.21) + RED-7 LIMIT 20 + RED-9 mandatory firmId enforcement.

import { eq, and, or, like, desc } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import { db } from '@/db/client';
import { gemstoneLots } from '@/db/schema';
import type {
  DrizzleTransaction,
  GemstoneLot,
  GemstoneStatus,
  NewGemstoneLot,
} from '@/types/phase2/phase2.types';
import { now } from '@/utils/now';

export interface GemstoneLotRepository {
  insert(tx: DrizzleTransaction, data: NewGemstoneLot): GemstoneLot;

  getById(id: string, firmId: string): Promise<GemstoneLot | null>;
  getById(tx: DrizzleTransaction, id: string, firmId: string): GemstoneLot | null;

  findByFirmId(firmId: string): Promise<GemstoneLot[]>;
  findByFirmId(tx: DrizzleTransaction, firmId: string): GemstoneLot[];

  findByStatus(firmId: string, status: GemstoneStatus): Promise<GemstoneLot[]>;
  findByStatus(tx: DrizzleTransaction, firmId: string, status: GemstoneStatus): GemstoneLot[];

  updateStatus(tx: DrizzleTransaction, firmId: string, id: string, status: GemstoneStatus): void;
  search(firmId: string, query: string): Promise<GemstoneLot[]>;
}

export const gemstoneLotRepository: GemstoneLotRepository = {
  insert(tx: DrizzleTransaction, data: NewGemstoneLot): GemstoneLot {
    const id = data.id ?? Crypto.randomUUID();
    tx.insert(gemstoneLots).values({ ...data, id }).run();
    const result = tx
      .select()
      .from(gemstoneLots)
      .where(and(eq(gemstoneLots.id, id), eq(gemstoneLots.firmId, data.firmId)))
      .get();
    return result as GemstoneLot;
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
        .from(gemstoneLots)
        .where(and(eq(gemstoneLots.id, id), eq(gemstoneLots.firmId, firmId)))
        .limit(1)
        .then((r) => r[0] ?? null);
    }

    const tx = first as DrizzleTransaction;
    const id = second;
    const firmId = third!;
    const res = tx
      .select()
      .from(gemstoneLots)
      .where(and(eq(gemstoneLots.id, id), eq(gemstoneLots.firmId, firmId)))
      .get();
    return (res as GemstoneLot) ?? null;
  },

  findByFirmId(first: DrizzleTransaction | string, second?: string): any {
    if (typeof first === 'string') {
      return db
        .select()
        .from(gemstoneLots)
        .where(eq(gemstoneLots.firmId, first))
        .orderBy(desc(gemstoneLots.createdAt));
    }

    const tx = first as DrizzleTransaction;
    const firmId = second!;
    return tx
      .select()
      .from(gemstoneLots)
      .where(eq(gemstoneLots.firmId, firmId))
      .orderBy(desc(gemstoneLots.createdAt))
      .all() as GemstoneLot[];
  },

  findByStatus(first: DrizzleTransaction | string, second: string, third?: GemstoneStatus): any {
    if (typeof first === 'string') {
      const firmId = first;
      const status = second as GemstoneStatus;
      return db
        .select()
        .from(gemstoneLots)
        .where(and(eq(gemstoneLots.firmId, firmId), eq(gemstoneLots.status, status)))
        .orderBy(desc(gemstoneLots.createdAt));
    }

    const tx = first as DrizzleTransaction;
    const firmId = second;
    const status = third!;
    return tx
      .select()
      .from(gemstoneLots)
      .where(and(eq(gemstoneLots.firmId, firmId), eq(gemstoneLots.status, status)))
      .orderBy(desc(gemstoneLots.createdAt))
      .all() as GemstoneLot[];
  },

  updateStatus(tx: DrizzleTransaction, firmId: string, id: string, status: GemstoneStatus): void {
    tx.update(gemstoneLots)
      .set({ status, updatedAt: now() })
      .where(and(eq(gemstoneLots.id, id), eq(gemstoneLots.firmId, firmId)))
      .run();
  },

  async search(firmId: string, query: string): Promise<GemstoneLot[]> {
    const cleanQuery = query.trim();
    const likeQuery = `%${cleanQuery}%`;
    return db
      .select()
      .from(gemstoneLots)
      .where(
        and(
          eq(gemstoneLots.firmId, firmId),
          eq(gemstoneLots.status, 'AVAILABLE'),
          or(like(gemstoneLots.name, likeQuery), like(gemstoneLots.supplierName, likeQuery))
        )
      )
      .orderBy(desc(gemstoneLots.createdAt))
      .limit(20);
  },
};
