// services/phase4/meltBatchService.ts
// Phase 4: Metal Intelligence Layer v1.38 — Melt Batch Service
// Lifecycle: CREATE -> CLOSE (+ CANCEL)
// Enforces: FIX-P4-SYNC-1, FIX-P4-SAFETX-1, ESLINT-DECIMAL, G41, D19, D20, D22,
//           FIX-P4-MELTNOASSAY-1, FIX-P4-LOTDATA-1, FIX-P4-OLDLOTTX-ARGS-1,
//           FIX-P4-MGINPUT-1, FIX-P4-BATCHCANCEL-1

import Decimal from 'decimal.js';
import { safeTransaction } from '@/db/safeTransaction';
import { ERR } from '@/constants/errorCodes';
import { meltBatchRepository } from '@/repositories/phase4/meltBatchRepository';
import { oldMetalLotRepository } from '@/repositories/phase2/oldMetalLotRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { oldMetalLotService } from '@/services/phase2/oldMetalLotService';
import { sanitizeText } from '@/utils/sanitize';
import { now } from '@/utils/now';
import type { OldMetalLot } from '@/types/phase2/phase2.types';
import type {
  Phase4Metal,
  MeltBatch,
  MeltBatchInput,
  CreateMeltBatchInput,
  CloseMeltBatchInput,
} from '@/types/phase4/phase4.types';

function isPositiveWholeMg(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

export const meltBatchService = {
  /**
   * CREATE MELT BATCH (Step 6)
   * Signatures:
   *   createMeltBatch(lotIds: string[], meltDate: string, firmId: string)
   *   createMeltBatch(input: CreateMeltBatchInput, firmId: string)
   *
   * Validates: all lots status === 'RECEIVED', metalSource NOT IN ('MELT_OUTPUT','REFINERY_OUTPUT'),
   * and all lots share one metal (else MELT_MIXED_METAL).
   */
  async createMeltBatch(
    first: string[] | CreateMeltBatchInput,
    second: string,
    third?: string
  ): Promise<MeltBatch> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    let lotIds: string[];
    let meltDate: string;
    let firmId: string;

    if (Array.isArray(first)) {
      lotIds = first;
      if (third !== undefined) {
        meltDate = second;
        firmId = third;
      } else {
        meltDate = now().slice(0, 10);
        firmId = second;
      }
    } else {
      lotIds = first.lotIds;
      meltDate = first.meltDate || now().slice(0, 10);
      firmId = second;
    }

    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!lotIds || !Array.isArray(lotIds) || lotIds.length === 0) {
      throw new Error(ERR.MELT_BATCH_NO_LOTS);
    }
    if (new Set(lotIds).size !== lotIds.length) {
      throw new Error(ERR.INVALID_LOT_SOURCE);
    }

    return safeTransaction((tx) => {
      // Read via Phase 2 repository interface (D17)
      const firmLots = oldMetalLotRepository.findByFirmId(tx, firmId) as OldMetalLot[];
      const lotMap = new Map<string, OldMetalLot>();
      for (const lot of firmLots) {
        lotMap.set(lot.id, lot);
      }

      const selectedLots: OldMetalLot[] = [];
      let batchMetal: Phase4Metal | null = null;

      for (const lotId of lotIds) {
        const lot = lotMap.get(lotId);
        if (!lot) {
          throw new Error(ERR.INVALID_LOT_SOURCE);
        }
        if (
          lot.status !== 'RECEIVED' ||
          lot.metalSource === 'MELT_OUTPUT' ||
          lot.metalSource === 'REFINERY_OUTPUT'
        ) {
          throw new Error(ERR.INVALID_LOT_SOURCE);
        }
        const lotMetal = lot.metal as Phase4Metal;
        if (batchMetal === null) {
          batchMetal = lotMetal;
        } else if (lotMetal !== batchMetal) {
          throw new Error(ERR.MELT_MIXED_METAL);
        }
        selectedLots.push(lot);
      }

      const resolvedMetal = batchMetal!;

      // Compute input sums from STORED Phase 2 values (FIX-P4-NETWT-1 / RED-5 / FIX-P4-PROFIT-1)
      const totalInputNetWeightMg = selectedLots.reduce((sum, l) => sum + l.grossWeightMg, 0);
      const totalInputFineMg = selectedLots.reduce((sum, l) => sum + l.fineWeightMg, 0);
      const hasNullCost = selectedLots.some(
        (l) => l.totalAmountPaise === null || l.totalAmountPaise === undefined
      );
      const totalInputCostPaise = hasNullCost
        ? null
        : selectedLots.reduce((sum, l) => sum + (l.totalAmountPaise ?? 0), 0);

      // 1. Insert melt_batches row (status = CREATED)
      const batch = meltBatchRepository.insertBatch(tx, {
        firmId,
        status: 'CREATED',
        metal: resolvedMetal,
        meltDate,
        totalInputNetWeightMg,
        totalInputFineMg,
        totalInputCostPaise,
      });

      // 2. Insert melt_batch_inputs & transition each lot -> SENT_TO_MELT via Phase 2 seam P2-7
      for (const lot of selectedLots) {
        meltBatchRepository.insertBatchInput(tx, {
          batchId: batch.id,
          lotId: lot.id,
          inputNetWeightMg: lot.grossWeightMg,
          inputFineMg: lot.fineWeightMg,
          inputCostPaise: lot.totalAmountPaise ?? null,
        });

        oldMetalLotService.updateOldMetalLotStatusTx(
          tx,
          lot.id,
          firmId,
          'SENT_TO_MELT',
          batch.id
        );
      }

      // 3. G41 Live Transaction Audit
      auditRepository.log(tx, {
        eventType: 'MELT_BATCH_CREATED',
        firmId,
        entityId: batch.id,
        payload: {
          batchId: batch.id,
          metal: resolvedMetal,
          meltDate,
          lotIds,
          totalInputNetWeightMg,
          totalInputFineMg,
        },
      });

      return batch;
    });
  },

  /**
   * CLOSE MELT BATCH (Step 6 — FIX-P4-MELTNOASSAY-1 / D20 / D22 / FIX-P4-MGINPUT-1)
   * Signatures:
   *   closeMeltBatch(batchId: string, outputNetWeightMg: number, closedDate: string, firmId: string)
   *   closeMeltBatch(input: CloseMeltBatchInput, firmId: string)
   *
   * NO purity argument — melt output carries the weighted as-bought purity of inputs and pooled cost.
   * No yield guard — meltLossNetMg and meltLossFineMg are stored signed (negative = gain).
   */
  async closeMeltBatch(
    first: string | CloseMeltBatchInput,
    second: number | string,
    third?: string,
    fourth?: string
  ): Promise<void> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    let batchId: string;
    let outputNetWeightMg: number;
    let closedDate: string;
    let firmId: string;

    if (typeof first === 'object') {
      batchId = first.batchId;
      outputNetWeightMg = first.outputNetWeightMg;
      closedDate = first.closedDate || now().slice(0, 10);
      firmId = second as string;
    } else {
      batchId = first;
      outputNetWeightMg = second as number;
      closedDate = third || now().slice(0, 10);
      firmId = fourth as string;
    }

    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!batchId) throw new Error(ERR.MELT_BATCH_NOT_FOUND);
    // FIX-P4-MGINPUT-1 (v1.37): whole integer mg > 0 required
    if (!isPositiveWholeMg(outputNetWeightMg)) {
      throw new Error(ERR.MELT_OUTPUT_WEIGHT_INVALID);
    }

    safeTransaction((tx) => {
      const batch = meltBatchRepository.getBatchById(tx, batchId, firmId);
      if (!batch) {
        throw new Error(ERR.MELT_BATCH_NOT_FOUND);
      }
      if (batch.status !== 'CREATED') {
        throw new Error(ERR.MELT_BATCH_NOT_CREATED);
      }

      // 1. Weighted as-bought purity of inputs (4 dp, Decimal.ROUND_HALF_UP — D20)
      const outputPurityPct = new Decimal(batch.totalInputFineMg)
        .dividedBy(batch.totalInputNetWeightMg)
        .times(100)
        .toDecimalPlaces(4, Decimal.ROUND_HALF_UP)
        .toNumber();

      // 2. Create MELT_OUTPUT lot via Phase 2 seam P2-16 (3 args, purityPercent, pooled cost)
      const outputLot = oldMetalLotService.createOldMetalLotTx(
        tx,
        {
          metal: batch.metal,
          metalSource: 'MELT_OUTPUT',
          receivedFrom: `Melt batch ${batch.id}`,
          receivedDate: closedDate,
          grossWeightMg: outputNetWeightMg,
          purityPercent: outputPurityPct,
          ...(batch.totalInputCostPaise !== null && batch.totalInputCostPaise !== undefined
            ? { totalAmountPaise: batch.totalInputCostPaise }
            : {}),
        },
        firmId
      );

      // Read STORED fineWeightMg of created lot (RED-5 / FIX-P4-LOTDATA-1)
      const outputFineWeightMg = outputLot.fineWeightMg;

      // 3. Signed melt losses (negative = gain; never blocked — D22)
      const meltLossNetMg = batch.totalInputNetWeightMg - outputNetWeightMg;
      const meltLossFineMg = batch.totalInputFineMg - outputFineWeightMg;

      // 4. Update batch -> CLOSED
      meltBatchRepository.updateBatch(tx, batchId, firmId, {
        status: 'CLOSED',
        outputLotId: outputLot.id,
        outputGrossWeightMg: outputNetWeightMg,
        outputPurityPct,
        outputFineWeightMg,
        meltLossNetMg,
        meltLossFineMg,
        closedAt: closedDate,
      });

      // 5. G41 Live Transaction Audit
      auditRepository.log(tx, {
        eventType: 'MELT_BATCH_CLOSED',
        firmId,
        entityId: batchId,
        payload: {
          batchId,
          outputLotId: outputLot.id,
          outputGrossWeightMg: outputNetWeightMg,
          outputPurityPct,
          outputFineWeightMg,
          meltLossNetMg,
          meltLossFineMg,
        },
      });
    });
  },

  /**
   * CANCEL MELT BATCH (FIX-P4-BATCHCANCEL-1 v1.35)
   * Allowed only while status === 'CREATED'. Returns all input lots to RECEIVED via Phase 2 seam P2-7.
   */
  async cancelMeltBatch(
    batchId: string,
    reason: string,
    firmId: string
  ): Promise<void> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!batchId) throw new Error(ERR.MELT_BATCH_NOT_FOUND);
    const sanitizedReason = sanitizeText(reason);

    safeTransaction((tx) => {
      const batch = meltBatchRepository.getBatchById(tx, batchId, firmId);
      if (!batch) {
        throw new Error(ERR.MELT_BATCH_NOT_FOUND);
      }
      if (batch.status !== 'CREATED') {
        throw new Error(ERR.BATCH_NOT_CANCELLABLE);
      }

      const inputs = meltBatchRepository.getBatchInputs(tx, batchId);
      for (const inp of inputs) {
        oldMetalLotService.updateOldMetalLotStatusTx(
          tx,
          inp.lotId,
          firmId,
          'RECEIVED',
          batchId
        );
      }

      meltBatchRepository.updateBatch(tx, batchId, firmId, {
        status: 'CANCELLED',
      });

      auditRepository.log(tx, {
        eventType: 'MELT_BATCH_CANCELLED',
        firmId,
        entityId: batchId,
        payload: {
          batchId,
          reason: sanitizedReason,
          lotIds: inputs.map((i) => i.lotId),
        },
      });
    });
  },

  // ─── READ HELPERS ────────────────────────────────────────────────────────────

  async getBatchById(batchId: string, firmId: string): Promise<MeltBatch | null> {
    return meltBatchRepository.getBatchById(batchId, firmId);
  },

  async listBatches(firmId: string, metal?: Phase4Metal): Promise<MeltBatch[]> {
    return meltBatchRepository.listBatches(firmId, metal);
  },

  async getBatchInputs(batchId: string): Promise<MeltBatchInput[]> {
    return meltBatchRepository.getBatchInputs(batchId);
  },

  async getBatchInputByLotId(lotId: string): Promise<MeltBatchInput | null> {
    return meltBatchRepository.getBatchInputByLotId(lotId);
  },
};
