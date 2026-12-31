// repositories/phase3/creditNoteRepository.ts — Phase 3 Credit Note Data Access Layer (v5.80)
// STEP 13: Strictly SYNCHRONOUS & APPEND-ONLY (FIX-P3-SYNCTX-1).
// Supports cumulative partial CN derivation (FIX-PARTIALCN-STATUS-1) and note GST columns (FIX-P3-NOTEGST-1).

import { eq, and, asc, desc } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import db, { db as dbNamed } from '@/db/client';
import { creditNotes } from '@/db/schema/phase3_money_truth';
import { CreditNote, NewCreditNote } from '@/types/phase3/phase3.types';
import { now } from '@/utils/now';

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

export const creditNoteRepository = {
  /**
   * Inserts a new credit note row inside safeTransaction() (APPEND-ONLY).
   */
  insert(tx: any, data: NewCreditNote): CreditNote {
    const conn = getDb(tx);
    const record: CreditNote = {
      id: data.id ?? Crypto.randomUUID(),
      firmId: data.firmId,
      fyId: data.fyId,
      originalInvoiceId: data.originalInvoiceId,
      cnNumber: data.cnNumber,
      cnDate: data.cnDate,
      reason: data.reason,
      returnedItemIds: data.returnedItemIds,
      creditAmountPaise: Math.round(data.creditAmountPaise),
      taxableValuePaise: Math.round(data.taxableValuePaise ?? 0),
      cgstPaise: Math.round(data.cgstPaise ?? 0),
      sgstPaise: Math.round(data.sgstPaise ?? 0),
      isPartial: data.isPartial ?? 0,
      remainingOldMetalCreditPaise: Math.round(data.remainingOldMetalCreditPaise ?? 0),
      status: data.status ?? 'POSTED',
      createdAt: data.createdAt ?? now(),
    };

    conn.insert(creditNotes).values(record).run();
    return record;
  },

  /**
   * Firm-scoped lookup by (firmId, id).
   */
  findById(tx: any, firmId: string, id: string): CreditNote | null {
    if (!firmId || !id) return null;
    const conn = getDb(tx);
    const row = conn
      .select()
      .from(creditNotes)
      .where(and(eq(creditNotes.firmId, firmId), eq(creditNotes.id, id)))
      .get();
    return (row as CreditNote) || null;
  },

  /**
   * Finds a credit note by UUID (optionally firm-scoped).
   */
  getById(id: string, firmIdOrTx?: string | any, customTx?: any): CreditNote | null {
    if (!id) return null;
    if (typeof firmIdOrTx === 'string') {
      return this.findById(customTx, firmIdOrTx, id);
    }
    const conn = getDb(firmIdOrTx);
    const row = conn.select().from(creditNotes).where(eq(creditNotes.id, id)).get();
    return (row as CreditNote) || null;
  },

  /**
   * Finds all credit notes linked to an original sale invoice (ordered chronologically).
   */
  findByOriginalInvoiceId(
    firmId: string,
    originalInvoiceId: string,
    customTx?: any
  ): CreditNote[] {
    if (!firmId || !originalInvoiceId) return [];
    const conn = getDb(customTx);
    return conn
      .select()
      .from(creditNotes)
      .where(
        and(
          eq(creditNotes.firmId, firmId),
          eq(creditNotes.originalInvoiceId, originalInvoiceId)
        )
      )
      .orderBy(asc(creditNotes.createdAt))
      .all() as CreditNote[];
  },

  /**
   * STEP 6 / STEP 13 (FIX-PARTIALCN-STATUS-1 v5.54):
   * Derives the set of sale_invoice_items.id values already returned across all existing
   * credit notes for an invoice (no mutable column added to sale_invoice_items).
   */
  getCreditedLineIds(tx: any, firmId: string, originalInvoiceId: string): Set<string> {
    const existing = this.findByOriginalInvoiceId(firmId, originalInvoiceId, tx);
    const credited = new Set<string>();
    for (const cn of existing) {
      try {
        const parsed = JSON.parse(cn.returnedItemIds);
        if (Array.isArray(parsed)) {
          for (const id of parsed) {
            if (typeof id === 'string') credited.add(id);
          }
        }
      } catch {
        // Ignore malformed legacy array
      }
    }
    return credited;
  },

  /**
   * Finds a credit note by its formatted CN number within a firm.
   */
  findByCnNumber(firmId: string, cnNumber: string, customTx?: any): CreditNote | null {
    if (!firmId || !cnNumber) return null;
    const conn = getDb(customTx);
    const row = conn
      .select()
      .from(creditNotes)
      .where(and(eq(creditNotes.firmId, firmId), eq(creditNotes.cnNumber, cnNumber)))
      .get();
    return (row as CreditNote) || null;
  },

  /**
   * Lists all credit notes for a firm ordered newest first.
   */
  listByFirm(firmId: string, customTx?: any): CreditNote[] {
    if (!firmId) return [];
    const conn = getDb(customTx);
    return conn
      .select()
      .from(creditNotes)
      .where(eq(creditNotes.firmId, firmId))
      .orderBy(desc(creditNotes.createdAt))
      .all() as CreditNote[];
  },
};
