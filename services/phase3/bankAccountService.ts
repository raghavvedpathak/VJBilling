// services/phase3/bankAccountService.ts — Phase 3 Bank Account Master Service (v5.80)
// STEP 16: Firm bank accounts, single default governance, Dual Guard, synchronous safeTransaction,
// canonical auditRepository.log(tx, ...).

import * as Crypto from 'expo-crypto';
import { safeTransaction } from '@/db/safeTransaction';
import { ERR } from '@/constants/errorCodes';
import { bankAccountRepository } from '@/repositories/phase3/bankAccountRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { validateIFSC } from '@/utils/validateIFSC';
import { sanitizeText } from '@/utils/sanitize';
import { getDeviceId } from '@/utils/deviceId';
import {
  BankAccount,
  CreateBankAccountInput,
  UpdateBankAccountInput,
} from '@/types/phase3/phase3.types';

function parseUpiIds(upiIdsInput?: string[] | string | null): string | null {
  if (!upiIdsInput) return null;

  if (Array.isArray(upiIdsInput)) {
    const cleaned = upiIdsInput
      .map((u) => (typeof u === 'string' ? u.trim() : ''))
      .filter(Boolean);
    return cleaned.length > 0 ? JSON.stringify(cleaned) : null;
  }

  if (typeof upiIdsInput === 'string') {
    const trimmed = upiIdsInput.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        const cleaned = parsed
          .map((u) => (typeof u === 'string' ? u.trim() : ''))
          .filter(Boolean);
        return cleaned.length > 0 ? JSON.stringify(cleaned) : null;
      }
    } catch {
      return JSON.stringify([trimmed]);
    }
  }

  return null;
}

function maskAccountNumber(acc: string): string {
  if (!acc) return '';
  if (acc.length <= 4) return acc;
  return 'X'.repeat(acc.length - 4) + acc.slice(-4);
}

export const bankAccountService = {
  /**
   * Creates a new firm bank account.
   * First active account auto-defaults; setting isDefault clears other defaults atomically.
   */
  async createBankAccount(input: CreateBankAccountInput): Promise<BankAccount> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!input.firmId?.trim()) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!input.bankName?.trim()) throw new Error('BANK_NAME_REQUIRED');
    if (!input.accountHolder?.trim()) throw new Error('ACCOUNT_HOLDER_REQUIRED');
    if (!input.accountNumber?.trim()) throw new Error('ACCOUNT_NUMBER_REQUIRED');

    const validIfsc = validateIFSC(input.ifsc);
    const sanitizedBankName = sanitizeText(input.bankName.trim());
    const sanitizedHolder = sanitizeText(input.accountHolder.trim());
    const sanitizedAccNum = sanitizeText(input.accountNumber.trim());
    const sanitizedBranch = input.branch?.trim() ? sanitizeText(input.branch.trim()) : null;
    const serializedUpiIds = parseUpiIds(input.upiIds);
    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      const activeCount = bankAccountRepository.countActiveByFirm(input.firmId, tx);
      const shouldBeDefault = activeCount === 0 || Boolean(input.isDefault);

      if (shouldBeDefault && activeCount > 0) {
        bankAccountRepository.clearDefaultForFirm(tx, input.firmId);
      }

      const account = bankAccountRepository.insert(tx, {
        id: Crypto.randomUUID(),
        firmId: input.firmId,
        bankName: sanitizedBankName,
        accountHolder: sanitizedHolder,
        accountNumber: sanitizedAccNum,
        ifsc: validIfsc,
        branch: sanitizedBranch,
        upiIds: serializedUpiIds,
        isDefault: shouldBeDefault ? 1 : 0,
        isArchived: 0,
      });

      auditRepository.log(tx, {
        firmId: input.firmId,
        eventType: 'BANK_ACCOUNT_CREATED',
        entityId: account.id,
        deviceId,
        payload: {
          bankName: account.bankName,
          accountHolder: account.accountHolder,
          accountNumberMasked: maskAccountNumber(account.accountNumber),
          ifsc: account.ifsc,
          isDefault: account.isDefault,
        },
      });

      return account;
    });
  },

  /**
   * Updates an active bank account.
   */
  async updateBankAccount(
    firmId: string,
    id: string,
    updates: UpdateBankAccountInput
  ): Promise<BankAccount> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId || !id) throw new Error('BANK_ACCOUNT_NOT_FOUND');

    const toUpdate: Partial<BankAccount> = {};
    if (updates.bankName !== undefined) {
      if (!updates.bankName.trim()) throw new Error('BANK_NAME_REQUIRED');
      toUpdate.bankName = sanitizeText(updates.bankName.trim());
    }
    if (updates.accountHolder !== undefined) {
      if (!updates.accountHolder.trim()) throw new Error('ACCOUNT_HOLDER_REQUIRED');
      toUpdate.accountHolder = sanitizeText(updates.accountHolder.trim());
    }
    if (updates.accountNumber !== undefined) {
      if (!updates.accountNumber.trim()) throw new Error('ACCOUNT_NUMBER_REQUIRED');
      toUpdate.accountNumber = sanitizeText(updates.accountNumber.trim());
    }
    if (updates.ifsc !== undefined) {
      toUpdate.ifsc = validateIFSC(updates.ifsc);
    }
    if (updates.branch !== undefined) {
      toUpdate.branch = updates.branch?.trim() ? sanitizeText(updates.branch.trim()) : null;
    }
    if (updates.upiIds !== undefined) {
      toUpdate.upiIds = parseUpiIds(updates.upiIds);
    }

    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      const existing = bankAccountRepository.getById(tx, firmId, id);
      if (!existing) throw new Error('BANK_ACCOUNT_NOT_FOUND');
      if (existing.isArchived === 1) throw new Error('BANK_ACCOUNT_ALREADY_ARCHIVED');

      if (updates.isDefault !== undefined) {
        if (Boolean(updates.isDefault)) {
          bankAccountRepository.clearDefaultForFirm(tx, firmId);
          toUpdate.isDefault = 1;
        } else if (existing.isDefault === 1) {
          toUpdate.isDefault = 0;
        }
      }

      const updated = bankAccountRepository.update(tx, firmId, id, toUpdate);
      if (!updated) throw new Error('BANK_ACCOUNT_NOT_FOUND');

      auditRepository.log(tx, {
        firmId,
        eventType: 'BANK_ACCOUNT_UPDATED',
        entityId: id,
        deviceId,
        payload: {
          bankName: updated.bankName,
          accountHolder: updated.accountHolder,
          accountNumberMasked: maskAccountNumber(updated.accountNumber),
          ifsc: updated.ifsc,
          isDefault: updated.isDefault,
        },
      });

      return updated;
    });
  },

  /**
   * Sets a bank account as the active default for a firm (clears previous default atomically).
   */
  async setDefaultBankAccount(firmId: string, id: string): Promise<BankAccount> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId || !id) throw new Error('BANK_ACCOUNT_NOT_FOUND');
    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      const existing = bankAccountRepository.getById(tx, firmId, id);
      if (!existing) throw new Error('BANK_ACCOUNT_NOT_FOUND');
      if (existing.isArchived === 1) throw new Error('BANK_ACCOUNT_ALREADY_ARCHIVED');

      const updated = bankAccountRepository.setDefault(firmId, id, tx);
      if (!updated) throw new Error('BANK_ACCOUNT_NOT_FOUND');

      auditRepository.log(tx, {
        firmId,
        eventType: 'BANK_ACCOUNT_SET_DEFAULT',
        entityId: id,
        deviceId,
        payload: {
          bankAccountId: id,
          bankName: updated.bankName,
          accountNumberMasked: maskAccountNumber(updated.accountNumber),
        },
      });

      return updated;
    });
  },

  /**
   * Archives a bank account (soft delete). Promotes another active account if archiving the default.
   */
  async archiveBankAccount(
    firmId: string,
    id: string,
    newDefaultId?: string
  ): Promise<BankAccount> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId || !id) throw new Error('BANK_ACCOUNT_NOT_FOUND');
    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      const existing = bankAccountRepository.getById(tx, firmId, id);
      if (!existing) throw new Error('BANK_ACCOUNT_NOT_FOUND');
      if (existing.isArchived === 1) throw new Error('BANK_ACCOUNT_ALREADY_ARCHIVED');

      const otherActive = bankAccountRepository
        .listByFirm(firmId, false, tx)
        .filter((a) => a.id !== id);

      if (existing.isDefault === 1 && otherActive.length > 0) {
        const replacementId =
          newDefaultId && otherActive.some((a) => a.id === newDefaultId)
            ? newDefaultId
            : otherActive[0].id;
        bankAccountRepository.setDefault(firmId, replacementId, tx);
      }

      const archived = bankAccountRepository.update(tx, firmId, id, {
        isArchived: 1,
        isDefault: 0,
      });
      if (!archived) throw new Error('BANK_ACCOUNT_NOT_FOUND');

      auditRepository.log(tx, {
        firmId,
        eventType: 'BANK_ACCOUNT_ARCHIVED',
        entityId: id,
        deviceId,
        payload: {
          bankAccountId: id,
          bankName: archived.bankName,
          accountNumberMasked: maskAccountNumber(archived.accountNumber),
        },
      });

      return archived;
    });
  },

  async getBankAccountById(firmId: string, id: string): Promise<BankAccount | null> {
    if (!firmId || !id) return null;
    return bankAccountRepository.getById(firmId, id);
  },

  async listBankAccounts(firmId: string, includeArchived = false): Promise<BankAccount[]> {
    if (!firmId) return [];
    return bankAccountRepository.listByFirm(firmId, includeArchived);
  },

  async getDefaultBankAccount(firmId: string): Promise<BankAccount | null> {
    if (!firmId) return null;
    return bankAccountRepository.getDefault(firmId);
  },
};
