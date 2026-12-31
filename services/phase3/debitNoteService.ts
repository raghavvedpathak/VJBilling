// services/phase3/debitNoteService.ts — Phase 3 Debit Note Service (v5.80)
// STEP 14: FIX-V522-11, FIX-DN-GUARD-1, FIX-DN-COLUMNS-1, FIX-P3-FIRMREAD-1,
// FIX-P3-NOTEGST-1 (pre-GST additionalTaxablePaise + original invoice tax group CGST/SGST).
// Single-operation POSTED-only. Synchronous safeTransaction + post-commit cache invalidation.

import * as Crypto from 'expo-crypto';
import { safeTransaction } from '@/db/safeTransaction';
import { debitNoteRepository } from '@/repositories/phase3/debitNoteRepository';
import { invoiceRepository } from '@/repositories/phase3/invoiceRepository';
import { ledgerRepository } from '@/repositories/phase3/ledgerRepository';
import { firmRepository } from '@/repositories/phase1/firmRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { fyService } from '@/services/phase1/fyService';
import { generateInvoiceNumber } from '@/services/phase3/invoiceNumberService';
import {
  accountingTruthService,
  computeGstOnTaxable,
} from '@/services/phase3/accountingTruthService';
import { sanitizeText } from '@/utils/sanitize';
import { getDeviceId } from '@/utils/deviceId';
import { now } from '@/utils/now';
import { ERR } from '@/constants/errorCodes';
import type {
  DebitNote,
  CreateDebitNoteInput,
  CreateDebitNoteResult,
} from '@/types/phase3/phase3.types';

/**
 * STEP 14 — createDebitNote():
 * Wrapper: Dual guard -> validate additionalTaxablePaise & reason -> resolveTransactionFyId ->
 * ONE synchronous safeTransaction() -> post-commit MMKV cache invalidation.
 */
export async function createDebitNote(
  input: CreateDebitNoteInput
): Promise<CreateDebitNoteResult> {
  // Step 1 (wrapper): Dual guard
  await leaseService.assertNoActiveLease();
  safeModeService.assertNotInSafeMode();

  if (!input.firmId) throw new Error(ERR.FIRM_NOT_FOUND);

  // Step 4: Validate additionalTaxablePaise > 0 and non-empty sanitized reason
  if (
    !Number.isInteger(input.additionalTaxablePaise) ||
    input.additionalTaxablePaise <= 0
  ) {
    throw new Error(ERR.DEBIT_NOTE_AMOUNT_ZERO);
  }
  if (!input.reason || typeof input.reason !== 'string' || !input.reason.trim()) {
    throw new Error(ERR.DEBIT_NOTE_REASON_EMPTY);
  }
  const sanitizedReason = sanitizeText(input.reason);
  if (!sanitizedReason || !sanitizedReason.trim()) {
    throw new Error(ERR.INVALID_TEXT_CONTENT);
  }

  // Step 2 (wrapper): Resolve fyId from entryDate BEFORE opening safeTransaction
  const fyId = await fyService.resolveTransactionFyId(input.firmId, input.entryDate);
  const deviceId = getDeviceId();

  const result = safeTransaction((tx) => {
    // Step 1 (tx): Verify firm exists via firmRepository.findById (FIX-P3-FIRMREAD-1)
    const firm = firmRepository.findById(tx, input.firmId);
    if (!firm) throw new Error(ERR.FIRM_NOT_FOUND);

    // Step 3: Validate originalInvoice exists, matches firm, and is POSTED
    const originalInvoice = invoiceRepository.getById(input.originalInvoiceId, undefined, tx);
    if (!originalInvoice) throw new Error(ERR.INVOICE_NOT_FOUND);
    if (originalInvoice.firmId !== input.firmId) throw new Error(ERR.FIRM_INVOICE_MISMATCH);
    if (originalInvoice.status !== 'POSTED') throw new Error(ERR.INVOICE_NOT_POSTED);
    if (!originalInvoice.customerId) throw new Error(ERR.CUSTOMER_REQUIRED);

    // FIX-P3-NOTEGST-1 (v5.73): Compute CGST/SGST on additionalTaxablePaise using original invoice's tax group
    const taxContext = accountingTruthService.buildHistoricalTaxContext(
      originalInvoice.invoiceType,
      originalInvoice.taxGroupId,
      input.firmId,
      tx
    );
    if (!taxContext) {
      throw new Error(ERR.RATE_NOT_CONFIGURED);
    }

    const taxableValuePaise = input.additionalTaxablePaise;
    const { cgstPaise, sgstPaise } = computeGstOnTaxable(taxableValuePaise, taxContext);
    const additionalAmountPaise = taxableValuePaise + cgstPaise + sgstPaise;

    // Step 5: Allocate DN number inside transaction
    const dnNumber = generateInvoiceNumber(tx, input.firmId, fyId, 'DN');
    const debitNoteId = Crypto.randomUUID();
    const timestamp = now();

    // Step 6: Insert into debit_notes (NO customerId column — FIX-DN-COLUMNS-1)
    const debitNote = debitNoteRepository.insert(tx, {
      id: debitNoteId,
      firmId: input.firmId,
      fyId,
      originalInvoiceId: originalInvoice.id,
      dnNumber,
      entryDate: input.entryDate,
      reason: sanitizedReason.trim(),
      additionalAmountPaise,
      taxableValuePaise,
      cgstPaise,
      sgstPaise,
      status: 'POSTED',
      createdAt: timestamp,
    });

    // Step 7: Insert DEBIT ledger entry for customer receivable (canonical columns only)
    const ledgerEntry = ledgerRepository.insert(tx, {
      id: Crypto.randomUUID(),
      firmId: input.firmId,
      fyId,
      partyId: originalInvoice.customerId,
      partyType: 'CUSTOMER',
      type: 'DEBIT',
      amountPaise: additionalAmountPaise,
      linkedEntityType: 'DEBIT_NOTE',
      linkedEntityId: debitNote.id,
      description: sanitizedReason.trim(),
      createdAt: timestamp,
    });

    // Step 8: Canonical audit log (keeps customerId in payload, NOT as DB column)
    auditRepository.log(tx, {
      eventType: 'DEBIT_NOTE_CREATED',
      firmId: input.firmId,
      entityId: debitNote.id,
      deviceId,
      payload: {
        dnNumber,
        originalInvoiceId: originalInvoice.id,
        customerId: originalInvoice.customerId,
        taxableValuePaise,
        cgstPaise,
        sgstPaise,
        additionalAmountPaise,
        reason: sanitizedReason.trim(),
      },
    });

    return {
      debitNote,
      ledgerEntry,
      dnNumber,
      customerId: originalInvoice.customerId,
    };
  });

  // Step 9: Post-commit MMKV balance cache invalidation
  accountingTruthService.invalidateCache(input.firmId, 'CUSTOMER', result.customerId);

  // Step 10: Return { debitNote, ledgerEntry, dnNumber }
  return {
    debitNote: result.debitNote,
    ledgerEntry: result.ledgerEntry,
    dnNumber: result.dnNumber,
  };
}

export function getDebitNoteById(id: string, firmId?: string): DebitNote | null {
  return debitNoteRepository.getById(id, firmId);
}

export function getDebitNotesByInvoice(
  originalInvoiceId: string,
  firmId: string
): DebitNote[] {
  return debitNoteRepository.findByOriginalInvoiceId(firmId, originalInvoiceId);
}

export function listDebitNotes(firmId: string): DebitNote[] {
  return debitNoteRepository.listByFirm(firmId);
}

export function listDebitNotesByCustomer(firmId: string, customerId: string): DebitNote[] {
  return debitNoteRepository.listByCustomer(firmId, customerId);
}

export const debitNoteService = {
  createDebitNote,
  getDebitNoteById,
  getDebitNotesByInvoice,
  listDebitNotes,
  listDebitNotesByCustomer,
};
