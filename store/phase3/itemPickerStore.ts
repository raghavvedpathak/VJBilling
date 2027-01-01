// store/phase3/itemPickerStore.ts — Ephemeral Item Picker Selection Bridge
// Passes selected serialized item or loose-stock entry payload from /billing/select-item back to /billing/sale
// without losing mounted draft invoice or form state.

import { create } from 'zustand';
import type { ItemSearchResult } from '@/types/phase2/phase2.types';

export interface LooseStockEntryPayload {
  looseLotId: string;
  designId: string;
  designName: string;
  purityPercent: number;
  qtySold: number;
  weightSoldMg: number;
  metal: string;
  hsnCode: string;
}

export type PickedSaleItem =
  | { kind: 'SERIALIZED'; item: ItemSearchResult }
  | { kind: 'LOOSE'; payload: LooseStockEntryPayload };

export interface ItemPickerStoreState {
  pickedItem: PickedSaleItem | null;
  setPickedItem: (picked: PickedSaleItem) => void;
  clearPickedItem: () => void;
}

export const useItemPickerStore = create<ItemPickerStoreState>((set) => ({
  pickedItem: null,
  setPickedItem: (picked: PickedSaleItem) => set({ pickedItem: picked }),
  clearPickedItem: () => set({ pickedItem: null }),
}));
