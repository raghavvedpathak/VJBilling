// services/phase4/metalFlowService.ts
// Phase 4: Metal Intelligence Layer v1.38 — Metal Balance Engine & Analytics (Steps 8, 10, 11)
// Enforces: D7 (derived balance), D23 (fine stock), D24 (in-hand opening), FIX-P4-METALSPLIT-1,
//           FIX-P4-FINEBAL-1 (no LABOUR_IN_METAL firm term), FIX-P4-FINEBAL-2 (event-based),
//           FIX-P4-OPENBAL-2, FIX-P4-OPENSTOCK-1, FIX-P4-ITEMCARRY-1, FIX-P4-PURCHFINE-1,
//           FIX-P4-KPAY-1, FIX-P4-KPAYREV-1, FIX-P4-KARIGAR100-1, FIX-P4-PROFIT-1,
//           FIX-P4-INHAND-1, REVIEW-3

import Decimal from 'decimal.js';
import { eq, and, ne } from 'drizzle-orm';
import db, { db as dbNamed } from '@/db/client';
import { ERR } from '@/constants/errorCodes';
import { financialYears } from '@/db/schema/phase1_core';
import { items, fineStockMovements } from '@/db/schema/phase2_inventory';
import {
  karigar,
  karigarLedger,
  saleInvoices,
  saleInvoiceItems,
} from '@/db/schema/phase3_money_truth';
import {
  meltBatches,
  meltBatchInputs,
  refineryBatches,
  refineryBatchLots,
} from '@/db/schema/phase4_gold_intelligence';
import { oldMetalLotRepository } from '@/repositories/phase2/oldMetalLotRepository';
import { itemRepository } from '@/repositories/phase2/itemRepository';
import { karigarLedgerRepository } from '@/repositories/phase3/karigarLedgerRepository';
import { refineryBatchRepository } from '@/repositories/phase4/refineryBatchRepository';
import { meltBatchRepository } from '@/repositories/phase4/meltBatchRepository';
import { metalFyBalanceRepository } from '@/repositories/phase4/metalFyBalanceRepository';
import { fineStockService } from '@/services/phase2/fineStockService';
import { karigarFlowService } from '@/services/phase4/karigarFlowService';
import { resolveFineWeightMg } from '@/utils/purity.constants';
import type { DrizzleTransaction, OldMetalLot } from '@/types/phase2/phase2.types';
import type {
  Phase4Metal,
  FineBalanceBreakdown,
  MetalLocationSummary,
  MetalLocationBucket,
  FineStockLocationBucket,
  KarigarMetalLocationBucket,
  KarigarMetalBalance,
  RefineryBatchResult,
  UrdToFineChain,
} from '@/types/phase4/phase4.types';

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

function isoDateOnly(value: string | null | undefined): string {
  return value ? String(value).slice(0, 10) : '';
}

function isDateInRange(
  value: string | null | undefined,
  startDate: string,
  endDate: string
): boolean {
  const day = isoDateOnly(value);
  if (!day) return false;
  return day >= startDate && day <= endDate;
}

export const metalFlowService = {
  /**
   * STEP 8 — EVENT-BASED PER-METAL FIRM FINE BALANCE BREAKDOWN (FY-SCOPED)
   * Purely derived (D7). Every term counts events in the FY, never lot current status (FIX-P4-FINEBAL-2).
   * NO LABOUR_IN_METAL term at firm level (FIX-P4-FINEBAL-1).
   */
  getFineBalanceBreakdownTx(
    tx: DrizzleTransaction | null,
    firmId: string,
    fyId: string,
    metal: Phase4Metal
  ): FineBalanceBreakdown {
    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (metal !== 'GOLD' && metal !== 'SILVER') {
      throw new Error(ERR.OLD_METAL_TYPE_INVALID);
    }

    const conn = getDb(tx);

    // Resolve FY date bounds for date-scoped event terms
    const fyRow = conn
      .select({
        startDate: financialYears.startDate,
        endDate: financialYears.endDate,
      })
      .from(financialYears)
      .where(and(eq(financialYears.id, fyId), eq(financialYears.firmId, firmId)))
      .get() as { startDate: string; endDate: string } | undefined;

    const startDate = fyRow ? isoDateOnly(fyRow.startDate) : '0000-01-01';
    const endDate = fyRow ? isoDateOnly(fyRow.endDate) : '9999-12-31';

    // 1. Opening Fine Balance (D24 / FIX-P4-OPENBAL-2 / FIX-P4-ITEMCARRY-1):
    //    prior closed FY metal_fy_balances.openLotFineMg + openItemFineMg
    const openingFineBalanceMg = metalFyBalanceRepository.getOpeningFineMgTx(
      conn,
      firmId,
      fyId,
      metal
    );

    // 2. Purchase Fine (items bought for resale only — NEVER JOB_WORK_RETURN or old_metal_lots)
    const purchaseFineMg =
      itemRepository.sumFineCreatedTx(
        conn,
        firmId,
        metal,
        'CUSTOMER_OLD_ORNAMENTS',
        startDate,
        endDate
      ) +
      itemRepository.sumFineCreatedTx(
        conn,
        firmId,
        metal,
        'SUPPLIER_PURCHASE',
        startDate,
        endDate
      );

    // 3. Opening Item Fine (Phase 2 seam P2-19: items.metal_source = 'OPENING_BALANCE' in FY)
    const openingItemFineMg = itemRepository.sumFineCreatedTx(
      conn,
      firmId,
      metal,
      'OPENING_BALANCE',
      startDate,
      endDate
    );

    // 4. Old Metal Intake Fine: raw URD & in-sale old metal lots (not MELT_OUTPUT / REFINERY_OUTPUT, not VOIDED)
    const allFirmLots = oldMetalLotRepository.findByFirmId(conn, firmId) as OldMetalLot[];
    let oldMetalIntakeFineMg = 0;
    for (const lot of allFirmLots) {
      if (
        lot.metal === metal &&
        lot.status !== 'VOIDED' &&
        lot.metalSource !== 'MELT_OUTPUT' &&
        lot.metalSource !== 'REFINERY_OUTPUT' &&
        isDateInRange(lot.receivedDate, startDate, endDate)
      ) {
        oldMetalIntakeFineMg += Number(lot.fineWeightMg ?? 0);
      }
    }

    // 5, 9, 10, 14, 16. Fine Stock Movement event terms in FY
    const stockRows = (conn
      .select({
        direction: fineStockMovements.direction,
        movementType: fineStockMovements.movementType,
        fineWeightMg: fineStockMovements.fineWeightMg,
        movementDate: fineStockMovements.movementDate,
      })
      .from(fineStockMovements)
      .where(
        and(
          eq(fineStockMovements.firmId, firmId),
          eq(fineStockMovements.metal, metal)
        )
      )
      .all() || []) as Array<{
      direction: string;
      movementType: string;
      fineWeightMg: number;
      movementDate: string;
    }>;

    let openingFineStockMg = 0;
    let refineryOutputFineMg = 0;
    let purchasedFineMg = 0;
    let karigarCreditPaidFineMg = 0;
    let supplierMetalGivenFineMg = 0;

    for (const m of stockRows) {
      if (!isDateInRange(m.movementDate, startDate, endDate)) continue;
      const wt = Number(m.fineWeightMg ?? 0);

      switch (m.movementType) {
        case 'OPENING':
          openingFineStockMg += wt;
          break;
        case 'OPENING_REVERSAL':
          openingFineStockMg -= wt;
          break;
        case 'REFINERY_RECEIPT':
          refineryOutputFineMg += wt;
          break;
        case 'PURCHASE_RECEIPT':
          // FIX-P4-PURCHFINE-1 (v1.32)
          purchasedFineMg += wt;
          break;
        case 'PAID_TO_KARIGAR':
          // FIX-P4-KPAY-1 (v1.35)
          karigarCreditPaidFineMg += wt;
          break;
        case 'KARIGAR_PAYMENT_REVERSAL':
          // FIX-P4-KPAYREV-1 (v1.36)
          karigarCreditPaidFineMg -= wt;
          break;
        case 'GIVEN_TO_SUPPLIER':
          // FIX-P4-FINESTOCK-1 (v1.31)
          supplierMetalGivenFineMg += wt;
          break;
        case 'SUPPLIER_PAYMENT_REVERSAL':
          supplierMetalGivenFineMg -= wt;
          break;
        default:
          break;
      }
    }

    // 6. Melt Input Fine: SUM(melt_batch_inputs.input_fine_mg) for melt_date in FY, status <> CANCELLED
    const meltInputRows = (conn
      .select({
        inputFineMg: meltBatchInputs.inputFineMg,
        meltDate: meltBatches.meltDate,
      })
      .from(meltBatchInputs)
      .innerJoin(meltBatches, eq(meltBatchInputs.batchId, meltBatches.id))
      .where(
        and(
          eq(meltBatches.firmId, firmId),
          eq(meltBatches.metal, metal),
          ne(meltBatches.status, 'CANCELLED')
        )
      )
      .all() || []) as Array<{ inputFineMg: number; meltDate: string }>;

    let meltInputFineMg = 0;
    for (const row of meltInputRows) {
      if (isDateInRange(row.meltDate, startDate, endDate)) {
        meltInputFineMg += Number(row.inputFineMg ?? 0);
      }
    }

    // 7. Melt Output Fine: SUM(melt_batches.output_fine_weight_mg) for CLOSED batches with closed_at in FY
    const closedMelts = (conn
      .select({
        outputFineWeightMg: meltBatches.outputFineWeightMg,
        closedAt: meltBatches.closedAt,
      })
      .from(meltBatches)
      .where(
        and(
          eq(meltBatches.firmId, firmId),
          eq(meltBatches.metal, metal),
          eq(meltBatches.status, 'CLOSED')
        )
      )
      .all() || []) as Array<{ outputFineWeightMg: number | null; closedAt: string | null }>;

    let meltOutputFineMg = 0;
    for (const row of closedMelts) {
      if (isDateInRange(row.closedAt, startDate, endDate)) {
        meltOutputFineMg += Number(row.outputFineWeightMg ?? 0);
      }
    }

    // 8. Refinery Input Fine: SUM(refinery_batch_lots.input_fine_mg) for status <> CANCELLED, created_at in FY
    const refineryInputRows = (conn
      .select({
        inputFineMg: refineryBatchLots.inputFineMg,
        createdAt: refineryBatchLots.createdAt,
      })
      .from(refineryBatchLots)
      .innerJoin(refineryBatches, eq(refineryBatchLots.batchId, refineryBatches.id))
      .where(
        and(
          eq(refineryBatches.firmId, firmId),
          eq(refineryBatches.metal, metal),
          ne(refineryBatches.status, 'CANCELLED')
        )
      )
      .all() || []) as Array<{ inputFineMg: number; createdAt: string }>;

    let refineryInputFineMg = 0;
    for (const row of refineryInputRows) {
      if (isDateInRange(row.createdAt, startDate, endDate)) {
        refineryInputFineMg += Number(row.inputFineMg ?? 0);
      }
    }

    // 11, 13, 15. Karigar Ledger terms in FY (shared 100%-purity rule; NO LABOUR_IN_METAL firm term)
    const ledgerRows = (conn
      .select({
        type: karigarLedger.type,
        weightMg: karigarLedger.weightMg,
        purityPct: karigarLedger.purityPct,
        fyId: karigarLedger.fyId,
      })
      .from(karigarLedger)
      .where(
        and(
          eq(karigarLedger.firmId, firmId),
          eq(karigarLedger.fyId, fyId),
          eq(karigarLedger.metal, metal)
        )
      )
      .all() || []) as Array<{
      type: string;
      weightMg: number;
      purityPct: number;
      fyId: string | null;
    }>;

    let karigarReturnFineMg = 0;
    let karigarIssueFineMg = 0;
    let karigarIssueReversalFineMg = 0;

    for (const entry of ledgerRows) {
      const wt = Number(entry.weightMg ?? 0);
      const purity = Number(entry.purityPct ?? 0);

      switch (entry.type) {
        case 'METAL_IN':
          karigarReturnFineMg += resolveFineWeightMg(wt, purity, metal).fineWeightMg;
          break;
        case 'METAL_OUT':
          karigarIssueFineMg += resolveFineWeightMg(wt, purity, metal).fineWeightMg;
          break;
        case 'METAL_OUT_REVERSAL':
          karigarIssueReversalFineMg += resolveFineWeightMg(wt, purity, metal).fineWeightMg;
          break;
        default:
          // LABOUR_IN_METAL intentionally excluded at firm level (FIX-P4-FINEBAL-1 v1.26)
          break;
      }
    }

    // 12. Sale Fine: fine weight of sold items on POSTED sale invoices in this FY (excluding returned items)
    const soldRows = (conn
      .select({
        fineWeightMg: items.fineWeightMg,
      })
      .from(saleInvoiceItems)
      .innerJoin(saleInvoices, eq(saleInvoiceItems.invoiceId, saleInvoices.id))
      .innerJoin(items, eq(saleInvoiceItems.stockLotId, items.id))
      .where(
        and(
          eq(saleInvoices.firmId, firmId),
          eq(saleInvoices.fyId, fyId),
          eq(saleInvoices.status, 'POSTED'),
          eq(items.firmId, firmId),
          eq(items.metal, metal),
          eq(items.status, 'SOLD')
        )
      )
      .all() || []) as Array<{ fineWeightMg: number }>;

    let saleFineMg = 0;
    for (const row of soldRows) {
      saleFineMg += Number(row.fineWeightMg ?? 0);
    }

    // Exact 16-term STEP 8 formula (Decimal.js)
    const currentFineBalanceMg = new Decimal(openingFineBalanceMg)
      .plus(purchaseFineMg)
      .plus(openingItemFineMg)
      .plus(oldMetalIntakeFineMg)
      .plus(openingFineStockMg)
      .minus(meltInputFineMg)
      .plus(meltOutputFineMg)
      .minus(refineryInputFineMg)
      .plus(refineryOutputFineMg)
      .plus(purchasedFineMg)
      .plus(karigarReturnFineMg)
      .minus(saleFineMg)
      .minus(karigarIssueFineMg)
      .minus(karigarCreditPaidFineMg)
      .plus(karigarIssueReversalFineMg)
      .minus(supplierMetalGivenFineMg)
      .toNumber();

    return {
      metal,
      openingFineBalanceMg,
      purchaseFineMg,
      openingItemFineMg,
      oldMetalIntakeFineMg,
      openingFineStockMg,
      meltInputFineMg,
      meltOutputFineMg,
      refineryInputFineMg,
      refineryOutputFineMg,
      purchasedFineMg,
      karigarReturnFineMg,
      saleFineMg,
      karigarIssueFineMg,
      karigarCreditPaidFineMg,
      karigarIssueReversalFineMg,
      supplierMetalGivenFineMg,
      currentFineBalanceMg,
    };
  },

  async getFineBalanceBreakdown(
    firmId: string,
    fyId: string,
    metal: Phase4Metal,
    customTx?: DrizzleTransaction
  ): Promise<FineBalanceBreakdown> {
    return this.getFineBalanceBreakdownTx(customTx ?? null, firmId, fyId, metal);
  },

  /**
   * STEP 10: getFineBalance(firmId, fyId, metal): Promise<number>
   * Returns current derived fine balance in milligrams for firm + FY + metal.
   */
  async getFineBalance(
    firmId: string,
    fyId: string,
    metal: Phase4Metal,
    customTx?: DrizzleTransaction
  ): Promise<number> {
    const breakdown = this.getFineBalanceBreakdownTx(customTx ?? null, firmId, fyId, metal);
    return breakdown.currentFineBalanceMg;
  },

  /**
   * STEP 10 (FIX-P4-PROFIT-1 v1.31):
   * Detailed result for a refinery batch (grams, rupees, signed loss/gain, profit).
   */
  async getRefineryBatchResult(
    batchId: string,
    firmId: string
  ): Promise<RefineryBatchResult> {
    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!batchId) throw new Error(ERR.REFINERY_BATCH_NOT_FOUND);

    const batch = refineryBatchRepository.getBatchById(batchId, firmId);
    if (!batch) {
      throw new Error(ERR.REFINERY_BATCH_NOT_FOUND);
    }

    const inputNetWeightMg = batch.totalInputNetWeightMg ?? 0;
    const inputFineMg = batch.totalInputFineMg ?? 0;
    const totalOutputFineMg = batch.totalOutputFineMg ?? null;

    const gainLossMg =
      batch.status === 'CLOSED'
        ? (batch.gainLossMg ?? (totalOutputFineMg !== null ? totalOutputFineMg - inputFineMg : null))
        : totalOutputFineMg !== null
          ? totalOutputFineMg - inputFineMg
          : null;

    const yieldPct =
      inputFineMg > 0 && totalOutputFineMg !== null
        ? new Decimal(totalOutputFineMg)
            .dividedBy(inputFineMg)
            .times(100)
            .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
            .toNumber()
        : null;

    const costNotRecorded = batch.totalInputCostPaise === null;
    const profitPaise =
      batch.status === 'CLOSED'
        ? batch.profitPaise
        : !costNotRecorded && batch.totalValuePaise !== null
          ? batch.totalValuePaise - batch.totalInputCostPaise!
          : null;

    return {
      batchId: batch.id,
      firmId: batch.firmId,
      supplierId: batch.supplierId,
      metal: batch.metal,
      status: batch.status,
      settlementMode: batch.settlementMode,
      sentDate: batch.sentDate,
      receivedDate: batch.receivedDate,
      inputNetWeightMg,
      inputFineMg,
      inputCostPaise: batch.totalInputCostPaise,
      outputNetWeightMg: batch.outputNetWeightMg,
      testedPurityPct: batch.testedPurityPct,
      totalOutputFineMg,
      metalFineMg: batch.metalFineMg ?? 0,
      cashFineMg: batch.cashFineMg ?? 0,
      ratePerGramPaise: batch.ratePerGramPaise,
      totalValuePaise: batch.totalValuePaise,
      cashValuePaise: batch.cashValuePaise,
      refineryLossNetMg: batch.refineryLossNetMg,
      gainLossMg,
      yieldPct,
      profitPaise,
      costNotRecorded,
    };
  },

  /**
   * STEP 10 (FIX-P4-PROFIT-1 v1.31):
   * Walks raw URD / old-metal lot -> optional melt batch -> refinery batch chain.
   * Allocates batch value/cost/profit to lots by shareRatio (batch totals remain authoritative).
   */
  async getUrdToFineChain(
    firmId: string,
    fyId: string,
    metal: Phase4Metal,
    range?: { from: string; to: string }
  ): Promise<UrdToFineChain[]> {
    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);

    const conn = getDb();
    let startDate = range?.from ? isoDateOnly(range.from) : '0000-01-01';
    let endDate = range?.to ? isoDateOnly(range.to) : '9999-12-31';

    if (!range && fyId) {
      const fyRow = conn
        .select({ startDate: financialYears.startDate, endDate: financialYears.endDate })
        .from(financialYears)
        .where(and(eq(financialYears.id, fyId), eq(financialYears.firmId, firmId)))
        .get() as { startDate: string; endDate: string } | undefined;
      if (fyRow) {
        startDate = isoDateOnly(fyRow.startDate);
        endDate = isoDateOnly(fyRow.endDate);
      }
    }

    const firmLots = oldMetalLotRepository.findByFirmId(conn, firmId) as OldMetalLot[];
    const rawLots = firmLots.filter(
      (l) =>
        l.metal === metal &&
        l.status !== 'VOIDED' &&
        l.metalSource !== 'MELT_OUTPUT' &&
        l.metalSource !== 'REFINERY_OUTPUT' &&
        isDateInRange(l.receivedDate, startDate, endDate)
    );

    const chains: UrdToFineChain[] = [];

    for (const rawLot of rawLots) {
      // Optional melt step
      const meltInput = meltBatchRepository.getBatchInputByLotId(conn, rawLot.id);
      const meltBatch =
        meltInput ? meltBatchRepository.getBatchById(conn, meltInput.batchId, firmId) : null;
      const activeMelt = meltBatch && meltBatch.status !== 'CANCELLED' ? meltBatch : null;

      // Lot sent to refinery is either the melt output lot or the raw lot directly
      const refineryCandidateLotId = activeMelt?.outputLotId ?? rawLot.id;
      const refLotRow = refineryBatchRepository.getBatchLotByLot(refineryCandidateLotId);
      const refBatch =
        refLotRow ? refineryBatchRepository.getBatchById(conn, refLotRow.batchId, firmId) : null;
      const activeRef = refBatch && refBatch.status !== 'CANCELLED' ? refBatch : null;

      const shareRatio = activeRef && refLotRow ? (refLotRow.shareRatio ?? null) : null;
      const refInputFineMg = activeRef && refLotRow ? refLotRow.inputFineMg : null;
      const refOutputFineMg = activeRef && refLotRow ? (refLotRow.outputFineMg ?? null) : null;

      const purityGainMg =
        refOutputFineMg !== null && refInputFineMg !== null
          ? refOutputFineMg - refInputFineMg
          : null;
      const endToEndGainMg =
        refOutputFineMg !== null ? refOutputFineMg - rawLot.fineWeightMg : null;

      const allocatedValuePaise =
        activeRef && activeRef.totalValuePaise !== null && shareRatio !== null
          ? new Decimal(activeRef.totalValuePaise)
              .times(shareRatio)
              .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
              .toNumber()
          : null;

      const allocatedCostPaise =
        activeRef && activeRef.totalInputCostPaise !== null && shareRatio !== null
          ? new Decimal(activeRef.totalInputCostPaise)
              .times(shareRatio)
              .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
              .toNumber()
          : (rawLot.totalAmountPaise ?? null);

      const costNotRecorded = allocatedCostPaise === null;
      const allocatedProfitPaise =
        !costNotRecorded && allocatedValuePaise !== null
          ? allocatedValuePaise - allocatedCostPaise!
          : null;

      chains.push({
        urdLotId: rawLot.id,
        urdPurchaseId: (rawLot as any).urdPurchaseId ?? null,
        metal,
        urdNetWeightMg: rawLot.grossWeightMg,
        urdPurityPct: rawLot.purityPercent,
        urdFineMg: rawLot.fineWeightMg,
        urdCostPaise: rawLot.totalAmountPaise ?? null,
        meltBatchId: activeMelt?.id ?? null,
        meltOutputLotId: activeMelt?.outputLotId ?? null,
        meltOutputNetWeightMg: activeMelt?.outputGrossWeightMg ?? null,
        meltOutputFineMg: activeMelt?.outputFineWeightMg ?? null,
        meltLossNetMg: activeMelt?.meltLossNetMg ?? null,
        meltLossFineMg: activeMelt?.meltLossFineMg ?? null,
        refineryBatchId: activeRef?.id ?? null,
        settlementMode: activeRef?.settlementMode ?? null,
        shareRatio,
        refineryInputNetMg: activeRef && refLotRow ? refLotRow.inputNetWeightMg : null,
        refineryInputFineMg: refInputFineMg,
        refineryLossNetMg: activeRef?.refineryLossNetMg ?? null,
        testedPurityPct: activeRef?.testedPurityPct ?? null,
        refineryOutputFineMg: refOutputFineMg,
        purityGainMg,
        endToEndGainMg,
        allocatedValuePaise,
        allocatedCostPaise,
        allocatedProfitPaise,
        costNotRecorded,
      });
    }

    return chains;
  },

  /**
   * STEP 10: Thin wrappers over Phase 2 FineStockService (STEP 6A / D23)
   */
  async getFineStockBalance(firmId: string, metal: Phase4Metal): Promise<number> {
    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    return fineStockService.getBalanceTx(getDb(), firmId, metal);
  },

  async listFineStockMovements(
    firmId: string,
    metal: Phase4Metal,
    range?: { from?: string; to?: string }
  ) {
    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    return fineStockService.listMovements(firmId, metal, range);
  },

  /**
   * STEP 10 (FIX-P4-KBAL-1 / v1.35):
   * Delegates per-metal cross-FY karigar balance to KarigarFlowService (zero duplication).
   */
  async getKarigarMetalBalance(
    karigarId: string,
    firmId: string,
    metal: Phase4Metal
  ): Promise<KarigarMetalBalance> {
    return karigarFlowService.getKarigarMetalBalance(karigarId, firmId, metal);
  },

  /**
   * STEP 8 / STEP 10 — METAL LOCATION SUMMARY
   * - IN HAND: old_metal_lots status IN ('RECEIVED','PENDING') (FIX-P4-INHAND-1; excludes ISSUED_TO_KARIGAR & GIVEN_TO_SUPPLIER)
   * - FINE STOCK: FineStockService.getBalanceTx for GOLD and SILVER (D23)
   * - AT REFINERY: status = 'SENT_TO_REFINERY'
   * - WITH KARIGAR: karigar_ledger per-karigar per-metal balances (REVIEW-3: NEVER sum ISSUED_TO_KARIGAR lots)
   * - CONSUMED (MELT): status = 'SENT_TO_MELT'
   * - SETTLED (REFINERY): status = 'SETTLED'
   */
  async getMetalLocationSummary(
    firmId: string,
    _fyId?: string,
    customTx?: DrizzleTransaction
  ): Promise<MetalLocationSummary> {
    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);

    const conn = getDb(customTx);
    const lots = oldMetalLotRepository.findByFirmId(conn, firmId) as OldMetalLot[];

    const inHand: MetalLocationBucket = { grossWeightMg: 0, fineWeightMg: 0, lotCount: 0 };
    const atRefinery: MetalLocationBucket = { grossWeightMg: 0, fineWeightMg: 0, lotCount: 0 };
    const consumedMelt: MetalLocationBucket = { grossWeightMg: 0, fineWeightMg: 0, lotCount: 0 };
    const settledRefinery: MetalLocationBucket = { grossWeightMg: 0, fineWeightMg: 0, lotCount: 0 };

    for (const lot of lots) {
      if (lot.status === 'VOIDED') continue;
      const grossMg = Number(lot.grossWeightMg ?? 0);
      const fineMg = Number(lot.fineWeightMg ?? 0);

      switch (lot.status) {
        case 'RECEIVED':
        case 'PENDING':
          // FIX-P4-INHAND-1 v1.27: RECEIVED + PENDING (raw URD and MELT_OUTPUT lots)
          inHand.grossWeightMg += grossMg;
          inHand.fineWeightMg += fineMg;
          inHand.lotCount += 1;
          break;
        case 'SENT_TO_REFINERY':
          atRefinery.grossWeightMg += grossMg;
          atRefinery.fineWeightMg += fineMg;
          atRefinery.lotCount += 1;
          break;
        case 'SENT_TO_MELT':
          consumedMelt.grossWeightMg += grossMg;
          consumedMelt.fineWeightMg += fineMg;
          consumedMelt.lotCount += 1;
          break;
        case 'SETTLED':
          settledRefinery.grossWeightMg += grossMg;
          settledRefinery.fineWeightMg += fineMg;
          settledRefinery.lotCount += 1;
          break;
        default:
          // ISSUED_TO_KARIGAR and GIVEN_TO_SUPPLIER intentionally excluded
          break;
      }
    }

    // FINE STOCK (v1.31 / D23)
    const goldFineWeightMg = fineStockService.getBalanceTx(conn, firmId, 'GOLD');
    const silverFineWeightMg = fineStockService.getBalanceTx(conn, firmId, 'SILVER');
    const fineStock: FineStockLocationBucket = {
      goldFineWeightMg,
      silverFineWeightMg,
      totalFineWeightMg: goldFineWeightMg + silverFineWeightMg,
    };

    // WITH KARIGAR: Phase 3 karigarLedgerRepository.getMetalBalanceByMetal (REVIEW-3, 100%-rule)
    const karigars = (conn
      .select({ id: karigar.id, name: karigar.name })
      .from(karigar)
      .where(eq(karigar.firmId, firmId))
      .all() || []) as Array<{ id: string; name: string }>;

    let totalWithKarigarFineMg = 0;
    const perKarigar: KarigarMetalLocationBucket['perKarigar'] = [];

    for (const k of karigars) {
      const bal = karigarLedgerRepository.getMetalBalanceByMetal(firmId, k.id, conn);
      for (const m of ['GOLD', 'SILVER'] as const) {
        const fineMg = Number(bal?.[m] ?? 0);
        if (fineMg !== 0) {
          totalWithKarigarFineMg += fineMg;
          perKarigar.push({
            karigarId: k.id,
            karigarName: k.name,
            metal: m,
            fineWeightMg: fineMg,
          });
        }
      }
    }

    const uniqueKarigars = new Set(perKarigar.map((p) => p.karigarId));
    const withKarigar: KarigarMetalLocationBucket = {
      fineWeightMg: totalWithKarigarFineMg,
      karigarCount: uniqueKarigars.size,
      perKarigar,
    };

    const totalFineWeightMg =
      inHand.fineWeightMg +
      fineStock.totalFineWeightMg +
      atRefinery.fineWeightMg +
      withKarigar.fineWeightMg;

    return {
      inHand,
      fineStock,
      atRefinery,
      withKarigar,
      consumedMelt,
      settledRefinery,
      totalFineWeightMg,
    };
  },
};
