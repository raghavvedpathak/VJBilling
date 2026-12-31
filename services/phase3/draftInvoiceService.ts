// services/phase3/draftInvoiceService.ts — Phase 3 Draft Engine (v5.80)
// STEP 7: Zero inventory lock during DRAFT. All pricing flows through AccountingTruthService
// (zero inline GST arithmetic). Implements FIX-CONVERT-TX-1 (public wrapper + synchronous Tx core),
// FIX-DRAFT-ENGINE-1, FIX-LOOSE-SALE-COMPLETE-1, FIX-P3-DISCARD-1, FIX-P3-MGINPUT-1.

import * as Crypto from 'expo-crypto';
import { safeTransaction } from '@/db/safeTransaction';
import { ERR } from '@/constants/errorCodes';
import { invoiceRepository } from '@/repositories/phase3/invoiceRepository';
import { estimateRepository } from '@/repositories/phase3/estimateRepository';
import { customerRepository } from '@/repositories/phase3/customerRepository';
import { itemRepository } from '@/repositories/phase2/itemRepository';
import { looseStockLotRepository } from '@/repositories/phase2/looseStockLotRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { fyService } from '@/services/phase1/fyService';
import { resolveFineWeightMg } from '@/utils/purity.constants';
import { getDeviceId } from '@/utils/deviceId';
import type {
  SaleInvoice,
  SaleInvoiceItem,
  SaleInvoiceWithItems,
  CreateDraftInvoiceInput,
  UpdateDraftHeaderInput,
  UpdateDraftLineInput,
  AddOldMetalLineInput,
  OldMetalLineJson,
} from '@/types/phase3/phase3.types';

function parseOldMetalLines(json: string | null): OldMetalLineJson[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function assertDraftInvoice(tx: any, invoiceId: string, firmId: string): SaleInvoice {
  const inv = invoiceRepository.getById(invoiceId, firmId, tx);
  if (!inv) throw new Error(ERR.INVOICE_NOT_FOUND);
  if (inv.status !== 'DRAFT') throw new Error(ERR.INVOICE_NOT_DRAFT);
  return inv;
}

/**
 * SYNCHRONOUS Tx-core: Creates a DRAFT sale invoice from whitelisted fields (FIX-CONVERT-TX-1 / FIX-DRAFT-ENGINE-1).
 * fyId MUST come from the public wrapper's resolveTransactionFyId() call — never from caller input.
 */
export function createDraftInvoiceTx(
  tx: any,
  input: CreateDraftInvoiceInput,
  fyId: string
): SaleInvoice {
  if (!input.firmId) throw new Error(ERR.FIRM_ID_REQUIRED);

  if (input.customerId) {
    const customer = customerRepository.findById(tx, input.firmId, input.customerId);
    if (!customer || customer.isDeleted === 1) {
      throw new Error(ERR.CUSTOMER_NOT_FOUND);
    }
  }

  if (
    input.discountPaise !== undefined &&
    (!Number.isInteger(input.discountPaise) || input.discountPaise < 0)
  ) {
    throw new Error(ERR.DISCOUNT_EXCEEDS_VALUE);
  }

  const invoice = invoiceRepository.createDraft(
    {
      firmId: input.firmId,
      fyId,
      customerId: input.customerId ?? null,
      invoiceDate: input.invoiceDate,
      metalRatePaisePerGram: input.metalRatePaisePerGram,
      silverRatePaisePerGram: input.silverRatePaisePerGram ?? null,
      isManualRate: input.isManualRate ?? 0,
      makingChargesMode: input.makingChargesMode ?? 'FLAT',
      makingChargesPaise: input.makingChargesPaise ?? 0,
      makingRatePerGramPaise: input.makingRatePerGramPaise ?? 0,
      discountPaise: input.discountPaise ?? 0,
      taxGroupId: input.taxGroupId ?? null,
      notes: input.notes ?? null,
    },
    tx
  );

  auditRepository.log(tx, {
    eventType: 'DRAFT_CREATED',
    firmId: input.firmId,
    entityId: invoice.id,
    deviceId: getDeviceId(),
    payload: {
      invoiceDate: invoice.invoiceDate,
      customerId: invoice.customerId,
    },
  });

  return invoice;
}

/**
 * SYNCHRONOUS Tx-core: Adds a SERIALIZED_ITEM line to a DRAFT invoice (FIX-ITEM-READMODEL-1 / FIX-DRAFT-ENGINE-1).
 * Uses Phase 2 P2-8 itemRepository.getByIdWithDesign(tx, stockLotId, firmId).
 * Never reserves or mutates item status during DRAFT.
 */
export function addItemToDraftTx(
  tx: any,
  invoiceId: string,
  stockLotId: string,
  firmId: string,
  stoneAmountPaise = 0
): SaleInvoiceItem {
  assertDraftInvoice(tx, invoiceId, firmId);

  const dup = invoiceRepository.findDuplicateSerializedLine(invoiceId, stockLotId, tx);
  if (dup) throw new Error(ERR.ITEM_ALREADY_ON_DRAFT);

  const lot = itemRepository.getByIdWithDesign(tx, stockLotId, firmId);
  if (!lot) throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);
  if (lot.status !== 'AVAILABLE' && lot.status !== 'PHANTOM_AVAILABLE') {
    throw new Error(ERR.ITEM_NOT_AVAILABLE);
  }

  const line = invoiceRepository.addItem(
    {
      invoiceId,
      stockLotId,
      lineType: 'SERIALIZED_ITEM',
      sku: lot.sku,
      itemName: lot.itemName,
      metal: lot.metal,
      purityPct: lot.purityPercent,
      grossWeightMg: lot.grossWeightMg,
      stoneWeightMg: lot.stoneWeightMg ?? 0,
      netWeightMg: lot.netWeightMg,
      fineWeightMg: lot.fineWeightMg,
      hsnCode: lot.hsnCode,
      huid: lot.huid ?? null,
      stoneAmountPaise,
    },
    tx
  );

  auditRepository.log(tx, {
    eventType: 'DRAFT_ITEM_ADDED',
    firmId,
    entityId: invoiceId,
    deviceId: getDeviceId(),
    payload: { stockLotId, sku: lot.sku, lineType: 'SERIALIZED_ITEM' },
  });

  return line;
}

/**
 * SYNCHRONOUS Tx-core: Adds a LOOSE_LOT line to a DRAFT invoice (FIX-LOOSE-SALE-COMPLETE-1 / FIX-LOOSE-READMODEL-1).
 * Uses Phase 2 P2-5 looseStockLotRepository.getById(tx, looseLotId, firmId) and Phase 2 resolveFineWeightMg().
 * Never decrements loose stock during DRAFT.
 */
export function addLooseLotToDraftTx(
  tx: any,
  invoiceId: string,
  looseLotId: string,
  firmId: string,
  qtySold: number,
  weightSoldMg: number,
  stoneAmountPaise = 0
): SaleInvoiceItem {
  assertDraftInvoice(tx, invoiceId, firmId);

  if (!Number.isInteger(qtySold) || qtySold <= 0) {
    throw new Error(ERR.LOOSE_STOCK_QUANTITY_INVALID);
  }
  if (!Number.isInteger(weightSoldMg) || weightSoldMg <= 0) {
    throw new Error(ERR.LOOSE_STOCK_WEIGHT_INVALID);
  }

  const lot = looseStockLotRepository.getById(tx, looseLotId, firmId);
  if (!lot || lot.status !== 'ACTIVE') {
    throw new Error(ERR.LOOSE_LOT_NOT_FOUND_OR_WRONG_FIRM);
  }
  if (qtySold > lot.pieceCount) {
    throw new Error(ERR.LOOSE_LOT_INSUFFICIENT_QUANTITY);
  }
  if (weightSoldMg > lot.totalWeightMg) {
    throw new Error(ERR.LOOSE_LOT_INSUFFICIENT_WEIGHT);
  }

  const { fineWeightMg } = resolveFineWeightMg(weightSoldMg, lot.purityPercent, lot.metal);

  const line = invoiceRepository.addItem(
    {
      invoiceId,
      stockLotId: looseLotId,
      lineType: 'LOOSE_LOT',
      qtySold,
      weightSoldMg,
      sku: null,
      huid: null,
      itemName: lot.itemName,
      metal: lot.metal,
      purityPct: lot.purityPercent,
      grossWeightMg: weightSoldMg,
      stoneWeightMg: 0,
      netWeightMg: weightSoldMg,
      fineWeightMg,
      hsnCode: lot.hsnCode,
      stoneAmountPaise,
    },
    tx
  );

  auditRepository.log(tx, {
    eventType: 'DRAFT_ITEM_ADDED',
    firmId,
    entityId: invoiceId,
    deviceId: getDeviceId(),
    payload: { stockLotId: looseLotId, lineType: 'LOOSE_LOT', qtySold, weightSoldMg },
  });

  return line;
}

/**
 * SYNCHRONOUS Tx-core: Hard-deletes a DRAFT invoice (FIX-P3-DISCARD-1 v5.68 ADDENDUM 1).
 * Reopens any CONVERTED estimate back to SAVED and logs DRAFT_DISCARDED BEFORE deletion.
 */
export function discardDraftInvoiceTx(tx: any, invoiceId: string, firmId: string): void {
  const inv = assertDraftInvoice(tx, invoiceId, firmId);
  const lineCount = invoiceRepository.countByInvoiceId(invoiceId, tx);
  const estimateReopened = estimateRepository.reopenByConvertedInvoiceId(tx, invoiceId, firmId);

  auditRepository.log(tx, {
    eventType: 'DRAFT_DISCARDED',
    firmId,
    entityId: invoiceId,
    deviceId: getDeviceId(),
    payload: {
      invoiceId,
      customerId: inv.customerId,
      lineCount,
      estimateReopened,
    },
  });

  invoiceRepository.deleteItemsByInvoiceId(invoiceId, tx);
  invoiceRepository.hardDelete(invoiceId, firmId, tx);
}

export const draftInvoiceService = {
  createDraftInvoiceTx,
  addItemToDraftTx,
  addLooseLotToDraftTx,
  discardDraftInvoiceTx,

  /**
   * Public wrapper: Dual guard -> resolveTransactionFyId(firmId, invoiceDate) -> safeTransaction(createDraftInvoiceTx).
   */
  async createDraftInvoice(input: CreateDraftInvoiceInput): Promise<SaleInvoice> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!input.firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    const fyId = await fyService.resolveTransactionFyId(input.firmId, input.invoiceDate);

    return safeTransaction((tx) => createDraftInvoiceTx(tx, input, fyId));
  },

  /**
   * Public wrapper: Adds a serialized stock item to a DRAFT invoice.
   */
  async addItemToDraft(
    invoiceId: string,
    stockLotId: string,
    firmId: string
  ): Promise<SaleInvoiceItem> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    return safeTransaction((tx) => addItemToDraftTx(tx, invoiceId, stockLotId, firmId));
  },

  /**
   * Public wrapper: Adds a LOOSE_LOT line to a DRAFT invoice.
   */
  async addLooseLotToDraft(
    invoiceId: string,
    looseLotId: string,
    firmId: string,
    qtySold: number,
    weightSoldMg: number
  ): Promise<SaleInvoiceItem> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    return safeTransaction((tx) =>
      addLooseLotToDraftTx(tx, invoiceId, looseLotId, firmId, qtySold, weightSoldMg)
    );
  },

  /**
   * FIX-DRAFT-ENGINE-1 (v5.55): Updates whitelisted header fields on a DRAFT invoice.
   * Re-derives fyId via resolveTransactionFyId() when invoiceDate changes.
   */
  async updateDraftHeader(
    invoiceId: string,
    firmId: string,
    patch: UpdateDraftHeaderInput
  ): Promise<SaleInvoice> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    let resolvedFyId: string | undefined;
    if (patch.invoiceDate !== undefined) {
      resolvedFyId = await fyService.resolveTransactionFyId(firmId, patch.invoiceDate);
    }

    if (
      patch.discountPaise !== undefined &&
      (!Number.isInteger(patch.discountPaise) || patch.discountPaise < 0)
    ) {
      throw new Error(ERR.DISCOUNT_EXCEEDS_VALUE);
    }

    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      assertDraftInvoice(tx, invoiceId, firmId);

      const updates: Record<string, unknown> = {};
      const changedFields: string[] = [];

      if (patch.customerId !== undefined) {
        if (patch.customerId !== null) {
          const customer = customerRepository.findById(tx, firmId, patch.customerId);
          if (!customer || customer.isDeleted === 1) {
            throw new Error(ERR.CUSTOMER_NOT_FOUND);
          }
        }
        updates.customerId = patch.customerId;
        changedFields.push('customerId');
      }
      if (patch.invoiceDate !== undefined && resolvedFyId) {
        updates.invoiceDate = patch.invoiceDate;
        updates.fyId = resolvedFyId;
        changedFields.push('invoiceDate', 'fyId');
      }
      if (patch.metalRatePaisePerGram !== undefined) {
        updates.metalRatePaisePerGram = patch.metalRatePaisePerGram;
        changedFields.push('metalRatePaisePerGram');
      }
      if (patch.silverRatePaisePerGram !== undefined) {
        updates.silverRatePaisePerGram = patch.silverRatePaisePerGram;
        changedFields.push('silverRatePaisePerGram');
      }
      if (patch.isManualRate !== undefined) {
        updates.isManualRate = patch.isManualRate;
        changedFields.push('isManualRate');
      }
      if (patch.makingChargesMode !== undefined) {
        updates.makingChargesMode = patch.makingChargesMode;
        changedFields.push('makingChargesMode');
      }
      if (patch.makingChargesPaise !== undefined) {
        updates.makingChargesPaise = patch.makingChargesPaise;
        changedFields.push('makingChargesPaise');
      }
      if (patch.makingRatePerGramPaise !== undefined) {
        updates.makingRatePerGramPaise = patch.makingRatePerGramPaise;
        changedFields.push('makingRatePerGramPaise');
      }
      if (patch.discountPaise !== undefined) {
        updates.discountPaise = patch.discountPaise;
        changedFields.push('discountPaise');
      }
      if (patch.taxGroupId !== undefined) {
        updates.taxGroupId = patch.taxGroupId;
        changedFields.push('taxGroupId');
      }
      if (patch.notes !== undefined) {
        updates.notes = patch.notes;
        changedFields.push('notes');
      }

      const updated = invoiceRepository.updateDraft(invoiceId, updates, tx);

      auditRepository.log(tx, {
        eventType: 'DRAFT_UPDATED',
        firmId,
        entityId: invoiceId,
        deviceId,
        payload: { changedFields },
      });

      return updated;
    });
  },

  /**
   * FIX-DRAFT-ENGINE-1 (v5.55): Updates whitelisted line fields (stoneAmountPaise >= 0) on a DRAFT.
   */
  async updateDraftLine(
    invoiceId: string,
    lineId: string,
    firmId: string,
    patch: UpdateDraftLineInput
  ): Promise<SaleInvoiceItem> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!Number.isInteger(patch.stoneAmountPaise) || patch.stoneAmountPaise < 0) {
      throw new Error(ERR.DRAFT_LINE_NOT_FOUND);
    }

    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      assertDraftInvoice(tx, invoiceId, firmId);

      const line = invoiceRepository.getItemByIdAndInvoice(invoiceId, lineId, tx);
      if (!line) throw new Error(ERR.DRAFT_LINE_NOT_FOUND);

      invoiceRepository.updateItemSnapshot(
        lineId,
        { stoneAmountPaise: patch.stoneAmountPaise },
        tx
      );

      auditRepository.log(tx, {
        eventType: 'DRAFT_UPDATED',
        firmId,
        entityId: invoiceId,
        deviceId,
        payload: { lineId, changedFields: ['stoneAmountPaise'] },
      });

      return invoiceRepository.getItemById(lineId, tx)!;
    });
  },

  /**
   * FIX-DRAFT-ENGINE-1 (v5.55): Hard-deletes a line item from a DRAFT invoice.
   */
  async removeItemFromDraft(
    invoiceId: string,
    lineId: string,
    firmId: string
  ): Promise<void> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    const deviceId = getDeviceId();

    safeTransaction((tx) => {
      assertDraftInvoice(tx, invoiceId, firmId);

      const line = invoiceRepository.getItemByIdAndInvoice(invoiceId, lineId, tx);
      if (!line) throw new Error(ERR.DRAFT_LINE_NOT_FOUND);

      invoiceRepository.removeItem(lineId, tx);

      auditRepository.log(tx, {
        eventType: 'DRAFT_ITEM_REMOVED',
        firmId,
        entityId: invoiceId,
        deviceId,
        payload: { stockLotId: line.stockLotId, lineType: line.lineType },
      });
    });
  },

  /**
   * FIX-DRAFT-ENGINE-1 (v5.55) + FIX-P3-MGINPUT-1 (v5.79):
   * Appends a validated old-metal exchange line to sale_invoices.oldMetalLinesJson
   * and updates oldMetalDeductionPaise. Rejects fractional grossWeightMg at entry.
   */
  async addOldMetalToDraft(
    invoiceId: string,
    firmId: string,
    line: AddOldMetalLineInput
  ): Promise<SaleInvoice> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (line.metal !== 'GOLD' && line.metal !== 'SILVER') {
      throw new Error(ERR.OLD_METAL_TYPE_INVALID);
    }
    if (
      !Number.isInteger(line.grossWeightMg) ||
      line.grossWeightMg <= 0 ||
      typeof line.purityPct !== 'number' ||
      !Number.isFinite(line.purityPct) ||
      line.purityPct <= 0 ||
      line.purityPct > 100 ||
      !Number.isInteger(line.ratePaisePerGram) ||
      line.ratePaisePerGram <= 0
    ) {
      throw new Error(ERR.OLD_METAL_LINE_INVALID);
    }

    const { fineWeightMg, purityRoundingDeltaMg } = resolveFineWeightMg(
      line.grossWeightMg,
      line.purityPct,
      line.metal
    );
    const valuePaise = Math.round((fineWeightMg / 1000) * line.ratePaisePerGram);

    const newEntry: OldMetalLineJson = {
      metal: line.metal,
      description: line.description?.trim() ?? '',
      grossWeightMg: line.grossWeightMg,
      purityPct: line.purityPct,
      fineWeightMg,
      purityRoundingDeltaMg,
      ratePaisePerGram: line.ratePaisePerGram,
      valuePaise,
      oldMetalLotId: null,
    };

    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      const inv = assertDraftInvoice(tx, invoiceId, firmId);
      const existingLines = parseOldMetalLines(inv.oldMetalLinesJson);
      const updatedLines = [...existingLines, newEntry];
      const oldMetalDeductionPaise = updatedLines.reduce((sum, l) => sum + l.valuePaise, 0);

      const updated = invoiceRepository.updateDraft(
        invoiceId,
        {
          oldMetalLinesJson: JSON.stringify(updatedLines),
          oldMetalDeductionPaise,
        },
        tx
      );

      auditRepository.log(tx, {
        eventType: 'DRAFT_OLD_METAL_ADDED',
        firmId,
        entityId: invoiceId,
        deviceId,
        payload: {
          metal: newEntry.metal,
          grossWeightMg: newEntry.grossWeightMg,
          purityPct: newEntry.purityPct,
          fineWeightMg: newEntry.fineWeightMg,
          valuePaise: newEntry.valuePaise,
        },
      });

      return updated;
    });
  },

  /**
   * FIX-DRAFT-ENGINE-1 (v5.55): Removes an old-metal line by index and recomputes oldMetalDeductionPaise.
   */
  async removeOldMetalFromDraft(
    invoiceId: string,
    firmId: string,
    index: number
  ): Promise<SaleInvoice> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      const inv = assertDraftInvoice(tx, invoiceId, firmId);
      const existingLines = parseOldMetalLines(inv.oldMetalLinesJson);
      if (!Number.isInteger(index) || index < 0 || index >= existingLines.length) {
        throw new Error(ERR.DRAFT_LINE_NOT_FOUND);
      }

      const [removed] = existingLines.splice(index, 1);
      const oldMetalDeductionPaise = existingLines.reduce((sum, l) => sum + l.valuePaise, 0);

      const updated = invoiceRepository.updateDraft(
        invoiceId,
        {
          oldMetalLinesJson: existingLines.length > 0 ? JSON.stringify(existingLines) : null,
          oldMetalDeductionPaise,
        },
        tx
      );

      auditRepository.log(tx, {
        eventType: 'DRAFT_OLD_METAL_REMOVED',
        firmId,
        entityId: invoiceId,
        deviceId,
        payload: { index, metal: removed.metal, valuePaise: removed.valuePaise },
      });

      return updated;
    });
  },

  /**
   * FIX-P3-DISCARD-1 (v5.68 ADDENDUM 1): Hard-deletes a DRAFT invoice.
   */
  async discardDraftInvoice(invoiceId: string, firmId: string): Promise<void> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    safeTransaction((tx) => discardDraftInvoiceTx(tx, invoiceId, firmId));
  },

  /**
   * READ-ONLY: Retrieves a draft invoice with its items.
   */
  async getDraft(invoiceId: string, firmId?: string): Promise<SaleInvoiceWithItems | null> {
    return invoiceRepository.getWithItems(invoiceId, firmId);
  },
};

export { Crypto };
