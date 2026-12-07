// repositories/phase2/looseStockEventRepository.ts — Phase 2 v2.59 Canonical Repository
// STEP 6.9 (FEAT-LOOSE-STOCK-1 v2.23) + FIX-LOOSE-RESTORE-1 (v2.37: creditNoteId)
// APPEND-ONLY audit trail for pooled loose stock lots.

import { eq, and, desc, or } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import { db } from '@/db/client';
import { looseStockEvents } from '@/db/schema';
import type {
  DrizzleTransaction,
  LooseStockEvent,
  NewLooseStockEvent,
} from '@/types/phase2/phase2.types';
import { now } from '@/utils/now';

export interface LooseStockEventRepository {
  insert(
    tx: DrizzleTransaction,
    data: Omit<NewLooseStockEvent, 'id'> & { id?: string }
  ): LooseStockEvent;

  findByLotId(lotId: string): Promise<LooseStockEvent[]>;
  findByLotId(lotId: string, firmId: string): Promise<LooseStockEvent[]>;
  findByLotId(tx: DrizzleTransaction, lotId: string): LooseStockEvent[];
  findByLotId(tx: DrizzleTransaction, lotIdOrFirmId: string, firmIdOrLotId: string): LooseStockEvent[];
}

export const looseStockEventRepository: LooseStockEventRepository = {
  insert(
    tx: DrizzleTransaction,
    data: Omit<NewLooseStockEvent, 'id'> & { id?: string }
  ): LooseStockEvent {
    const id = data.id ?? Crypto.randomUUID();
    const row = {
      ...data,
      id,
      purchaseRatePaise: data.purchaseRatePaise ?? null,
      wastagePercent: data.wastagePercent ?? null,
      saleInvoiceId: data.saleInvoiceId ?? null,
      creditNoteId: data.creditNoteId ?? null,
      timestamp: data.timestamp ?? now(),
    };
    tx.insert(looseStockEvents).values(row).run();
    return row as LooseStockEvent;
  },

  findByLotId(first: DrizzleTransaction | string, second?: string, third?: string): any {
    if (typeof first === 'string') {
      if (second !== undefined) {
        return db
          .select()
          .from(looseStockEvents)
          .where(
            or(
              and(eq(looseStockEvents.lotId, first), eq(looseStockEvents.firmId, second)),
              and(eq(looseStockEvents.lotId, second), eq(looseStockEvents.firmId, first))
            )
          )
          .orderBy(desc(looseStockEvents.timestamp));
      }

      return db
        .select()
        .from(looseStockEvents)
        .where(eq(looseStockEvents.lotId, first))
        .orderBy(desc(looseStockEvents.timestamp));
    }

    const tx = first as DrizzleTransaction;
    if (third !== undefined) {
      return tx
        .select()
        .from(looseStockEvents)
        .where(
          or(
            and(eq(looseStockEvents.lotId, second!), eq(looseStockEvents.firmId, third)),
            and(eq(looseStockEvents.lotId, third), eq(looseStockEvents.firmId, second!))
          )
        )
        .orderBy(desc(looseStockEvents.timestamp))
        .all() as LooseStockEvent[];
    }

    return tx
      .select()
      .from(looseStockEvents)
      .where(eq(looseStockEvents.lotId, second!))
      .orderBy(desc(looseStockEvents.timestamp))
      .all() as LooseStockEvent[];
  },
};
