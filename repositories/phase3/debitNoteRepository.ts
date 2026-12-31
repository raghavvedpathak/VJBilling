// repositories/phase3/debitNoteRepository.ts — Phase 3 Debit Note Data Access Layer (v5.80)
// STEP 14: Strictly SYNCHRONOUS & APPEND-ONLY (FIX-P3-SYNCTX-1).
// FIX-DN-COLUMNS-1 (v5.52): No customerId column on debit_notes (customer reached via originalInvoiceId).
// FIX-P3-NOTEGST-1 (v5.73): Stores taxableValuePaise, cgstPaise, sgstPaise alongside additionalAmountPaise.

import { eq, and, desc } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import db, { db as dbNamed } from '@/db/client';
import { debitNotes, saleInvoices } from '@/db/schema/phase3_money_truth';
import { DebitNote, NewDebitNote } from '@/types/phase3/phase3.types';
import { now } from '@/utils/now';

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

export const debitNoteRepository = {
  /**
   * Inserts a new POSTED debit note row inside safeTransaction() (APPEND-ONLY).
   */
  insert(tx: any, data: NewDebitNote): DebitNote {
    const conn = getDb(tx);
    const record: DebitNote = {
      id: data.id ?? Crypto.randomUUID(),
      firmId: data.firmId,
      fyId: data.fyId,
      originalInvoiceId: data.originalInvoiceId,
      dnNumber: data.dnNumber,
      entryDate: data.entryDate,
      reason: data.reason,
      additionalAmountPaise: Math.round(data.additionalAmountPaise),
      taxableValuePaise: Math.round(data.taxableValuePaise ?? 0),
      cgstPaise: Math.round(data.cgstPaise ?? 0),
      sgstPaise: Math.round(data.sgstPaise ?? 0),
      status: data.status ?? 'POSTED',
      createdAt: data.createdAt ?? now(),
    };

    conn.insert(debitNotes).values(record).run();
    return record;
  },

  /**
   * Firm-scoped lookup by (firmId, id).
   */
  findById(tx: any, firmId: string, id: string): DebitNote | null {
    if (!firmId || !id) return null;
    const conn = getDb(tx);
    const row = conn
      .select()
      .from(debitNotes)
      .where(and(eq(debitNotes.firmId, firmId), eq(debitNotes.id, id)))
      .get();
    return (row as DebitNote) || null;
  },

  /**
   * Finds a debit note by UUID (optionally firm-scoped).
   */
  getById(id: string, firmIdOrTx?: string | any, customTx?: any): DebitNote | null {
    if (!id) return null;
    if (typeof firmIdOrTx === 'string') {
      return this.findById(customTx, firmIdOrTx, id);
    }
    const conn = getDb(firmIdOrTx);
    const row = conn.select().from(debitNotes).where(eq(debitNotes.id, id)).get();
    return (row as DebitNote) || null;
  },

  /**
   * Finds all debit notes linked to a specific original sale invoice.
   */
  findByOriginalInvoiceId(
    firmId: string,
    originalInvoiceId: string,
    customTx?: any
  ): DebitNote[] {
    if (!firmId || !originalInvoiceId) return [];
    const conn = getDb(customTx);
    return conn
      .select()
      .from(debitNotes)
      .where(
        and(
          eq(debitNotes.firmId, firmId),
          eq(debitNotes.originalInvoiceId, originalInvoiceId)
        )
      )
      .orderBy(desc(debitNotes.createdAt))
      .all() as DebitNote[];
  },

  /**
   * Finds a debit note by its formatted DN number within a firm.
   */
  findByDnNumber(firmId: string, dnNumber: string, customTx?: any): DebitNote | null {
    if (!firmId || !dnNumber) return null;
    const conn = getDb(customTx);
    const row = conn
      .select()
      .from(debitNotes)
      .where(and(eq(debitNotes.firmId, firmId), eq(debitNotes.dnNumber, dnNumber)))
      .get();
    return (row as DebitNote) || null;
  },

  /**
   * Lists all debit notes for a firm ordered by entry date descending.
   */
  listByFirm(firmId: string, customTx?: any): DebitNote[] {
    if (!firmId) return [];
    const conn = getDb(customTx);
    return conn
      .select()
      .from(debitNotes)
      .where(eq(debitNotes.firmId, firmId))
      .orderBy(desc(debitNotes.entryDate), desc(debitNotes.createdAt))
      .all() as DebitNote[];
  },

  /**
   * Lists all debit notes for a customer by joining through sale_invoices.original_invoice_id
   * (debit_notes intentionally has no customer_id column per FIX-DN-COLUMNS-1).
   */
  listByCustomer(firmId: string, customerId: string, customTx?: any): DebitNote[] {
    if (!firmId || !customerId) return [];
    const conn = getDb(customTx);
    const rows = conn
      .select({ debitNote: debitNotes })
      .from(debitNotes)
      .innerJoin(saleInvoices, eq(debitNotes.originalInvoiceId, saleInvoices.id))
      .where(
        and(eq(debitNotes.firmId, firmId), eq(saleInvoices.customerId, customerId))
      )
      .orderBy(desc(debitNotes.entryDate), desc(debitNotes.createdAt))
      .all();

    return rows.map((r: any) => r.debitNote as DebitNote);
  },
};
