// services/phase3/customerService.ts — Phase 3 Customer Master Service (v5.80)
// STEP 1: Dual Guard, synchronous safeTransaction, best-effort nullable fyId (FIX-CUSTOMER-FYID-1),
// whitelisted CRUD, idempotent deactivate/reactivate, zero-transaction hard delete (FIX-PARTY-HARDDELETE-1).

import * as Crypto from 'expo-crypto';
import { safeTransaction } from '@/db/safeTransaction';
import { ERR } from '@/constants/errorCodes';
import { customerRepository } from '@/repositories/phase3/customerRepository';
import { oldMetalLotRepository } from '@/repositories/phase2/oldMetalLotRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { fyService } from '@/services/phase1/fyService';
import { urdPurchaseService } from '@/services/phase2/urdPurchaseService';
import { accountingTruthService } from '@/services/phase3/accountingTruthService';
import { validateGSTIN } from '@/utils/validateGSTIN';
import { getDeviceId } from '@/utils/deviceId';
import { now } from '@/utils/now';
import { Customer, CreateCustomerInput, UpdateCustomerInput } from '@/types/phase3/phase3.types';

function pickAuditFields(row: Customer) {
  return {
    name: row.name,
    mobile: row.mobile,
    gstin: row.gstin,
    address: row.address,
    aadhaarNumber: row.aadhaarNumber,
    panNumber: row.panNumber,
  };
}

/**
 * FIX-CUSTOMER-FYID-1 (v5.53) + FIX-P3-SYNCTX-1 (v5.58):
 * Resolves creation-metadata fyId OUTSIDE safeTransaction without ever calling getActiveFY().
 * Returns null if today falls outside any ACTIVE FY (e.g. between FY end and next FY creation).
 */
async function resolveFyIdBestEffort(firmId: string): Promise<string | null> {
  const todayIso = now().slice(0, 10);
  try {
    return await fyService.resolveTransactionFyId(firmId, todayIso);
  } catch (err: any) {
    if (err?.message === ERR.ENTRY_DATE_IN_CLOSED_FY) {
      return null;
    }
    throw err;
  }
}

export const customerService = {
  /**
   * Creates a new customer (STEP 1).
   * Blank name throws CUSTOMER_REQUIRED (FIX-P3-CUSTREQ-1).
   */
  async createCustomer(input: CreateCustomerInput): Promise<Customer> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!input.firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    const trimmedName = input.name?.trim() ?? '';
    if (!trimmedName) throw new Error(ERR.CUSTOMER_REQUIRED);

    const trimmedGstin = input.gstin?.trim() || null;
    if (trimmedGstin) {
      validateGSTIN(trimmedGstin);
    }

    const trimmedMobile = input.mobile?.trim() || null;
    const fyIdBeforeTx = await resolveFyIdBestEffort(input.firmId);
    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      if (trimmedMobile) {
        const dup = customerRepository.findByMobile(tx, input.firmId, trimmedMobile);
        if (dup) {
          console.warn(
            `[customerService] Soft duplicate mobile warning: ${trimmedMobile} already used by ${dup.name}`
          );
        }
      }

      const customer = customerRepository.insert(tx, {
        id: Crypto.randomUUID(),
        firmId: input.firmId,
        fyId: fyIdBeforeTx,
        name: trimmedName,
        mobile: trimmedMobile,
        gstin: trimmedGstin,
        address: input.address?.trim() || null,
        aadhaarNumber: input.aadhaarNumber?.trim() || null,
        panNumber: input.panNumber?.trim() || null,
        isDeleted: 0,
      });

      auditRepository.log(tx, {
        eventType: 'CUSTOMER_CREATED',
        firmId: input.firmId,
        entityId: customer.id,
        deviceId,
        payload: {
          name: customer.name,
          aadhaarNumber: customer.aadhaarNumber ?? null,
          panNumber: customer.panNumber ?? null,
        },
      });

      return customer;
    });
  },

  /**
   * SEARCH-P3 (v5.5): READ-ONLY customer name/mobile typeahead (min 2 chars).
   */
  async searchCustomers(firmId: string, query: string): Promise<Customer[]> {
    if (!query || query.trim().length < 2) {
      throw new Error(ERR.CUSTOMER_SEARCH_QUERY_TOO_SHORT);
    }
    return customerRepository.searchByNameOrMobile(firmId, query.trim());
  },

  async getCustomerById(firmId: string, id: string): Promise<Customer | null> {
    if (!firmId || !id) return null;
    return customerRepository.findById(firmId, id);
  },

  async listCustomers(firmId: string, includeDeleted = false): Promise<Customer[]> {
    if (!firmId) return [];
    return customerRepository.listByFirm(firmId, undefined, includeDeleted);
  },

  /**
   * Updates whitelisted editable fields on a customer (unconditional regardless of history).
   */
  async updateCustomer(
    firmId: string,
    customerId: string,
    input: UpdateCustomerInput
  ): Promise<Customer> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId || !customerId) throw new Error(ERR.CUSTOMER_NOT_FOUND);

    const patch: UpdateCustomerInput = {};
    if (input.name !== undefined) {
      const trimmedName = input.name.trim();
      if (!trimmedName) throw new Error(ERR.CUSTOMER_REQUIRED);
      patch.name = trimmedName;
    }
    if (input.mobile !== undefined) patch.mobile = input.mobile?.trim() || null;
    if (input.gstin !== undefined) {
      const trimmedGstin = input.gstin?.trim() || null;
      if (trimmedGstin) validateGSTIN(trimmedGstin);
      patch.gstin = trimmedGstin;
    }
    if (input.address !== undefined) patch.address = input.address?.trim() || null;
    if (input.aadhaarNumber !== undefined) {
      patch.aadhaarNumber = input.aadhaarNumber?.trim() || null;
    }
    if (input.panNumber !== undefined) patch.panNumber = input.panNumber?.trim() || null;

    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      const existing = customerRepository.findById(tx, firmId, customerId);
      if (!existing) throw new Error(ERR.CUSTOMER_NOT_FOUND);

      const updated = customerRepository.update(tx, firmId, customerId, patch);

      auditRepository.log(tx, {
        eventType: 'CUSTOMER_UPDATED',
        firmId,
        entityId: customerId,
        deviceId,
        payload: {
          before: pickAuditFields(existing),
          after: pickAuditFields(updated),
        },
      });

      return updated;
    });
  },

  /**
   * Soft-deactivates a customer (idempotent; allowed regardless of transaction history).
   */
  async deactivateCustomer(firmId: string, customerId: string): Promise<void> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId || !customerId) throw new Error(ERR.CUSTOMER_NOT_FOUND);
    const deviceId = getDeviceId();

    safeTransaction((tx) => {
      const existing = customerRepository.findById(tx, firmId, customerId);
      if (!existing) throw new Error(ERR.CUSTOMER_NOT_FOUND);
      if (existing.isDeleted === 1) return; // idempotent

      customerRepository.setDeleted(tx, firmId, customerId, 1);

      auditRepository.log(tx, {
        eventType: 'CUSTOMER_DEACTIVATED',
        firmId,
        entityId: customerId,
        deviceId,
        payload: { name: existing.name },
      });
    });
  },

  /**
   * Temporary alias for pre-Step-10 UI callers — delegates to deactivateCustomer().
   */
  async softDeleteCustomer(firmId: string, customerId: string): Promise<void> {
    return this.deactivateCustomer(firmId, customerId);
  },

  /**
   * Reactivates a previously deactivated customer on the same row (idempotent).
   */
  async reactivateCustomer(firmId: string, customerId: string): Promise<void> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId || !customerId) throw new Error(ERR.CUSTOMER_NOT_FOUND);
    const deviceId = getDeviceId();

    safeTransaction((tx) => {
      const existing = customerRepository.findById(tx, firmId, customerId);
      if (!existing) throw new Error(ERR.CUSTOMER_NOT_FOUND);
      if (existing.isDeleted === 0) return; // idempotent

      customerRepository.setDeleted(tx, firmId, customerId, 0);

      auditRepository.log(tx, {
        eventType: 'CUSTOMER_REACTIVATED',
        firmId,
        entityId: customerId,
        deviceId,
        payload: { name: existing.name },
      });
    });
  },

  /**
   * FIX-PARTY-HARDDELETE-1 (v5.50) + FIX-PARTY-COUNT-1 (v5.52) + FIX-P3-BOOKDEL-1 (v5.80):
   * Hard-deletes a customer ONLY when countTransactions() === 0 across Phase 3 & Phase 2 seams.
   * Logs CUSTOMER_DELETED audit row BEFORE deleting.
   */
  async deleteCustomer(firmId: string, customerId: string): Promise<void> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId || !customerId) throw new Error(ERR.CUSTOMER_NOT_FOUND);

    // Phase 2 read-only seams executed BEFORE synchronous safeTransaction (P2-1, P2-2)
    const urdCount = await Promise.resolve(
      urdPurchaseService.countByCustomerId(firmId, customerId)
    );
    const oldMetalCount = await Promise.resolve(
      oldMetalLotRepository.countByCustomerId(firmId, customerId)
    );
    const deviceId = getDeviceId();

    safeTransaction((tx) => {
      const existing = customerRepository.findById(tx, firmId, customerId);
      if (!existing) throw new Error(ERR.CUSTOMER_NOT_FOUND);

      const phase3Count = customerRepository.countTransactions(tx, firmId, customerId);
      if (phase3Count + urdCount + oldMetalCount > 0) {
        throw new Error(ERR.CUSTOMER_HAS_TRANSACTIONS);
      }

      auditRepository.log(tx, {
        eventType: 'CUSTOMER_DELETED',
        firmId,
        entityId: customerId,
        deviceId,
        payload: { name: existing.name },
      });

      customerRepository.hardDelete(tx, firmId, customerId);
    });
  },

  /**
   * Derives customer balance across all FYs via AccountingTruthService (60s MMKV cache).
   */
  async getCustomerBalance(firmId: string, customerId: string): Promise<number> {
    if (!firmId || !customerId) return 0;
    return accountingTruthService.deriveCustomerBalance(customerId, firmId);
  },
};
