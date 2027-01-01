// store/phase3/customerPickerStore.ts — Ephemeral Customer Picker Selection Bridge
// Passes selected or newly registered Customer from /billing/select-customer back to callers
// without losing mounted draft/form state. Scoped by `pickedFor` target to prevent cross-screen leaks.

import { create } from 'zustand';
import type { Customer } from '@/types/phase3/phase3.types';

export type CustomerPickerTarget = 'sale' | 'payments' | 'add-urd';

export interface CustomerPickerStoreState {
  pickedCustomer: Customer | null;
  pickedFor: CustomerPickerTarget | null;
  setPickedCustomer: (customer: Customer, target?: CustomerPickerTarget | null) => void;
  clearPickedCustomer: () => void;
}

export const useCustomerPickerStore = create<CustomerPickerStoreState>((set) => ({
  pickedCustomer: null,
  pickedFor: null,
  setPickedCustomer: (customer: Customer, target: CustomerPickerTarget | null = null) =>
    set({ pickedCustomer: customer, pickedFor: target }),
  clearPickedCustomer: () => set({ pickedCustomer: null, pickedFor: null }),
}));
