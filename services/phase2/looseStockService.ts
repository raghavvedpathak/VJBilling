// services/phase2/looseStockService.ts — Phase 2 v2.66 Canonical Service
// STEP 6.9 (FEAT-LOOSE-STOCK-1 v2.23) + P2-4 restoreToLooseLot (v2.37) +
// FIX-LOOSE-CATEGORY-1 (v2.38) + FIX-LOOSE-INVARIANT-1 (v2.41) + FIX-LOOSE-HSN-1 (v2.42)
// + FIX-P2-WEIGHTGUARD-2 (v2.66 Addendum 1).

import * as Crypto from 'expo-crypto';
import { safeTransaction } from '@/db/safeTransaction';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { designRepository } from '@/repositories/phase2/designRepository';
import { categoryRepository } from '@/repositories/phase2/categoryRepository';
import { hsnMasterRepository } from '@/repositories/phase2/hsnMasterRepository';
import { designCategoryMapRepository } from '@/repositories/phase2/designCategoryMapRepository';
import { looseStockLotRepository } from '@/repositories/phase2/looseStockLotRepository';
import { looseStockEventRepository } from '@/repositories/phase2/looseStockEventRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { getDeviceId } from '@/utils/deviceId';
import { now } from '@/utils/now';
import { ERR } from '@/constants/errorCodes';
import type {
  AddLooseStockInput,
  DrizzleTransaction,
  LooseStockEvent,
  LooseStockLot,
  LooseStockLotStatus,
  LooseStockLotWithDesign,
} from '@/types/phase2/phase2.types';

// --- addLooseStock (STEP 6.9 + v2.38 + v2.42 + FIX-P2-WEIGHTGUARD-2 v2.66) ---
export async function addLooseStock(
  input: AddLooseStockInput,
  firmId: string
): Promise<LooseStockLot> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  const deviceId = getDeviceId();

  return safeTransaction((tx) => {
    const design = designRepository.getById(tx, input.designId, firmId);
    if (!design || design.firmId !== firmId) throw new Error(ERR.DESIGN_NOT_FOUND_OR_WRONG_FIRM);
    if (design.stockType !== 'LOOSE') throw new Error(ERR.LOOSE_STOCK_DESIGN_TYPE_MISMATCH);
    // FIX-P2-WEIGHTGUARD-2 (v2.66 Addendum 1): whole piece counts and whole milligrams only
    if (!Number.isInteger(input.pieceCount) || input.pieceCount <= 0) {
      throw new Error(ERR.LOOSE_STOCK_QUANTITY_INVALID);
    }
    if (!Number.isInteger(input.totalWeightMg) || input.totalWeightMg <= 0) {
      throw new Error(ERR.LOOSE_STOCK_WEIGHT_INVALID);
    }
    if (input.purityPercent <= 0 || input.purityPercent > 100) {
      throw new Error(ERR.ITEM_PURITY_PERCENT_INVALID);
    }

    // FIX-LOOSE-CATEGORY-1 (v2.38): strict required category validation
    const category = categoryRepository.getById(tx, input.categoryId, firmId);
    if (!category || category.firmId !== firmId) {
      throw new Error(ERR.CATEGORY_NOT_FOUND_OR_WRONG_FIRM);
    }

    let lot = looseStockLotRepository.getByDesignAndPurity(
      tx,
      input.designId,
      input.purityPercent,
      firmId
    );

    if (!lot) {
      const resolvedHsn = input.hsnCode ?? design.defaultHsn;
      if (!resolvedHsn) throw new Error(ERR.ITEM_HSN_MISSING);
      hsnMasterRepository.findByCode(tx, firmId, resolvedHsn); // FIX-LOOSE-HSN-1 (v2.42)

      lot = looseStockLotRepository.insert(tx, {
        id: Crypto.randomUUID(),
        firmId,
        designId: input.designId,
        categoryId: input.categoryId,
        purityPercent: input.purityPercent,
        purityKarat: input.purityKarat,
        metal: design.metal,
        pieceCount: input.pieceCount,
        totalWeightMg: input.totalWeightMg,
        hsnCode: resolvedHsn,
        status: 'ACTIVE',
        createdAt: now(),
        updatedAt: now(),
      });
    } else {
      const updatedPieceCount = lot.pieceCount + input.pieceCount;
      const updatedTotalWeightMg = lot.totalWeightMg + input.totalWeightMg;

      looseStockLotRepository.updateCounts(
        tx,
        lot.id,
        updatedPieceCount,
        updatedTotalWeightMg,
        'ACTIVE',
        firmId
      );

      // Assign category only if pre-v2.38 lot had NULL categoryId
      if (lot.categoryId === null) {
        looseStockLotRepository.setCategory(tx, lot.id, input.categoryId);
      }

      lot = {
        ...lot,
        categoryId: lot.categoryId ?? input.categoryId,
        pieceCount: updatedPieceCount,
        totalWeightMg: updatedTotalWeightMg,
        status: 'ACTIVE',
        updatedAt: now(),
      };
    }

    const effectiveCategoryId = lot.categoryId ?? input.categoryId;

    looseStockEventRepository.insert(tx, {
      id: Crypto.randomUUID(),
      lotId: lot.id,
      firmId,
      eventType: 'STOCK_ADDED',
      pieceCountDelta: input.pieceCount,
      weightMgDelta: input.totalWeightMg,
      purchaseRatePaise: input.purchaseRatePaise ?? null,
      wastagePercent: input.wastagePercent ?? null,
      saleInvoiceId: null,
      creditNoteId: null,
      performedBy: deviceId,
      timestamp: now(),
    });

    auditRepository.log(tx, {
      eventType: 'LOOSE_STOCK_ADDED',
      firmId,
      entityId: lot.id,
      deviceId,
      payload: {
        lotId: lot.id,
        designId: input.designId,
        categoryId: effectiveCategoryId,
        pieceCount: input.pieceCount,
        totalWeightMg: input.totalWeightMg,
      },
    });

    // FIX-LOOSE-CATEGORY-1 (v2.38): INSERT OR IGNORE analytics mapping
    designCategoryMapRepository.insert(tx, {
      id: Crypto.randomUUID(),
      designId: input.designId,
      categoryId: effectiveCategoryId,
      firmId,
      createdAt: now(),
    });

    return lot;
  });
}

// --- sellFromLooseLot (STEP 6.9 + FIX-LOOSE-INVARIANT-1 v2.41 + FIX-P2-WEIGHTGUARD-2 v2.66) ---
// Synchronous caller-transaction seam called by Phase 3 postInvoice().
export function sellFromLooseLot(
  tx: DrizzleTransaction,
  lotId: string,
  firmId: string,
  qtySold: number,
  weightSoldMg: number,
  saleInvoiceId: string,
  deviceId: string = getDeviceId()
): void {
  // FIX-P2-WEIGHTGUARD-2 (v2.66 Addendum 1): reject fractional counts and weights
  if (!Number.isInteger(qtySold)) {
    throw new Error(ERR.LOOSE_STOCK_QUANTITY_INVALID);
  }
  if (!Number.isInteger(weightSoldMg)) {
    throw new Error(ERR.LOOSE_STOCK_WEIGHT_INVALID);
  }

  const lot = looseStockLotRepository.getById(tx, lotId, firmId);
  if (!lot || lot.status !== 'ACTIVE') {
    throw new Error(ERR.LOOSE_LOT_NOT_FOUND_OR_WRONG_FIRM);
  }
  if (qtySold <= 0 || qtySold > lot.pieceCount) {
    throw new Error(ERR.LOOSE_LOT_INSUFFICIENT_QUANTITY);
  }
  if (weightSoldMg <= 0 || weightSoldMg > lot.totalWeightMg) {
    throw new Error(ERR.LOOSE_LOT_INSUFFICIENT_WEIGHT);
  }

  const newPieceCount = lot.pieceCount - qtySold;
  const newTotalWeightMg = lot.totalWeightMg - weightSoldMg;

  // FIX-LOOSE-INVARIANT-1 (v2.41): pieceCount = 0 <=> totalWeightMg = 0
  if ((newPieceCount === 0) !== (newTotalWeightMg === 0)) {
    throw new Error(ERR.LOOSE_STOCK_WEIGHT_INVALID);
  }

  const newStatus: LooseStockLotStatus = newPieceCount === 0 ? 'DEPLETED' : 'ACTIVE';

  looseStockLotRepository.updateCounts(tx, lot.id, newPieceCount, newTotalWeightMg, newStatus, firmId);

  looseStockEventRepository.insert(tx, {
    id: Crypto.randomUUID(),
    lotId: lot.id,
    firmId,
    eventType: newStatus === 'DEPLETED' ? 'LOT_DEPLETED' : 'STOCK_SOLD',
    pieceCountDelta: -qtySold,
    weightMgDelta: -weightSoldMg,
    purchaseRatePaise: null,
    wastagePercent: null,
    saleInvoiceId,
    creditNoteId: null,
    performedBy: deviceId,
    timestamp: now(),
  });

  auditRepository.log(tx, {
    eventType: 'LOOSE_STOCK_SOLD',
    firmId,
    entityId: lot.id,
    deviceId,
    payload: {
      lotId: lot.id,
      qtySold,
      weightSoldMg,
      saleInvoiceId,
    },
  });
}

// --- restoreToLooseLot (Seam P2-4 — FIX-LOOSE-RESTORE-1 v2.37 + FIX-P2-WEIGHTGUARD-2 v2.66) ---
// Synchronous caller-transaction seam called by Phase 3 createCreditNote() Step 8.
export function restoreToLooseLot(
  tx: DrizzleTransaction,
  lotId: string,
  firmId: string,
  qtyReturned: number,
  weightReturnedMg: number,
  creditNoteId: string,
  deviceId: string = getDeviceId()
): void {
  const lot = looseStockLotRepository.getById(tx, lotId, firmId);
  if (!lot) throw new Error(ERR.LOOSE_LOT_NOT_FOUND_OR_WRONG_FIRM);
  // FIX-P2-WEIGHTGUARD-2 (v2.66 Addendum 1): whole counts and whole milligrams only
  if (!Number.isInteger(qtyReturned) || qtyReturned <= 0) {
    throw new Error(ERR.LOOSE_STOCK_QUANTITY_INVALID);
  }
  if (!Number.isInteger(weightReturnedMg) || weightReturnedMg <= 0) {
    throw new Error(ERR.LOOSE_STOCK_WEIGHT_INVALID);
  }

  // Re-activates DEPLETED lots automatically
  looseStockLotRepository.updateCounts(
    tx,
    lot.id,
    lot.pieceCount + qtyReturned,
    lot.totalWeightMg + weightReturnedMg,
    'ACTIVE',
    firmId
  );

  looseStockEventRepository.insert(tx, {
    id: Crypto.randomUUID(),
    lotId: lot.id,
    firmId,
    eventType: 'STOCK_RESTORED',
    pieceCountDelta: qtyReturned,
    weightMgDelta: weightReturnedMg,
    purchaseRatePaise: null,
    wastagePercent: null,
    saleInvoiceId: null,
    creditNoteId,
    performedBy: deviceId,
    timestamp: now(),
  });

  auditRepository.log(tx, {
    eventType: 'LOOSE_STOCK_RESTORED',
    firmId,
    entityId: lot.id,
    deviceId,
    payload: {
      lotId: lot.id,
      qtyReturned,
      weightReturnedMg,
      creditNoteId,
    },
  });
}

// --- Read Queries ---
export async function getLooseStockLots(firmId: string): Promise<LooseStockLot[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return looseStockLotRepository.findByFirmId(firmId);
}

export async function getLooseStockLotById(
  lotId: string,
  firmId: string
): Promise<LooseStockLotWithDesign | null> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return looseStockLotRepository.getById(lotId, firmId);
}

export async function getLooseStockLotEvents(
  lotId: string,
  firmId: string
): Promise<LooseStockEvent[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return looseStockEventRepository.findByLotId(lotId, firmId);
}

export const looseStockService = {
  addLooseStock,
  sellFromLooseLot,
  restoreToLooseLot,
  getLots: getLooseStockLots,
  getLotById: getLooseStockLotById,
  getLotEvents: getLooseStockLotEvents,
};
