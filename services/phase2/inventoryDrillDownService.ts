// services/phase2/inventoryDrillDownService.ts — Phase 2 v2.59 Canonical Service
// Strictly delegates all queries to inventoryDrillDownRepository (zero raw expoDb access in services).

import {
  inventoryDrillDownRepository,
  type InventoryExtraStockSummary,
  type LooseStockCategorySummary,
  type LooseLotCategoryItem,
  type LooseLotDetail,
} from '@/repositories/phase2/inventoryDrillDownRepository';
import {
  getOldMetalLotsForInventory,
  getPendingRefineryLots as getPendingRefineryLotsFromOldMetal,
  type OldMetalInventoryLot,
  type OldMetalInventoryView,
} from '@/services/phase2/oldMetalLotService';
import type {
  ItemSearchResult,
  DesignCategoryStockResult,
  MetalSourceStockResult,
  ItemTimelineEvent,
  ItemDetail,
  LowStockDesignPurityVariant,
  KarigarIssuedItem,
  OldMetalLot,
  Metal,
  OldMetalStage,
} from '@/types/phase2/phase2.types';
import { ERR } from '@/constants/errorCodes';

export type {
  InventoryExtraStockSummary,
  LooseStockCategorySummary,
  LooseLotCategoryItem,
  LooseLotDetail,
  OldMetalInventoryLot,
  OldMetalInventoryView,
};

// --- Synchronous Fast Helpers (delegated to repository) ---

export function getDraftCountSync(firmId: string): number {
  if (!firmId) return 0;
  return inventoryDrillDownRepository.getDraftCountSync(firmId);
}

export function getItemDetailSync(firmId: string, itemId: string): ItemDetail | null {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return inventoryDrillDownRepository.getItemDetailSync(firmId, itemId);
}

// --- Inventory Header Extra Summary (FIX-INVSUMMARY-LOOSE-1 v2.38 + FIX-OLDMETAL-STAGES-1 v2.55) ---
export async function getInventoryExtraStockSummary(
  firmId: string
): Promise<InventoryExtraStockSummary> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return inventoryDrillDownRepository.getInventoryExtraStockSummary(firmId);
}

// --- Screen A: Category Browse (Serialized + Loose Merge) ---
export async function getCategoriesWithStock(firmId: string) {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return inventoryDrillDownRepository.getCategoriesWithStock(firmId);
}

export async function getLooseStockByCategory(
  firmId: string
): Promise<LooseStockCategorySummary[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return inventoryDrillDownRepository.getLooseStockByCategory(firmId);
}

// --- Screen B: Design List Under Category (Serialized + Loose Merge) ---
export async function getDesignsByCategory(
  firmId: string,
  categoryId: string
): Promise<DesignCategoryStockResult[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return inventoryDrillDownRepository.getDesignsByCategory(firmId, categoryId);
}

export async function getLooseLotsByCategory(
  firmId: string,
  categoryId: string | null
): Promise<LooseLotCategoryItem[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return inventoryDrillDownRepository.getLooseLotsByCategory(firmId, categoryId);
}

// --- Screen C: Individual Items Under Design ---
export async function getItemsByDesign(
  firmId: string,
  designId: string,
  purityPercent?: number
): Promise<ItemSearchResult[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return inventoryDrillDownRepository.getItemsByDesign(firmId, designId, purityPercent);
}

// --- Screen D: Item Detail & Timeline ---
export async function getItemDetail(firmId: string, itemId: string): Promise<ItemDetail> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  const detail = await inventoryDrillDownRepository.getItemDetail(firmId, itemId);
  if (!detail) throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);
  return detail;
}

export async function getItemWithNames(firmId: string, itemId: string) {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return inventoryDrillDownRepository.getItemWithNames(firmId, itemId);
}

export async function getItemTimeline(
  firmId: string,
  itemId: string
): Promise<ItemTimelineEvent[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return inventoryDrillDownRepository.getItemTimeline(firmId, itemId);
}

// --- Screen E: Loose Lot Detail & Events Timeline (STEP 16.5) ---
export async function getLooseLotDetail(
  firmId: string,
  lotId: string
): Promise<LooseLotDetail> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  const detail = await inventoryDrillDownRepository.getLooseLotDetail(firmId, lotId);
  if (!detail) throw new Error(ERR.LOOSE_LOT_NOT_FOUND_OR_WRONG_FIRM);
  return detail;
}

// --- Screen F: Old Metal Stock (STEP 12.6B + v2.55 stages) ---
export async function getOldMetalInventory(
  firmId: string,
  options?: {
    view?: OldMetalInventoryView;
    includeAllStatuses?: boolean;
    metal?: Metal;
    stage?: OldMetalStage;
  }
): Promise<OldMetalInventoryLot[]> {
  return getOldMetalLotsForInventory(firmId, options);
}

// --- Draft Stock ---
export async function getDraftItems(firmId: string): Promise<ItemSearchResult[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return inventoryDrillDownRepository.getDraftItems(firmId);
}

// --- Low Stock Alerts (v2.13 + FIX-LOWSTOCK-LOOSE-1 v2.38) ---
export async function getLowStockDesignPurityVariants(
  firmId: string
): Promise<LowStockDesignPurityVariant[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return inventoryDrillDownRepository.getLowStockDesignPurityVariants(firmId);
}

export async function getLowStockDesigns(
  firmId: string
): Promise<LowStockDesignPurityVariant[]> {
  return getLowStockDesignPurityVariants(firmId);
}

export async function getFirmThresholds(
  firmId: string
): Promise<Array<{ designId: string; purityPercent: number; lowStockThreshold: number }>> {
  if (!firmId) return [];
  return inventoryDrillDownRepository.getFirmThresholds(firmId);
}

// --- Metal Source Breakdown (Serialized-Only per FIX-METALSOURCE-LOOSE-1 v2.38) ---
export async function getStockByMetalSource(
  firmId: string
): Promise<MetalSourceStockResult[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return inventoryDrillDownRepository.getStockByMetalSource(firmId);
}

export async function getPendingRefineryLots(firmId: string): Promise<OldMetalLot[]> {
  return getPendingRefineryLotsFromOldMetal(firmId);
}

export async function getKarigarIssuedItems(firmId: string): Promise<KarigarIssuedItem[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return inventoryDrillDownRepository.getKarigarIssuedItems(firmId);
}

export const inventoryDrillDownService = {
  getDraftCountSync,
  getItemDetailSync,
  getInventoryExtraStockSummary,
  getCategoriesWithStock,
  getLooseStockByCategory,
  getDesignsByCategory,
  getLooseLotsByCategory,
  getItemsByDesign,
  getItemDetail,
  getItemWithNames,
  getItemTimeline,
  getLooseLotDetail,
  getOldMetalInventory,
  getDraftItems,
  getLowStockDesignPurityVariants,
  getLowStockDesigns,
  getFirmThresholds,
  getStockByMetalSource,
  getPendingRefineryLots,
  getKarigarIssuedItems,
};
