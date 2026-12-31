// services/phase3/creditNoteService.ts — Phase 3 Credit Note & Return Governance Service (v5.80)
// STEP 13: Cumulative partial credit notes (FIX-PARTIALCN-STATUS-1), exact round-off tie-out
// (FIX-CN-TIEOUT-1), note GST split (FIX-P3-NOTEGST-1), atomic old-metal voiding
// (FIX-CN-OLDMETAL-CONSUMED-1 / FIX-CN-OLDMETAL-TX-1), serialized/loose/phantom return
// (FIX-P3-CNRETURN-1 / FIX-CN-STEP8-1 / FIX-P3-RESTORE-PHASE2VOCAB-1), and supplier-return
// origin rejection (FIX-P3-RETURNED-ALIGN-1 / FIX-P3-RETURNED-ORIGIN-1).

import * as Crypto from 'expo-crypto';
import { safeTransaction } from '@/db/safeTransaction';
import { creditNoteRepository } from '@/repositories/phase3/creditNoteRepository';
import { invoiceRepository } from '@/repositories/phase3/invoiceRepository';
import { ledgerRepository } from '@/repositories/phase3/ledgerRepository';
import { oldMetalLotRepository } from '@/repositories/phase2/oldMetalLotRepository';
import { itemRepository } from '@/repositories/phase2/itemRepository';
import { itemEventRepository } from '@/repositories/phase2/itemEventRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { fyService } from '@/services/phase1/fyService';
import { oldMetalLotService } from '@/services/phase2/oldMetalLotService';
import { looseStockService } from '@/services/phase2/looseStockService';
import { generateInvoiceNumber } from '@/services/phase3/invoiceNumberService';
import { accountingTruthService } from '@/services/phase3/accountingTruthService';
import { parseDraftOldMetalLines } from '@/services/phase3/invoicePreviewService';
import { sanitizeText } from '@/utils/sanitize';
import { getDeviceId } from '@/utils/deviceId';
import { now } from '@/utils/now';
import { ERR } from '@/constants/errorCodes';
import type {
  CreditNote,
  CreateCreditNoteInput,
  CreateCreditNoteResult,
  ApproveReturnedItemInput,
  SaleInvoiceItem,
} from '@/types/phase3/phase3.types';

/**
 * SYNCHRONOUS Tx-core (FIX-P3-CNRETURN-1 v5.73, FIX-P3-RESTORE-PHASE2VOCAB-1 v5.60,
 * FIX-P3-RESTORE-SCOPE-1 v5.60, FIX-V520-5 v5.20):
 * Called ONLY by createCreditNote() Step 8 after the credit_notes row is inserted.
 * No public wrapper — guards and safeTransaction belong to createCreditNote().
 * Scope: SERIALIZED_ITEM lines only (stockLotId is items.id; loose lots use restoreToLooseLot).
 */
export function restoreItemFromSaleTx(
  tx: any,
  stockLotId: string,
  creditNoteId: string,
  firmId: string
): void {
  const deviceId = getDeviceId();
  const timestamp = now();

  // Step 24: Serialized items.id must exist, belong to firmId, and be SOLD or PHANTOM_SOLD
  const item = itemRepository.getById(tx, firmId, stockLotId);
  if (!item || item.firmId !== firmId) {
    throw new Error(ERR.ITEM_NOT_SOLD);
  }
  if (item.status !== 'SOLD' && item.status !== 'PHANTOM_SOLD') {
    throw new Error(ERR.ITEM_NOT_SOLD);
  }

  // Step 25: Verify creditNote belongs to firmId and links to invoice containing this item
  const creditNote = creditNoteRepository.findById(tx, firmId, creditNoteId);
  if (!creditNote) {
    throw new Error(ERR.CREDIT_NOTE_NOT_VALID);
  }
  const invoiceItems = invoiceRepository.getItemsByInvoiceId(creditNote.originalInvoiceId, tx);
  const onInvoice = invoiceItems.some(
    (itm) => itm.lineType !== 'LOOSE_LOT' && itm.stockLotId === stockLotId
  );
  if (!onInvoice) {
    throw new Error(ERR.CREDIT_NOTE_NOT_VALID);
  }

  const prevStatus = item.status;
  const nextStatus = prevStatus === 'PHANTOM_SOLD' ? 'PHANTOM_AVAILABLE' : 'RETURNED';

  // Step 27: Phase 2 EXCEPTION 2 — direct updateStatus(tx, firmId, itemId, newStatus)
  itemRepository.updateStatus(tx, firmId, stockLotId, nextStatus);

  // Reconciled phantom return: clear BOTH reconciliation links & reset real item (Phase 2 EXCEPTION 3)
  if (prevStatus === 'PHANTOM_SOLD' && item.phantomStockId) {
    const realItemId = item.phantomStockId;
    const realItem = itemRepository.getById(tx, firmId, realItemId);

    // Mandatory guard (FIX-P3-RESTORE-PHASE2VOCAB-1): real item MUST be SOLD and back-linked to this phantom
    if (
      !realItem ||
      realItem.firmId !== firmId ||
      realItem.status !== 'SOLD' ||
      realItem.phantomStockId !== stockLotId
    ) {
      throw new Error(ERR.CREDIT_NOTE_NOT_VALID);
    }

    // (a) Clear phantom side
    itemRepository.update(tx, stockLotId, {
      phantomStockId: null,
      updatedAt: timestamp,
    });

    // (b) Reset real item SOLD -> AVAILABLE and clear back-reference
    itemRepository.updateStatus(tx, firmId, realItemId, 'AVAILABLE');
    itemRepository.update(tx, realItemId, {
      phantomStockId: null,
      updatedAt: timestamp,
    });

    // Second item_events row for the real item
    itemEventRepository.insert(tx, {
      id: Crypto.randomUUID(),
      itemId: realItemId,
      firmId,
      eventType: 'ITEM_STATUS_CHANGED',
      severity: 'INFO',
      performedBy: deviceId,
      oldValue: 'SOLD',
      newValue: 'AVAILABLE',
      reason: `Credit note ${creditNoteId} — reconciliation broken`,
      timestamp,
    });

    // Phase3AuditPayload PHANTOM_RECONCILE_BROKEN event
    auditRepository.log(tx, {
      eventType: 'PHANTOM_RECONCILE_BROKEN',
      firmId,
      entityId: stockLotId,
      deviceId,
      payload: {
        phantomItemId: stockLotId,
        realItemId,
        creditNoteId,
      },
    });
  }

  // Step 28: Phase 2 EXCEPTION 2 audit trail in item_events
  itemEventRepository.insert(tx, {
    id: Crypto.randomUUID(),
    itemId: stockLotId,
    firmId,
    eventType: 'ITEM_STATUS_CHANGED',
    severity: 'INFO',
    performedBy: deviceId,
    oldValue: prevStatus,
    newValue: nextStatus,
    reason: `Credit note ${creditNoteId}`,
    timestamp,
  });

  // Step 29: Phase3AuditPayload ITEM_RETURNED event
  auditRepository.log(tx, {
    eventType: 'ITEM_RETURNED',
    firmId,
    entityId: stockLotId,
    deviceId,
    payload: {
      stockLotId,
      creditNoteId,
    },
  });
}

/**
 * STEP 13 — createCreditNote():
 * Wrapper: Dual guard -> sanitizeText(reason) -> resolveTransactionFyId(firmId, cnDate) ->
 * ONE synchronous safeTransaction() -> post-commit MMKV cache invalidation.
 */
export async function createCreditNote(
  input: CreateCreditNoteInput
): Promise<CreateCreditNoteResult> {
  // Step 1: Dual guard
  await leaseService.assertNoActiveLease();
  safeModeService.assertNotInSafeMode();

  if (!input.firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  if (!input.originalInvoiceId) throw new Error(ERR.INVOICE_NOT_FOUND);

  if (!input.reason || typeof input.reason !== 'string' || !input.reason.trim()) {
    throw new Error(ERR.INVALID_TEXT_CONTENT);
  }
  const sanitizedReason = sanitizeText(input.reason);
  if (!sanitizedReason || !sanitizedReason.trim()) {
    throw new Error(ERR.INVALID_TEXT_CONTENT);
  }

  // Step 4 (wrapper): Resolve fyId from cnDate BEFORE opening synchronous transaction (FIX-CN-FYID-1)
  const fyId = await fyService.resolveTransactionFyId(input.firmId, input.cnDate);
  const deviceId = getDeviceId();

  const result = safeTransaction((tx) => {
    // Step 2: Load original invoice & verify POSTED + firm ownership
    const invoice = invoiceRepository.getWithItems(input.originalInvoiceId, input.firmId, tx);
    if (!invoice) throw new Error(ERR.INVOICE_NOT_FOUND);
    if (invoice.status !== 'POSTED') throw new Error(ERR.INVOICE_NOT_POSTED);
    if (!invoice.customerId) throw new Error(ERR.CUSTOMER_REQUIRED);

    // Step 3: Validate returnedItemIds (non-empty, on invoice, no duplicates, not previously credited)
    if (!Array.isArray(input.returnedItemIds) || input.returnedItemIds.length === 0) {
      throw new Error(ERR.CREDIT_NOTE_NO_ITEMS);
    }

    const invoiceItems = invoice.items;
    const itemMap = new Map<string, SaleInvoiceItem>();
    for (const itm of invoiceItems) {
      itemMap.set(itm.id, itm);
    }

    const alreadyReturned = creditNoteRepository.getCreditedLineIds(tx, input.firmId, invoice.id);
    const seenInRequest = new Set<string>();
    const returnedItems: SaleInvoiceItem[] = [];

    for (const retId of input.returnedItemIds) {
      const itm = itemMap.get(retId);
      if (!itm) throw new Error(ERR.ITEM_NOT_ON_INVOICE);
      if (alreadyReturned.has(retId) || seenInRequest.has(retId)) {
        throw new Error(ERR.ITEM_ALREADY_RETURNED);
      }
      seenInRequest.add(retId);
      returnedItems.push(itm);
    }

    // Step 4 (tx): Allocate CN number using wrapper-resolved fyId
    const cnNumber = generateInvoiceNumber(tx, input.firmId, fyId, 'CN');

    // Step 5: Cumulative isPartial, exact round-off tie-out, and cumulative note GST split
    const isPartial =
      alreadyReturned.size + returnedItems.length < invoiceItems.length ? 1 : 0;

    const returnedLinesTotal = returnedItems.reduce(
      (sum, itm) => sum + (itm.lineTotalPaise ?? 0),
      0
    );
    const creditAmountPaise =
      returnedLinesTotal + (isPartial === 0 ? (invoice.roundOffPaise ?? 0) : 0);

    // FIX-P3-NOTEGST-1 (v5.73): Taxable & cumulative CGST/SGST rounding split
    const taxableValuePaise = returnedItems.reduce(
      (sum, itm) => sum + ((itm.lineTotalPaise ?? 0) - (itm.lineGstPaise ?? 0)),
      0
    );
    let priorGst = 0;
    for (const lineId of alreadyReturned) {
      priorGst += itemMap.get(lineId)?.lineGstPaise ?? 0;
    }
    const nowGst = returnedItems.reduce((sum, itm) => sum + (itm.lineGstPaise ?? 0), 0);
    const cgstPaise = Math.round((priorGst + nowGst) / 2) - Math.round(priorGst / 2);
    const sgstPaise = nowGst - cgstPaise;

    // Step 10 vs Step 9 remainingOldMetalCreditPaise
    const remainingOldMetalCreditPaise =
      isPartial === 1 ? (invoice.oldMetalDeductionPaise ?? 0) : 0;

    const timestamp = now();
    const creditNoteId = Crypto.randomUUID();

    const creditNote = creditNoteRepository.insert(tx, {
      id: creditNoteId,
      firmId: input.firmId,
      fyId,
      originalInvoiceId: invoice.id,
      cnNumber,
      cnDate: input.cnDate,
      reason: sanitizedReason.trim(),
      returnedItemIds: JSON.stringify(input.returnedItemIds),
      creditAmountPaise,
      taxableValuePaise,
      cgstPaise,
      sgstPaise,
      isPartial,
      remainingOldMetalCreditPaise,
      status: 'POSTED',
      createdAt: timestamp,
    });

    // Step 6 (FIX-PARTIALCN-STATUS-1): VOID invoice ONLY on closing CN (isPartial === 0).
    // Step 9A (FIX-P3-REFUNDVOID-1): VOID status automatically cancels any unpaid PENDING refund.
    if (isPartial === 0) {
      invoiceRepository.markVoid(invoice.id, tx);
    }

    // Step 7: Customer ledger CREDIT for creditAmountPaise
    ledgerRepository.insert(tx, {
      firmId: input.firmId,
      fyId,
      partyId: invoice.customerId,
      partyType: 'CUSTOMER',
      type: 'CREDIT',
      amountPaise: creditAmountPaise,
      linkedEntityType: 'CREDIT_NOTE',
      linkedEntityId: creditNoteId,
      description: `Credit Note ${cnNumber} (Reversal of ${invoice.invoiceNumber ?? invoice.id})`,
      createdAt: timestamp,
    });

    // Step 8: Stock restoration per returned line (SERIALIZED_ITEM vs LOOSE_LOT)
    const holdForInspection = Boolean(input.holdForInspection);

    for (const row of returnedItems) {
      if (row.lineType === 'LOOSE_LOT') {
        // Phase 2 P2-4: synchronous restoreToLooseLot inside this transaction
        looseStockService.restoreToLooseLot(
          tx,
          row.stockLotId,
          input.firmId,
          row.qtySold!,
          row.weightSoldMg!,
          creditNoteId
        );
        continue;
      }

      const item = itemRepository.getById(tx, row.stockLotId);
      if (!item || item.firmId !== input.firmId) {
        throw new Error(ERR.ITEM_NOT_SOLD);
      }

      if (item.status === 'PHANTOM_SOLD') {
        restoreItemFromSaleTx(tx, row.stockLotId, creditNoteId, input.firmId);
      } else if (item.status === 'SOLD' && holdForInspection) {
        restoreItemFromSaleTx(tx, row.stockLotId, creditNoteId, input.firmId);
      } else if (item.status === 'SOLD') {
        // Standard flow: Phase 2 EXCEPTION 3 (SOLD -> AVAILABLE + item_events)
        itemRepository.updateStatus(tx, input.firmId, row.stockLotId, 'AVAILABLE');
        itemEventRepository.insert(tx, {
          id: Crypto.randomUUID(),
          itemId: row.stockLotId,
          firmId: input.firmId,
          eventType: 'ITEM_STATUS_CHANGED',
          severity: 'INFO',
          performedBy: deviceId,
          oldValue: 'SOLD',
          newValue: 'AVAILABLE',
          reason: `Credit note ${creditNoteId}`,
          timestamp,
        });
      } else {
        throw new Error(ERR.ITEM_NOT_SOLD);
      }
    }

    // Step 9: Closing CN (isPartial === 0) with old metal -> reverse old-metal CREDIT & void lots
    const unvoidedOldMetalLotIds: string[] = [];

    if (isPartial === 0 && (invoice.oldMetalDeductionPaise ?? 0) > 0) {
      ledgerRepository.insert(tx, {
        firmId: input.firmId,
        fyId,
        partyId: invoice.customerId,
        partyType: 'CUSTOMER',
        type: 'DEBIT',
        amountPaise: invoice.oldMetalDeductionPaise,
        linkedEntityType: 'CREDIT_NOTE',
        linkedEntityId: creditNoteId,
        description: `Old Metal Reversal on Credit Note ${cnNumber}`,
        createdAt: timestamp,
      });

      const oldMetalLines = parseDraftOldMetalLines(invoice.oldMetalLinesJson);
      const lotIdsToCheck = new Set<string>();
      for (const line of oldMetalLines) {
        if (line.oldMetalLotId) lotIdsToCheck.add(line.oldMetalLotId);
      }

      // Fallback for pre-oldMetalLinesJson invoices
      if (lotIdsToCheck.size === 0) {
        const legacyLot = oldMetalLotRepository.findBySaleInvoiceId(tx, input.firmId, invoice.id);
        if (legacyLot) lotIdsToCheck.add(legacyLot.id);
      }

      for (const lotId of lotIdsToCheck) {
        const lot = oldMetalLotRepository.getById(tx, lotId, input.firmId);
        if (!lot) continue;

        if (lot.status === 'RECEIVED' || lot.status === 'PENDING') {
          // Phase 2 P2-7: synchronous updateOldMetalLotStatusTx inside THIS transaction
          oldMetalLotService.updateOldMetalLotStatusTx(
            tx,
            lot.id,
            input.firmId,
            'VOIDED',
            'Full credit note reversal'
          );
        } else if (lot.status !== 'VOIDED') {
          unvoidedOldMetalLotIds.push(lot.id);
        }
      }
    }

    // Step 11: Canonical CREDIT_NOTE_CREATED audit event
    auditRepository.log(tx, {
      eventType: 'CREDIT_NOTE_CREATED',
      firmId: input.firmId,
      entityId: creditNoteId,
      deviceId,
      payload: {
        cnNumber,
        originalInvoiceId: invoice.id,
        isPartial,
        creditAmountPaise,
        unvoidedOldMetalLotIds,
      },
    });

    return {
      creditNote,
      unvoidedOldMetalLotIds,
      customerId: invoice.customerId,
    };
  });

  // Post-commit MMKV cache invalidation (NEVER inside safeTransaction callback)
  accountingTruthService.invalidateCache(input.firmId, 'CUSTOMER', result.customerId);

  return {
    creditNote: result.creditNote,
    unvoidedOldMetalLotIds: result.unvoidedOldMetalLotIds,
  };
}

/**
 * STEP 13 — approveReturnedItem() (FIX-P3-RETURNED-ALIGN-1 v5.61, FIX-P3-RETURNED-ORIGIN-1 v5.62):
 * Releases a customer-returned item from RETURNED -> AVAILABLE after re-inspection.
 * Refuses supplier-returned items (latest RETURNED event oldValue === 'DAMAGED') with
 * ERR.ITEM_RETURNED_TO_SUPPLIER.
 */
export async function approveReturnedItem(input: ApproveReturnedItemInput): Promise<void> {
  await leaseService.assertNoActiveLease();
  safeModeService.assertNotInSafeMode();

  const { stockLotId, firmId } = input;
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  if (!stockLotId) throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);

  const deviceId = getDeviceId();

  safeTransaction((tx) => {
    const item = itemRepository.getById(tx, stockLotId);
    if (!item || item.firmId !== firmId) {
      throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);
    }
    if (item.status !== 'RETURNED') {
      throw new Error(ERR.ITEM_NOT_RETURNED);
    }

    // FIX-P3-RETURNED-ORIGIN-1 (v5.62): Block supplier-returned items (DAMAGED -> RETURNED)
    const lastReturn = itemEventRepository.getLatestByItemIdAndNewValue(
      tx,
      stockLotId,
      'ITEM_STATUS_CHANGED',
      'RETURNED'
    );
    if (lastReturn?.oldValue === 'DAMAGED') {
      throw new Error(ERR.ITEM_RETURNED_TO_SUPPLIER);
    }

    const timestamp = now();
    itemRepository.updateStatus(tx, firmId, stockLotId, 'AVAILABLE');

    itemEventRepository.insert(tx, {
      id: Crypto.randomUUID(),
      itemId: stockLotId,
      firmId,
      eventType: 'ITEM_STATUS_CHANGED',
      severity: 'INFO',
      performedBy: deviceId,
      oldValue: 'RETURNED',
      newValue: 'AVAILABLE',
      reason: 'Return approved after re-inspection',
      timestamp,
    });

    auditRepository.log(tx, {
      eventType: 'ITEM_RETURN_APPROVED',
      firmId,
      entityId: stockLotId,
      deviceId,
      payload: { stockLotId },
    });
  });
}

export function getCreditNoteById(id: string, firmId?: string): CreditNote | null {
  return creditNoteRepository.getById(id, firmId);
}

export function getCreditNotesByInvoice(
  originalInvoiceId: string,
  firmId: string
): CreditNote[] {
  return creditNoteRepository.findByOriginalInvoiceId(firmId, originalInvoiceId);
}

export function listCreditNotes(firmId: string): CreditNote[] {
  return creditNoteRepository.listByFirm(firmId);
}

export const creditNoteService = {
  createCreditNote,
  restoreItemFromSaleTx,
  approveReturnedItem,
  getCreditNoteById,
  getCreditNotesByInvoice,
  listCreditNotes,
};
