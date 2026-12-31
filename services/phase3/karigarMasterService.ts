// services/phase3/karigarMasterService.ts — Phase 3 Karigar Master & Dual Ledger Service (v5.80)
// STEP 3 / 3A / 3B / 3C / 3D:
// - Independent job-work party (not a supplier subtype)
// - Separate GOLD & SILVER cross-FY fine balances (FIX-P3-KMETAL-1, FIX-KARIGAR-CROSSFY-1)
// - Karigar credit balance (negative fineOutstandingMg) paid via STEP 3D payKarigarMetal()
//   and reversed via reverseKarigarMetalPayment() (FIX-P3-KCREDIT-1, FIX-P3-KPAY-1, FIX-P3-KPAYREV-1)
// - Wrapper (dual guard + async lookups) -> synchronous safeTransaction() (FIX-P3-SYNCTX-1)

import * as Crypto from 'expo-crypto';
import { safeTransaction } from '@/db/safeTransaction';
import { ERR } from '@/constants/errorCodes';
import { karigarMasterRepository } from '@/repositories/phase3/karigarMasterRepository';
import {
  karigarLedgerRepository,
  getMetalBalance,
  getMetalBalanceTx,
  type KarigarMetalIntegrityResult,
} from '@/repositories/phase3/karigarLedgerRepository';
import { itemEventRepository } from '@/repositories/phase2/itemEventRepository';
import { karigarFlowRepository } from '@/repositories/phase4/karigarFlowRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { fyService } from '@/services/phase1/fyService';
import { fineStockService } from '@/services/phase2/fineStockService';
import { sanitizeText } from '@/utils/sanitize';
import { getDeviceId } from '@/utils/deviceId';
import { now } from '@/utils/now';
import {
  Karigar,
  CreateKarigarInput,
  UpdateKarigarInput,
  KarigarLedgerEntry,
  KarigarBalanceSummary,
  SettleKarigarMetalInput,
  RecordKarigarMixedPaymentInput,
  RecordKarigarMixedPaymentResult,
  PayKarigarMetalInput,
  PayKarigarMetalResult,
  ReverseKarigarMetalPaymentInput,
  PaymentMode,
} from '@/types/phase3/phase3.types';

const ALLOWED_PAYMENT_MODES: readonly PaymentMode[] = ['CASH', 'BANK', 'UPI'];

function pickAuditFields(row: Karigar) {
  return {
    name: row.name,
    mobile: row.mobile,
    address: row.address,
    speciality: row.speciality,
    bankName: row.bankName,
    bankAccount: row.bankAccount,
    ifsc: row.ifsc,
  };
}

function validateMoneyPaymentFields(
  mode: PaymentMode | null | undefined,
  bankAccountId: string | null | undefined
): { mode: PaymentMode; bankAccountId: string | null } {
  if (!mode || !ALLOWED_PAYMENT_MODES.includes(mode)) {
    throw new Error(ERR.BANK_ACCOUNT_REQUIRED);
  }
  const trimmedBank = bankAccountId?.trim() || null;
  if ((mode === 'BANK' || mode === 'UPI') && !trimmedBank) {
    throw new Error(ERR.BANK_ACCOUNT_REQUIRED);
  }
  if (mode === 'CASH' && trimmedBank) {
    throw new Error('BANK_ACCOUNT_MUST_BE_NULL_FOR_CASH');
  }
  return { mode, bankAccountId: mode === 'CASH' ? null : trimmedBank };
}

export const karigarMasterService = {
  /**
   * Creates a new karigar (STEP 3 — Phase 3 editable fields only, FIX-P3-KEDIT-1).
   */
  async createKarigar(input: CreateKarigarInput): Promise<Karigar> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!input.firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    const trimmedName = input.name?.trim() ?? '';
    if (!trimmedName) throw new Error(ERR.INVALID_TEXT_CONTENT);

    const trimmedMobile = input.mobile?.trim() || null;
    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      if (trimmedMobile) {
        const dup = karigarMasterRepository.findByMobile(tx, input.firmId, trimmedMobile);
        if (dup) {
          console.warn(
            `[karigarMasterService] Soft duplicate mobile warning: ${trimmedMobile} already used by ${dup.name}`
          );
        }
      }

      const created = karigarMasterRepository.insert(tx, {
        id: Crypto.randomUUID(),
        firmId: input.firmId,
        name: trimmedName,
        mobile: trimmedMobile,
        address: input.address?.trim() || null,
        speciality: input.speciality?.trim() || null,
        bankName: input.bankName?.trim() || null,
        bankAccount: input.bankAccount?.trim() || null,
        ifsc: input.ifsc?.trim()?.toUpperCase() || null,
        isArchived: 0,
      });

      auditRepository.log(tx, {
        eventType: 'KARIGAR_CREATED',
        firmId: input.firmId,
        entityId: created.id,
        deviceId,
        payload: { name: created.name },
      });

      return created;
    });
  },

  async searchKarigars(firmId: string, query: string): Promise<Karigar[]> {
    if (!query || query.trim().length < 2) return [];
    return karigarMasterRepository.searchByNameOrMobile(firmId, query.trim());
  },

  async getKarigarById(firmId: string, id: string): Promise<Karigar | null> {
    if (!firmId || !id) return null;
    return karigarMasterRepository.findById(firmId, id);
  },

  async listKarigars(firmId: string, includeArchived = false): Promise<Karigar[]> {
    if (!firmId) return [];
    return karigarMasterRepository.listByFirm(firmId, undefined, includeArchived);
  },

  async getKarigarBalances(firmId: string, karigarId: string): Promise<KarigarBalanceSummary> {
    if (!firmId || !karigarId) {
      return { fineOutstandingMg: { GOLD: 0, SILVER: 0 }, moneyOutstandingPaise: 0 };
    }
    return karigarLedgerRepository.getBalanceSummary(firmId, karigarId);
  },

  async getKarigarLedgerEntries(firmId: string, karigarId: string): Promise<KarigarLedgerEntry[]> {
    if (!firmId || !karigarId) return [];
    return karigarLedgerRepository.getEntriesByKarigar(firmId, karigarId);
  },

  /**
   * Updates Phase 3 whitelisted editable fields only (FIX-P3-KEDIT-1).
   */
  async updateKarigar(
    firmId: string,
    karigarId: string,
    input: UpdateKarigarInput
  ): Promise<Karigar> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId || !karigarId) throw new Error(ERR.KARIGAR_NOT_FOUND);

    const patch: UpdateKarigarInput = {};
    if (input.name !== undefined) {
      const trimmedName = input.name.trim();
      if (!trimmedName) throw new Error(ERR.INVALID_TEXT_CONTENT);
      patch.name = trimmedName;
    }
    if (input.mobile !== undefined) patch.mobile = input.mobile?.trim() || null;
    if (input.address !== undefined) patch.address = input.address?.trim() || null;
    if (input.speciality !== undefined) patch.speciality = input.speciality?.trim() || null;
    if (input.bankName !== undefined) patch.bankName = input.bankName?.trim() || null;
    if (input.bankAccount !== undefined) patch.bankAccount = input.bankAccount?.trim() || null;
    if (input.ifsc !== undefined) patch.ifsc = input.ifsc?.trim()?.toUpperCase() || null;

    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      const existing = karigarMasterRepository.findById(tx, firmId, karigarId);
      if (!existing) throw new Error(ERR.KARIGAR_NOT_FOUND);

      const updated = karigarMasterRepository.update(tx, firmId, karigarId, patch);

      auditRepository.log(tx, {
        eventType: 'KARIGAR_UPDATED',
        firmId,
        entityId: karigarId,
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
   * Soft-deactivates (archives) a karigar (idempotent; does not gate on balance).
   */
  async deactivateKarigar(firmId: string, karigarId: string): Promise<void> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId || !karigarId) throw new Error(ERR.KARIGAR_NOT_FOUND);
    const deviceId = getDeviceId();

    safeTransaction((tx) => {
      const existing = karigarMasterRepository.findById(tx, firmId, karigarId);
      if (!existing) throw new Error(ERR.KARIGAR_NOT_FOUND);
      if (existing.isArchived === 1) return; // idempotent

      karigarMasterRepository.setArchived(tx, firmId, karigarId, 1);

      auditRepository.log(tx, {
        eventType: 'KARIGAR_DEACTIVATED',
        firmId,
        entityId: karigarId,
        deviceId,
        payload: { name: existing.name },
      });
    });
  },

  /**
   * Temporary alias for pre-Step-10 UI callers — delegates to deactivateKarigar().
   */
  async archiveKarigar(firmId: string, karigarId: string): Promise<boolean> {
    await this.deactivateKarigar(firmId, karigarId);
    return true;
  },

  /**
   * Reactivates an archived karigar on the same row (idempotent).
   */
  async reactivateKarigar(firmId: string, karigarId: string): Promise<void> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId || !karigarId) throw new Error(ERR.KARIGAR_NOT_FOUND);
    const deviceId = getDeviceId();

    safeTransaction((tx) => {
      const existing = karigarMasterRepository.findById(tx, firmId, karigarId);
      if (!existing) throw new Error(ERR.KARIGAR_NOT_FOUND);
      if (existing.isArchived === 0) return; // idempotent

      karigarMasterRepository.setArchived(tx, firmId, karigarId, 0);

      auditRepository.log(tx, {
        eventType: 'KARIGAR_REACTIVATED',
        firmId,
        entityId: karigarId,
        deviceId,
        payload: { name: existing.name },
      });
    });
  },

  /**
   * FIX-PARTY-HARDDELETE-1 (v5.50) + FIX-PARTY-COUNT-1 (v5.52) + Phase 4 Handoff:
   * Hard-deletes a karigar ONLY when zero transactions exist across:
   * (a) karigar_ledger, (b) Phase 2 item_events (P2-3), (c) Phase 4 karigar_issues.
   * Logs KARIGAR_DELETED BEFORE deleting.
   */
  async deleteKarigar(firmId: string, karigarId: string): Promise<void> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId || !karigarId) throw new Error(ERR.KARIGAR_NOT_FOUND);

    // Cross-phase read-only seams executed BEFORE synchronous safeTransaction
    const itemEventCount = await Promise.resolve(
      itemEventRepository.countByKarigarId(firmId, karigarId)
    );
    const phase4IssueCount = karigarFlowRepository.countByKarigarId(firmId, karigarId);
    const deviceId = getDeviceId();

    safeTransaction((tx) => {
      const existing = karigarMasterRepository.findById(tx, firmId, karigarId);
      if (!existing) throw new Error(ERR.KARIGAR_NOT_FOUND);

      const ledgerCount = karigarMasterRepository.countTransactions(tx, firmId, karigarId);
      if (ledgerCount + itemEventCount + phase4IssueCount > 0) {
        throw new Error(ERR.KARIGAR_HAS_TRANSACTIONS);
      }

      auditRepository.log(tx, {
        eventType: 'KARIGAR_DELETED',
        firmId,
        entityId: karigarId,
        deviceId,
        payload: { name: existing.name },
      });

      karigarMasterRepository.hardDelete(tx, firmId, karigarId);
    });
  },

  /**
   * STEP 3B — settleKarigarMetalAsMoney() (FIX-KARIGAR-SETTLEDATE-1 / FIX-P3-KMETAL-1).
   * Wrapper resolves fyId from settlementDate; synchronous tx verifies karigar, linked METAL_OUT,
   * and per-metal fineOutstandingMg[metal] >= fineWeightMg before inserting METAL_SETTLED_AS_MONEY.
   */
  async settleKarigarMetalAsMoney(
    input: SettleKarigarMetalInput
  ): Promise<{ entry: KarigarLedgerEntry; newBalance: KarigarBalanceSummary }> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!input.firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!input.karigarId) throw new Error(ERR.KARIGAR_NOT_FOUND);
    if (!Number.isInteger(input.fineWeightMg) || input.fineWeightMg <= 0) {
      throw new Error(ERR.SETTLEMENT_WEIGHT_INVALID);
    }
    if (!Number.isInteger(input.ratePaisePerGram) || input.ratePaisePerGram <= 0) {
      throw new Error(ERR.SETTLEMENT_RATE_INVALID);
    }
    const linkedMetalEntryId = input.linkedMetalEntryId?.trim() ?? '';
    if (!linkedMetalEntryId) {
      throw new Error(ERR.LINKED_METAL_ENTRY_INVALID);
    }

    const fyId = await fyService.resolveTransactionFyId(input.firmId, input.settlementDate);
    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      const party = karigarMasterRepository.findById(tx, input.firmId, input.karigarId);
      if (!party) throw new Error(ERR.KARIGAR_NOT_FOUND);

      const linkedEntry = karigarLedgerRepository.findById(tx, linkedMetalEntryId);
      if (
        !linkedEntry ||
        linkedEntry.type !== 'METAL_OUT' ||
        linkedEntry.karigarId !== input.karigarId ||
        linkedEntry.firmId !== input.firmId ||
        (linkedEntry.metal !== 'GOLD' && linkedEntry.metal !== 'SILVER')
      ) {
        throw new Error(ERR.LINKED_METAL_ENTRY_INVALID);
      }

      const metal = linkedEntry.metal;
      const balance = getMetalBalanceTx(tx, input.karigarId, input.firmId);
      if (balance.fineOutstandingMg[metal] < input.fineWeightMg) {
        throw new Error(ERR.SETTLEMENT_EXCEEDS_METAL_BALANCE);
      }

      const amountPaise = Math.round((input.fineWeightMg / 1000) * input.ratePaisePerGram);

      const entry = karigarLedgerRepository.insert(tx, {
        firmId: input.firmId,
        fyId,
        karigarId: input.karigarId,
        type: 'METAL_SETTLED_AS_MONEY',
        metal,
        weightMg: input.fineWeightMg,
        purityPct: 0,
        amountPaise,
        ratePaisePerGram: input.ratePaisePerGram,
        isManualRate: 1,
        linkedEntityId: linkedMetalEntryId,
        linkedJobWorkId: linkedEntry.linkedJobWorkId ?? null,
        notes: input.notes?.trim() || null,
      });

      auditRepository.log(tx, {
        eventType: 'KARIGAR_METAL_SETTLED',
        firmId: input.firmId,
        entityId: entry.id,
        deviceId,
        payload: {
          karigarId: input.karigarId,
          metal,
          fineWeightMg: input.fineWeightMg,
          ratePaisePerGram: input.ratePaisePerGram,
          amountPaise,
          linkedMetalEntryId,
        },
      });

      const newBalance = getMetalBalanceTx(tx, input.karigarId, input.firmId);
      return { entry, newBalance };
    });
  },

  /**
   * STEP 3C — recordKarigarMixedPayment() (FIX-P3-CASHREG-1 / FIX-P3-KMETAL-1 / FIX-P3-SYNCTX-1).
   * Pays karigar in pure metal settlement, pure money (LABOUR_PAID), or both atomically.
   */
  async recordKarigarMixedPayment(
    input: RecordKarigarMixedPaymentInput
  ): Promise<RecordKarigarMixedPaymentResult> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!input.firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!input.karigarId) throw new Error(ERR.KARIGAR_NOT_FOUND);

    const fineWeightMg = input.fineWeightMg ?? 0;
    const moneyAmountPaise = input.moneyAmountPaise ?? 0;

    if (
      !Number.isInteger(fineWeightMg) ||
      !Number.isInteger(moneyAmountPaise) ||
      fineWeightMg < 0 ||
      moneyAmountPaise < 0 ||
      (fineWeightMg === 0 && moneyAmountPaise === 0)
    ) {
      throw new Error(ERR.KARIGAR_PAYMENT_NOTHING_TO_PAY);
    }

    let ratePaisePerGram = 0;
    let linkedMetalEntryId = '';
    if (fineWeightMg > 0) {
      ratePaisePerGram = input.ratePaisePerGram ?? 0;
      if (!Number.isInteger(ratePaisePerGram) || ratePaisePerGram <= 0) {
        throw new Error(ERR.SETTLEMENT_RATE_INVALID);
      }
      linkedMetalEntryId = input.linkedMetalEntryId?.trim() ?? '';
      if (!linkedMetalEntryId) {
        throw new Error(ERR.LINKED_METAL_ENTRY_INVALID);
      }
    }

    let validatedMoney: { mode: PaymentMode; bankAccountId: string | null } | null = null;
    if (moneyAmountPaise > 0) {
      validatedMoney = validateMoneyPaymentFields(input.moneyMode, input.bankAccountId);
    }

    const fyId = await fyService.resolveTransactionFyId(input.firmId, input.paymentDate);
    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      const party = karigarMasterRepository.findById(tx, input.firmId, input.karigarId);
      if (!party) throw new Error(ERR.KARIGAR_NOT_FOUND);

      let metalSettlementEntry: KarigarLedgerEntry | null = null;
      if (fineWeightMg > 0) {
        const linkedEntry = karigarLedgerRepository.findById(tx, linkedMetalEntryId);
        if (
          !linkedEntry ||
          linkedEntry.type !== 'METAL_OUT' ||
          linkedEntry.karigarId !== input.karigarId ||
          linkedEntry.firmId !== input.firmId ||
          (linkedEntry.metal !== 'GOLD' && linkedEntry.metal !== 'SILVER')
        ) {
          throw new Error(ERR.LINKED_METAL_ENTRY_INVALID);
        }

        const metal = linkedEntry.metal;
        const balance = getMetalBalanceTx(tx, input.karigarId, input.firmId);
        if (balance.fineOutstandingMg[metal] < fineWeightMg) {
          throw new Error(ERR.SETTLEMENT_EXCEEDS_METAL_BALANCE);
        }

        const amountPaise = Math.round((fineWeightMg / 1000) * ratePaisePerGram);
        metalSettlementEntry = karigarLedgerRepository.insert(tx, {
          firmId: input.firmId,
          fyId,
          karigarId: input.karigarId,
          type: 'METAL_SETTLED_AS_MONEY',
          metal,
          weightMg: fineWeightMg,
          purityPct: 0,
          amountPaise,
          ratePaisePerGram,
          isManualRate: 1,
          linkedEntityId: linkedMetalEntryId,
          linkedJobWorkId: input.linkedJobWorkId?.trim() || linkedEntry.linkedJobWorkId || null,
          notes: input.notes?.trim() || null,
        });
      }

      let labourPaidEntry: KarigarLedgerEntry | null = null;
      if (moneyAmountPaise > 0 && validatedMoney) {
        labourPaidEntry = karigarLedgerRepository.insert(tx, {
          firmId: input.firmId,
          fyId,
          karigarId: input.karigarId,
          type: 'LABOUR_PAID',
          metal: null,
          weightMg: 0,
          purityPct: 0,
          amountPaise: moneyAmountPaise,
          moneyMode: validatedMoney.mode,
          bankAccountId: validatedMoney.bankAccountId,
          paymentDate: input.paymentDate,
          ratePaisePerGram: 0,
          isManualRate: 0,
          linkedEntityId: null,
          linkedJobWorkId: input.linkedJobWorkId?.trim() || null,
          notes: input.notes?.trim() || null,
        });
      }

      auditRepository.log(tx, {
        eventType: 'KARIGAR_MIXED_PAYMENT_RECORDED',
        firmId: input.firmId,
        entityId: input.karigarId,
        deviceId,
        payload: {
          karigarId: input.karigarId,
          fineWeightMg,
          ratePaisePerGram: fineWeightMg > 0 ? ratePaisePerGram : 0,
          moneyAmountPaise,
          moneyMode: validatedMoney?.mode ?? null,
          linkedJobWorkId: input.linkedJobWorkId?.trim() || null,
        },
      });

      return { metalSettlementEntry, labourPaidEntry, fyId };
    });
  },

  /**
   * STEP 3D — payKarigarMetal() (FIX-P3-KPAY-1 v5.76 / FIX-P3-KPAYREV-1 v5.77).
   * Pays a karigar's negative fine metal credit in fine stock, cash, or both under one paymentId.
   */
  async payKarigarMetal(input: PayKarigarMetalInput): Promise<PayKarigarMetalResult> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!input.firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!input.karigarId) throw new Error(ERR.KARIGAR_NOT_FOUND);
    if (input.metal !== 'GOLD' && input.metal !== 'SILVER') {
      throw new Error(ERR.SETTLEMENT_WEIGHT_INVALID);
    }

    const fineWeightMg = input.fineWeightMg ?? 0;
    const cashFineMg = input.cashFineMg ?? 0;
    if (
      !Number.isInteger(fineWeightMg) ||
      !Number.isInteger(cashFineMg) ||
      fineWeightMg < 0 ||
      cashFineMg < 0 ||
      (fineWeightMg === 0 && cashFineMg === 0)
    ) {
      throw new Error(ERR.SETTLEMENT_WEIGHT_INVALID);
    }

    let validatedMoney: { mode: PaymentMode; bankAccountId: string | null } | null = null;
    if (cashFineMg > 0) {
      if (!Number.isInteger(input.ratePaisePerGram) || (input.ratePaisePerGram ?? 0) <= 0) {
        throw new Error(ERR.SETTLEMENT_RATE_INVALID);
      }
      validatedMoney = validateMoneyPaymentFields(input.moneyMode, input.bankAccountId);
    }

    const fyId = await fyService.resolveTransactionFyId(input.firmId, input.paymentDate);
    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      const party = karigarMasterRepository.findById(tx, input.firmId, input.karigarId);
      if (!party) throw new Error(ERR.KARIGAR_NOT_FOUND);

      const balance = getMetalBalanceTx(tx, input.karigarId, input.firmId);
      const creditMg = -balance.fineOutstandingMg[input.metal];
      if (creditMg <= 0 || fineWeightMg + cashFineMg > creditMg) {
        throw new Error(ERR.KARIGAR_CREDIT_EXCEEDED);
      }

      const paymentId = Crypto.randomUUID();
      const entries: KarigarLedgerEntry[] = [];
      let fineStockMovementId: string | null = null;

      if (fineWeightMg > 0) {
        fineStockMovementId = fineStockService.recordOutTx(tx, {
          firmId: input.firmId,
          metal: input.metal,
          fineWeightMg,
          movementType: 'PAID_TO_KARIGAR',
          movementDate: input.paymentDate,
          refType: 'KARIGAR_PAYMENT',
          refId: paymentId,
        });

        entries.push(
          karigarLedgerRepository.insert(tx, {
            firmId: input.firmId,
            fyId,
            karigarId: input.karigarId,
            type: 'METAL_CREDIT_PAID_FINE',
            metal: input.metal,
            weightMg: fineWeightMg,
            purityPct: 0,
            amountPaise: 0,
            paymentDate: input.paymentDate,
            linkedEntityId: paymentId,
            notes: input.notes?.trim() || null,
          })
        );
      }

      if (cashFineMg > 0 && validatedMoney) {
        const rate = input.ratePaisePerGram!;
        const amountPaise = Math.round((cashFineMg / 1000) * rate);

        entries.push(
          karigarLedgerRepository.insert(tx, {
            firmId: input.firmId,
            fyId,
            karigarId: input.karigarId,
            type: 'METAL_CREDIT_PAID_CASH',
            metal: input.metal,
            weightMg: cashFineMg,
            purityPct: 0,
            amountPaise,
            moneyMode: validatedMoney.mode,
            bankAccountId: validatedMoney.bankAccountId,
            paymentDate: input.paymentDate,
            ratePaisePerGram: rate,
            isManualRate: 1,
            linkedEntityId: paymentId,
            notes: input.notes?.trim() || null,
          })
        );
      }

      auditRepository.log(tx, {
        eventType: 'KARIGAR_METAL_CREDIT_PAID',
        firmId: input.firmId,
        entityId: paymentId,
        deviceId,
        payload: {
          paymentId,
          karigarId: input.karigarId,
          metal: input.metal,
          fineWeightMg,
          cashFineMg,
          ratePaisePerGram: cashFineMg > 0 ? input.ratePaisePerGram! : 0,
          fineStockMovementId,
        },
      });

      return { paymentId, entries, fineStockMovementId };
    });
  },

  /**
   * STEP 3D — reverseKarigarMetalPayment() (FIX-P3-KPAYREV-1 v5.77).
   * Reverses a whole karigar metal credit payment atomically via append-only negative rows
   * and a fine-stock IN (KARIGAR_PAYMENT_REVERSAL) movement if fine metal was paid.
   */
  async reverseKarigarMetalPayment(
    input: ReverseKarigarMetalPaymentInput
  ): Promise<{ reversalEntries: KarigarLedgerEntry[] }> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!input.firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!input.reason || !input.reason.trim()) {
      throw new Error(ERR.KARIGAR_PAYMENT_REVERSAL_REASON_REQUIRED);
    }
    const sanitizedReason = sanitizeText(input.reason);
    if (!sanitizedReason) {
      throw new Error(ERR.KARIGAR_PAYMENT_REVERSAL_REASON_REQUIRED);
    }

    const todayIso = now().slice(0, 10);
    if (input.reversalDate.slice(0, 10) > todayIso) {
      throw new Error(ERR.ENTRY_DATE_IN_FUTURE);
    }

    const fyId = await fyService.resolveTransactionFyId(input.firmId, input.reversalDate);
    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      const rows = karigarLedgerRepository
        .findByLinkedEntityId(input.firmId, input.paymentId, tx)
        .filter(
          (r) => r.type === 'METAL_CREDIT_PAID_FINE' || r.type === 'METAL_CREDIT_PAID_CASH'
        );

      if (rows.length === 0) {
        throw new Error(ERR.KARIGAR_PAYMENT_NOT_FOUND);
      }
      if (rows.some((r) => r.weightMg < 0 || r.amountPaise < 0)) {
        throw new Error(ERR.KARIGAR_PAYMENT_ALREADY_REVERSED);
      }

      const originalDate = rows[0].paymentDate?.slice(0, 10);
      if (originalDate && input.reversalDate.slice(0, 10) < originalDate) {
        throw new Error('Reversal date cannot be earlier than the original payment date.');
      }

      const reversalEntries: KarigarLedgerEntry[] = [];

      for (const orig of rows) {
        if (orig.type === 'METAL_CREDIT_PAID_FINE' && orig.weightMg > 0 && orig.metal) {
          fineStockService.recordInTx(tx, {
            firmId: input.firmId,
            metal: orig.metal,
            fineWeightMg: orig.weightMg,
            movementType: 'KARIGAR_PAYMENT_REVERSAL',
            movementDate: input.reversalDate,
            refType: 'KARIGAR_PAYMENT',
            refId: input.paymentId,
          });
        }

        reversalEntries.push(
          karigarLedgerRepository.insert(tx, {
            firmId: input.firmId,
            fyId,
            karigarId: orig.karigarId,
            type: orig.type,
            metal: orig.metal,
            weightMg: -orig.weightMg,
            purityPct: 0,
            amountPaise: -orig.amountPaise,
            moneyMode: orig.moneyMode,
            bankAccountId: orig.bankAccountId,
            paymentDate: input.reversalDate,
            ratePaisePerGram: orig.ratePaisePerGram,
            isManualRate: orig.isManualRate,
            linkedEntityId: input.paymentId,
            notes: sanitizedReason,
          })
        );
      }

      auditRepository.log(tx, {
        eventType: 'KARIGAR_METAL_PAYMENT_REVERSED',
        firmId: input.firmId,
        entityId: input.paymentId,
        deviceId,
        payload: {
          paymentId: input.paymentId,
          karigarId: rows[0].karigarId,
          metal: rows[0].metal,
          reversalDate: input.reversalDate,
          reason: sanitizedReason,
        },
      });

      return { reversalEntries };
    });
  },

  /**
   * CHECK 10 (STEP 3A / FIX-P3-KCREDIT-1 / FIX-P3-KMETAL-1):
   * READ-ONLY per-metal aggregate integrity inspection.
   */
  async checkAggregateIntegrity(
    firmId: string,
    karigarId: string
  ): Promise<KarigarMetalIntegrityResult> {
    if (!firmId || !karigarId) {
      return {
        isValid: true,
        byMetal: {
          GOLD: { isValid: true, netIssuedFineMg: 0, settledFineMg: 0, deficitMg: 0 },
          SILVER: { isValid: true, netIssuedFineMg: 0, settledFineMg: 0, deficitMg: 0 },
        },
      };
    }
    return karigarLedgerRepository.verifyAggregateIntegrity(firmId, karigarId);
  },

  async getMetalBalance(tx: any | null, karigarId: string, firmId: string) {
    return getMetalBalance(tx, karigarId, firmId);
  },
};

export { getMetalBalance, getMetalBalanceTx };
