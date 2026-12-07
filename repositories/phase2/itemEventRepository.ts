// repositories/phase2/itemEventRepository.ts — Phase 2 v2.59 Canonical Repository
// Aligned with STEP 14, P2-3 countByKarigarId (v2.37), FIX-COUNT-SYNC-1 (v2.41),
// FIX-ITEMEVENT-LATEST-1 getLatestByItemIdAndNewValue (v2.48).

import { eq, and, or, sql, desc } from 'drizzle-orm';
import { db } from '@/db/client';
import { itemEvents } from '@/db/schema';
import type {
  DrizzleTransaction,
  ItemEvent,
  ItemEventType,
  NewItemEvent,
} from '@/types/phase2/phase2.types';
import * as Crypto from 'expo-crypto';

export interface ItemEventRepository {
  insert(tx: DrizzleTransaction, data: Omit<NewItemEvent, 'id'> & { id?: string }): ItemEvent;

  deleteByItemId(tx: DrizzleTransaction, itemId: string): void;
  deleteByItemId(tx: DrizzleTransaction, firmId: string, itemId: string): void;

  findByItemId(itemId: string): Promise<ItemEvent[]>;
  findByItemId(firmId: string, itemId: string): Promise<ItemEvent[]>;
  findByItemId(tx: DrizzleTransaction, itemId: string): ItemEvent[];
  findByItemId(tx: DrizzleTransaction, firmId: string, itemId: string): ItemEvent[];

  // Synchronous inside tx (FIX-COUNT-SYNC-1 v2.41)
  countByItemIdAndEventType(tx: DrizzleTransaction, itemId: string, eventType: ItemEventType): number;
  countByItemIdAndEventType(
    tx: DrizzleTransaction,
    firmId: string,
    itemId: string,
    eventType: ItemEventType
  ): number;

  // Seam P2-3 (FIX-P3SEAM-COUNTS-1, v2.37): consumed by Phase 3 deleteKarigar()
  countByKarigarId(firmId: string, karigarId: string): Promise<number>;

  // FIX-ITEMEVENT-LATEST-1 (v2.48): synchronous read-only helper for RETURNED origin check
  getLatestByItemIdAndNewValue(
    tx: DrizzleTransaction,
    itemId: string,
    eventType: ItemEventType,
    newValue: string,
    firmId?: string
  ): ItemEvent | null;
}

export const itemEventRepository: ItemEventRepository = {
  insert(tx: DrizzleTransaction, data: Omit<NewItemEvent, 'id'> & { id?: string }): ItemEvent {
    const id = data.id ?? Crypto.randomUUID();
    const row = {
      ...data,
      id,
      karigarId: data.karigarId ?? null,
      reason: data.reason ?? null,
      oldValue: data.oldValue ?? null,
      newValue: data.newValue ?? null,
    };
    tx.insert(itemEvents).values(row).run();
    return row as ItemEvent;
  },

  deleteByItemId(tx: DrizzleTransaction, second: string, third?: string): void {
    if (third === undefined) {
      tx.delete(itemEvents).where(eq(itemEvents.itemId, second)).run();
    } else {
      tx.delete(itemEvents)
        .where(
          or(
            and(eq(itemEvents.itemId, third), eq(itemEvents.firmId, second)),
            and(eq(itemEvents.itemId, second), eq(itemEvents.firmId, third))
          )
        )
        .run();
    }
  },

  findByItemId(first: DrizzleTransaction | string, second?: string, third?: string): any {
    if (typeof first === 'string') {
      if (second !== undefined) {
        return db
          .select()
          .from(itemEvents)
          .where(
            or(
              and(eq(itemEvents.itemId, second), eq(itemEvents.firmId, first)),
              and(eq(itemEvents.itemId, first), eq(itemEvents.firmId, second))
            )
          )
          .orderBy(desc(itemEvents.timestamp));
      }
      return db
        .select()
        .from(itemEvents)
        .where(eq(itemEvents.itemId, first))
        .orderBy(desc(itemEvents.timestamp));
    }

    const tx = first as DrizzleTransaction;
    if (third !== undefined) {
      return tx
        .select()
        .from(itemEvents)
        .where(
          or(
            and(eq(itemEvents.itemId, third), eq(itemEvents.firmId, second!)),
            and(eq(itemEvents.itemId, second!), eq(itemEvents.firmId, third))
          )
        )
        .orderBy(desc(itemEvents.timestamp))
        .all() as ItemEvent[];
    }

    return tx
      .select()
      .from(itemEvents)
      .where(eq(itemEvents.itemId, second!))
      .orderBy(desc(itemEvents.timestamp))
      .all() as ItemEvent[];
  },

  countByItemIdAndEventType(
    tx: DrizzleTransaction,
    second: string,
    third: string | ItemEventType,
    fourth?: ItemEventType
  ): number {
    const firmIdFilter = fourth !== undefined ? second : undefined;
    const itemId = fourth !== undefined ? (third as string) : second;
    const eventType = fourth !== undefined ? fourth : (third as ItemEventType);

    const conditions = [eq(itemEvents.itemId, itemId), eq(itemEvents.eventType, eventType)];
    if (firmIdFilter) {
      conditions.push(eq(itemEvents.firmId, firmIdFilter));
    }

    const result = tx
      .select({ count: sql<number>`COUNT(*)` })
      .from(itemEvents)
      .where(and(...conditions))
      .get();

    return Number(result?.count) || 0;
  },

  // Seam P2-3 (FIX-P3SEAM-COUNTS-1, v2.37) — served by idx_item_events_karigar
  async countByKarigarId(firmId: string, karigarId: string): Promise<number> {
    const result = await db
      .select({ count: sql<number>`COUNT(*)` })
      .from(itemEvents)
      .where(and(eq(itemEvents.firmId, firmId), eq(itemEvents.karigarId, karigarId)));
    return Number(result[0]?.count) || 0;
  },

  // FIX-ITEMEVENT-LATEST-1 (v2.48) — served by idx_item_events_item
  // Retention invariant: RETURNED is terminal, so deleteItem() never purges a RETURNED item's events.
  getLatestByItemIdAndNewValue(
    tx: DrizzleTransaction,
    itemId: string,
    eventType: ItemEventType,
    newValue: string,
    firmId?: string
  ): ItemEvent | null {
    const conditions = [
      eq(itemEvents.itemId, itemId),
      eq(itemEvents.eventType, eventType),
      eq(itemEvents.newValue, newValue),
    ];
    if (firmId !== undefined) {
      conditions.push(eq(itemEvents.firmId, firmId));
    }

    const row = tx
      .select()
      .from(itemEvents)
      .where(and(...conditions))
      .orderBy(desc(itemEvents.timestamp))
      .limit(1)
      .get();

    return (row as ItemEvent) ?? null;
  },
};
