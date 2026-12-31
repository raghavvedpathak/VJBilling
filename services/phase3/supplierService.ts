// services/phase3/supplierService.ts — Phase 3 Supplier Master Service (v5.80)
// STEP 2: External purchase parties only (SUPPLIER | REFINERY | VENDOR — never KARIGAR).
// Dual Guard, synchronous safeTransaction, whitelisted CRUD, idempotent deactivate/reactivate,
// and zero-transaction hard delete (FIX-PARTY-HARDDELETE-1 / FIX-P3-BOOKDEL-1).

import * as Crypto from 'expo-crypto';
import { safeTransaction } from '@/db/safeTransaction';
import { ERR } from '@/constants/errorCodes';
import { supplierRepository } from '@/repositories/phase3/supplierRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { accountingTruthService } from '@/services/phase3/accountingTruthService';
import { validateGSTIN } from '@/utils/validateGSTIN';
import { getDeviceId } from '@/utils/deviceId';
import {
  Supplier,
  CreateSupplierInput,
  UpdateSupplierInput,
  SupplierType,
} from '@/types/phase3/phase3.types';

const ALLOWED_SUPPLIER_TYPES: readonly SupplierType[] = ['SUPPLIER', 'REFINERY', 'VENDOR'];

function isValidSupplierType(value: unknown): value is SupplierType {
  return typeof value === 'string' && ALLOWED_SUPPLIER_TYPES.includes(value as SupplierType);
}

function pickAuditFields(row: Supplier) {
  return {
    name: row.name,
    mobile: row.mobile,
    gstin: row.gstin,
    address: row.address,
    type: row.type,
    bankName: row.bankName,
    bankAccount: row.bankAccount,
    ifsc: row.ifsc,
  };
}

export const supplierService = {
  /**
   * Creates a new supplier (STEP 2).
   * Type is strictly locked to SUPPLIER | REFINERY | VENDOR (KARIGAR throws SUPPLIER_TYPE_INVALID).
   */
  async createSupplier(input: CreateSupplierInput): Promise<Supplier> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!input.firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    const trimmedName = input.name?.trim() ?? '';
    if (!trimmedName) throw new Error(ERR.INVALID_TEXT_CONTENT);

    if (!isValidSupplierType(input.type)) {
      throw new Error(ERR.SUPPLIER_TYPE_INVALID);
    }

    const trimmedGstin = input.gstin?.trim() || null;
    if (trimmedGstin) {
      validateGSTIN(trimmedGstin);
    }

    const trimmedMobile = input.mobile?.trim() || null;
    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      if (trimmedMobile) {
        const dup = supplierRepository.findByMobile(tx, input.firmId, trimmedMobile);
        if (dup) {
          console.warn(
            `[supplierService] Soft duplicate mobile warning: ${trimmedMobile} already used by ${dup.name}`
          );
        }
      }

      const supplier = supplierRepository.insert(tx, {
        id: Crypto.randomUUID(),
        firmId: input.firmId,
        name: trimmedName,
        mobile: trimmedMobile,
        gstin: trimmedGstin,
        address: input.address?.trim() || null,
        type: input.type,
        bankName: input.bankName?.trim() || null,
        bankAccount: input.bankAccount?.trim() || null,
        ifsc: input.ifsc?.trim()?.toUpperCase() || null,
        isArchived: 0,
      });

      auditRepository.log(tx, {
        eventType: 'SUPPLIER_CREATED',
        firmId: input.firmId,
        entityId: supplier.id,
        deviceId,
        payload: {
          name: supplier.name,
          type: supplier.type,
        },
      });

      return supplier;
    });
  },

  /**
   * SEARCH-P3 (v5.5): READ-ONLY supplier name/mobile typeahead (min 2 chars).
   */
  async searchSuppliers(firmId: string, query: string): Promise<Supplier[]> {
    if (!query || query.trim().length < 2) {
      throw new Error(ERR.SUPPLIER_SEARCH_QUERY_TOO_SHORT);
    }
    return supplierRepository.searchByNameOrMobile(firmId, query.trim());
  },

  async getSupplierById(firmId: string, id: string): Promise<Supplier | null> {
    if (!firmId || !id) return null;
    return supplierRepository.findById(firmId, id);
  },

  async listSuppliers(firmId: string, includeArchived = false): Promise<Supplier[]> {
    if (!firmId) return [];
    return supplierRepository.listByFirm(firmId, undefined, includeArchived);
  },

  /**
   * Updates whitelisted editable fields on a supplier (unconditional regardless of history).
   */
  async updateSupplier(
    firmId: string,
    supplierId: string,
    input: UpdateSupplierInput
  ): Promise<Supplier> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId || !supplierId) throw new Error(ERR.SUPPLIER_NOT_FOUND);

    const patch: UpdateSupplierInput = {};
    if (input.name !== undefined) {
      const trimmedName = input.name.trim();
      if (!trimmedName) throw new Error(ERR.INVALID_TEXT_CONTENT);
      patch.name = trimmedName;
    }
    if (input.type !== undefined) {
      if (!isValidSupplierType(input.type)) {
        throw new Error(ERR.SUPPLIER_TYPE_INVALID);
      }
      patch.type = input.type;
    }
    if (input.gstin !== undefined) {
      const trimmedGstin = input.gstin?.trim() || null;
      if (trimmedGstin) validateGSTIN(trimmedGstin);
      patch.gstin = trimmedGstin;
    }
    if (input.mobile !== undefined) patch.mobile = input.mobile?.trim() || null;
    if (input.address !== undefined) patch.address = input.address?.trim() || null;
    if (input.bankName !== undefined) patch.bankName = input.bankName?.trim() || null;
    if (input.bankAccount !== undefined) patch.bankAccount = input.bankAccount?.trim() || null;
    if (input.ifsc !== undefined) patch.ifsc = input.ifsc?.trim()?.toUpperCase() || null;

    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      const existing = supplierRepository.findById(tx, firmId, supplierId);
      if (!existing) throw new Error(ERR.SUPPLIER_NOT_FOUND);

      const updated = supplierRepository.update(tx, firmId, supplierId, patch);

      auditRepository.log(tx, {
        eventType: 'SUPPLIER_UPDATED',
        firmId,
        entityId: supplierId,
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
   * Soft-deactivates (archives) a supplier (idempotent; allowed regardless of history).
   */
  async deactivateSupplier(firmId: string, supplierId: string): Promise<void> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId || !supplierId) throw new Error(ERR.SUPPLIER_NOT_FOUND);
    const deviceId = getDeviceId();

    safeTransaction((tx) => {
      const existing = supplierRepository.findById(tx, firmId, supplierId);
      if (!existing) throw new Error(ERR.SUPPLIER_NOT_FOUND);
      if (existing.isArchived === 1) return; // idempotent

      supplierRepository.setArchived(tx, firmId, supplierId, 1);

      auditRepository.log(tx, {
        eventType: 'SUPPLIER_DEACTIVATED',
        firmId,
        entityId: supplierId,
        deviceId,
        payload: { name: existing.name },
      });
    });
  },

  /**
   * Temporary alias for pre-Step-10 UI callers — delegates to deactivateSupplier().
   */
  async archiveSupplier(firmId: string, supplierId: string): Promise<void> {
    return this.deactivateSupplier(firmId, supplierId);
  },

  /**
   * Reactivates an archived supplier on the same row (idempotent).
   */
  async reactivateSupplier(firmId: string, supplierId: string): Promise<void> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId || !supplierId) throw new Error(ERR.SUPPLIER_NOT_FOUND);
    const deviceId = getDeviceId();

    safeTransaction((tx) => {
      const existing = supplierRepository.findById(tx, firmId, supplierId);
      if (!existing) throw new Error(ERR.SUPPLIER_NOT_FOUND);
      if (existing.isArchived === 0) return; // idempotent

      supplierRepository.setArchived(tx, firmId, supplierId, 0);

      auditRepository.log(tx, {
        eventType: 'SUPPLIER_REACTIVATED',
        firmId,
        entityId: supplierId,
        deviceId,
        payload: { name: existing.name },
      });
    });
  },

  /**
   * FIX-PARTY-HARDDELETE-1 (v5.50) + FIX-PARTY-COUNT-1 (v5.52) + FIX-P3-BOOKDEL-1 (v5.80):
   * Hard-deletes a supplier ONLY when countTransactions() === 0 across all FYs.
   * Logs SUPPLIER_DELETED audit row BEFORE deleting.
   */
  async deleteSupplier(firmId: string, supplierId: string): Promise<void> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId || !supplierId) throw new Error(ERR.SUPPLIER_NOT_FOUND);
    const deviceId = getDeviceId();

    safeTransaction((tx) => {
      const existing = supplierRepository.findById(tx, firmId, supplierId);
      if (!existing) throw new Error(ERR.SUPPLIER_NOT_FOUND);

      const txnCount = supplierRepository.countTransactions(tx, firmId, supplierId);
      if (txnCount > 0) {
        throw new Error(ERR.SUPPLIER_HAS_TRANSACTIONS);
      }

      auditRepository.log(tx, {
        eventType: 'SUPPLIER_DELETED',
        firmId,
        entityId: supplierId,
        deviceId,
        payload: { name: existing.name },
      });

      supplierRepository.hardDelete(tx, firmId, supplierId);
    });
  },

  /**
   * Derives supplier payable balance across all FYs via AccountingTruthService (60s MMKV cache).
   */
  async getSupplierBalance(firmId: string, supplierId: string): Promise<number> {
    if (!firmId || !supplierId) return 0;
    return accountingTruthService.deriveSupplierBalance(supplierId, firmId);
  },
};
