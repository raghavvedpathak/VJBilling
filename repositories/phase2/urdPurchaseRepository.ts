// repositories/phase2/urdPurchaseRepository.ts — Phase 2 v2.59 Canonical Repository
// Aligned with STEP 12.9–12.11A, P2-1 countByCustomerId (v2.37),
// FIX-FYCLOSE-DRAFTURD-1 findDraftByFyId (v2.58).

import { eq, and, or, desc, sql } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import { db } from '@/db/client';
import { urdPurchases } from '@/db/schema';
import type {
  DrizzleTransaction,
  NewURDPurchase,
  URDPurchase,
} from '@/types/phase2/phase2.types';
import { now } from '@/utils/now';

export interface URDPurchaseRepository {
  insert(tx: DrizzleTransaction, data: NewURDPurchase): URDPurchase;

  getById(id: string): Promise<URDPurchase | null>;
  getById(idOrFirmId: string, firmIdOrId: string): Promise<URDPurchase | null>;
  getById(tx: DrizzleTransaction, id: string): URDPurchase | null;
  getById(tx: DrizzleTransaction, idOrFirmId: string, firmIdOrId: string): URDPurchase | null;

  update(tx: DrizzleTransaction, id: string, data: Partial<NewURDPurchase>): void;
  update(tx: DrizzleTransaction, idOrFirmId: string, firmIdOrId: string, data: Partial<NewURDPurchase>): void;

  delete(tx: DrizzleTransaction, id: string): void;
  delete(tx: DrizzleTransaction, idOrFirmId: string, firmIdOrId: string): void;

  findByFirmId(firmId: string): Promise<URDPurchase[]>;
  findByFirmId(tx: DrizzleTransaction, firmId: string): URDPurchase[];

  findByFyId(firmId: string, fyId: string): Promise<URDPurchase[]>;
  findByCustomerId(firmId: string, customerId: string): Promise<URDPurchase[]>;

  // Seam P2-1 (FIX-P3SEAM-COUNTS-1, v2.37): COUNT across ALL statuses & ALL FYs
  countByCustomerId(firmId: string, customerId: string): Promise<number>;

  // FIX-FYCLOSE-DRAFTURD-1 (v2.58): DRAFT URD check for preCloseChecks() and closeFY()
  findDraftByFyId(firmId: string, fyId: string): Promise<URDPurchase[]>;
  findDraftByFyId(tx: DrizzleTransaction, firmId: string, fyId: string): URDPurchase[];
}

export const urdPurchaseRepository: URDPurchaseRepository = {
  insert(tx: DrizzleTransaction, data: NewURDPurchase): URDPurchase {
    const id = data.id ?? Crypto.randomUUID();
    tx.insert(urdPurchases).values({ ...data, id }).run();
    const result = tx.select().from(urdPurchases).where(eq(urdPurchases.id, id)).get();
    return result as URDPurchase;
  },

  getById(first: DrizzleTransaction | string, second?: string, third?: string): any {
    if (typeof first === 'string') {
      if (second !== undefined) {
        return db
          .select()
          .from(urdPurchases)
          .where(
            or(
              and(eq(urdPurchases.id, first), eq(urdPurchases.firmId, second)),
              and(eq(urdPurchases.id, second), eq(urdPurchases.firmId, first))
            )
          )
          .limit(1)
          .then((r) => r[0] ?? null);
      }
      return db
        .select()
        .from(urdPurchases)
        .where(eq(urdPurchases.id, first))
        .limit(1)
        .then((r) => r[0] ?? null);
    }

    const tx = first as DrizzleTransaction;
    if (third !== undefined) {
      const res = tx
        .select()
        .from(urdPurchases)
        .where(
          or(
            and(eq(urdPurchases.id, third), eq(urdPurchases.firmId, second!)),
            and(eq(urdPurchases.id, second!), eq(urdPurchases.firmId, third))
          )
        )
        .get();
      return (res as URDPurchase) ?? null;
    }

    const res = tx.select().from(urdPurchases).where(eq(urdPurchases.id, second!)).get();
    return (res as URDPurchase) ?? null;
  },

  update(
    tx: DrizzleTransaction,
    second: string,
    third: string | Partial<NewURDPurchase>,
    fourth?: Partial<NewURDPurchase>
  ): void {
    if (typeof third === 'object' && third !== null) {
      tx.update(urdPurchases)
        .set({ ...third, updatedAt: third.updatedAt ?? now() })
        .where(eq(urdPurchases.id, second))
        .run();
    } else {
      tx.update(urdPurchases)
        .set({ ...fourth!, updatedAt: fourth!.updatedAt ?? now() })
        .where(
          or(
            and(eq(urdPurchases.id, second), eq(urdPurchases.firmId, third as string)),
            and(eq(urdPurchases.id, third as string), eq(urdPurchases.firmId, second))
          )
        )
        .run();
    }
  },

  delete(tx: DrizzleTransaction, second: string, third?: string): void {
    if (third === undefined) {
      tx.delete(urdPurchases).where(eq(urdPurchases.id, second)).run();
    } else {
      tx.delete(urdPurchases)
        .where(
          or(
            and(eq(urdPurchases.id, second), eq(urdPurchases.firmId, third)),
            and(eq(urdPurchases.id, third), eq(urdPurchases.firmId, second))
          )
        )
        .run();
    }
  },

  findByFirmId(first: DrizzleTransaction | string, second?: string): any {
    if (typeof first === 'string') {
      return db
        .select()
        .from(urdPurchases)
        .where(eq(urdPurchases.firmId, first))
        .orderBy(desc(urdPurchases.purchaseDate), desc(urdPurchases.createdAt));
    }

    const tx = first as DrizzleTransaction;
    return tx
      .select()
      .from(urdPurchases)
      .where(eq(urdPurchases.firmId, second!))
      .orderBy(desc(urdPurchases.purchaseDate), desc(urdPurchases.createdAt))
      .all() as URDPurchase[];
  },

  async findByFyId(firmId: string, fyId: string): Promise<URDPurchase[]> {
    return db
      .select()
      .from(urdPurchases)
      .where(and(eq(urdPurchases.firmId, firmId), eq(urdPurchases.fyId, fyId)))
      .orderBy(desc(urdPurchases.purchaseDate), desc(urdPurchases.createdAt));
  },

  async findByCustomerId(firmId: string, customerId: string): Promise<URDPurchase[]> {
    return db
      .select()
      .from(urdPurchases)
      .where(and(eq(urdPurchases.firmId, firmId), eq(urdPurchases.customerId, customerId)))
      .orderBy(desc(urdPurchases.purchaseDate), desc(urdPurchases.createdAt));
  },

  // Seam P2-1 (FIX-P3SEAM-COUNTS-1, v2.37) — served by idx_urd_purchases_customer
  async countByCustomerId(firmId: string, customerId: string): Promise<number> {
    const result = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(urdPurchases)
      .where(and(eq(urdPurchases.firmId, firmId), eq(urdPurchases.customerId, customerId)));
    return Number(result[0]?.count) || 0;
  },

  // FIX-FYCLOSE-DRAFTURD-1 (v2.58) — served by idx_urd_purchases_fy
  findDraftByFyId(first: DrizzleTransaction | string, second: string, third?: string): any {
    if (typeof first === 'string') {
      return db
        .select()
        .from(urdPurchases)
        .where(
          and(
            eq(urdPurchases.firmId, first),
            eq(urdPurchases.fyId, second),
            eq(urdPurchases.status, 'DRAFT')
          )
        )
        .orderBy(desc(urdPurchases.purchaseDate), desc(urdPurchases.createdAt));
    }

    const tx = first as DrizzleTransaction;
    return tx
      .select()
      .from(urdPurchases)
      .where(
        and(
          eq(urdPurchases.firmId, second),
          eq(urdPurchases.fyId, third!),
          eq(urdPurchases.status, 'DRAFT')
        )
      )
      .orderBy(desc(urdPurchases.purchaseDate), desc(urdPurchases.createdAt))
      .all() as URDPurchase[];
  },
};
