// repositories/phase3/karigarLedgerRepository.ts — Phase 3 Karigar Dual Ledger Repository (v5.80)
// APPEND-ONLY — no update or delete methods.
// FIX-KARIGAR-CROSSFY-1 (v5.17): Firm-wide lifetime aggregates (no fyId filter).
// FIX-KARIGAR-SIGN-1 (v5.55): moneyOutstandingPaise = LABOUR_PAYABLE - METAL_SETTLED_AS_MONEY - LABOUR_PAID.
// FIX-P3-KARIGAR100-1 (v5.69): 100%-purity rounding via canonical resolveFineWeightMg (PURITY_ROUND_TO_100).
// FIX-P3-KCREDIT-1 (v5.74) / FIX-P3-KMETAL-1 (v5.75) / FIX-P3-KPAY-1 (v5.76) / FIX-P3-KPAYREV-1 (v5.77).

import * as Crypto from 'expo-crypto';
import { eq, and, asc } from 'drizzle-orm';
import db, { db as dbNamed } from '@/db/client';
import { karigarLedger } from '@/db/schema/phase3_money_truth';
import {
  KarigarLedgerEntry,
  NewKarigarLedgerEntry,
  KarigarBalanceSummary,
  MetalType,
} from '@/types/phase3/phase3.types';
import { resolveFineWeightMg } from '@/utils/purity.constants';
import { now } from '@/utils/now';

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

export interface KarigarMetalIntegrityByMetal {
  isValid: boolean;
  netIssuedFineMg: number; // SUM(fine(METAL_OUT)) - SUM(fine(METAL_OUT_REVERSAL))
  settledFineMg: number; // SUM(METAL_SETTLED_AS_MONEY.weightMg)
  deficitMg: number;
}

export interface KarigarMetalIntegrityResult {
  isValid: boolean;
  byMetal: Record<MetalType, KarigarMetalIntegrityByMetal>;
}

export const karigarLedgerRepository = {
  /**
   * Inserts a new karigar_ledger row (APPEND-ONLY).
   * Supports (entry, tx?) and (tx, entry).
   */
  insert(arg1: any, arg2?: any): KarigarLedgerEntry {
    let entryData: NewKarigarLedgerEntry;
    let customTx: any;

    if (arg1 && typeof arg1 === 'object' && 'type' in arg1 && 'karigarId' in arg1) {
      entryData = arg1;
      customTx = arg2;
    } else {
      customTx = arg1;
      entryData = arg2;
    }

    const conn = getDb(customTx);
    const timestamp = now();

    const toInsert = {
      id: entryData.id || Crypto.randomUUID(),
      firmId: entryData.firmId,
      fyId: entryData.fyId ?? null,
      karigarId: entryData.karigarId,
      type: entryData.type,
      weightMg: entryData.weightMg ?? 0,
      purityPct: entryData.purityPct ?? 0,
      metal: entryData.metal ?? null,
      amountPaise: entryData.amountPaise ?? 0,
      moneyMode: entryData.moneyMode ?? null,
      bankAccountId: entryData.bankAccountId ?? null,
      paymentDate: entryData.paymentDate ?? null,
      ratePaisePerGram: entryData.ratePaisePerGram ?? 0,
      isManualRate: entryData.isManualRate ?? 0,
      linkedEntityId: entryData.linkedEntityId ?? null,
      linkedJobWorkId: entryData.linkedJobWorkId ?? null,
      notes: entryData.notes ?? null,
      createdAt: entryData.createdAt || timestamp,
    };

    conn.insert(karigarLedger).values(toInsert).run();
    return toInsert as KarigarLedgerEntry;
  },

  /**
   * Finds a single ledger entry by primary key id.
   * Supports (id, tx?) and (tx, id).
   */
  findById(arg1: any, arg2?: any): KarigarLedgerEntry | null {
    const id = typeof arg1 === 'string' ? arg1 : arg2;
    const customTx = typeof arg1 === 'string' ? arg2 : arg1;
    if (!id) return null;

    const conn = getDb(customTx);
    const row = conn
      .select()
      .from(karigarLedger)
      .where(eq(karigarLedger.id, id))
      .get();

    return (row as KarigarLedgerEntry) || null;
  },

  /**
   * FIX-P3-KPAYREV-1 (v5.77): Finds all rows for a firm carrying linked_entity_id = linkedEntityId
   * (used by reverseKarigarMetalPayment to locate all fine/cash rows of a paymentId).
   */
  findByLinkedEntityId(
    firmId: string,
    linkedEntityId: string,
    customTx?: any
  ): KarigarLedgerEntry[] {
    if (!firmId || !linkedEntityId) return [];
    const conn = getDb(customTx);
    return conn
      .select()
      .from(karigarLedger)
      .where(
        and(
          eq(karigarLedger.firmId, firmId),
          eq(karigarLedger.linkedEntityId, linkedEntityId)
        )
      )
      .orderBy(asc(karigarLedger.createdAt))
      .all() as KarigarLedgerEntry[];
  },

  /**
   * FIX-LINKEDJOBWORK-COL-1 (v5.14): Finds all rows linked to a job-work METAL_OUT id.
   */
  findByLinkedJobWorkId(
    firmId: string,
    linkedJobWorkId: string,
    customTx?: any
  ): KarigarLedgerEntry[] {
    if (!firmId || !linkedJobWorkId) return [];
    const conn = getDb(customTx);
    return conn
      .select()
      .from(karigarLedger)
      .where(
        and(
          eq(karigarLedger.firmId, firmId),
          eq(karigarLedger.linkedJobWorkId, linkedJobWorkId)
        )
      )
      .orderBy(asc(karigarLedger.createdAt))
      .all() as KarigarLedgerEntry[];
  },

  /**
   * Retrieves all ledger entries for a karigar within a firm across all FYs, ordered by createdAt ASC.
   * Supports (firmId, karigarId, tx?) and (tx, firmId, karigarId).
   */
  getEntriesByKarigar(arg1: any, arg2: any, arg3?: any): KarigarLedgerEntry[] {
    let firmId: string;
    let karigarId: string;
    let customTx: any;

    if (typeof arg1 === 'string' && typeof arg2 === 'string') {
      firmId = arg1;
      karigarId = arg2;
      customTx = arg3;
    } else {
      customTx = arg1;
      firmId = arg2;
      karigarId = arg3;
    }

    if (!firmId || !karigarId) return [];

    const conn = getDb(customTx);
    return (
      (conn
        .select()
        .from(karigarLedger)
        .where(
          and(eq(karigarLedger.firmId, firmId), eq(karigarLedger.karigarId, karigarId))
        )
        .orderBy(asc(karigarLedger.createdAt))
        .all() as KarigarLedgerEntry[]) || []
    );
  },

  /**
   * Retrieves all karigar_ledger entries for a firm across all FYs.
   */
  getEntriesByFirm(firmId: string, customTx?: any): KarigarLedgerEntry[] {
    if (!firmId) return [];
    const conn = getDb(customTx);
    return (
      (conn
        .select()
        .from(karigarLedger)
        .where(eq(karigarLedger.firmId, firmId))
        .orderBy(asc(karigarLedger.createdAt))
        .all() as KarigarLedgerEntry[]) || []
    );
  },

  /**
   * Computes separate GOLD and SILVER fine balances (mg) across ALL FYs (FIX-P3-KMETAL-1).
   * Negative balance = Karigar credit (shop owes karigar fine metal; FIX-P3-KCREDIT-1).
   * Formula per metal:
   *   SUM(fine(METAL_OUT)) - SUM(fine(METAL_OUT_REVERSAL)) - SUM(fine(METAL_IN))
   *   - SUM(METAL_SETTLED_AS_MONEY.weightMg) - SUM(LABOUR_IN_METAL.weightMg)
   *   + SUM(METAL_CREDIT_PAID_FINE.weightMg) + SUM(METAL_CREDIT_PAID_CASH.weightMg)
   */
  getMetalBalanceByMetal(
    firmId: string,
    karigarId?: string,
    customTx?: any
  ): Record<MetalType, number> {
    const entries = karigarId
      ? this.getEntriesByKarigar(firmId, karigarId, customTx)
      : this.getEntriesByFirm(firmId, customTx);

    const balances: Record<MetalType, number> = { GOLD: 0, SILVER: 0 };

    for (const entry of entries) {
      const m = entry.metal;
      if (m !== 'GOLD' && m !== 'SILVER') continue;

      switch (entry.type) {
        case 'METAL_OUT':
          balances[m] += resolveFineWeightMg(entry.weightMg, entry.purityPct, m).fineWeightMg;
          break;
        case 'METAL_OUT_REVERSAL':
        case 'METAL_IN':
          balances[m] -= resolveFineWeightMg(entry.weightMg, entry.purityPct, m).fineWeightMg;
          break;
        case 'METAL_SETTLED_AS_MONEY':
        case 'LABOUR_IN_METAL':
          // Already fine mg (purityPct = 0) — NO purity multiply
          balances[m] -= entry.weightMg;
          break;
        case 'METAL_CREDIT_PAID_FINE':
        case 'METAL_CREDIT_PAID_CASH':
          // Paying a karigar credit moves negative balance back toward zero;
          // negative reversal rows cancel the original payment naturally.
          balances[m] += entry.weightMg;
          break;
        default:
          break;
      }
    }

    return balances;
  },

  /**
   * FIX-KARIGAR-CROSSFY-1 (v5.17) + FIX-KARIGAR-SIGN-1 (v5.55):
   * moneyOutstandingPaise = SUM(LABOUR_PAYABLE) - SUM(METAL_SETTLED_AS_MONEY.amountPaise) - SUM(LABOUR_PAID).
   * Positive = shop owes karigar; negative = karigar owes shop.
   * Supports (firmId, karigarId, tx?) and (tx, firmId, karigarId).
   */
  getMoneyBalance(arg1: any, arg2: any, arg3?: any): number {
    let firmId: string;
    let karigarId: string;
    let customTx: any;

    if (typeof arg1 === 'string' && typeof arg2 === 'string') {
      firmId = arg1;
      karigarId = arg2;
      customTx = arg3;
    } else {
      customTx = arg1;
      firmId = arg2;
      karigarId = arg3;
    }

    const entries = this.getEntriesByKarigar(firmId, karigarId, customTx);
    let moneyOutstandingPaise = 0;

    for (const entry of entries) {
      switch (entry.type) {
        case 'LABOUR_PAYABLE':
          moneyOutstandingPaise += entry.amountPaise;
          break;
        case 'METAL_SETTLED_AS_MONEY':
        case 'LABOUR_PAID':
          moneyOutstandingPaise -= entry.amountPaise;
          break;
        default:
          break;
      }
    }

    return moneyOutstandingPaise;
  },

  /**
   * Synchronous balance summary returning separate GOLD/SILVER fine balances + money balance.
   * Supports (firmId, karigarId, tx?) and (tx, firmId, karigarId).
   */
  getBalanceSummary(arg1: any, arg2: any, arg3?: any): KarigarBalanceSummary {
    let firmId: string;
    let karigarId: string;
    let customTx: any;

    if (typeof arg1 === 'string' && typeof arg2 === 'string') {
      firmId = arg1;
      karigarId = arg2;
      customTx = arg3;
    } else {
      customTx = arg1;
      firmId = arg2;
      karigarId = arg3;
    }

    return {
      fineOutstandingMg: this.getMetalBalanceByMetal(firmId, karigarId, customTx),
      moneyOutstandingPaise: this.getMoneyBalance(firmId, karigarId, customTx),
    };
  },

  /**
   * CHECK 10 (STEP 3A / FIX-P3-KCREDIT-1 v5.74 / FIX-P3-KMETAL-1 v5.75 / FIX-P3-KFLOW-1 v5.76):
   * Enforces per-metal aggregate integrity separately for GOLD and SILVER:
   *   (SUM(fine(METAL_OUT)) - SUM(fine(METAL_OUT_REVERSAL))) >= SUM(METAL_SETTLED_AS_MONEY.weightMg)
   * METAL_IN and wastage are NOT counted (over-returns are valid karigar credit balances).
   */
  verifyAggregateIntegrity(
    firmId: string,
    karigarId: string,
    customTx?: any
  ): KarigarMetalIntegrityResult {
    const entries = this.getEntriesByKarigar(firmId, karigarId, customTx);
    const issued: Record<MetalType, number> = { GOLD: 0, SILVER: 0 };
    const settled: Record<MetalType, number> = { GOLD: 0, SILVER: 0 };

    for (const entry of entries) {
      const m = entry.metal;
      if (m !== 'GOLD' && m !== 'SILVER') continue;

      if (entry.type === 'METAL_OUT') {
        issued[m] += resolveFineWeightMg(entry.weightMg, entry.purityPct, m).fineWeightMg;
      } else if (entry.type === 'METAL_OUT_REVERSAL') {
        issued[m] -= resolveFineWeightMg(entry.weightMg, entry.purityPct, m).fineWeightMg;
      } else if (entry.type === 'METAL_SETTLED_AS_MONEY') {
        settled[m] += entry.weightMg;
      }
    }

    const goldValid = issued.GOLD >= settled.GOLD;
    const silverValid = issued.SILVER >= settled.SILVER;

    return {
      isValid: goldValid && silverValid,
      byMetal: {
        GOLD: {
          isValid: goldValid,
          netIssuedFineMg: issued.GOLD,
          settledFineMg: settled.GOLD,
          deficitMg: goldValid ? 0 : settled.GOLD - issued.GOLD,
        },
        SILVER: {
          isValid: silverValid,
          netIssuedFineMg: issued.SILVER,
          settledFineMg: settled.SILVER,
          deficitMg: silverValid ? 0 : settled.SILVER - issued.SILVER,
        },
      },
    };
  },

  /**
   * Returns distinct karigar IDs that have ledger entries for a firm.
   */
  getDistinctKarigarIds(firmId: string, customTx?: any): string[] {
    if (!firmId) return [];
    const conn = getDb(customTx);
    const rows = conn
      .select({ karigarId: karigarLedger.karigarId })
      .from(karigarLedger)
      .where(eq(karigarLedger.firmId, firmId))
      .all();

    const set = new Set<string>();
    for (const r of rows) {
      if (r.karigarId) set.add(r.karigarId);
    }
    return Array.from(set);
  },
};

/**
 * Synchronous Tx-core for use inside safeTransaction() callbacks (FIX-P3-SYNCTX-1 / FIX-P3-KMETAL-1).
 */
export function getMetalBalanceTx(
  tx: any | null,
  karigarId: string,
  firmId: string
): KarigarBalanceSummary {
  return karigarLedgerRepository.getBalanceSummary(firmId, karigarId, tx);
}

/**
 * Async wrapper for read-only display (STEP 3B canonical signature, v5.75).
 */
export async function getMetalBalance(
  tx: any | null,
  karigarId: string,
  firmId: string
): Promise<KarigarBalanceSummary> {
  return getMetalBalanceTx(tx, karigarId, firmId);
}
