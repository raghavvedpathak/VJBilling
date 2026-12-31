// repositories/phase3/invoiceNumberRepository.ts — Phase 3 Invoice Number Sequence Repository (v5.80)
// STEP 4: Sole Phase 3 document sequence store (8 docTypes: SALE|PURCHASE|REC|CN|DN|EST|BKG|RFV).
// All tx-scoped operations are strictly SYNCHRONOUS (FIX-P3-SYNCTX-1).
// Plain-word default prefixes & docType-aware uniqueness (FIX-NUMBERING-PREFIX-1 / FEAT-RATEBOOK-1).

import { eq, and, desc, isNotNull } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import db, { db as dbNamed } from '@/db/client';
import {
  invoiceNumberConfig,
  saleInvoices,
  purchaseInvoices,
  payments,
  creditNotes,
  debitNotes,
  estimateInvoices,
  metalBookings,
} from '@/db/schema/phase3_money_truth';
import { ERR } from '@/constants/errorCodes';
import { DocType, InvoiceNumberConfig } from '@/types/phase3/phase3.types';
import { now } from '@/utils/now';

export const DEFAULT_DOC_PREFIX: Readonly<Record<DocType, string>> = {
  SALE: 'SALE',
  PURCHASE: 'PUR',
  REC: 'REC',
  CN: 'CN',
  DN: 'DN',
  EST: 'EST',
  BKG: 'BKG',
  RFV: 'RFV',
};

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

export const invoiceNumberRepository = {
  /**
   * FIX-NUMBERING-PREFIX-1 (v5.55) + FIX-V520-10:
   * Returns the prefix of the firm's most recent invoice_number_config row for this docType,
   * else the built-in plain-word default (SALE, PUR, REC, CN, DN, EST, BKG, RFV).
   */
  getDefaultPrefix(tx: any, firmId: string, docType: DocType): string {
    const conn = getDb(tx);
    const recent = conn
      .select({ prefix: invoiceNumberConfig.prefix })
      .from(invoiceNumberConfig)
      .where(
        and(
          eq(invoiceNumberConfig.firmId, firmId),
          eq(invoiceNumberConfig.docType, docType)
        )
      )
      .orderBy(desc(invoiceNumberConfig.updatedAt))
      .limit(1)
      .get();

    return recent?.prefix || DEFAULT_DOC_PREFIX[docType];
  },

  /**
   * FIX-V520-10 (v5.20): Synchronous row lock inside active write safeTransaction().
   * Auto-bootstraps missing (firmId, fyId, docType) config row with lastSequence = 0.
   */
  lockForUpdate(
    tx: any,
    firmId: string,
    fyId: string,
    docType: DocType
  ): InvoiceNumberConfig {
    if (!tx) {
      throw new Error('TRANSACTION_REQUIRED: lockForUpdate must run inside safeTransaction()');
    }
    const conn = getDb(tx);

    const existing = conn
      .select()
      .from(invoiceNumberConfig)
      .where(
        and(
          eq(invoiceNumberConfig.firmId, firmId),
          eq(invoiceNumberConfig.fyId, fyId),
          eq(invoiceNumberConfig.docType, docType)
        )
      )
      .get();

    if (existing) {
      return existing as InvoiceNumberConfig;
    }

    const timestamp = now();
    const newConfig: InvoiceNumberConfig = {
      id: Crypto.randomUUID(),
      firmId,
      fyId,
      docType,
      prefix: this.getDefaultPrefix(tx, firmId, docType),
      lastSequence: 0,
      allowManualOverride: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    conn.insert(invoiceNumberConfig).values(newConfig).run();
    return newConfig;
  },

  /**
   * Atomically increments lastSequence and updates updatedAt (v5.4 GAP 7).
   */
  incrementSequence(tx: any, configId: string, nextSeq: number): void {
    const conn = getDb(tx);
    conn
      .update(invoiceNumberConfig)
      .set({
        lastSequence: nextSeq,
        updatedAt: now(),
      })
      .where(eq(invoiceNumberConfig.id, configId))
      .run();
  },

  /**
   * FIX-NUMBERING-PREFIX-1 (v5.55) + FEAT-RATEBOOK-1 (v5.70):
   * DocType-aware duplicate number check across all 8 Phase 3 document tables.
   */
  numberExists(tx: any, firmId: string, docType: DocType, number: string): boolean {
    if (!firmId || !number) return false;
    const conn = getDb(tx);

    switch (docType) {
      case 'SALE':
        return Boolean(
          conn
            .select({ id: saleInvoices.id })
            .from(saleInvoices)
            .where(
              and(eq(saleInvoices.firmId, firmId), eq(saleInvoices.invoiceNumber, number))
            )
            .get()
        );
      case 'PURCHASE':
        return Boolean(
          conn
            .select({ id: purchaseInvoices.id })
            .from(purchaseInvoices)
            .where(
              and(
                eq(purchaseInvoices.firmId, firmId),
                eq(purchaseInvoices.invoiceNumber, number)
              )
            )
            .get()
        );
      case 'REC':
        return Boolean(
          conn
            .select({ id: payments.id })
            .from(payments)
            .where(and(eq(payments.firmId, firmId), eq(payments.receiptNumber, number)))
            .get()
        );
      case 'CN':
        return Boolean(
          conn
            .select({ id: creditNotes.id })
            .from(creditNotes)
            .where(and(eq(creditNotes.firmId, firmId), eq(creditNotes.cnNumber, number)))
            .get()
        );
      case 'DN':
        return Boolean(
          conn
            .select({ id: debitNotes.id })
            .from(debitNotes)
            .where(and(eq(debitNotes.firmId, firmId), eq(debitNotes.dnNumber, number)))
            .get()
        );
      case 'EST':
        return Boolean(
          conn
            .select({ id: estimateInvoices.id })
            .from(estimateInvoices)
            .where(
              and(
                eq(estimateInvoices.firmId, firmId),
                eq(estimateInvoices.estimateNumber, number)
              )
            )
            .get()
        );
      case 'BKG':
        return Boolean(
          conn
            .select({ id: metalBookings.id })
            .from(metalBookings)
            .where(
              and(eq(metalBookings.firmId, firmId), eq(metalBookings.bookingNumber, number))
            )
            .get()
        );
      case 'RFV':
        return Boolean(
          conn
            .select({ id: payments.id })
            .from(payments)
            .where(
              and(eq(payments.firmId, firmId), eq(payments.refundVoucherNumber, number))
            )
            .get()
        );
    }
  },

  /**
   * FIX-NUMBERING-PREFIX-1 (v5.55):
   * Returns true if any numbered document of docType already exists for this firm (locks prefix edits).
   */
  hasAnyDocumentForDocType(tx: any, firmId: string, docType: DocType): boolean {
    const conn = getDb(tx);

    switch (docType) {
      case 'SALE':
        return Boolean(
          conn
            .select({ id: saleInvoices.id })
            .from(saleInvoices)
            .where(
              and(eq(saleInvoices.firmId, firmId), isNotNull(saleInvoices.invoiceNumber))
            )
            .get()
        );
      case 'PURCHASE':
        return Boolean(
          conn
            .select({ id: purchaseInvoices.id })
            .from(purchaseInvoices)
            .where(
              and(
                eq(purchaseInvoices.firmId, firmId),
                isNotNull(purchaseInvoices.invoiceNumber)
              )
            )
            .get()
        );
      case 'REC':
        return Boolean(
          conn
            .select({ id: payments.id })
            .from(payments)
            .where(and(eq(payments.firmId, firmId), isNotNull(payments.receiptNumber)))
            .get()
        );
      case 'CN':
        return Boolean(
          conn
            .select({ id: creditNotes.id })
            .from(creditNotes)
            .where(eq(creditNotes.firmId, firmId))
            .get()
        );
      case 'DN':
        return Boolean(
          conn
            .select({ id: debitNotes.id })
            .from(debitNotes)
            .where(eq(debitNotes.firmId, firmId))
            .get()
        );
      case 'EST':
        return Boolean(
          conn
            .select({ id: estimateInvoices.id })
            .from(estimateInvoices)
            .where(
              and(
                eq(estimateInvoices.firmId, firmId),
                isNotNull(estimateInvoices.estimateNumber)
              )
            )
            .get()
        );
      case 'BKG':
        return Boolean(
          conn
            .select({ id: metalBookings.id })
            .from(metalBookings)
            .where(eq(metalBookings.firmId, firmId))
            .get()
        );
      case 'RFV':
        return Boolean(
          conn
            .select({ id: payments.id })
            .from(payments)
            .where(
              and(eq(payments.firmId, firmId), isNotNull(payments.refundVoucherNumber))
            )
            .get()
        );
    }
  },

  /**
   * Upserts the document prefix for (firmId, fyId, docType), bootstrapping with lastSequence = 0 if absent.
   */
  upsertPrefix(
    tx: any,
    firmId: string,
    fyId: string,
    docType: DocType,
    newPrefix: string
  ): { config: InvoiceNumberConfig; oldPrefix: string } {
    const conn = getDb(tx);
    const existing = this.getByFirmAndDocType(tx, firmId, fyId, docType);
    const oldPrefix = existing?.prefix ?? this.getDefaultPrefix(tx, firmId, docType);
    const timestamp = now();

    if (existing) {
      conn
        .update(invoiceNumberConfig)
        .set({ prefix: newPrefix, updatedAt: timestamp })
        .where(eq(invoiceNumberConfig.id, existing.id))
        .run();
      return {
        config: { ...existing, prefix: newPrefix, updatedAt: timestamp },
        oldPrefix,
      };
    }

    const created: InvoiceNumberConfig = {
      id: Crypto.randomUUID(),
      firmId,
      fyId,
      docType,
      prefix: newPrefix,
      lastSequence: 0,
      allowManualOverride: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    conn.insert(invoiceNumberConfig).values(created).run();
    return { config: created, oldPrefix };
  },

  /**
   * Updates prefix on an existing config row (guards against locked sequence).
   */
  updatePrefix(tx: any, configId: string, newPrefix: string): void {
    const conn = getDb(tx);
    const existing = conn
      .select()
      .from(invoiceNumberConfig)
      .where(eq(invoiceNumberConfig.id, configId))
      .get() as InvoiceNumberConfig | undefined;

    if (!existing) {
      throw new Error(ERR.INVOICE_PREFIX_INVALID);
    }
    if (
      existing.lastSequence > 0 ||
      this.hasAnyDocumentForDocType(tx, existing.firmId, existing.docType)
    ) {
      throw new Error(ERR.INVOICE_PREFIX_LOCKED);
    }

    conn
      .update(invoiceNumberConfig)
      .set({ prefix: newPrefix.trim(), updatedAt: now() })
      .where(eq(invoiceNumberConfig.id, configId))
      .run();
  },

  /**
   * Fetches config by (firmId, fyId, docType).
   * Supports (firmId, fyId, docType) and (tx, firmId, fyId, docType).
   */
  getByFirmAndDocType(
    txOrFirmId: any,
    firmIdOrFyId: string,
    fyIdOrDocType: string,
    docTypeArg?: DocType
  ): InvoiceNumberConfig | null {
    const isStringFirst = typeof txOrFirmId === 'string';
    const tx = isStringFirst ? undefined : txOrFirmId;
    const firmId = isStringFirst ? txOrFirmId : firmIdOrFyId;
    const fyId = isStringFirst ? firmIdOrFyId : fyIdOrDocType;
    const docType = (isStringFirst ? fyIdOrDocType : docTypeArg) as DocType;

    const conn = getDb(tx);
    const row = conn
      .select()
      .from(invoiceNumberConfig)
      .where(
        and(
          eq(invoiceNumberConfig.firmId, firmId),
          eq(invoiceNumberConfig.fyId, fyId),
          eq(invoiceNumberConfig.docType, docType)
        )
      )
      .get();

    return (row as InvoiceNumberConfig) || null;
  },

  /**
   * Retrieves all sequence configs for a firm and FY.
   */
  getConfigsByFirmAndFy(tx: any, firmId: string, fyId: string): InvoiceNumberConfig[] {
    const conn = getDb(tx);
    return conn
      .select()
      .from(invoiceNumberConfig)
      .where(
        and(
          eq(invoiceNumberConfig.firmId, firmId),
          eq(invoiceNumberConfig.fyId, fyId)
        )
      )
      .all() as InvoiceNumberConfig[];
  },
};
