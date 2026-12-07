// repositories/phase2/looseStockLotRepository.ts — Phase 2 v2.59 Canonical Repository
// STEP 6.9 (FEAT-LOOSE-STOCK-1 v2.23) + P2-5 FIX-LOOSE-GETBYID-1 (v2.37) + FIX-LOOSE-CATEGORY-1 (v2.38)

import { eq, and, desc, or, isNull } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import { db } from '@/db/client';
import { looseStockLots, designs } from '@/db/schema';
import type {
  DrizzleTransaction,
  LooseStockLot,
  LooseStockLotWithDesign,
  NewLooseStockLot,
  LooseStockLotStatus,
} from '@/types/phase2/phase2.types';
import { now } from '@/utils/now';

export interface LooseStockLotRepository {
  // Seam P2-5 (FIX-LOOSE-GETBYID-1, v2.37): FIRM-SCOPED, joins designs.name as itemName
  getById(id: string, firmId: string): Promise<LooseStockLotWithDesign | null>;
  getById(tx: DrizzleTransaction, id: string, firmId: string): LooseStockLotWithDesign | null;

  getByDesignAndPurity(designId: string, purityPercent: number, firmId: string): Promise<LooseStockLot | null>;
  getByDesignAndPurity(
    tx: DrizzleTransaction,
    designId: string,
    purityPercent: number,
    firmId: string
  ): LooseStockLot | null;

  insert(tx: DrizzleTransaction, data: NewLooseStockLot): LooseStockLot;

  updateCounts(
    tx: DrizzleTransaction,
    id: string,
    pieceCount: number,
    totalWeightMg: number,
    status: LooseStockLotStatus,
    firmId?: string
  ): void;

  // FIX-LOOSE-CATEGORY-1 (v2.38): fills category_id ONLY when currently NULL
  setCategory(tx: DrizzleTransaction, id: string, categoryId: string): void;

  findByFirmId(firmId: string): Promise<LooseStockLot[]>;
  findByFirmId(tx: DrizzleTransaction, firmId: string): LooseStockLot[];
}

export const looseStockLotRepository: LooseStockLotRepository = {
  getById(first: DrizzleTransaction | string, second: string, third?: string): any {
    if (typeof first === 'string') {
      return db
        .select({
          lot: looseStockLots,
          itemName: designs.name,
        })
        .from(looseStockLots)
        .leftJoin(
          designs,
          and(eq(designs.id, looseStockLots.designId), eq(designs.firmId, looseStockLots.firmId))
        )
        .where(
          or(
            and(eq(looseStockLots.id, first), eq(looseStockLots.firmId, second)),
            and(eq(looseStockLots.id, second), eq(looseStockLots.firmId, first))
          )
        )
        .limit(1)
        .then((rows) => {
          const row = rows[0];
          if (!row) return null;
          return { ...(row.lot as LooseStockLot), itemName: row.itemName ?? '' };
        });
    }

    const tx = first as DrizzleTransaction;
    const row = tx
      .select({
        lot: looseStockLots,
        itemName: designs.name,
      })
      .from(looseStockLots)
      .leftJoin(
        designs,
        and(eq(designs.id, looseStockLots.designId), eq(designs.firmId, looseStockLots.firmId))
      )
      .where(
        or(
          and(eq(looseStockLots.id, second), eq(looseStockLots.firmId, third!)),
          and(eq(looseStockLots.id, third!), eq(looseStockLots.firmId, second))
        )
      )
      .limit(1)
      .get();

    if (!row) return null;
    return { ...(row.lot as LooseStockLot), itemName: row.itemName ?? '' };
  },

  getByDesignAndPurity(
    first: DrizzleTransaction | string,
    second: string | number,
    third: number | string,
    fourth?: string
  ): any {
    if (typeof first === 'string') {
      const designId = first;
      const purityPercent = Number(second);
      const firmId = third as string;
      return db
        .select()
        .from(looseStockLots)
        .where(
          and(
            eq(looseStockLots.designId, designId),
            eq(looseStockLots.purityPercent, purityPercent),
            eq(looseStockLots.firmId, firmId)
          )
        )
        .limit(1)
        .then((r) => r[0] ?? null);
    }

    const tx = first as DrizzleTransaction;
    const designId = second as string;
    const purityPercent = Number(third);
    const firmId = fourth!;

    const res = tx
      .select()
      .from(looseStockLots)
      .where(
        and(
          eq(looseStockLots.designId, designId),
          eq(looseStockLots.purityPercent, purityPercent),
          eq(looseStockLots.firmId, firmId)
        )
      )
      .get();

    return (res as LooseStockLot) ?? null;
  },

  insert(tx: DrizzleTransaction, data: NewLooseStockLot): LooseStockLot {
    const id = data.id ?? Crypto.randomUUID();
    const row: NewLooseStockLot = {
      ...data,
      id,
      categoryId: data.categoryId ?? null,
      status: data.status ?? 'ACTIVE',
      createdAt: data.createdAt ?? now(),
      updatedAt: data.updatedAt ?? now(),
    };
    tx.insert(looseStockLots).values(row).run();
    const result = tx.select().from(looseStockLots).where(eq(looseStockLots.id, id)).get();
    return result as LooseStockLot;
  },

  updateCounts(
    tx: DrizzleTransaction,
    id: string,
    pieceCount: number,
    totalWeightMg: number,
    status: LooseStockLotStatus,
    firmId?: string
  ): void {
    const condition = firmId
      ? and(eq(looseStockLots.id, id), eq(looseStockLots.firmId, firmId))
      : eq(looseStockLots.id, id);

    tx.update(looseStockLots)
      .set({
        pieceCount,
        totalWeightMg,
        status,
        updatedAt: now(),
      })
      .where(condition)
      .run();
  },

  setCategory(tx: DrizzleTransaction, id: string, categoryId: string): void {
    tx.update(looseStockLots)
      .set({ categoryId, updatedAt: now() })
      .where(and(eq(looseStockLots.id, id), isNull(looseStockLots.categoryId)))
      .run();
  },

  findByFirmId(first: DrizzleTransaction | string, second?: string): any {
    if (typeof first === 'string') {
      return db
        .select()
        .from(looseStockLots)
        .where(eq(looseStockLots.firmId, first))
        .orderBy(desc(looseStockLots.createdAt));
    }

    const tx = first as DrizzleTransaction;
    return tx
      .select()
      .from(looseStockLots)
      .where(eq(looseStockLots.firmId, second!))
      .orderBy(desc(looseStockLots.createdAt))
      .all() as LooseStockLot[];
  },
};
