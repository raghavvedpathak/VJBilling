// services/phase2/oldGoldLotService.ts — Phase 2 v2.59 Canonical Service
// Implements P2-7 updateOldMetalLotStatusTx (v2.37), P2-12 metal filters (v2.39),
// P2-14 createOldMetalLotTx (v2.39), FIX-OLDLOT-LINKGUARD-1 (v2.40),
// FIX-OLDMETAL-INVENTORY-1 (v2.38), FIX-OLDMETAL-STAGES-1 / FINEISSUE-1 / SUPPLIER-1 (v2.55),
// FIX-OLDMETAL-SUPPLIER-REV-1 (v2.56).

import * as Crypto from 'expo-crypto';
import { safeTransaction } from '@/db/safeTransaction';
import { ERR } from '@/constants/errorCodes';
import type {
  CreateOldMetalLotInput,
  DrizzleTransaction,
  Metal,
  OldMetalLot,
  OldMetalLotStatus,
  OldMetalStage,
} from '@/types/phase2/phase2.types';
import { VALID_LOT_TRANSITIONS } from '@/types/phase2/phase2.types';
import { oldMetalLotRepository } from '@/repositories/phase2/oldGoldLotRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { getDeviceId } from '@/utils/deviceId';
import { now } from '@/utils/now';
import { sanitizeText } from '@/utils/sanitize';
import { resolveFineWeightMg } from '@/utils/purity.constants';

const FINE_STAGE_SOURCES = ['MELT_OUTPUT', 'REFINERY_OUTPUT'];

// FIX-OLDMETAL-STAGES-1 (v2.55): REFINERY_OUTPUT = FINE, MELT_OUTPUT = MELTED, all others = OLD
export function computeOldMetalStage(metalSource: string): OldMetalStage {
  if (metalSource === 'REFINERY_OUTPUT') return 'FINE';
  if (metalSource === 'MELT_OUTPUT') return 'MELTED';
  return 'OLD';
}

export type OldMetalInventoryLot = OldMetalLot & {
  stage: OldMetalStage;
};

// --- getOldMetalLotsForInventory (STEP 12.6B — FIX-OLDMETAL-INVENTORY-1 v2.38 + v2.55) ---
export async function getOldMetalLotsForInventory(
  firmId: string,
  options?: {
    includeAllStatuses?: boolean;
    metal?: Metal;
    stage?: OldMetalStage;
  }
): Promise<OldMetalInventoryLot[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  const all = await oldMetalLotRepository.findByFirmId(firmId);

  return all
    .map((lot) => ({ ...lot, stage: computeOldMetalStage(lot.metalSource) }))
    .filter((lot) => {
      if (!options?.includeAllStatuses && lot.status !== 'RECEIVED' && lot.status !== 'PENDING') {
        return false;
      }
      if (options?.metal && lot.metal !== options.metal) return false;
      if (options?.stage && lot.stage !== options.stage) return false;
      return true;
    });
}

// --- getPendingRefineryLots (Step 12.6A) ---
export async function getPendingRefineryLots(firmId: string): Promise<OldMetalLot[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return oldMetalLotRepository.getPendingRefineryLots(firmId);
}

// --- findAvailableForIssuance (Seam P2-12 + FIX-OLDMETAL-FINEISSUE-1 v2.55) ---
export async function findAvailableForIssuance(
  firmId: string,
  metal?: Metal
): Promise<OldMetalLot[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return oldMetalLotRepository.findAvailableForIssuance(firmId, metal);
}

// --- findAvailableForRefinery (Seam P2-12 v2.39) ---
export async function findAvailableForRefinery(
  firmId: string,
  metal: Metal
): Promise<OldMetalLot[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return oldMetalLotRepository.findAvailableForRefinery(firmId, metal);
}

// --- findBySaleInvoiceId (FIX-OLDMETAL-VOID-1 v2.33) ---
export async function findBySaleInvoiceId(
  firmId: string,
  saleInvoiceId: string
): Promise<OldMetalLot | null> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return oldMetalLotRepository.findBySaleInvoiceId(firmId, saleInvoiceId);
}

// --- createOldMetalLotTx (Seam P2-14 — FIX-P2-OLDLOTTX-1 v2.39 + FIX-OLDLOT-LINKGUARD-1 v2.40) ---
// Synchronous transaction-scoped core. Caller holds Dual Guard and safeTransaction().
export function createOldMetalLotTx(
  tx: DrizzleTransaction,
  input: CreateOldMetalLotInput,
  firmId: string
): OldMetalLot {
  if (input.metal !== 'GOLD' && input.metal !== 'SILVER') {
    throw new Error(ERR.OLD_METAL_TYPE_INVALID);
  }
  if (input.grossWeightMg <= 0) throw new Error(ERR.OLD_METAL_GROSS_WEIGHT_INVALID);
  if (input.purityPercent <= 0 || input.purityPercent > 100) {
    throw new Error(ERR.OLD_METAL_PURITY_PERCENT_INVALID);
  }
  // FIX-OLDLOT-LINKGUARD-1 (v2.40): saleInvoiceId and urdPurchaseId are mutually exclusive
  if (input.saleInvoiceId && input.urdPurchaseId) {
    throw new Error(ERR.OLD_METAL_LINK_CONFLICT);
  }

  // FIX-PURITYROUND-SCOPE-EXPAND-1 (v2.26): applies to ALL metalSource values unconditionally
  const { fineWeightMg, purityRoundingDeltaMg } = resolveFineWeightMg(
    input.grossWeightMg,
    input.purityPercent,
    input.metal
  );

  const totalAmountPaise = input.purchaseRatePaise
    ? Math.round((fineWeightMg / 1000) * input.purchaseRatePaise)
    : null;

  const sanitizedReceivedFrom = sanitizeText(input.receivedFrom);
  const sanitizedNotes = input.notes ? sanitizeText(input.notes) : null;
  const deviceId = getDeviceId();
  const timestamp = now();

  const lot = oldMetalLotRepository.insert(tx, {
    id: Crypto.randomUUID(),
    firmId,
    metal: input.metal,
    receivedFrom: sanitizedReceivedFrom,
    fineWeightMg,
    purityRoundingDeltaMg,
    purchaseRatePaise: input.purchaseRatePaise ?? null,
    totalAmountPaise,
    receivedDate: input.receivedDate,
    grossWeightMg: input.grossWeightMg,
    purityPercent: input.purityPercent,
    metalSource: input.metalSource ?? 'CUSTOMER',
    customerId: input.customerId ?? null,
    saleInvoiceId: input.saleInvoiceId ?? null,
    urdPurchaseId: input.urdPurchaseId ?? null,
    notes: sanitizedNotes,
    status: 'RECEIVED',
    createdAt: timestamp,
    updatedAt: timestamp,
  });

  auditRepository.log(tx, {
    eventType: 'OLD_METAL_LOT_CREATED',
    firmId,
    entityId: lot.id,
    deviceId,
    payload: {
      lotId: lot.id,
      metal: input.metal,
      grossWeightMg: lot.grossWeightMg,
      purityPercent: lot.purityPercent,
      metalSource: lot.metalSource,
      receivedFrom: lot.receivedFrom,
      receivedDate: lot.receivedDate,
      fineWeightMg: lot.fineWeightMg,
      purityRoundingDeltaMg: lot.purityRoundingDeltaMg,
      purchaseRatePaise: lot.purchaseRatePaise,
      totalAmountPaise: lot.totalAmountPaise,
      customerId: lot.customerId,
      saleInvoiceId: lot.saleInvoiceId,
      urdPurchaseId: lot.urdPurchaseId,
    },
  });

  return lot;
}

// --- createOldMetalLot (Guarded Wrapper — Step 12.6) ---
export async function createOldMetalLot(
  input: CreateOldMetalLotInput,
  firmId: string
): Promise<OldMetalLot> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2
  return safeTransaction((tx) => createOldMetalLotTx(tx, input, firmId));
}

// --- updateOldMetalLotStatusTx (Seam P2-7 — FIX-OLDMETAL-TXSTATUS-1 v2.37 + v2.55 + v2.56) ---
// Synchronous transaction-scoped core. Caller holds Dual Guard and safeTransaction().
export function updateOldMetalLotStatusTx(
  tx: DrizzleTransaction,
  lotId: string,
  firmId: string,
  newStatus: OldMetalLotStatus,
  reason?: string
): void {
  const lot = oldMetalLotRepository.getById(tx, lotId, firmId);
  if (!lot || lot.firmId !== firmId) throw new Error(ERR.OLD_METAL_LOT_NOT_FOUND_OR_WRONG_FIRM);

  const allowed = VALID_LOT_TRANSITIONS[lot.status as OldMetalLotStatus];
  if (!allowed || !allowed.includes(newStatus)) {
    throw new Error(`${ERR.INVALID_LOT_TRANSITION}: ${lot.status} -> ${newStatus}`);
  }

  // FIX-OLDMETAL-FINEISSUE-1 (v2.55): ISSUED_TO_KARIGAR requires fine-stage (MELT_OUTPUT or REFINERY_OUTPUT)
  if (newStatus === 'ISSUED_TO_KARIGAR' && !FINE_STAGE_SOURCES.includes(lot.metalSource)) {
    throw new Error(
      `${ERR.ISSUED_TO_KARIGAR_REQUIRES_MELT_OUTPUT}: raw old metal must be melted or refined first`
    );
  }

  // FIX-OLDMETAL-FINEISSUE-1 + FIX-OLDMETAL-SUPPLIER-1 (v2.55): raw lot cannot be given to a supplier
  if (newStatus === 'GIVEN_TO_SUPPLIER' && !FINE_STAGE_SOURCES.includes(lot.metalSource)) {
    throw new Error(
      `${ERR.INVALID_LOT_TRANSITION}: only fine-stage (MELT_OUTPUT or REFINERY_OUTPUT) lots can be given to a supplier`
    );
  }

  const oldStatus = lot.status;
  oldMetalLotRepository.updateStatus(tx, firmId, lotId, newStatus);

  auditRepository.log(tx, {
    eventType: 'OLD_METAL_LOT_STATUS_CHANGED',
    firmId,
    entityId: lotId,
    deviceId: getDeviceId(),
    payload: {
      lotId,
      oldStatus,
      newStatus,
      reason: reason ? sanitizeText(reason) : null,
    },
  });
}

// --- updateOldMetalLotStatus (Guarded Wrapper — Step 12.6) ---
export async function updateOldMetalLotStatus(
  lotId: string,
  firmId: string,
  newStatus: OldMetalLotStatus,
  reason?: string,
  customTx?: DrizzleTransaction
): Promise<void> {
  if (customTx) {
    // Legacy pass-through preserved for callers that haven't switched to updateOldMetalLotStatusTx
    updateOldMetalLotStatusTx(customTx, lotId, firmId, newStatus, reason);
    return;
  }

  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  safeTransaction((tx) => updateOldMetalLotStatusTx(tx, lotId, firmId, newStatus, reason));
}

export async function getOldMetalLotById(
  firmId: string,
  lotId: string
): Promise<OldMetalLot | null> {
  return oldMetalLotRepository.getById(lotId, firmId);
}

export async function getOldMetalLotsByFirm(firmId: string): Promise<OldMetalLot[]> {
  return oldMetalLotRepository.findByFirmId(firmId);
}

export const oldMetalLotService = {
  computeOldMetalStage,
  getOldMetalLotsForInventory,
  getPendingRefineryLots,
  findAvailableForIssuance,
  findAvailableForRefinery,
  findBySaleInvoiceId,
  createOldMetalLotTx,
  createOldMetalLot,
  updateOldMetalLotStatusTx,
  updateOldMetalLotStatus,
  getById: getOldMetalLotById,
  findByFirmId: getOldMetalLotsByFirm,
};

// Backward-compatibility aliases preserved for Phase 3/4 callers
export const createOldGoldLot = createOldMetalLot;
export const updateOldGoldLotStatus = updateOldMetalLotStatus;
export const getOldGoldLotById = getOldMetalLotById;
export const getOldGoldLotsByFirm = getOldMetalLotsByFirm;
export const oldGoldLotService = oldMetalLotService;
