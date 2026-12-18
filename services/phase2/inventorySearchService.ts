// services/phase2/inventorySearchService.ts — Phase 2 v2.62 Canonical Service
// Step 3 / Step 6 / Step 15 / RED-7 (LIMIT 20) / RED-9 / FIX-P2-KRETURNITEM-1 (v2.60, seam P2-18).

import { itemRepository } from '@/repositories/phase2/itemRepository';
import { designRepository } from '@/repositories/phase2/designRepository';
import type {
  ItemSearchResult,
  DesignStockResult,
  Item,
  Metal,
} from '@/types/phase2/phase2.types';
import { ERR } from '@/constants/errorCodes';

// --- searchItems (Step 6 / RED-7 LIMIT 20) ---
export async function searchItems(firmId: string, query: string): Promise<ItemSearchResult[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  const trimmedQuery = query?.trim() ?? '';
  if (trimmedQuery.length === 0) return [];
  return itemRepository.search(firmId, trimmedQuery);
}

// --- searchDesignStock (Step 3 / RED-7 LIMIT 20) ---
export async function searchDesignStock(
  firmId: string,
  query: string
): Promise<DesignStockResult[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  const trimmedQuery = query?.trim() ?? '';
  if (trimmedQuery.length === 0) return [];
  return designRepository.searchStock(firmId, trimmedQuery);
}

// --- findItemsForKarigarReturn (STEP 15 / Seam P2-18 — FIX-P2-KRETURNITEM-1, v2.60) ---
// Read-only: lists AVAILABLE JOB_WORK_RETURN items of one metal not yet booked in karigar_returns.
export async function findItemsForKarigarReturn(
  firmId: string,
  metal: Metal
): Promise<ItemSearchResult[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return itemRepository.findForKarigarReturn(firmId, metal);
}

// --- getItemBySku (Exact Single Item SKU / Barcode Lookup) ---
export async function getItemBySku(firmId: string, sku: string): Promise<Item | null> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  const trimmedSku = sku?.trim() ?? '';
  if (!trimmedSku) return null;
  return itemRepository.findBySku(firmId, trimmedSku);
}

export const inventorySearchService = {
  searchItems,
  searchDesignStock,
  findItemsForKarigarReturn,
  getItemBySku,
};