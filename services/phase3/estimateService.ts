// services/phase3/estimateService.ts — Phase 3 Estimate Engine (v5.80)
// STEP 7B: Quotations with zero stock/ledger impact.
// Implements FIX-ESTIMATE-COLUMNS-1, FIX-P3-ESTIMATE-SVC-1, FIX-V521-6, FIX-V523-5,
// FIX-P3-SYNCTX-2, and FIX-P3-CONVERTARGS-1 (v5.80).

import * as Print from 'expo-print';
import { safeTransaction } from '@/db/safeTransaction';
import { ERR } from '@/constants/errorCodes';
import { estimateRepository } from '@/repositories/phase3/estimateRepository';
import { itemRepository } from '@/repositories/phase2/itemRepository';
import { looseStockLotRepository } from '@/repositories/phase2/looseStockLotRepository';
import { firmRepository } from '@/repositories/phase1/firmRepository';
import { customerRepository } from '@/repositories/phase3/customerRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { fyService } from '@/services/phase1/fyService';
import { rateEngineService } from '@/services/phase3/rateEngineService';
import { generateInvoiceNumber } from '@/services/phase3/invoiceNumberService';
import {
  accountingTruthService,
  calculateInvoice,
  computeMetalValuePaise,
} from '@/services/phase3/accountingTruthService';
import {
  createDraftInvoiceTx,
  addItemToDraftTx,
  addLooseLotToDraftTx,
} from '@/services/phase3/draftInvoiceService';
import { getGroupsWithTTL } from '@/store/phase3/taxGroupStore';
import { resolveFineWeightMg } from '@/utils/purity.constants';
import { amountToWords } from '@/utils/currency';
import { getDeviceId } from '@/utils/deviceId';
import { now } from '@/utils/now';
import type {
  EstimateInvoice,
  EstimateItem,
  EstimateWithItems,
  CreateEstimateInput,
  UpdateEstimateHeaderInput,
  UpdateEstimateLineInput,
  ConvertEstimateInput,
  ConvertEstimateResult,
  InvoiceCalculationLineInput,
} from '@/types/phase3/phase3.types';

/**
 * Checks if estimateDate is more than 7 calendar days before entryDate.
 */
export function isEstimateExpired(estimateDate: string, entryDate: string): boolean {
  if (!estimateDate || !entryDate) return false;
  const est = new Date(estimateDate);
  const entry = new Date(entryDate);

  const msPerDay = 24 * 60 * 60 * 1000;
  const estMidnight = new Date(est.getFullYear(), est.getMonth(), est.getDate()).getTime();
  const entryMidnight = new Date(entry.getFullYear(), entry.getMonth(), entry.getDate()).getTime();

  return Math.floor((entryMidnight - estMidnight) / msPerDay) > 7;
}

function assertDraftEstimate(tx: any, estimateId: string, firmId: string): EstimateInvoice {
  const est = estimateRepository.getById(estimateId, firmId, tx);
  if (!est) throw new Error(ERR.ESTIMATE_NOT_FOUND);
  if (est.status !== 'DRAFT') throw new Error(ERR.ESTIMATE_NOT_DRAFT);
  return est;
}

function buildEstimateCalculationLines(
  items: EstimateItem[],
  estimate: EstimateInvoice
): { lineInputs: InvoiceCalculationLineInput[]; totalMetalValuePaise: number } {
  const defaults = {
    metalRatePaisePerGram: estimate.metalRatePaisePerGram,
    silverRatePaisePerGram: estimate.silverRatePaisePerGram,
  };

  const lineInputs: InvoiceCalculationLineInput[] = items.map((item) => {
    const fineWeightMg = item.fineWeightMg ?? 0;
    const metalValuePaise = computeMetalValuePaise(
      [{ metal: item.metal, fineWeightMg }],
      defaults
    );
    return {
      id: item.id,
      metal: item.metal,
      netWeightMg: item.netWeightMg ?? 0,
      fineWeightMg,
      stoneAmountPaise: item.stoneAmountPaise ?? 0,
      metalValuePaise,
    };
  });

  const totalMetalValuePaise = lineInputs.reduce((s, l) => s + (l.metalValuePaise ?? 0), 0);
  return { lineInputs, totalMetalValuePaise };
}

export const estimateService = {
  /**
   * FIX-P3-ESTIMATE-SVC-1 (v5.73): Creates a new DRAFT estimate with current rate defaults
   * and default "GST 3%" tax group (when firm has GSTIN).
   */
  async createEstimate(input: CreateEstimateInput): Promise<EstimateInvoice> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!input.firmId) throw new Error(ERR.FIRM_ID_REQUIRED);

    const fyId = await fyService.resolveTransactionFyId(input.firmId, input.estimateDate);
    const rates = await rateEngineService.getOrThrowCurrentRates(input.firmId);

    const firm = firmRepository.findById(input.firmId);
    const isRegistered = Boolean(firm?.gstin && firm.gstin.trim().length > 0);
    let defaultTaxGroupId: string | null = null;
    if (isRegistered) {
      const groups = await getGroupsWithTTL(input.firmId);
      const gst3 = groups.find((g) => g.groupName === 'GST 3%') ?? groups[0] ?? null;
      defaultTaxGroupId = gst3?.id ?? null;
    }

    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      if (input.customerId) {
        const customer = customerRepository.findById(tx, input.firmId, input.customerId);
        if (!customer || customer.isDeleted === 1) {
          throw new Error(ERR.CUSTOMER_NOT_FOUND);
        }
      }

      const estimate = estimateRepository.createDraft(
        {
          firmId: input.firmId,
          fyId,
          customerId: input.customerId ?? null,
          estimateDate: input.estimateDate,
          metalRatePaisePerGram: rates.gold24BasePerGramPaise,
          silverRatePaisePerGram: rates.silverCashPerGramPaise,
          isManualRate: 0,
          makingChargesMode: 'FLAT',
          makingChargesPaise: 0,
          makingRatePerGramPaise: 0,
          discountPaise: 0,
          taxGroupId: defaultTaxGroupId,
          netPayablePaise: 0,
          notes: input.notes ?? null,
        },
        tx
      );

      auditRepository.log(tx, {
        eventType: 'ESTIMATE_CREATED',
        firmId: input.firmId,
        entityId: estimate.id,
        deviceId,
        payload: {
          estimateId: estimate.id,
          estimateDate: estimate.estimateDate,
          customerId: estimate.customerId,
        },
      });

      return estimate;
    });
  },

  /**
   * FIX-P3-ESTIMATE-SVC-1 (v5.73): Adds a SERIALIZED_ITEM line to a DRAFT estimate (no stock change).
   */
  async addItemToEstimate(
    estimateId: string,
    stockLotId: string,
    firmId: string
  ): Promise<EstimateItem> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      assertDraftEstimate(tx, estimateId, firmId);

      const lot = itemRepository.getByIdWithDesign(tx, stockLotId, firmId);
      if (!lot) throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);
      if (lot.status !== 'AVAILABLE' && lot.status !== 'PHANTOM_AVAILABLE') {
        throw new Error(ERR.ITEM_NOT_AVAILABLE);
      }

      const item = estimateRepository.addItem(
        {
          estimateId,
          stockLotId: lot.id,
          lineType: 'SERIALIZED_ITEM',
          sku: lot.sku,
          itemName: lot.itemName,
          metal: lot.metal,
          purityPct: lot.purityPercent,
          grossWeightMg: lot.grossWeightMg,
          netWeightMg: lot.netWeightMg,
          fineWeightMg: lot.fineWeightMg,
          hsnCode: lot.hsnCode,
          stoneAmountPaise: 0,
        },
        tx
      );

      auditRepository.log(tx, {
        eventType: 'ESTIMATE_UPDATED',
        firmId,
        entityId: estimateId,
        deviceId,
        payload: { action: 'ADD_ITEM', stockLotId: lot.id, lineType: 'SERIALIZED_ITEM' },
      });

      return item;
    });
  },

  /**
   * FIX-P3-ESTIMATE-SVC-1 (v5.73): Adds a LOOSE_LOT line to a DRAFT estimate (no stock change).
   */
  async addLooseLotToEstimate(
    estimateId: string,
    looseLotId: string,
    firmId: string,
    qtySold: number,
    weightSoldMg: number
  ): Promise<EstimateItem> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!Number.isInteger(qtySold) || qtySold <= 0) {
      throw new Error(ERR.LOOSE_STOCK_QUANTITY_INVALID);
    }
    if (!Number.isInteger(weightSoldMg) || weightSoldMg <= 0) {
      throw new Error(ERR.LOOSE_STOCK_WEIGHT_INVALID);
    }

    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      assertDraftEstimate(tx, estimateId, firmId);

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

      const item = estimateRepository.addItem(
        {
          estimateId,
          stockLotId: looseLotId,
          lineType: 'LOOSE_LOT',
          qtySold,
          weightSoldMg,
          sku: null,
          itemName: lot.itemName,
          metal: lot.metal,
          purityPct: lot.purityPercent,
          grossWeightMg: weightSoldMg,
          netWeightMg: weightSoldMg,
          fineWeightMg,
          hsnCode: lot.hsnCode,
          stoneAmountPaise: 0,
        },
        tx
      );

      auditRepository.log(tx, {
        eventType: 'ESTIMATE_UPDATED',
        firmId,
        entityId: estimateId,
        deviceId,
        payload: { action: 'ADD_LOOSE_LOT', stockLotId: looseLotId, qtySold, weightSoldMg },
      });

      return item;
    });
  },

  /**
   * FIX-P3-ESTIMATE-SVC-1 (v5.73): Updates whitelisted header fields on a DRAFT estimate.
   */
  async updateEstimateHeader(
    estimateId: string,
    firmId: string,
    patch: UpdateEstimateHeaderInput
  ): Promise<EstimateInvoice> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (
      patch.discountPaise !== undefined &&
      (!Number.isInteger(patch.discountPaise) || patch.discountPaise < 0)
    ) {
      throw new Error(ERR.DISCOUNT_EXCEEDS_VALUE);
    }

    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      assertDraftEstimate(tx, estimateId, firmId);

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

      const updated = estimateRepository.updateDraft(estimateId, updates, tx);

      auditRepository.log(tx, {
        eventType: 'ESTIMATE_UPDATED',
        firmId,
        entityId: estimateId,
        deviceId,
        payload: { changedFields },
      });

      return updated;
    });
  },

  /**
   * FIX-P3-ESTIMATE-SVC-1 (v5.73): Updates stoneAmountPaise on a DRAFT estimate line.
   */
  async updateEstimateLine(
    estimateId: string,
    lineId: string,
    firmId: string,
    patch: UpdateEstimateLineInput
  ): Promise<EstimateItem> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!Number.isInteger(patch.stoneAmountPaise) || patch.stoneAmountPaise < 0) {
      throw new Error(ERR.DRAFT_LINE_NOT_FOUND);
    }

    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      assertDraftEstimate(tx, estimateId, firmId);

      const line = estimateRepository.getItemById(lineId, tx);
      if (!line || line.estimateId !== estimateId) {
        throw new Error(ERR.DRAFT_LINE_NOT_FOUND);
      }

      const updated = estimateRepository.updateItem(
        estimateId,
        lineId,
        { stoneAmountPaise: patch.stoneAmountPaise },
        tx
      )!;

      auditRepository.log(tx, {
        eventType: 'ESTIMATE_UPDATED',
        firmId,
        entityId: estimateId,
        deviceId,
        payload: { lineId, changedFields: ['stoneAmountPaise'] },
      });

      return updated;
    });
  },

  /**
   * FIX-P3-ESTIMATE-SVC-1 (v5.73): Removes a line from a DRAFT estimate.
   */
  async removeEstimateLine(
    estimateId: string,
    lineId: string,
    firmId: string
  ): Promise<void> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    const deviceId = getDeviceId();

    safeTransaction((tx) => {
      assertDraftEstimate(tx, estimateId, firmId);

      const line = estimateRepository.getItemById(lineId, tx);
      if (!line || line.estimateId !== estimateId) {
        throw new Error(ERR.DRAFT_LINE_NOT_FOUND);
      }

      estimateRepository.removeItem(lineId, tx);

      auditRepository.log(tx, {
        eventType: 'ESTIMATE_UPDATED',
        firmId,
        entityId: estimateId,
        deviceId,
        payload: { action: 'REMOVE_LINE', lineId },
      });
    });
  },

  /**
   * FIX-P3-ESTIMATE-SVC-1 (v5.73): Transitions DRAFT -> SAVED.
   * Requires customerId (CUSTOMER_REQUIRED) and >= 1 line (ESTIMATE_EMPTY).
   * Computes totals strictly via calculateInvoice() and assigns EST number.
   */
  async saveEstimate(estimateId: string, firmId: string): Promise<EstimateInvoice> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    const preRead = estimateRepository.getById(estimateId, firmId);
    if (!preRead) throw new Error(ERR.ESTIMATE_NOT_FOUND);
    if (preRead.status !== 'DRAFT') throw new Error(ERR.ESTIMATE_NOT_DRAFT);

    const taxContext = await accountingTruthService.buildTaxContext(firmId, preRead.taxGroupId);
    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      const est = assertDraftEstimate(tx, estimateId, firmId);
      if (!est.customerId) throw new Error(ERR.CUSTOMER_REQUIRED);

      const items = estimateRepository.getItemsByEstimateId(estimateId, tx);
      if (items.length === 0) throw new Error(ERR.ESTIMATE_EMPTY);

      const { lineInputs, totalMetalValuePaise } = buildEstimateCalculationLines(items, est);
      const calc = calculateInvoice(
        {
          firmId,
          metalValuePaise: totalMetalValuePaise,
          makingChargesPaise: est.makingChargesPaise,
          makingChargesMode: est.makingChargesMode,
          makingRatePerGramPaise: est.makingRatePerGramPaise,
          stoneAmtPaise: lineInputs.reduce((s, l) => s + l.stoneAmountPaise, 0),
          taxGroupId: est.taxGroupId,
          discountPaise: est.discountPaise,
          oldMetalDeductionPaise: 0,
          lines: lineInputs,
        },
        taxContext
      );

      for (let i = 0; i < items.length; i++) {
        const lineCalc = calc.lines[i];
        if (lineCalc) {
          estimateRepository.updateItem(
            estimateId,
            items[i].id,
            {
              metalValuePaise: lineCalc.metalValuePaise,
              makingChargesPaise: lineCalc.makingChargesPaise,
              lineTotalPaise: lineCalc.lineTotalPaise,
            },
            tx
          );
        }
      }

      const estimateNumber = generateInvoiceNumber(tx, firmId, est.fyId, 'EST');
      const saved = estimateRepository.saveEstimate(
        estimateId,
        estimateNumber,
        calc.netPayablePaise,
        tx
      );

      auditRepository.log(tx, {
        eventType: 'ESTIMATE_SAVED',
        firmId,
        entityId: estimateId,
        deviceId,
        payload: {
          estimateId,
          estimateNumber,
          netPayablePaise: calc.netPayablePaise,
        },
      });

      return saved;
    });
  },

  /**
   * FIX-V521-6 (v5.21) + FIX-ESTIMATE-COLUMNS-1 (v5.55) + FIX-P3-SYNCTX-2 (v5.73):
   * Read-only quotation PDF generator (no dual guard). Uses calculateInvoice() & amountToWords().
   */
  async generateEstimatePDF(estimateId: string, firmId: string): Promise<string> {
    const estimate = estimateRepository.getById(estimateId, firmId);
    if (!estimate || estimate.firmId !== firmId) {
      throw new Error(ERR.ESTIMATE_NOT_FOUND);
    }

    const items = estimateRepository.getItemsByEstimateId(estimateId);
    const firm = firmRepository.findById(firmId);
    const customer = estimate.customerId
      ? customerRepository.findById(firmId, estimate.customerId)
      : null;

    // Wrapper calls getGroupsWithTTL() through buildTaxContext() before calculateInvoice()
    const taxContext = await accountingTruthService.buildTaxContext(firmId, estimate.taxGroupId);
    const { lineInputs, totalMetalValuePaise } = buildEstimateCalculationLines(items, estimate);

    const calc = calculateInvoice(
      {
        firmId,
        metalValuePaise: totalMetalValuePaise,
        makingChargesPaise: estimate.makingChargesPaise,
        makingChargesMode: estimate.makingChargesMode,
        makingRatePerGramPaise: estimate.makingRatePerGramPaise,
        stoneAmtPaise: lineInputs.reduce((s, l) => s + l.stoneAmountPaise, 0),
        taxGroupId: estimate.taxGroupId,
        discountPaise: estimate.discountPaise,
        oldMetalDeductionPaise: 0,
        lines: lineInputs,
      },
      taxContext
    );

    let words = '';
    try {
      words = amountToWords(calc.netPayablePaise);
    } catch {
      words = '';
    }
    if (!words || words.trim().length === 0) {
      throw new Error(ERR.AMOUNT_WORDS_EMPTY);
    }

    const estimateNumberDisplay = estimate.estimateNumber || 'EST/DRAFT';
    const estimateDateDisplay = estimate.estimateDate || now().slice(0, 10);

    const itemRowsHtml = items
      .map((it, idx) => {
        const lineCalc = calc.lines[idx];
        const wtG = ((it.netWeightMg ?? it.grossWeightMg ?? 0) / 1000).toFixed(3);
        const metalValRs = ((lineCalc?.metalValuePaise ?? it.metalValuePaise) / 100).toFixed(2);
        const makingRs = ((lineCalc?.makingChargesPaise ?? it.makingChargesPaise) / 100).toFixed(2);
        const stoneRs = ((it.stoneAmountPaise ?? 0) / 100).toFixed(2);
        const totalRs = ((lineCalc?.lineTotalPaise ?? it.lineTotalPaise) / 100).toFixed(2);
        return `
          <tr>
            <td style="padding: 6px; border-bottom: 1px solid #e2e8f0; text-align: center;">${idx + 1}</td>
            <td style="padding: 6px; border-bottom: 1px solid #e2e8f0;">
              <strong>${it.itemName}</strong><br/>
              <span style="font-size: 10px; color: #64748b;">${it.sku ? `SKU: ${it.sku} | ` : ''}${it.metal} ${it.purityPct}%</span>
            </td>
            <td style="padding: 6px; border-bottom: 1px solid #e2e8f0; text-align: right;">${wtG} g</td>
            <td style="padding: 6px; border-bottom: 1px solid #e2e8f0; text-align: right;">₹${metalValRs}</td>
            <td style="padding: 6px; border-bottom: 1px solid #e2e8f0; text-align: right;">₹${makingRs}</td>
            <td style="padding: 6px; border-bottom: 1px solid #e2e8f0; text-align: right;">₹${stoneRs}</td>
            <td style="padding: 6px; border-bottom: 1px solid #e2e8f0; text-align: right; font-weight: bold;">₹${totalRs}</td>
          </tr>
        `;
      })
      .join('');

    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8" />
        <title>Quotation / Estimate</title>
        <style>
          @page { size: A5 landscape; margin: 6mm; }
          body { font-family: sans-serif; margin: 0; padding: 12px; color: #1e293b; background: #fff; }
          .watermark { position: fixed; top: 38%; left: 5%; width: 90%; text-align: center; font-size: 36px; font-weight: 900; color: rgba(148,163,184,0.3); transform: rotate(-28deg); z-index: 0; pointer-events: none; }
          .content { position: relative; z-index: 1; }
          .header { display: flex; justify-content: space-between; border-bottom: 2px solid #cbd5e1; padding-bottom: 8px; margin-bottom: 12px; }
          .items-table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 11px; }
          .items-table th { background: #f1f5f9; padding: 6px; text-align: left; border-bottom: 1px solid #cbd5e1; }
          .summary { width: 280px; margin-left: auto; margin-top: 10px; font-size: 11px; border-collapse: collapse; }
          .summary td { padding: 3px 6px; }
          .words { margin-top: 10px; padding: 8px; background: #f8fafc; border-left: 3px solid #f59e0b; font-size: 11px; }
        </style>
      </head>
      <body>
        <div class="watermark">ESTIMATE — NOT A TAX INVOICE</div>
        <div class="content">
          <div class="header">
            <div>
              <div style="font-size: 18px; font-weight: 800;">QUOTATION / ESTIMATE</div>
              <div style="font-size: 13px; font-weight: bold;">${firm?.name || ''}</div>
              ${firm?.gstin ? `<div style="font-size: 10px; color: #64748b;">GSTIN: ${firm.gstin}</div>` : ''}
            </div>
            <div style="text-align: right;">
              <div style="font-size: 13px; font-weight: bold;">${estimateNumberDisplay}</div>
              <div style="font-size: 11px;">Date: ${estimateDateDisplay}</div>
              <div style="font-size: 10px; color: #d97706; font-weight: bold;">Valid for 7 days from ${estimateDateDisplay}</div>
            </div>
          </div>
          <div style="font-size: 11px; margin-bottom: 8px;">
            <strong>Customer:</strong> ${customer?.name || ''}${customer?.mobile ? ` (${customer.mobile})` : ''}
          </div>
          <table class="items-table">
            <thead>
              <tr>
                <th>#</th><th>Item</th><th style="text-align:right;">Net Wt</th>
                <th style="text-align:right;">Metal</th><th style="text-align:right;">Making</th>
                <th style="text-align:right;">Stone</th><th style="text-align:right;">Total</th>
              </tr>
            </thead>
            <tbody>${itemRowsHtml}</tbody>
          </table>
          <table class="summary">
            <tr><td>Gross Value:</td><td style="text-align:right;">₹${(calc.grossValuePaise / 100).toFixed(2)}</td></tr>
            ${calc.discountPaise > 0 ? `<tr><td>Discount:</td><td style="text-align:right;">-₹${(calc.discountPaise / 100).toFixed(2)}</td></tr>` : ''}
            ${calc.totalGstPaise > 0 ? `<tr><td>CGST + SGST:</td><td style="text-align:right;">₹${(calc.totalGstPaise / 100).toFixed(2)}</td></tr>` : ''}
            ${calc.roundOffPaise !== 0 ? `<tr><td>Round Off:</td><td style="text-align:right;">₹${(calc.roundOffPaise / 100).toFixed(2)}</td></tr>` : ''}
            <tr style="font-weight:bold; font-size:13px; border-top:1px solid #cbd5e1;">
              <td>Estimated Total:</td><td style="text-align:right;">₹${(calc.netPayablePaise / 100).toFixed(2)}</td>
            </tr>
          </table>
          <div class="words"><strong>Amount in Words:</strong> ${words}</div>
        </div>
      </body>
      </html>
    `;

    const pdfResult = await Print.printToFileAsync({ html });
    const deviceId = getDeviceId();

    safeTransaction((tx) => {
      auditRepository.log(tx, {
        eventType: 'ESTIMATE_PDF_GENERATED',
        firmId,
        entityId: estimateId,
        deviceId,
        payload: {
          estimateId,
          estimateNumber: estimate.estimateNumber,
          firmId,
        },
      });
    });

    return pdfResult.uri;
  },

  /**
   * FIX-V523-5 + FIX-CONVERT-TX-1 + FIX-RATE-PERLINE-1 + FIX-P3-SYNCTX-2 + FIX-P3-CONVERTARGS-1 (v5.80):
   * Wrapper runs dual guard, resolves fyId & rates before opening one synchronous safeTransaction().
   * Re-validates all items inside the tx, creates DRAFT via createDraftInvoiceTx(tx, fields, fyId),
   * adds SERIALIZED_ITEM & LOOSE_LOT lines via Tx cores, and marks estimate CONVERTED.
   */
  async convertEstimate(input: ConvertEstimateInput): Promise<ConvertEstimateResult> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    const fyId = await fyService.resolveTransactionFyId(input.firmId, input.entryDate);

    // Resolve rates in wrapper BEFORE opening synchronous transaction (FIX-P3-SYNCTX-2)
    const needsLiveRates =
      !(input.metalRatePaisePerGram && input.metalRatePaisePerGram > 0) ||
      !(input.silverRatePaisePerGram && input.silverRatePaisePerGram > 0);
    const liveRates = needsLiveRates
      ? await rateEngineService.getCurrentRates(input.firmId)
      : null;

    let metalRatePaisePerGram: number;
    let silverRatePaisePerGram: number | null;
    let isManualRate = input.isManualRate ? 1 : 0;

    if (input.metalRatePaisePerGram && input.metalRatePaisePerGram > 0) {
      metalRatePaisePerGram = input.metalRatePaisePerGram;
      isManualRate = 1;
    } else {
      if (!liveRates) throw new Error(ERR.RATE_NOT_CONFIGURED);
      metalRatePaisePerGram = liveRates.gold24BasePerGramPaise;
    }

    if (input.silverRatePaisePerGram && input.silverRatePaisePerGram > 0) {
      silverRatePaisePerGram = input.silverRatePaisePerGram;
      isManualRate = 1;
    } else {
      silverRatePaisePerGram = liveRates?.silverCashPerGramPaise ?? null;
    }

    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      const estimate = estimateRepository.getById(input.estimateId, input.firmId, tx);
      if (!estimate || estimate.firmId !== input.firmId) {
        throw new Error(ERR.ESTIMATE_NOT_FOUND);
      }

      if (estimate.status !== 'SAVED') {
        throw new Error(ERR.ESTIMATE_NOT_SAVED);
      }

      if (isEstimateExpired(estimate.estimateDate, input.entryDate)) {
        throw new Error(ERR.ESTIMATE_EXPIRED);
      }

      const items = estimateRepository.getItemsByEstimateId(input.estimateId, tx);

      // Re-validate serialized items inside transaction (P2-8)
      for (const estItem of items) {
        if (estItem.lineType === 'LOOSE_LOT') continue;
        const lot = itemRepository.getByIdWithDesign(tx, estItem.stockLotId, input.firmId);
        if (!lot) throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);
        if (lot.status !== 'AVAILABLE' && lot.status !== 'PHANTOM_AVAILABLE') {
          throw new Error(ERR.ITEM_NOT_AVAILABLE);
        }
      }

      // FIX-P3-CONVERTARGS-1 (v5.80): Pass invoiceDate and fyId cleanly to createDraftInvoiceTx
      const draftInvoice = createDraftInvoiceTx(
        tx,
        {
          firmId: input.firmId,
          customerId: estimate.customerId,
          invoiceDate: input.entryDate,
          metalRatePaisePerGram,
          silverRatePaisePerGram,
          isManualRate,
          makingChargesMode: estimate.makingChargesMode,
          makingChargesPaise: estimate.makingChargesPaise,
          makingRatePerGramPaise: estimate.makingRatePerGramPaise,
          discountPaise: estimate.discountPaise,
          taxGroupId: estimate.taxGroupId,
          notes: estimate.notes,
        },
        fyId
      );

      for (const estItem of items) {
        if (estItem.lineType === 'LOOSE_LOT') {
          addLooseLotToDraftTx(
            tx,
            draftInvoice.id,
            estItem.stockLotId,
            input.firmId,
            estItem.qtySold ?? 0,
            estItem.weightSoldMg ?? 0,
            estItem.stoneAmountPaise ?? 0
          );
        } else {
          addItemToDraftTx(
            tx,
            draftInvoice.id,
            estItem.stockLotId,
            input.firmId,
            estItem.stoneAmountPaise ?? 0
          );
        }
      }

      estimateRepository.markConverted(input.estimateId, input.firmId, draftInvoice.id, tx);

      auditRepository.log(tx, {
        eventType: 'ESTIMATE_CONVERTED',
        firmId: input.firmId,
        entityId: input.estimateId,
        deviceId,
        payload: {
          estimateId: input.estimateId,
          draftInvoiceId: draftInvoice.id,
          estimateNumber: estimate.estimateNumber,
        },
      });

      return {
        draftInvoice,
        estimateNumber: estimate.estimateNumber || '',
      };
    });
  },

  async getEstimate(estimateId: string, firmId?: string): Promise<EstimateWithItems | null> {
    return estimateRepository.getWithItems(estimateId, firmId);
  },

  async listEstimates(firmId: string): Promise<EstimateInvoice[]> {
    if (!firmId) return [];
    return estimateRepository.listByFirm(firmId);
  },
};
