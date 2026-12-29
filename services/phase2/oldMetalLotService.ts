// services/phase2/oldMetalLotService.ts — Phase 2 v2.66 Canonical Service
// Implements STEP 12.6, 12.6A, 12.6B, P2-7 updateOldMetalLotStatusTx (v2.37), P2-12 metal filters (v2.39),
// P2-14 createOldMetalLotTx (v2.39), P2-16 totalAmountPaise cost basis (FIX-P2-LOTCOST-1 v2.60),
// FIX-OLDLOT-LINKGUARD-1 (v2.40), FIX-OLDMETAL-INVENTORY-1 (v2.38),
// FIX-OLDMETAL-STAGES-1 / FINEISSUE-1 / SUPPLIER-1 (v2.55), FIX-OLDMETAL-SUPPLIER-REV-1 (v2.56),
// FIX-URD-CANCEL-1 (v2.57), FIX-P2-STATE-1 (v2.60), FIX-P2-LINKEDVOID-1, FIX-P2-VOIDSEAM-1,
// and FIX-P2-WEIGHTGUARD-2 (v2.66).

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
  URDPurchaseStatus,
} from '@/types/phase2/phase2.types';
import { VALID_LOT_TRANSITIONS } from '@/types/phase2/phase2.types';
import { oldMetalLotRepository } from '@/repositories/phase2/oldMetalLotRepository';
import { urdPurchaseRepository } from '@/repositories/phase2/urdPurchaseRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { getDeviceId } from '@/utils/deviceId';
import { now } from '@/utils/now';
import { sanitizeText } from '@/utils/sanitize';
import { resolveFineWeightMg } from '@/utils/purity.constants';

const FINE_STAGE_SOURCES = ['MELT_OUTPUT', 'REFINERY_OUTPUT'];
const ON_HAND_STATUSES: OldMetalLotStatus[] = ['RECEIVED', 'PENDING'];
const IN_PROCESS_STATUSES: OldMetalLotStatus[] = [
  'SENT_TO_REFINERY',
  'SENT_TO_MELT',
  'ISSUED_TO_KARIGAR',
];

export type OldMetalInventoryView = 'ON_HAND' | 'IN_PROCESS' | 'ALL';

// FIX-OLDMETAL-STAGES-1 (v2.55): REFINERY_OUTPUT = FINE, MELT_OUTPUT = MELTED, all others = OLD
export function computeOldMetalStage(metalSource: string): OldMetalStage {
  if (metalSource === 'REFINERY_OUTPUT') return 'FINE';
  if (metalSource === 'MELT_OUTPUT') return 'MELTED';
  return 'OLD';
}

// STEP 12.6B (v2.38 + v2.55 + v2.57): Pure source-badge formatter for Screen F
export function getOldMetalSourceLabel(row: {
  urdPurchaseId?: string | null;
  urdStatus?: URDPurchaseStatus | null;
  urdNumber?: string | null;
  saleInvoiceId?: string | null;
  metalSource: string;
}): string {
  if (row.urdPurchaseId) {
    if (row.urdStatus === 'DRAFT') return 'URD Purchase · Draft';
    if (row.urdStatus === 'CANCELLED') return 'URD Purchase · Cancelled';
    if (row.urdNumber) return `URD Purchase · ${row.urdNumber}`;
    return 'URD Purchase';
  }
  if (row.saleInvoiceId) return 'Sale Exchange';

  switch (row.metalSource) {
    case 'REFINERY_OUTPUT':
      return 'Refined (Fine)';
    case 'MELT_OUTPUT':
      return 'Melt Output';
    case 'KARIGAR':
      return 'Karigar';
    case 'EXCHANGE':
      return 'Exchange';
    case 'PURCHASE':
      return 'Purchase';
    case 'CUSTOMER':
    default:
      return 'Customer';
  }
}

export type OldMetalInventoryLot = OldMetalLot & {
  lotId: string;
  stage: OldMetalStage;
  urdStatus: URDPurchaseStatus | null;
  urdNumber: string | null;
  sourceLabel: string;
};

// --- getOldMetalLotsForInventory (STEP 12.6B — FIX-OLDMETAL-INVENTORY-1 v2.38 + v2.55 + v2.57) ---
// Accepts either canonical view ('ON_HAND' | 'IN_PROCESS' | 'ALL') or options object for Screen F compatibility.
export async function getOldMetalLotsForInventory(
  firmId: string,
  viewOrOptions?:
    | OldMetalInventoryView
    | {
        view?: OldMetalInventoryView;
        includeAllStatuses?: boolean;
        metal?: Metal;
        stage?: OldMetalStage;
      },
  metalArg?: Metal
): Promise<OldMetalInventoryLot[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);

  const view: OldMetalInventoryView =
    typeof viewOrOptions === 'string'
      ? viewOrOptions
      : viewOrOptions?.view ?? (viewOrOptions?.includeAllStatuses ? 'ALL' : 'ON_HAND');
  const metalFilter = typeof viewOrOptions === 'string' ? metalArg : viewOrOptions?.metal;
  const stageFilter = typeof viewOrOptions === 'string' ? undefined : viewOrOptions?.stage;

  const [allLots, urds] = await Promise.all([
    oldMetalLotRepository.findByFirmId(firmId),
    urdPurchaseRepository.findByFirmId(firmId),
  ]);

  const urdMap = new Map(urds.map((u) => [u.id, u]));

  return allLots
    .filter((lot) => {
      if (view === 'ON_HAND' && !ON_HAND_STATUSES.includes(lot.status as OldMetalLotStatus)) {
        return false;
      }
      if (view === 'IN_PROCESS' && !IN_PROCESS_STATUSES.includes(lot.status as OldMetalLotStatus)) {
        return false;
      }
      if (metalFilter && lot.metal !== metalFilter) return false;
      if (stageFilter && computeOldMetalStage(lot.metalSource) !== stageFilter) return false;
      return true;
    })
    .map((lot) => {
      const linkedUrd = lot.urdPurchaseId ? urdMap.get(lot.urdPurchaseId) : undefined;
      const urdStatus = (linkedUrd?.status as URDPurchaseStatus | undefined) ?? null;
      const urdNumber = linkedUrd?.urdNumber ?? null;
      const stage = computeOldMetalStage(lot.metalSource);
      const sourceLabel = getOldMetalSourceLabel({
        urdPurchaseId: lot.urdPurchaseId,
        urdStatus,
        urdNumber,
        saleInvoiceId: lot.saleInvoiceId,
        metalSource: lot.metalSource,
      });

      return {
        ...lot,
        lotId: lot.id,
        stage,
        urdStatus,
        urdNumber,
        sourceLabel,
      };
    });
}

// --- getPendingRefineryLots (Step 12.6A) ---
export async function getPendingRefineryLots(firmId: string): Promise<OldMetalLot[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return oldMetalLotRepository.getPendingRefineryLots(firmId);
}

// --- findAvailableForIssuance (Seam P2-12; retained for history/legacy lots per FIX-P2-STATE-1 v2.60) ---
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

// --- createOldMetalLotTx (Seams P2-14 & P2-16 — v2.39 + v2.40 + v2.60 + FIX-P2-WEIGHTGUARD-2 v2.66) ---
// Synchronous transaction-scoped core. Caller holds Dual Guard and safeTransaction().
export function createOldMetalLotTx(
  tx: DrizzleTransaction,
  input: CreateOldMetalLotInput,
  firmId: string
): OldMetalLot {
  // FIX-P2-WEIGHTGUARD-2 (v2.66 Addendum 1): reject fractional or non-positive grossWeightMg
  if (!Number.isInteger(input.grossWeightMg) || input.grossWeightMg <= 0) {
    throw new Error(ERR.OLD_METAL_GROSS_WEIGHT_INVALID);
  }
  if (input.purityPercent <= 0 || input.purityPercent > 100) {
    throw new Error(ERR.OLD_METAL_PURITY_PERCENT_INVALID);
  }
  if (input.metal !== 'GOLD' && input.metal !== 'SILVER') {
    throw new Error(ERR.OLD_METAL_TYPE_INVALID);
  }
  // FIX-OLDLOT-LINKGUARD-1 (v2.40): saleInvoiceId and urdPurchaseId are mutually exclusive
  if (input.saleInvoiceId && input.urdPurchaseId) {
    throw new Error(ERR.OLD_METAL_LINK_CONFLICT);
  }

  // FIX-P2-LOTCOST-1 (v2.60, seam P2-16): purchaseRatePaise and totalAmountPaise are mutually exclusive
  const hasRate = input.purchaseRatePaise !== undefined && input.purchaseRatePaise !== null;
  const hasTotal = input.totalAmountPaise !== undefined && input.totalAmountPaise !== null;
  if (hasRate && hasTotal) {
    throw new Error(ERR.OLD_METAL_COST_CONFLICT);
  }
  if (hasTotal && (!Number.isInteger(input.totalAmountPaise) || input.totalAmountPaise! < 0)) {
    throw new Error(ERR.OLD_METAL_TOTAL_AMOUNT_INVALID);
  }

  // FIX-PURITYROUND-SCOPE-EXPAND-1 (v2.26): applies to ALL metalSource values unconditionally
  const { fineWeightMg, purityRoundingDeltaMg } = resolveFineWeightMg(
    input.grossWeightMg,
    input.purityPercent,
    input.metal
  );

  let purchaseRatePaise: number | null = null;
  let totalAmountPaise: number | null = null;

  if (hasTotal) {
    totalAmountPaise = input.totalAmountPaise!;
    purchaseRatePaise =
      fineWeightMg > 0 ? Math.round(totalAmountPaise / (fineWeightMg / 1000)) : null;
  } else if (hasRate) {
    purchaseRatePaise = input.purchaseRatePaise!;
    totalAmountPaise = Math.round((fineWeightMg / 1000) * purchaseRatePaise);
  }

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
    purchaseRatePaise,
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

// --- updateOldMetalLotStatusTx (Seam P2-7 — v2.37 + v2.55 + v2.56 + FIX-P2-VOIDSEAM-1 v2.66) ---
// Synchronous transaction-scoped core. Caller holds Dual Guard and safeTransaction().
// Authorized path for voiding linked URD (cancelURDPurchaseTx) and sale-exchange (Phase 3 credit note) lots.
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
      `${ERR.INVALID_LOT_TRANSITION}: raw old metal cannot be given to a supplier`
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

// --- updateOldMetalLotStatus (Guarded Wrapper — Step 12.6 + FIX-P2-LINKEDVOID-1 v2.66) ---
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

  safeTransaction((tx) => {
    // FIX-P2-LINKEDVOID-1 (v2.66): Public wrapper refuses to void a URD or in-sale linked lot directly.
    // Linked lots must be voided atomically via cancelURDPurchaseTx() or Phase 3 createCreditNote() -> updateOldMetalLotStatusTx().
    if (newStatus === 'VOIDED') {
      const lot = oldMetalLotRepository.getById(tx, lotId, firmId);
      if (!lot || lot.firmId !== firmId) {
        throw new Error(ERR.OLD_METAL_LOT_NOT_FOUND_OR_WRONG_FIRM);
      }
      if (lot.urdPurchaseId || lot.saleInvoiceId) {
        throw new Error(
          `${ERR.INVALID_LOT_TRANSITION}: linked URD or sale-exchange lots cannot be voided directly`
        );
      }
    }

    updateOldMetalLotStatusTx(tx, lotId, firmId, newStatus, reason);
  });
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
  getOldMetalSourceLabel,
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
