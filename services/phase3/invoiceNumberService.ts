// services/phase3/invoiceNumberService.ts — Phase 3 Invoice Number Generation Service (v5.80)
// STEP 4: Format [PREFIX]/[FY]/[SEQUENCE], GST Rule 46 max 16 chars, 8 docTypes
// (SALE | PURCHASE | REC | CN | DN | EST | BKG | RFV), strictly SYNCHRONOUS inside tx
// (FIX-P3-SYNCTX-1), plain-word prefixes & setDocPrefix() (FIX-NUMBERING-PREFIX-1).

import { eq } from 'drizzle-orm';
import { safeTransaction } from '@/db/safeTransaction';
import { ERR } from '@/constants/errorCodes';
import { invoiceNumberRepository } from '@/repositories/phase3/invoiceNumberRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { fyService } from '@/services/phase1/fyService';
import { financialYears } from '@/db/schema/phase1_core';
import db, { db as dbNamed } from '@/db/client';
import { getDeviceId } from '@/utils/deviceId';
import { now } from '@/utils/now';
import { DocType, InvoiceNumberConfig } from '@/types/phase3/phase3.types';

const PREFIX_REGEX = /^[A-Z0-9]{1,4}$/;
const MAX_GST_DOC_NUMBER_LENGTH = 16;

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

/**
 * SYNCHRONOUSLY derives financial year short code (e.g. '24-25') from the financial_years row
 * matching fyId (never from device clock).
 */
export function fyShortCode(fyId: string, tx?: any): string {
  if (!fyId) return '00-00';
  const trimmed = fyId.trim();

  if (/^\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }

  const conn = getDb(tx);
  let fyRow: any = null;

  try {
    fyRow = conn
      .select()
      .from(financialYears)
      .where(eq(financialYears.id, trimmed))
      .get();
  } catch {
    fyRow = null;
  }

  if (fyRow) {
    if (fyRow.startDate && fyRow.endDate) {
      const startShort = String(fyRow.startDate).slice(2, 4);
      const endShort = String(fyRow.endDate).slice(2, 4);
      if (/^\d{2}$/.test(startShort) && /^\d{2}$/.test(endShort)) {
        return `${startShort}-${endShort}`;
      }
    }

    if (fyRow.label) {
      const match4 = String(fyRow.label).match(/20(\d{2})[-/](\d{2})/);
      if (match4) return `${match4[1]}-${match4[2]}`;
      const match2 = String(fyRow.label).match(/(\d{2})[-/](\d{2})/);
      if (match2) return `${match2[1]}-${match2[2]}`;
    }
  }

  const fourYearMatch = trimmed.match(/20(\d{2})[-_]?20?(\d{2})/);
  if (fourYearMatch) return `${fourYearMatch[1]}-${fourYearMatch[2]}`;

  const idMatch = trimmed.match(/(\d{2})[-_]?(\d{2})/);
  if (idMatch) return `${idMatch[1]}-${idMatch[2]}`;

  return '00-00';
}

/**
 * STEP 4 — CALL-SITE GUARD (v4.8) + FIX-NUMBERING-PREFIX-1 (v5.55) + FIX-P3-SYNCTX-1 (v5.58):
 * MUST be called synchronously inside an active safeTransaction() with non-optional tx.
 * Allocates [PREFIX]/[FY]/[SEQUENCE] across all 8 Phase 3 document types, enforces
 * GST Rule 46 max 16 characters, and performs docType-aware duplicate protection.
 */
export function generateInvoiceNumber(
  tx: any,
  firmId: string,
  fyId: string,
  docType: DocType
): string {
  if (!tx || typeof tx !== 'object') {
    throw new Error('TRANSACTION_REQUIRED: generateInvoiceNumber must run inside safeTransaction()');
  }
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  if (!fyId) throw new Error(ERR.FY_OWNERSHIP_MISMATCH);
  if (!docType) throw new Error(ERR.INVOICE_PREFIX_INVALID);

  const config = invoiceNumberRepository.lockForUpdate(tx, firmId, fyId, docType);
  const nextSeq = config.lastSequence + 1;
  const number = `${config.prefix}/${fyShortCode(fyId, tx)}/${String(nextSeq).padStart(4, '0')}`;

  // GST Rule 46: maximum 16 characters
  if (number.length > MAX_GST_DOC_NUMBER_LENGTH) {
    throw new Error(ERR.INVOICE_PREFIX_INVALID);
  }

  // DocType-aware duplicate protection (FIX-NUMBERING-PREFIX-1)
  if (invoiceNumberRepository.numberExists(tx, firmId, docType, number)) {
    throw new Error(ERR.DUPLICATE_INVOICE_NUMBER);
  }

  invoiceNumberRepository.incrementSequence(tx, config.id, nextSeq);
  return number;
}

/**
 * Parses [PREFIX]/[FY]/[SEQUENCE] into components. Returns null if malformed.
 */
export function parseInvoiceNumber(invoiceNumber: string): {
  prefix: string;
  fyShortCode: string;
  fyCode: string;
  sequence: number;
  fullNumber: string;
} | null {
  const parts = String(invoiceNumber || '').split('/');
  if (parts.length !== 3) return null;

  const prefix = parts[0].trim();
  const shortCode = parts[1].trim();
  const sequence = parseInt(parts[2].trim(), 10);

  if (!prefix || !shortCode || Number.isNaN(sequence)) return null;

  return {
    prefix,
    fyShortCode: shortCode,
    fyCode: shortCode,
    sequence,
    fullNumber: invoiceNumber,
  };
}

export const invoiceNumberService = {
  generateInvoiceNumber,
  fyShortCode,
  parseInvoiceNumber,

  /**
   * FIX-NUMBERING-PREFIX-1 (v5.55):
   * Edits a document prefix (1–4 uppercase A-Z / 0-9 chars) for a firm before any document
   * of that docType has been created. Dual-guarded, synchronous safeTransaction, logs DOC_PREFIX_CHANGED.
   */
  async setDocPrefix(
    firmId: string,
    docType: DocType,
    prefix: string,
    fyId?: string
  ): Promise<InvoiceNumberConfig> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);

    const normalized = prefix.trim().toUpperCase();
    if (!PREFIX_REGEX.test(normalized)) {
      throw new Error(ERR.INVOICE_PREFIX_INVALID);
    }

    const resolvedFyId =
      fyId ?? (await fyService.resolveTransactionFyId(firmId, now().slice(0, 10)));
    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      if (invoiceNumberRepository.hasAnyDocumentForDocType(tx, firmId, docType)) {
        throw new Error(ERR.INVOICE_PREFIX_LOCKED);
      }

      const { config, oldPrefix } = invoiceNumberRepository.upsertPrefix(
        tx,
        firmId,
        resolvedFyId,
        docType,
        normalized
      );

      auditRepository.log(tx, {
        eventType: 'DOC_PREFIX_CHANGED',
        firmId,
        entityId: config.id,
        deviceId,
        payload: {
          docType,
          oldPrefix,
          newPrefix: normalized,
        },
      });

      return config;
    });
  },

  /**
   * READ-ONLY: Retrieves all sequence configs for a firm and FY.
   */
  getConfigs(firmId: string, fyId: string, tx?: any): InvoiceNumberConfig[] {
    return invoiceNumberRepository.getConfigsByFirmAndFy(tx, firmId, fyId);
  },
};
