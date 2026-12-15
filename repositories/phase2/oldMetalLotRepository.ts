// repositories/phase2/oldMetalLotRepository.ts — Phase 2 v2.59 Canonical Repository
// Aligned with STEP 12, P2-2 countByCustomerId (v2.37), P2-6 firm-scoped getById (v2.35),
// P2-12 metal-filtered findAvailableForIssuance / findAvailableForRefinery (v2.39),
// FIX-OLDMETAL-FINEISSUE-1 (v2.55: MELT_OUTPUT + REFINERY_OUTPUT).

import { eq, and, or, inArray, desc, ne, isNull, sql } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import { db } from '@/db/client';
import { oldMetalLots } from '@/db/schema';
import type {
  DrizzleTransaction,
  Metal,
  NewOldMetalLot,
  OldMetalLot,
  OldMetalLotStatus,
} from '@/types/phase2/phase2.types';
import { now } from '@/utils/now';

export interface OldMetalLotRepository {
  // P2-6 (FIX-CN-OLDMETAL-CONSUMED-1 v2.35): firm-scoped getById(tx, id, firmId)
  getById(id: string): Promise<OldMetalLot | null>;
  getById(idOrFirmId: string, firmIdOrId: string): Promise<OldMetalLot | null>;
  getById(tx: DrizzleTransaction, id: string): OldMetalLot | null;
  getById(tx: DrizzleTransaction, idOrFirmId: string, firmIdOrId: string): OldMetalLot | null;

  findBySaleInvoiceId(firmId: string, saleInvoiceId: string): Promise<OldMetalLot | null>;
  findBySaleInvoiceId(tx: DrizzleTransaction, firmId: string, saleInvoiceId: string): OldMetalLot | null;

  // Seam P2-2 (FIX-P3SEAM-COUNTS-1, v2.37): COUNT across ALL statuses (including VOIDED) & FYs
  countByCustomerId(firmId: string, customerId: string): Promise<number>;

  insert(tx: DrizzleTransaction, data: NewOldMetalLot): OldMetalLot;

  update(tx: DrizzleTransaction, id: string, data: Partial<NewOldMetalLot>): void;
  update(tx: DrizzleTransaction, idOrFirmId: string, firmIdOrId: string, data: Partial<NewOldMetalLot>): void;

  findByFirmId(firmId: string): Promise<OldMetalLot[]>;
  findByFirmId(tx: DrizzleTransaction, firmId: string): OldMetalLot[];

  updateStatus(tx: DrizzleTransaction, id: string, status: OldMetalLotStatus): void;
  updateStatus(tx: DrizzleTransaction, idOrFirmId: string, firmIdOrId: string, status: OldMetalLotStatus): void;

  delete(tx: DrizzleTransaction, id: string): void;
  delete(tx: DrizzleTransaction, idOrFirmId: string, firmIdOrId: string): void;

  // Seam P2-12 (v2.39) + FIX-OLDMETAL-FINEISSUE-1 (v2.55): RECEIVED fine-stage lots (MELT_OUTPUT | REFINERY_OUTPUT)
  findAvailableForIssuance(firmId: string, metal?: Metal): Promise<OldMetalLot[]>;
  findAvailableForIssuance(tx: DrizzleTransaction, firmId: string, metal?: Metal): OldMetalLot[];

  // Seam P2-12 (v2.39): RECEIVED/PENDING non-refined lots eligible for refinery batch
  findAvailableForRefinery(firmId: string, metal: Metal): Promise<OldMetalLot[]>;
  findAvailableForRefinery(tx: DrizzleTransaction, firmId: string, metal: Metal): OldMetalLot[];

  getPendingRefineryLots(firmId: string): Promise<OldMetalLot[]>;
  getPendingRefineryLots(tx: DrizzleTransaction, firmId: string): OldMetalLot[];

  // Preserved Phase 4 helper
  findEligible(firmId: string, metal?: Metal): Promise<OldMetalLot[]>;
  findEligible(tx: DrizzleTransaction, firmId: string, metal?: Metal): OldMetalLot[];
}

export const oldMetalLotRepository: OldMetalLotRepository = {
  getById(first: DrizzleTransaction | string, second?: string, third?: string): any {
    if (typeof first === 'string') {
      if (second !== undefined) {
        return db
          .select()
          .from(oldMetalLots)
          .where(
            or(
              and(eq(oldMetalLots.id, first), eq(oldMetalLots.firmId, second)),
              and(eq(oldMetalLots.id, second), eq(oldMetalLots.firmId, first))
            )
          )
          .limit(1)
          .then((r) => r[0] ?? null);
      }
      return db
        .select()
        .from(oldMetalLots)
        .where(eq(oldMetalLots.id, first))
        .limit(1)
        .then((r) => r[0] ?? null);
    }

    const tx = first as DrizzleTransaction;
    if (third !== undefined) {
      const res = tx
        .select()
        .from(oldMetalLots)
        .where(
          or(
            and(eq(oldMetalLots.id, third), eq(oldMetalLots.firmId, second!)),
            and(eq(oldMetalLots.id, second!), eq(oldMetalLots.firmId, third))
          )
        )
        .get();
      return (res as OldMetalLot) ?? null;
    }

    const res = tx.select().from(oldMetalLots).where(eq(oldMetalLots.id, second!)).get();
    return (res as OldMetalLot) ?? null;
  },

  findBySaleInvoiceId(first: DrizzleTransaction | string, second: string, third?: string): any {
    if (typeof first === 'string') {
      return db
        .select()
        .from(oldMetalLots)
        .where(and(eq(oldMetalLots.firmId, first), eq(oldMetalLots.saleInvoiceId, second)))
        .limit(1)
        .then((r) => r[0] ?? null);
    }

    const tx = first as DrizzleTransaction;
    const res = tx
      .select()
      .from(oldMetalLots)
      .where(and(eq(oldMetalLots.firmId, second), eq(oldMetalLots.saleInvoiceId, third!)))
      .get();
    return (res as OldMetalLot) ?? null;
  },

  // Seam P2-2 (FIX-P3SEAM-COUNTS-1, v2.37) — served by idx_old_metal_lots_customer
  async countByCustomerId(firmId: string, customerId: string): Promise<number> {
    const result = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(oldMetalLots)
      .where(and(eq(oldMetalLots.firmId, firmId), eq(oldMetalLots.customerId, customerId)));
    return Number(result[0]?.count) || 0;
  },

  insert(tx: DrizzleTransaction, data: NewOldMetalLot): OldMetalLot {
    const id = data.id ?? Crypto.randomUUID();
    const timestamp = now();
    const row: NewOldMetalLot = {
      ...data,
      id,
      createdAt: data.createdAt ?? timestamp,
      updatedAt: data.updatedAt ?? timestamp,
    };
    tx.insert(oldMetalLots).values(row).run();
    const result = tx.select().from(oldMetalLots).where(eq(oldMetalLots.id, id)).get();
    return result as OldMetalLot;
  },

  update(
    tx: DrizzleTransaction,
    second: string,
    third: string | Partial<NewOldMetalLot>,
    fourth?: Partial<NewOldMetalLot>
  ): void {
    if (fourth !== undefined) {
      tx.update(oldMetalLots)
        .set({ ...fourth, updatedAt: fourth.updatedAt ?? now() })
        .where(
          or(
            and(eq(oldMetalLots.id, third as string), eq(oldMetalLots.firmId, second)),
            and(eq(oldMetalLots.id, second), eq(oldMetalLots.firmId, third as string))
          )
        )
        .run();
    } else {
      const data = third as Partial<NewOldMetalLot>;
      tx.update(oldMetalLots)
        .set({ ...data, updatedAt: data.updatedAt ?? now() })
        .where(eq(oldMetalLots.id, second))
        .run();
    }
  },

  findByFirmId(first: DrizzleTransaction | string, second?: string): any {
    if (typeof first === 'string') {
      return db
        .select()
        .from(oldMetalLots)
        .where(eq(oldMetalLots.firmId, first))
        .orderBy(desc(oldMetalLots.receivedDate), desc(oldMetalLots.createdAt));
    }

    const tx = first as DrizzleTransaction;
    return tx
      .select()
      .from(oldMetalLots)
      .where(eq(oldMetalLots.firmId, second!))
      .orderBy(desc(oldMetalLots.receivedDate), desc(oldMetalLots.createdAt))
      .all() as OldMetalLot[];
  },

  updateStatus(
    tx: DrizzleTransaction,
    second: string,
    third: string | OldMetalLotStatus,
    fourth?: OldMetalLotStatus
  ): void {
    if (typeof fourth === 'string') {
      tx.update(oldMetalLots)
        .set({ status: fourth, updatedAt: now() })
        .where(
          or(
            and(eq(oldMetalLots.id, third as string), eq(oldMetalLots.firmId, second)),
            and(eq(oldMetalLots.id, second), eq(oldMetalLots.firmId, third as string))
          )
        )
        .run();
    } else {
      tx.update(oldMetalLots)
        .set({ status: third as OldMetalLotStatus, updatedAt: now() })
        .where(eq(oldMetalLots.id, second))
        .run();
    }
  },

  delete(tx: DrizzleTransaction, second: string, third?: string): void {
    if (third === undefined) {
      tx.delete(oldMetalLots).where(eq(oldMetalLots.id, second)).run();
    } else {
      tx.delete(oldMetalLots)
        .where(
          or(
            and(eq(oldMetalLots.id, third), eq(oldMetalLots.firmId, second)),
            and(eq(oldMetalLots.id, second), eq(oldMetalLots.firmId, third))
          )
        )
        .run();
    }
  },

  // Seam P2-12 (v2.39) + FIX-OLDMETAL-FINEISSUE-1 (v2.55):
  // Fine-stage lots only (MELT_OUTPUT or REFINERY_OUTPUT); raw OLD lots never offered for issuance.
  findAvailableForIssuance(
    first: DrizzleTransaction | string,
    second?: string | Metal,
    third?: Metal
  ): any {
    if (typeof first === 'string') {
      const firmId = first;
      const metal = second as Metal | undefined;
      const conditions = [
        eq(oldMetalLots.firmId, firmId),
        eq(oldMetalLots.status, 'RECEIVED'),
        inArray(oldMetalLots.metalSource, ['MELT_OUTPUT', 'REFINERY_OUTPUT']),
      ];
      if (metal) conditions.push(eq(oldMetalLots.metal, metal));

      return db
        .select()
        .from(oldMetalLots)
        .where(and(...conditions))
        .orderBy(desc(oldMetalLots.receivedDate));
    }

    const tx = first as DrizzleTransaction;
    const firmId = second as string;
    const metal = third;
    const conditions = [
      eq(oldMetalLots.firmId, firmId),
      eq(oldMetalLots.status, 'RECEIVED'),
      inArray(oldMetalLots.metalSource, ['MELT_OUTPUT', 'REFINERY_OUTPUT']),
    ];
    if (metal) conditions.push(eq(oldMetalLots.metal, metal));

    return tx
      .select()
      .from(oldMetalLots)
      .where(and(...conditions))
      .orderBy(desc(oldMetalLots.receivedDate))
      .all() as OldMetalLot[];
  },

  // Seam P2-12 (FIX-P2-METALFILTER-1, v2.39): metal-scoped refinery candidates
  findAvailableForRefinery(
    first: DrizzleTransaction | string,
    second: string | Metal,
    third?: Metal
  ): any {
    if (typeof first === 'string') {
      const firmId = first;
      const metal = second as Metal;
      return db
        .select()
        .from(oldMetalLots)
        .where(
          and(
            eq(oldMetalLots.firmId, firmId),
            eq(oldMetalLots.metal, metal),
            inArray(oldMetalLots.status, ['RECEIVED', 'PENDING']),
            ne(oldMetalLots.metalSource, 'REFINERY_OUTPUT')
          )
        )
        .orderBy(desc(oldMetalLots.receivedDate), desc(oldMetalLots.createdAt));
    }

    const tx = first as DrizzleTransaction;
    const firmId = second as string;
    const metal = third!;
    return tx
      .select()
      .from(oldMetalLots)
      .where(
        and(
          eq(oldMetalLots.firmId, firmId),
          eq(oldMetalLots.metal, metal),
          inArray(oldMetalLots.status, ['RECEIVED', 'PENDING']),
          ne(oldMetalLots.metalSource, 'REFINERY_OUTPUT')
        )
      )
      .orderBy(desc(oldMetalLots.receivedDate), desc(oldMetalLots.createdAt))
      .all() as OldMetalLot[];
  },

  getPendingRefineryLots(first: DrizzleTransaction | string, second?: string): any {
    if (typeof first === 'string') {
      return db
        .select()
        .from(oldMetalLots)
        .where(
          and(
            eq(oldMetalLots.firmId, first),
            inArray(oldMetalLots.status, ['RECEIVED', 'PENDING', 'SENT_TO_REFINERY'])
          )
        )
        .orderBy(desc(oldMetalLots.receivedDate), desc(oldMetalLots.createdAt));
    }

    const tx = first as DrizzleTransaction;
    return tx
      .select()
      .from(oldMetalLots)
      .where(
        and(
          eq(oldMetalLots.firmId, second!),
          inArray(oldMetalLots.status, ['RECEIVED', 'PENDING', 'SENT_TO_REFINERY'])
        )
      )
      .orderBy(desc(oldMetalLots.receivedDate), desc(oldMetalLots.createdAt))
      .all() as OldMetalLot[];
  },

  findEligible(
    first: DrizzleTransaction | string,
    second?: string | Metal,
    third?: Metal
  ): any {
    if (typeof first === 'string') {
      const firmId = first;
      const metal = second as Metal | undefined;
      const conditions = [
        eq(oldMetalLots.firmId, firmId),
        eq(oldMetalLots.status, 'RECEIVED'),
        or(isNull(oldMetalLots.metalSource), ne(oldMetalLots.metalSource, 'MELT_OUTPUT')),
      ];
      if (metal) conditions.push(eq(oldMetalLots.metal, metal));

      return db
        .select()
        .from(oldMetalLots)
        .where(and(...conditions))
        .orderBy(desc(oldMetalLots.receivedDate), desc(oldMetalLots.createdAt));
    }

    const tx = first as DrizzleTransaction;
    const firmId = second as string;
    const metal = third;
    const conditions = [
      eq(oldMetalLots.firmId, firmId),
      eq(oldMetalLots.status, 'RECEIVED'),
      or(isNull(oldMetalLots.metalSource), ne(oldMetalLots.metalSource, 'MELT_OUTPUT')),
    ];
    if (metal) conditions.push(eq(oldMetalLots.metal, metal));

    return tx
      .select()
      .from(oldMetalLots)
      .where(and(...conditions))
      .orderBy(desc(oldMetalLots.receivedDate), desc(oldMetalLots.createdAt))
      .all() as OldMetalLot[];
  },
};

export const oldGoldLotRepository = oldMetalLotRepository;
