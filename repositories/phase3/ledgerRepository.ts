// repositories/phase3/ledgerRepository.ts — Phase 3 Monetary Ledger Repository (v5.80)
// STEP 10: Strictly APPEND-ONLY — no update or delete methods exist.
// Balances are always dynamically derived across all FYs, never stored as a column.
// Uses canonical schema columns only (type, amountPaise, linkedEntityType, linkedEntityId, description, createdAt).

import { eq, and, sql, desc, asc, gte, lte } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import db, { db as dbNamed } from '@/db/client';
import { ledgerEntries } from '@/db/schema/phase3_money_truth';
import {
  LedgerEntry,
  NewLedgerEntry,
  LedgerPartyType,
  LedgerLinkedEntityType,
  LedgerStatement,
  LedgerStatementLine,
} from '@/types/phase3/phase3.types';
import { now } from '@/utils/now';

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

export const ledgerRepository = {
  /**
   * Inserts a single canonical ledger row inside safeTransaction() (APPEND-ONLY).
   * Supports (tx, data) and (data, tx?).
   */
  insert(arg1: any, arg2?: any): LedgerEntry {
    const isDataFirst =
      arg1 && typeof arg1 === 'object' && 'partyId' in arg1 && 'amountPaise' in arg1;
    const data: NewLedgerEntry = isDataFirst ? arg1 : arg2;
    const tx = isDataFirst ? arg2 : arg1;

    const conn = getDb(tx);
    const record: LedgerEntry = {
      id: data.id ?? Crypto.randomUUID(),
      firmId: data.firmId,
      fyId: data.fyId,
      partyId: data.partyId,
      partyType: data.partyType,
      type: data.type,
      amountPaise: data.amountPaise,
      linkedEntityType: data.linkedEntityType,
      linkedEntityId: data.linkedEntityId,
      description: data.description ?? null,
      createdAt: data.createdAt ?? now(),
    };

    conn.insert(ledgerEntries).values(record).run();
    return record;
  },

  /**
   * Fetches ledger entries for a party across all FYs.
   */
  getByParty(
    tx: any,
    firmId: string,
    partyId: string,
    partyType: LedgerPartyType,
    order: 'ASC' | 'DESC' = 'DESC'
  ): LedgerEntry[] {
    const conn = getDb(tx);
    const orderClause =
      order === 'ASC' ? asc(ledgerEntries.createdAt) : desc(ledgerEntries.createdAt);

    return conn
      .select()
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.firmId, firmId),
          eq(ledgerEntries.partyId, partyId),
          eq(ledgerEntries.partyType, partyType)
        )
      )
      .orderBy(orderClause)
      .all() as LedgerEntry[];
  },

  /**
   * Dynamically derives party balance across ALL FYs:
   * - CUSTOMER: SUM(DEBIT) - SUM(CREDIT) (positive = receivable)
   * - SUPPLIER: SUM(CREDIT) - SUM(DEBIT) (positive = payable)
   */
  getBalance(
    tx: any,
    firmId: string,
    partyId: string,
    partyType: LedgerPartyType
  ): number {
    const conn = getDb(tx);
    const row = conn
      .select({
        totalDebit: sql<number>`COALESCE(SUM(CASE WHEN ${ledgerEntries.type} = 'DEBIT' THEN ${ledgerEntries.amountPaise} ELSE 0 END), 0)`,
        totalCredit: sql<number>`COALESCE(SUM(CASE WHEN ${ledgerEntries.type} = 'CREDIT' THEN ${ledgerEntries.amountPaise} ELSE 0 END), 0)`,
      })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.firmId, firmId),
          eq(ledgerEntries.partyId, partyId),
          eq(ledgerEntries.partyType, partyType)
        )
      )
      .get();

    const debit = Number(row?.totalDebit ?? 0);
    const credit = Number(row?.totalCredit ?? 0);
    return partyType === 'CUSTOMER' ? debit - credit : credit - debit;
  },

  /**
   * Convenience helper for customer balance.
   * Supports (firmId, customerId, tx?) and (tx, firmId, customerId).
   */
  getCustomerBalance(arg1: any, arg2: any, arg3?: any): number {
    if (typeof arg1 === 'string' && typeof arg2 === 'string') {
      return this.getBalance(arg3, arg1, arg2, 'CUSTOMER');
    }
    return this.getBalance(arg1, arg2, arg3, 'CUSTOMER');
  },

  /**
   * Fetches entries linked to a specific document (invoice, payment, credit note, debit note, SMP).
   */
  getByLinkedEntity(
    tx: any,
    firmId: string,
    linkedEntityId: string,
    linkedEntityType?: LedgerLinkedEntityType
  ): LedgerEntry[] {
    const conn = getDb(tx);
    const conditions = [
      eq(ledgerEntries.firmId, firmId),
      eq(ledgerEntries.linkedEntityId, linkedEntityId),
    ];

    if (linkedEntityType) {
      conditions.push(eq(ledgerEntries.linkedEntityType, linkedEntityType));
    }

    return conn
      .select()
      .from(ledgerEntries)
      .where(and(...conditions))
      .orderBy(asc(ledgerEntries.createdAt))
      .all() as LedgerEntry[];
  },

  /**
   * Generates a party ledger statement with derived opening, running, and closing balances.
   */
  getStatement(
    tx: any,
    firmId: string,
    partyId: string,
    partyType: LedgerPartyType,
    startDate?: string,
    endDate?: string
  ): LedgerStatement {
    const conn = getDb(tx);

    let openingBalancePaise = 0;
    if (startDate) {
      const openRow = conn
        .select({
          totalDebit: sql<number>`COALESCE(SUM(CASE WHEN ${ledgerEntries.type} = 'DEBIT' THEN ${ledgerEntries.amountPaise} ELSE 0 END), 0)`,
          totalCredit: sql<number>`COALESCE(SUM(CASE WHEN ${ledgerEntries.type} = 'CREDIT' THEN ${ledgerEntries.amountPaise} ELSE 0 END), 0)`,
        })
        .from(ledgerEntries)
        .where(
          and(
            eq(ledgerEntries.firmId, firmId),
            eq(ledgerEntries.partyId, partyId),
            eq(ledgerEntries.partyType, partyType),
            sql`${ledgerEntries.createdAt} < ${startDate}`
          )
        )
        .get();

      const openDebit = Number(openRow?.totalDebit ?? 0);
      const openCredit = Number(openRow?.totalCredit ?? 0);
      openingBalancePaise =
        partyType === 'CUSTOMER' ? openDebit - openCredit : openCredit - openDebit;
    }

    const periodConditions = [
      eq(ledgerEntries.firmId, firmId),
      eq(ledgerEntries.partyId, partyId),
      eq(ledgerEntries.partyType, partyType),
    ];
    if (startDate) periodConditions.push(gte(ledgerEntries.createdAt, startDate));
    if (endDate) periodConditions.push(lte(ledgerEntries.createdAt, endDate));

    const rows = conn
      .select()
      .from(ledgerEntries)
      .where(and(...periodConditions))
      .orderBy(asc(ledgerEntries.createdAt))
      .all() as LedgerEntry[];

    let runningBalance = openingBalancePaise;
    let totalDebitPaise = 0;
    let totalCreditPaise = 0;

    const entries: LedgerStatementLine[] = rows.map((entry) => {
      const isDebit = entry.type === 'DEBIT';
      const amount = entry.amountPaise;

      if (partyType === 'CUSTOMER') {
        if (isDebit) {
          runningBalance += amount;
          totalDebitPaise += amount;
        } else {
          runningBalance -= amount;
          totalCreditPaise += amount;
        }
      } else if (!isDebit) {
        runningBalance += amount;
        totalCreditPaise += amount;
      } else {
        runningBalance -= amount;
        totalDebitPaise += amount;
      }

      return { ...entry, runningBalancePaise: runningBalance };
    });

    return {
      firmId,
      partyId,
      partyType,
      openingBalancePaise,
      closingBalancePaise: runningBalance,
      totalDebitPaise,
      totalCreditPaise,
      entries,
    };
  },
};
