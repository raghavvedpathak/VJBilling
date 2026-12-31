// services/phase4/refineryBatchService.ts
// Phase 4: Metal Intelligence Layer v1.38 — Refinery Batch Service
// 4-Stage Lifecycle: CREATE -> SEND -> RECEIVE (CASH/METAL/BOTH) -> SETTLE / CLOSE (+ CANCEL)
// Enforces: FIX-P4-SYNC-1, FIX-P4-SAFETX-1, ESLINT-DECIMAL, G41, D17, D19, D21, D22, D23, D27,
//           FIX-P4-MGINPUT-1, FIX-P4-REFLINK-1, FIX-P4-PROFIT-1, FIX-P4-BATCHCANCEL-1

import Decimal from 'decimal.js';
import { safeTransaction } from '@/db/safeTransaction';
import { ERR } from '@/constants/errorCodes';
import { refineryBatchRepository } from '@/repositories/phase4/refineryBatchRepository';
import { meltBatchRepository } from '@/repositories/phase4/meltBatchRepository';
import { oldMetalLotRepository } from '@/repositories/phase2/oldMetalLotRepository';
import { supplierRepository } from '@/repositories/phase3/supplierRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { fyService } from '@/services/phase1/fyService';
import { oldMetalLotService } from '@/services/phase2/oldMetalLotService';
import { fineStockService } from '@/services/phase2/fineStockService';
import { paymentService } from '@/services/phase3/paymentService';
import { resolveFineWeightMg } from '@/utils/purity.constants';
import { sanitizeText } from '@/utils/sanitize';
import { now } from '@/utils/now';
import type { DrizzleTransaction, OldMetalLot } from '@/types/phase2/phase2.types';
import type {
  Phase4Metal,
  RefineryBatch,
  RefineryBatchLot,
  CreateRefineryBatchInput,
  ReceiveRefineryInput,
  SettlementResult,
  BatchAnalytics,
  RefineryGainLossReport,
} from '@/types/phase4/phase4.types';

function isPositiveWholeMg(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function isNonNegativeWholeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isValidPurity(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 100;
}

/**
 * Largest-remainder allocation of totalOutputFineMg across batch lots by shareRatio.
 * Guarantees SUM(outputFineMg) === totalOutputFineMg EXACTLY (FIX-P4-REFLINK-1).
 */
function allocateLotOutputFineMg(
  batchLots: RefineryBatchLot[],
  totalOutputFineMg: number
): Map<string, number> {
  const allocations = new Map<string, number>();
  if (batchLots.length === 0) return allocations;

  const entries = batchLots.map((lot, idx) => {
    const exact = new Decimal(lot.shareRatio ?? 0).times(totalOutputFineMg);
    const floorVal = exact.floor().toNumber();
    const remainder = exact.minus(floorVal);
    return { id: lot.id, idx, floorVal, remainder };
  });

  const allocatedSum = entries.reduce((acc, e) => acc + e.floorVal, 0);
  const delta = totalOutputFineMg - allocatedSum;

  if (delta > 0) {
    const byDescRemainder = [...entries].sort((a, b) => {
      const cmp = b.remainder.comparedTo(a.remainder);
      return cmp !== 0 ? cmp : a.idx - b.idx;
    });
    for (let i = 0; i < delta; i++) {
      byDescRemainder[i % byDescRemainder.length].floorVal += 1;
    }
  } else if (delta < 0) {
    const byAscRemainder = [...entries].sort((a, b) => {
      const cmp = a.remainder.comparedTo(b.remainder);
      return cmp !== 0 ? cmp : b.idx - a.idx;
    });
    let remaining = -delta;
    let cursor = 0;
    while (remaining > 0 && cursor < byAscRemainder.length * 2) {
      const target = byAscRemainder[cursor % byAscRemainder.length];
      if (target.floorVal > 0) {
        target.floorVal -= 1;
        remaining -= 1;
      }
      cursor += 1;
    }
  }

  for (const e of entries) {
    allocations.set(e.id, e.floorVal);
  }
  return allocations;
}

function computeFineValuePaise(fineMg: number, ratePerGramPaise: number): number {
  return new Decimal(fineMg)
    .dividedBy(1000)
    .times(ratePerGramPaise)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .toNumber();
}

function extractId(result: string | { id: string }): string {
  return typeof result === 'string' ? result : result.id;
}

function computeMetalRoundingDeltaMg(
  netWeightMg: number,
  purityPct: number,
  resolved: {
    fineWeightMg: number;
    purityRoundingDeltaMg?: number;
    roundingDeltaMg?: number;
    roundingDelta?: number;
  }
): number {
  if (typeof resolved.purityRoundingDeltaMg === 'number') {
    return Math.abs(resolved.purityRoundingDeltaMg);
  }
  if (typeof resolved.roundingDeltaMg === 'number') {
    return Math.abs(resolved.roundingDeltaMg);
  }
  if (typeof resolved.roundingDelta === 'number') {
    return Math.abs(resolved.roundingDelta);
  }
  const exact = new Decimal(netWeightMg).times(purityPct).dividedBy(100);
  return new Decimal(resolved.fineWeightMg)
    .minus(exact)
    .abs()
    .toDecimalPlaces(0, Decimal.ROUND_CEIL)
    .toNumber();
}

export const refineryBatchService = {
  /**
   * STAGE 1 — CREATE (Step 5)
   * Validates REFINERY supplier, atomically re-validates lots via findEligibleLotsTx (D17),
   * computes shareRatio with Decimal.js + correction loop, transitions lots via updateOldMetalLotStatusTx.
   */
  async createRefineryBatch(
    input: CreateRefineryBatchInput,
    firmId: string
  ): Promise<RefineryBatch> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!input.supplierId) throw new Error(ERR.SUPPLIER_NOT_REFINERY);
    if (input.metal !== 'GOLD' && input.metal !== 'SILVER') {
      throw new Error(ERR.OLD_METAL_TYPE_INVALID);
    }
    if (!input.lotIds || input.lotIds.length === 0) {
      throw new Error(ERR.REFINERY_BATCH_NO_LOTS);
    }
    if (new Set(input.lotIds).size !== input.lotIds.length) {
      throw new Error(ERR.INVALID_LOT_SOURCE);
    }

    const sanitizedNotes = input.notes ? sanitizeText(input.notes) : null;

    return safeTransaction((tx) => {
      // 1. Validate supplier has type === 'REFINERY'
      const supplier = supplierRepository.findById(tx, firmId, input.supplierId);
      if (!supplier || supplier.type !== 'REFINERY') {
        throw new Error(ERR.SUPPLIER_NOT_REFINERY);
      }

      // 2. Atomic eligibility validation (D17 sole permitted direct read)
      const eligibleLots = refineryBatchRepository.findEligibleLotsTx(
        tx,
        firmId,
        input.metal,
        input.lotIds
      );
      const eligibleMap = new Map<string, OldMetalLot>();
      for (const lot of eligibleLots) {
        eligibleMap.set(lot.id, lot);
      }

      if (eligibleMap.size !== input.lotIds.length) {
        // Distinguish mixed-metal selection (REFINERY_MIXED_METAL) vs ineligible lot (INVALID_LOT_SOURCE)
        const firmLots = oldMetalLotRepository.findByFirmId(tx, firmId) as OldMetalLot[];
        const firmLotMap = new Map<string, OldMetalLot>();
        for (const lot of firmLots) {
          firmLotMap.set(lot.id, lot);
        }
        for (const lotId of input.lotIds) {
          if (!eligibleMap.has(lotId)) {
            const candidate = firmLotMap.get(lotId);
            if (candidate && candidate.metal !== input.metal) {
              throw new Error(ERR.REFINERY_MIXED_METAL);
            }
            throw new Error(ERR.INVALID_LOT_SOURCE);
          }
        }
      }

      const selectedLots: OldMetalLot[] = input.lotIds.map((id) => eligibleMap.get(id)!);

      // 3. Read STORED lot values (RED-5 / FIX-P4-LOTDATA-1 / FIX-P4-NETWT-1 / FIX-P4-PROFIT-1)
      let totalInputNetWeightMg = 0;
      let totalInputFineMg = 0;
      const prepared = selectedLots.map((lot) => {
        const inputNetWeightMg = lot.grossWeightMg;
        const inputFineMg = lot.fineWeightMg;
        const inputCostPaise = lot.totalAmountPaise ?? null;
        totalInputNetWeightMg += inputNetWeightMg;
        totalInputFineMg += inputFineMg;
        return { lot, inputNetWeightMg, inputFineMg, inputCostPaise, shareRatio: 0 };
      });

      // 4. Compute shareRatio with Decimal.js + v1.9 post-computation correction loop
      for (const item of prepared) {
        item.shareRatio =
          totalInputFineMg > 0
            ? new Decimal(item.inputFineMg)
                .dividedBy(totalInputFineMg)
                .toDecimalPlaces(8, Decimal.ROUND_HALF_UP)
                .toNumber()
            : 0;
      }

      if (prepared.length > 0 && totalInputFineMg > 0) {
        const totalSR = prepared.reduce(
          (sum, item) => sum.plus(item.shareRatio),
          new Decimal(0)
        );
        if (totalSR.minus(1).abs().greaterThan(0.00001)) {
          const last = prepared[prepared.length - 1];
          last.shareRatio = new Decimal(last.shareRatio)
            .plus(new Decimal(1).minus(totalSR))
            .toDecimalPlaces(8, Decimal.ROUND_HALF_UP)
            .toNumber();
        }
      }

      // 5. Insert refinery_batches row (status = CREATED)
      const batch = refineryBatchRepository.insertBatch(tx, {
        firmId,
        supplierId: input.supplierId,
        metal: input.metal,
        status: 'CREATED',
        notes: sanitizedNotes,
        totalInputNetWeightMg: null,
        totalInputFineMg: null,
        totalInputCostPaise: null,
      });

      // 6. Insert refinery_batch_lots and transition lots through Phase 2 seam P2-7 (FIX-P4-REFPATH-1)
      for (const item of prepared) {
        refineryBatchRepository.insertBatchLot(tx, {
          batchId: batch.id,
          lotId: item.lot.id,
          inputNetWeightMg: item.inputNetWeightMg,
          inputFineMg: item.inputFineMg,
          inputCostPaise: item.inputCostPaise,
          shareRatio: item.shareRatio,
          settled: 0,
        });

        if (item.lot.status === 'RECEIVED') {
          oldMetalLotService.updateOldMetalLotStatusTx(
            tx,
            item.lot.id,
            firmId,
            'PENDING',
            'refinery batch'
          );
        }
        oldMetalLotService.updateOldMetalLotStatusTx(
          tx,
          item.lot.id,
          firmId,
          'SENT_TO_REFINERY',
          batch.id
        );
      }

      // 7. G41 Live Transaction Audit
      auditRepository.log(tx, {
        eventType: 'REFINERY_BATCH_CREATED',
        firmId,
        entityId: batch.id,
        payload: {
          batchId: batch.id,
          supplierId: input.supplierId,
          metal: input.metal,
          lotIds: input.lotIds,
          totalInputNetWeightMg,
          totalInputFineMg,
        },
      });

      return batch;
    });
  },

  /**
   * STAGE 2 — SEND (Step 5)
   * Locks totalInputNetWeightMg, totalInputFineMg, and totalInputCostPaise (NULL if any input cost is NULL).
   */
  async sendRefineryBatch(
    batchId: string,
    sentDate: string,
    firmId: string
  ): Promise<void> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!batchId) throw new Error(ERR.REFINERY_BATCH_NOT_FOUND);
    const resolvedSentDate = sentDate || now().slice(0, 10);

    safeTransaction((tx) => {
      const batch = refineryBatchRepository.getBatchById(tx, batchId, firmId);
      if (!batch) {
        throw new Error(ERR.REFINERY_BATCH_NOT_FOUND);
      }
      if (batch.status !== 'CREATED') {
        throw new Error(ERR.INVALID_REFINERY_BATCH_STATUS);
      }

      // FIX-EMPTY-BATCH v1.8
      const batchLots = refineryBatchRepository.getBatchLots(tx, batchId);
      if (batchLots.length === 0) {
        throw new Error(ERR.REFINERY_BATCH_NO_LOTS);
      }

      const totalInputNetWeightMg = batchLots.reduce((sum, l) => sum + l.inputNetWeightMg, 0);
      const totalInputFineMg = batchLots.reduce((sum, l) => sum + l.inputFineMg, 0);
      const hasNullCost = batchLots.some(
        (l) => l.inputCostPaise === null || l.inputCostPaise === undefined
      );
      const totalInputCostPaise = hasNullCost
        ? null
        : batchLots.reduce((sum, l) => sum + (l.inputCostPaise ?? 0), 0);

      refineryBatchRepository.updateBatch(tx, batchId, firmId, {
        status: 'SENT',
        sentDate: resolvedSentDate,
        totalInputNetWeightMg,
        totalInputFineMg,
        totalInputCostPaise,
      });

      auditRepository.log(tx, {
        eventType: 'REFINERY_BATCH_SENT',
        firmId,
        entityId: batchId,
        payload: {
          batchId,
          sentDate: resolvedSentDate,
          totalInputNetWeightMg,
          totalInputFineMg,
          totalInputCostPaise,
        },
      });
    });
  },

  /**
   * STAGE 3 — RECEIVE (Step 5 — v1.31 CASH / METAL / BOTH + v1.37 FIX-P4-MGINPUT-1)
   * No yield guard (D22). Records fine stock IN for METAL/BOTH and Phase 3 cash receipt for CASH/BOTH.
   * Auto-allocates refinery_batch_lots.outputFineMg via largest-remainder summing to F exactly.
   */
  async receiveRefineryOutput(
    batchId: string,
    input: ReceiveRefineryInput,
    firmId: string
  ): Promise<void> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!batchId) throw new Error(ERR.REFINERY_BATCH_NOT_FOUND);

    // FIX-P4-MGINPUT-1 (v1.37): whole mg > 0 required at entry
    if (!isPositiveWholeMg(input.outputNetWeightMg)) {
      throw new Error(ERR.REFINERY_OUTPUT_WEIGHT_INVALID);
    }
    if (!isValidPurity(input.testedPurityPct)) {
      throw new Error(ERR.REFINERY_OUTPUT_PURITY_INVALID);
    }
    if (
      input.settlementMode !== 'CASH' &&
      input.settlementMode !== 'METAL' &&
      input.settlementMode !== 'BOTH'
    ) {
      throw new Error(ERR.REFINERY_RECEIVE_INPUT_INVALID);
    }
    if (input.settlementMode === 'BOTH') {
      if (!input.metal) {
        throw new Error(ERR.REFINERY_RECEIVE_INPUT_INVALID);
      }
      if (!isPositiveWholeMg(input.metal.netWeightMg)) {
        throw new Error(ERR.REFINERY_OUTPUT_WEIGHT_INVALID);
      }
      if (!isValidPurity(input.metal.purityPct)) {
        throw new Error(ERR.REFINERY_OUTPUT_PURITY_INVALID);
      }
    }
    if (
      input.ratePerGramPaise !== undefined &&
      input.ratePerGramPaise !== null &&
      !isPositiveWholeMg(input.ratePerGramPaise)
    ) {
      throw new Error(ERR.REFINERY_RATE_REQUIRED);
    }

    const receivedDate = input.receivedDate || now().slice(0, 10);

    // Non-tx pre-read to determine whether cash is due so fyId is resolved BEFORE safeTransaction (FIX-P4-SYNC-1)
    let resolvedFyId: string | null = null;
    const preBatch = refineryBatchRepository.getBatchById(batchId, firmId);
    if (preBatch && (input.settlementMode === 'CASH' || input.settlementMode === 'BOTH')) {
      const preF = resolveFineWeightMg(
        input.outputNetWeightMg,
        input.testedPurityPct,
        preBatch.metal
      ).fineWeightMg;
      let preCashFineMg = preF;
      if (input.settlementMode === 'BOTH' && input.metal) {
        const preMetalF = resolveFineWeightMg(
          input.metal.netWeightMg,
          input.metal.purityPct,
          preBatch.metal
        ).fineWeightMg;
        preCashFineMg = Math.max(preF - preMetalF, 0);
      }
      if (preCashFineMg > 0) {
        resolvedFyId = await fyService.resolveTransactionFyId(firmId, receivedDate);
      }
    }

    safeTransaction((tx) => {
      const batch = refineryBatchRepository.getBatchById(tx, batchId, firmId);
      if (!batch) {
        throw new Error(ERR.REFINERY_BATCH_NOT_FOUND);
      }
      if (batch.status !== 'SENT') {
        throw new Error(ERR.REFINERY_BATCH_NOT_SENT);
      }

      // 1. Compute tested fine weight F (100% purity rule applied by Phase 2 helper) and signed net loss
      const totalOutputFineMg = resolveFineWeightMg(
        input.outputNetWeightMg,
        input.testedPurityPct,
        batch.metal
      ).fineWeightMg;

      const refineryLossNetMg = (batch.totalInputNetWeightMg ?? 0) - input.outputNetWeightMg;

      // 2. Compute metalFineMg & cashFineMg per mode (D21)
      let metalFineMg = 0;
      let cashFineMg = 0;
      let metalTakenNetWeightMg = 0;
      let metalTakenPurityPct = 0;

      if (input.settlementMode === 'METAL') {
        metalFineMg = totalOutputFineMg;
        cashFineMg = 0;
        metalTakenNetWeightMg = input.outputNetWeightMg;
        metalTakenPurityPct = input.testedPurityPct;
      } else if (input.settlementMode === 'CASH') {
        metalFineMg = 0;
        cashFineMg = totalOutputFineMg;
      } else {
        // BOTH
        const metalPart = input.metal!;
        const metalResolved = resolveFineWeightMg(
          metalPart.netWeightMg,
          metalPart.purityPct,
          batch.metal
        );
        metalFineMg = metalResolved.fineWeightMg;
        const roundingDelta = computeMetalRoundingDeltaMg(
          metalPart.netWeightMg,
          metalPart.purityPct,
          metalResolved
        );
        if (metalFineMg > totalOutputFineMg + roundingDelta) {
          throw new Error(ERR.REFINERY_METAL_EXCEEDS_TESTED_FINE);
        }
        cashFineMg = Math.max(totalOutputFineMg - metalFineMg, 0);
        metalTakenNetWeightMg = metalPart.netWeightMg;
        metalTakenPurityPct = metalPart.purityPct;
      }

      // 3. Valuation & cash prerequisites
      const ratePerGramPaise = input.ratePerGramPaise ?? null;
      if (cashFineMg > 0 && (ratePerGramPaise === null || ratePerGramPaise <= 0)) {
        throw new Error(ERR.REFINERY_RATE_REQUIRED);
      }
      if (cashFineMg > 0) {
        if (
          input.paymentMode !== 'CASH' &&
          input.paymentMode !== 'BANK' &&
          input.paymentMode !== 'UPI'
        ) {
          throw new Error(ERR.REFINERY_RECEIVE_INPUT_INVALID);
        }
        if (
          (input.paymentMode === 'BANK' || input.paymentMode === 'UPI') &&
          !input.bankAccountId
        ) {
          throw new Error(ERR.REFINERY_RECEIVE_INPUT_INVALID);
        }
        if (!resolvedFyId) {
          throw new Error(ERR.ENTRY_DATE_IN_CLOSED_FY);
        }
      }

      const totalValuePaise =
        ratePerGramPaise !== null
          ? computeFineValuePaise(totalOutputFineMg, ratePerGramPaise)
          : null;
      const cashValuePaise =
        ratePerGramPaise !== null
          ? computeFineValuePaise(cashFineMg, ratePerGramPaise)
          : null;

      // 4. Fine Stock IN + refinery_output_lots (NO old_metal_lots row created — FIX-P4-FINESTOCK-1)
      let fineStockMovementId: string | null = null;
      if (metalFineMg > 0) {
        const movementRes = fineStockService.recordInTx(tx, {
          firmId,
          metal: batch.metal,
          fineWeightMg: metalFineMg,
          movementType: 'REFINERY_RECEIPT',
          movementDate: receivedDate,
          refType: 'REFINERY_BATCH',
          refId: batch.id,
        });
        fineStockMovementId = extractId(movementRes);

        refineryBatchRepository.insertOutputLot(tx, {
          batchId: batch.id,
          fineWeightMg: metalFineMg,
          purityPercent: metalTakenPurityPct,
          grossWeightMg: metalTakenNetWeightMg,
          fineStockMovementId,
          receivedDate,
        });
      }

      // 5. Phase 3 Refinery Cash Receipt (MONEY_IN, no supplier ledger row — FIX-P3-REFCASH-1 / D27)
      let cashPaymentId: string | null = null;
      if (cashFineMg > 0 && cashValuePaise !== null && cashValuePaise > 0) {
        const paymentRes = paymentService.recordRefineryCashReceiptTx(tx, {
          firmId,
          fyId: resolvedFyId!,
          supplierId: batch.supplierId,
          amountPaise: cashValuePaise,
          mode: input.paymentMode!,
          bankAccountId: input.paymentMode === 'CASH' ? null : (input.bankAccountId ?? null),
          paymentDate: receivedDate,
          refineryBatchId: batch.id,
        });
        cashPaymentId = extractId(paymentRes);
      }

      // 6. Auto-allocate refinery_batch_lots.outputFineMg (largest-remainder summing to F exactly)
      const batchLots = refineryBatchRepository.getBatchLots(tx, batchId);
      const allocations = allocateLotOutputFineMg(batchLots, totalOutputFineMg);
      for (const lotRow of batchLots) {
        refineryBatchRepository.updateBatchLot(tx, lotRow.id, {
          outputFineMg: allocations.get(lotRow.id) ?? 0,
        });
      }

      // 7. Update batch -> RECEIVED
      refineryBatchRepository.updateBatch(tx, batchId, firmId, {
        status: 'RECEIVED',
        receivedDate,
        settlementMode: input.settlementMode,
        outputNetWeightMg: input.outputNetWeightMg,
        testedPurityPct: input.testedPurityPct,
        totalOutputFineMg,
        refineryLossNetMg,
        metalFineMg,
        cashFineMg,
        ratePerGramPaise,
        totalValuePaise,
        cashValuePaise,
        cashPaymentId,
        fineStockMovementId,
      });

      // 8. G41 Live Transaction Audit
      auditRepository.log(tx, {
        eventType: 'REFINERY_OUTPUT_RECEIVED',
        firmId,
        entityId: batchId,
        payload: {
          batchId,
          settlementMode: input.settlementMode,
          outputNetWeightMg: input.outputNetWeightMg,
          testedPurityPct: input.testedPurityPct,
          totalOutputFineMg,
          metalFineMg,
          cashFineMg,
          totalValuePaise,
          cashValuePaise,
        },
      });
    });
  },

  /**
   * STAGE 4 — SETTLE LOT (Step 5)
   * Confirms or adjusts lot outputFineMg, runs >20% advisory variance check,
   * transitions lot to SETTLED via Phase 2 seam P2-7.
   */
  async settleRefineryBatchLot(
    batchId: string,
    lotId: string,
    outputFineMg: number | undefined,
    firmId: string
  ): Promise<SettlementResult> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!batchId) throw new Error(ERR.REFINERY_BATCH_NOT_FOUND);
    if (!lotId) throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);
    if (outputFineMg !== undefined && !isNonNegativeWholeInt(outputFineMg)) {
      throw new Error(ERR.REFINERY_OUTPUT_WEIGHT_INVALID);
    }

    return safeTransaction((tx) => {
      const batch = refineryBatchRepository.getBatchById(tx, batchId, firmId);
      if (!batch) {
        throw new Error(ERR.REFINERY_BATCH_NOT_FOUND);
      }
      if (batch.status !== 'RECEIVED') {
        throw new Error(ERR.REFINERY_BATCH_NOT_RECEIVED);
      }

      const batchLot = refineryBatchRepository.getBatchLotByLotId(tx, batchId, lotId);
      if (!batchLot) {
        throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);
      }
      if (batchLot.settled === 1) {
        throw new Error(ERR.REFINERY_LOT_ALREADY_SETTLED);
      }

      const totalBatchOutput = batch.totalOutputFineMg ?? 0;
      const impliedOutput = new Decimal(batchLot.shareRatio ?? 0)
        .times(totalBatchOutput)
        .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
        .toNumber();

      const resolvedOutputFineMg =
        outputFineMg !== undefined
          ? outputFineMg
          : (batchLot.outputFineMg ?? impliedOutput);

      // SETTLEMENT-VARIANCE v1.9: advisory warning (> 20%), never blocks settlement
      const variancePctDec =
        impliedOutput > 0
          ? new Decimal(resolvedOutputFineMg)
              .minus(impliedOutput)
              .abs()
              .dividedBy(impliedOutput)
              .times(100)
          : resolvedOutputFineMg > 0
            ? new Decimal(100)
            : new Decimal(0);

      const varianceWarning = variancePctDec.greaterThan(20);
      const variancePctNum = variancePctDec
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
        .toNumber();

      if (varianceWarning) {
        auditRepository.log(tx, {
          eventType: 'REFINERY_SETTLEMENT_VARIANCE',
          firmId,
          entityId: lotId,
          payload: {
            impliedOutputMg: impliedOutput,
            actualOutputMg: resolvedOutputFineMg,
            variancePct: variancePctDec.toFixed(2),
          },
        });
      }

      // 1. Update refinery_batch_lots (shareRatio stays read-only)
      refineryBatchRepository.updateBatchLot(tx, batchLot.id, {
        outputFineMg: resolvedOutputFineMg,
        settled: 1,
      });

      // 2. Phase 2 seam P2-7 lot transition -> SETTLED (Phase 2 writes status audit)
      oldMetalLotService.updateOldMetalLotStatusTx(tx, lotId, firmId, 'SETTLED', batchId);

      // 3. G41 Live Transaction Audit
      auditRepository.log(tx, {
        eventType: 'REFINERY_LOT_SETTLED',
        firmId,
        entityId: lotId,
        payload: {
          batchId,
          lotId,
          outputFineMg: resolvedOutputFineMg,
          shareRatio: batchLot.shareRatio ?? 0,
        },
      });

      return varianceWarning
        ? {
            varianceWarning: true,
            variancePct: variancePctNum,
            impliedOutputMg: impliedOutput,
          }
        : {
            varianceWarning: false,
            variancePct: null,
            impliedOutputMg: null,
          };
    });
  },

  /**
   * STAGE 4 — CLOSE BATCH (Step 5)
   * Requires all lots settled === 1 AND SUM(outputFineMg) === totalOutputFineMg EXACTLY.
   * Stores signed gainLossMg and profitPaise (any settlement mode when both values are known).
   */
  async closeRefineryBatch(batchId: string, firmId: string): Promise<void> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!batchId) throw new Error(ERR.REFINERY_BATCH_NOT_FOUND);

    safeTransaction((tx) => {
      const batch = refineryBatchRepository.getBatchById(tx, batchId, firmId);
      if (!batch) {
        throw new Error(ERR.REFINERY_BATCH_NOT_FOUND);
      }
      if (batch.status !== 'RECEIVED') {
        throw new Error(ERR.INVALID_REFINERY_BATCH_STATUS);
      }

      const batchLots = refineryBatchRepository.getBatchLots(tx, batchId);
      if (batchLots.some((l) => l.settled !== 1)) {
        throw new Error(ERR.REFINERY_BATCH_NOT_ALL_SETTLED);
      }

      const totalOutput = batch.totalOutputFineMg ?? 0;
      const lotOutputSum = batchLots.reduce((sum, l) => sum + (l.outputFineMg ?? 0), 0);
      if (lotOutputSum !== totalOutput) {
        throw new Error(ERR.REFINERY_SETTLEMENT_SUM_MISMATCH);
      }

      const totalInput = batch.totalInputFineMg ?? 0;
      const gainLossMg = totalOutput - totalInput;
      const profitPaise =
        batch.totalValuePaise !== null && batch.totalInputCostPaise !== null
          ? batch.totalValuePaise - batch.totalInputCostPaise
          : null;

      const yieldPct =
        totalInput > 0
          ? new Decimal(totalOutput)
              .dividedBy(totalInput)
              .times(100)
              .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
              .toNumber()
          : null;

      refineryBatchRepository.updateBatch(tx, batchId, firmId, {
        status: 'CLOSED',
        gainLossMg,
        profitPaise,
      });

      auditRepository.log(tx, {
        eventType: 'REFINERY_BATCH_CLOSED',
        firmId,
        entityId: batchId,
        payload: {
          batchId,
          totalInputFineMg: totalInput,
          totalOutputFineMg: totalOutput,
          gainLossMg,
          profitPaise,
          yieldPct,
        },
      });
    });
  },

  /**
   * CANCEL BATCH (FIX-P4-BATCHCANCEL-1 v1.35)
   * Allowed only while status === 'CREATED'. Returns all lots to RECEIVED via Phase 2 seam P2-7.
   */
  async cancelRefineryBatch(
    batchId: string,
    reason: string,
    firmId: string
  ): Promise<void> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!batchId) throw new Error(ERR.REFINERY_BATCH_NOT_FOUND);
    const sanitizedReason = sanitizeText(reason);

    safeTransaction((tx) => {
      const batch = refineryBatchRepository.getBatchById(tx, batchId, firmId);
      if (!batch) {
        throw new Error(ERR.REFINERY_BATCH_NOT_FOUND);
      }
      if (batch.status !== 'CREATED') {
        throw new Error(ERR.BATCH_NOT_CANCELLABLE);
      }

      const batchLots = refineryBatchRepository.getBatchLots(tx, batchId);
      for (const lotRow of batchLots) {
        oldMetalLotService.updateOldMetalLotStatusTx(
          tx,
          lotRow.lotId,
          firmId,
          'RECEIVED',
          batchId
        );
      }

      refineryBatchRepository.updateBatch(tx, batchId, firmId, {
        status: 'CANCELLED',
      });

      auditRepository.log(tx, {
        eventType: 'REFINERY_BATCH_CANCELLED',
        firmId,
        entityId: batchId,
        payload: {
          batchId,
          reason: sanitizedReason,
          lotIds: batchLots.map((l) => l.lotId),
        },
      });
    });
  },

  // ─── READ & ANALYTICS HELPERS ────────────────────────────────────────────────

  async getBatchById(batchId: string, firmId: string): Promise<RefineryBatch | null> {
    return refineryBatchRepository.getBatchById(batchId, firmId);
  },

  async listBatches(firmId: string, metal?: Phase4Metal): Promise<RefineryBatch[]> {
    return refineryBatchRepository.listBatches(firmId, metal);
  },

  async getBatchLots(batchId: string): Promise<RefineryBatchLot[]> {
    return refineryBatchRepository.getBatchLots(batchId);
  },

  async getOutputLots(batchId: string) {
    return refineryBatchRepository.getOutputLots(batchId);
  },

  async getBatchLotByLot(lotId: string): Promise<RefineryBatchLot | null> {
    return refineryBatchRepository.getBatchLotByLot(lotId);
  },

  /**
   * STEP 10: Per-batch gain/loss and yield analytics (stored values not recalculated after CLOSE).
   */
  async getBatchAnalytics(batchId: string, firmId: string): Promise<BatchAnalytics> {
    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!batchId) throw new Error(ERR.REFINERY_BATCH_NOT_FOUND);

    const batch = refineryBatchRepository.getBatchById(batchId, firmId);
    if (!batch) {
      throw new Error(ERR.REFINERY_BATCH_NOT_FOUND);
    }

    const totalInput = batch.totalInputFineMg ?? 0;
    const totalOutput = batch.totalOutputFineMg ?? 0;

    let gainLossMg: number | null = null;
    if (batch.status === 'CLOSED') {
      gainLossMg = batch.gainLossMg ?? totalOutput - totalInput;
    } else if (batch.status === 'RECEIVED' || batch.status === 'SETTLED') {
      gainLossMg = totalOutput - totalInput;
    }

    const yieldPct =
      totalInput > 0 && batch.totalOutputFineMg !== null
        ? new Decimal(totalOutput)
            .dividedBy(totalInput)
            .times(100)
            .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
            .toNumber()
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
      totalInputNetWeightMg: batch.totalInputNetWeightMg ?? 0,
      totalInputFineMg: totalInput,
      totalInputCostPaise: batch.totalInputCostPaise,
      outputNetWeightMg: batch.outputNetWeightMg,
      testedPurityPct: batch.testedPurityPct,
      totalOutputFineMg: totalOutput,
      refineryLossNetMg: batch.refineryLossNetMg,
      gainLossMg,
      yieldPct,
      totalValuePaise: batch.totalValuePaise,
      profitPaise: batch.profitPaise,
      notes: batch.notes,
      createdAt: batch.createdAt,
      updatedAt: batch.updatedAt,
    };
  },

  /**
   * STEP 10: Historical gain/loss report across non-cancelled batches.
   */
  async getGainLossReport(
    firmId: string,
    metal?: Phase4Metal
  ): Promise<RefineryGainLossReport> {
    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);

    const batches = refineryBatchRepository
      .listBatches(firmId, metal)
      .filter((b) => b.status !== 'CANCELLED');

    const analyticsList: BatchAnalytics[] = [];
    let totalInputFineMg = 0;
    let totalOutputFineMg = 0;
    let netGainLossMg = 0;

    for (const batch of batches) {
      const input = batch.totalInputFineMg ?? 0;
      const output = batch.totalOutputFineMg ?? 0;

      let gainLossMg: number | null = null;
      if (batch.status === 'CLOSED') {
        gainLossMg = batch.gainLossMg ?? output - input;
        netGainLossMg += gainLossMg;
      } else if (batch.status === 'RECEIVED' || batch.status === 'SETTLED') {
        gainLossMg = output - input;
      }

      totalInputFineMg += input;
      totalOutputFineMg += output;

      const yieldPct =
        input > 0 && batch.totalOutputFineMg !== null
          ? new Decimal(output)
              .dividedBy(input)
              .times(100)
              .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
              .toNumber()
          : null;

      analyticsList.push({
        batchId: batch.id,
        firmId: batch.firmId,
        supplierId: batch.supplierId,
        metal: batch.metal,
        status: batch.status,
        settlementMode: batch.settlementMode,
        sentDate: batch.sentDate,
        receivedDate: batch.receivedDate,
        totalInputNetWeightMg: batch.totalInputNetWeightMg ?? 0,
        totalInputFineMg: input,
        totalInputCostPaise: batch.totalInputCostPaise,
        outputNetWeightMg: batch.outputNetWeightMg,
        testedPurityPct: batch.testedPurityPct,
        totalOutputFineMg: output,
        refineryLossNetMg: batch.refineryLossNetMg,
        gainLossMg,
        yieldPct,
        totalValuePaise: batch.totalValuePaise,
        profitPaise: batch.profitPaise,
        notes: batch.notes,
        createdAt: batch.createdAt,
        updatedAt: batch.updatedAt,
      });
    }

    const overallYieldPct =
      totalInputFineMg > 0 && totalOutputFineMg > 0
        ? new Decimal(totalOutputFineMg)
            .dividedBy(totalInputFineMg)
            .times(100)
            .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
            .toNumber()
        : null;

    return {
      batches: analyticsList,
      totalBatches: analyticsList.length,
      totalInputFineMg,
      totalOutputFineMg,
      netGainLossMg,
      overallYieldPct,
    };
  },

  /**
   * STEP 11A (FIX-P4-HOOKFIGURE-1 + FIX-P4-MELTHOOK-1 v1.31):
   * Synchronous processor-outstanding fine weight per metal:
   *   SUM(refinery_batch_lots.input_fine_mg) for CREATED/SENT refinery batches
   * + SUM(melt_batch_inputs.input_fine_mg)   for CREATED melt batches.
   * RECEIVED refinery batches are excluded because their metal is already in fine_stock_movements.
   */
  getTotalOutstandingFineMgTx(
    tx: DrizzleTransaction,
    firmId: string,
    metal: Phase4Metal
  ): number {
    const refineryPending = refineryBatchRepository.sumOutstandingInputFineByMetalTx(
      tx,
      firmId,
      metal
    );
    const meltOpen = meltBatchRepository.sumOpenInputFineByMetalTx(tx, firmId, metal);
    return refineryPending + meltOpen;
  },

  async getTotalOutstandingFineMg(
    firmId: string,
    metal: Phase4Metal
  ): Promise<number> {
    return safeTransaction((tx) => this.getTotalOutstandingFineMgTx(tx, firmId, metal));
  },
};
