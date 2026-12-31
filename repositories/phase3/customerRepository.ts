// repositories/phase3/customerRepository.ts — Phase 3 Customer Master Data Access Layer (v5.80)
// STEP 1: Cross-FY identity, nullable fyId (FIX-CUSTOMER-FYID-1), soft delete & zero-txn hard delete
// (FIX-PARTY-HARDDELETE-1 / FIX-PARTY-COUNT-1 / FIX-P3-BOOKDEL-1).

import * as Crypto from 'expo-crypto';
import { eq, and, or, like, asc, sql } from 'drizzle-orm';
import db, { db as dbNamed } from '@/db/client';
import {
  customers,
  saleInvoices,
  payments,
  ledgerEntries,
  estimateInvoices,
  metalBookings,
} from '@/db/schema/phase3_money_truth';
import { Customer, NewCustomer, UpdateCustomerInput } from '@/types/phase3/phase3.types';
import { now } from '@/utils/now';

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

export const customerRepository = {
  /**
   * Inserts a new customer record.
   * Supports (customer, tx?) and (tx, customer).
   */
  insert(arg1: any, arg2?: any): Customer {
    let customerData: NewCustomer;
    let customTx: any;

    if (arg1 && typeof arg1 === 'object' && 'name' in arg1 && 'firmId' in arg1) {
      customerData = arg1;
      customTx = arg2;
    } else {
      customTx = arg1;
      customerData = arg2;
    }

    const conn = getDb(customTx);
    const timestamp = now();

    const toInsert = {
      id: customerData.id || Crypto.randomUUID(),
      firmId: customerData.firmId,
      fyId: customerData.fyId ?? null,
      name: customerData.name,
      mobile: customerData.mobile ?? null,
      gstin: customerData.gstin ?? null,
      address: customerData.address ?? null,
      aadhaarNumber: customerData.aadhaarNumber ?? null,
      panNumber: customerData.panNumber ?? null,
      isDeleted: customerData.isDeleted ?? 0,
      createdAt: customerData.createdAt || timestamp,
      updatedAt: customerData.updatedAt || timestamp,
    };

    conn.insert(customers).values(toInsert).run();
    return toInsert as Customer;
  },

  /**
   * FIX-PARTY-INPUT-1 (v5.52): Returns customer by ID within firm INCLUDING deactivated rows
   * (no isDeleted filter) — required by reactivateCustomer(), deleteCustomer(), and historical reads.
   * Supports (firmId, id, tx?) and (tx, firmId, id).
   */
  findById(arg1: any, arg2: any, arg3?: any): Customer | null {
    let firmId: string;
    let id: string;
    let customTx: any;

    if (typeof arg1 === 'string' && typeof arg2 === 'string') {
      firmId = arg1;
      id = arg2;
      customTx = arg3;
    } else {
      customTx = arg1;
      firmId = arg2;
      id = arg3;
    }

    if (!firmId || !id) return null;

    const conn = getDb(customTx);
    const res = conn
      .select()
      .from(customers)
      .where(and(eq(customers.firmId, firmId), eq(customers.id, id)))
      .get();

    return (res as Customer) || null;
  },

  /**
   * Finds an active customer by mobile number within a firm (soft-uniqueness check).
   * Supports (firmId, mobile, tx?) and (tx, firmId, mobile).
   */
  findByMobile(arg1: any, arg2: any, arg3?: any): Customer | null {
    let firmId: string;
    let mobile: string;
    let customTx: any;

    if (typeof arg1 === 'string' && typeof arg2 === 'string') {
      firmId = arg1;
      mobile = arg2;
      customTx = arg3;
    } else {
      customTx = arg1;
      firmId = arg2;
      mobile = arg3;
    }

    if (!firmId || !mobile) return null;

    const conn = getDb(customTx);
    const res = conn
      .select()
      .from(customers)
      .where(
        and(
          eq(customers.firmId, firmId),
          eq(customers.mobile, mobile),
          eq(customers.isDeleted, 0)
        )
      )
      .get();

    return (res as Customer) || null;
  },

  /**
   * SEARCH-P3 (v5.5): Customer name/mobile typeahead search (active only, cross-FY, limit 20).
   */
  searchByNameOrMobile(firmId: string, query: string, customTx?: any): Customer[] {
    if (!firmId) return [];
    const trimmed = query.trim();
    if (!trimmed) return [];

    const conn = getDb(customTx);
    const results = conn
      .select()
      .from(customers)
      .where(
        and(
          eq(customers.firmId, firmId),
          eq(customers.isDeleted, 0),
          or(like(customers.name, `%${trimmed}%`), like(customers.mobile, `%${trimmed}%`))
        )
      )
      .orderBy(asc(customers.name))
      .limit(20)
      .all();

    return (results as Customer[]) || [];
  },

  /**
   * Lists customers for a firm across all FYs, ordered by name ASC.
   */
  listByFirm(firmId: string, customTx?: any, includeDeleted = false): Customer[] {
    if (!firmId) return [];
    const conn = getDb(customTx);
    const condition = includeDeleted
      ? eq(customers.firmId, firmId)
      : and(eq(customers.firmId, firmId), eq(customers.isDeleted, 0));

    const results = conn
      .select()
      .from(customers)
      .where(condition)
      .orderBy(asc(customers.name))
      .all();

    return (results as Customer[]) || [];
  },

  /**
   * Updates whitelisted editable fields on a customer row.
   * Supports (firmId, id, updates, tx?) and (tx, firmId, id, updates).
   */
  update(arg1: any, arg2: any, arg3?: any, arg4?: any): Customer {
    let firmId: string;
    let id: string;
    let updates: UpdateCustomerInput;
    let customTx: any;

    if (typeof arg1 === 'string' && typeof arg2 === 'string') {
      firmId = arg1;
      id = arg2;
      updates = arg3;
      customTx = arg4;
    } else {
      customTx = arg1;
      firmId = arg2;
      id = arg3;
      updates = arg4;
    }

    const conn = getDb(customTx);
    const updatePayload: Record<string, unknown> = { updatedAt: now() };

    if (updates.name !== undefined) updatePayload.name = updates.name;
    if (updates.mobile !== undefined) updatePayload.mobile = updates.mobile;
    if (updates.gstin !== undefined) updatePayload.gstin = updates.gstin;
    if (updates.address !== undefined) updatePayload.address = updates.address;
    if (updates.aadhaarNumber !== undefined) updatePayload.aadhaarNumber = updates.aadhaarNumber;
    if (updates.panNumber !== undefined) updatePayload.panNumber = updates.panNumber;

    conn
      .update(customers)
      .set(updatePayload)
      .where(and(eq(customers.firmId, firmId), eq(customers.id, id)))
      .run();

    const updated = this.findById(firmId, id, customTx);
    if (!updated) throw new Error('CUSTOMER_NOT_FOUND');
    return updated;
  },

  /**
   * Sets isDeleted flag (1 = deactivated, 0 = active).
   * Supports (firmId, id, isDeleted, tx?) and (tx, firmId, id, isDeleted).
   */
  setDeleted(arg1: any, arg2: any, arg3: any, arg4?: any): void {
    let firmId: string;
    let id: string;
    let isDeleted: 0 | 1;
    let customTx: any;

    if (typeof arg1 === 'string' && typeof arg2 === 'string') {
      firmId = arg1;
      id = arg2;
      isDeleted = arg3;
      customTx = arg4;
    } else {
      customTx = arg1;
      firmId = arg2;
      id = arg3;
      isDeleted = arg4;
    }

    const conn = getDb(customTx);
    conn
      .update(customers)
      .set({ isDeleted, updatedAt: now() })
      .where(and(eq(customers.firmId, firmId), eq(customers.id, id)))
      .run();
  },

  /**
   * Soft-deletes a customer record (delegates to setDeleted).
   * Supports (firmId, id, tx?) and (tx, firmId, id).
   */
  softDelete(arg1: any, arg2: any, arg3?: any): void {
    if (typeof arg1 === 'string' && typeof arg2 === 'string') {
      this.setDeleted(arg1, arg2, 1, arg3);
    } else {
      this.setDeleted(arg1, arg2, arg3, 1);
    }
  },

  /**
   * FIX-PARTY-COUNT-1 (v5.52) + FIX-P3-BOOKDEL-1 (v5.80):
   * Counts all Phase 3 transactions referencing this customer across ALL FYs:
   * (a) sale_invoices (any status), (b) payments (CUSTOMER), (c) ledger_entries (CUSTOMER),
   * (d) estimate_invoices (any status), (f) metal_bookings (CUSTOMER, any status).
   * Note: Phase 2 seams (e) urdPurchaseService.countByCustomerId + oldMetalLotRepository.countByCustomerId
   * are summed in customerService.deleteCustomer() wrapper before safeTransaction.
   * Supports (firmId, customerId, tx?) and (tx, firmId, customerId).
   */
  countTransactions(arg1: any, arg2: any, arg3?: any): number {
    let firmId: string;
    let customerId: string;
    let customTx: any;

    if (typeof arg1 === 'string' && typeof arg2 === 'string') {
      firmId = arg1;
      customerId = arg2;
      customTx = arg3;
    } else {
      customTx = arg1;
      firmId = arg2;
      customerId = arg3;
    }

    const conn = getDb(customTx);

    const invCount =
      conn
        .select({ c: sql<number>`count(*)` })
        .from(saleInvoices)
        .where(and(eq(saleInvoices.firmId, firmId), eq(saleInvoices.customerId, customerId)))
        .get()?.c ?? 0;

    const payCount =
      conn
        .select({ c: sql<number>`count(*)` })
        .from(payments)
        .where(
          and(
            eq(payments.firmId, firmId),
            eq(payments.partyType, 'CUSTOMER'),
            eq(payments.partyId, customerId)
          )
        )
        .get()?.c ?? 0;

    const ledgerCount =
      conn
        .select({ c: sql<number>`count(*)` })
        .from(ledgerEntries)
        .where(
          and(
            eq(ledgerEntries.firmId, firmId),
            eq(ledgerEntries.partyType, 'CUSTOMER'),
            eq(ledgerEntries.partyId, customerId)
          )
        )
        .get()?.c ?? 0;

    const estCount =
      conn
        .select({ c: sql<number>`count(*)` })
        .from(estimateInvoices)
        .where(
          and(eq(estimateInvoices.firmId, firmId), eq(estimateInvoices.customerId, customerId))
        )
        .get()?.c ?? 0;

    const bookingCount =
      conn
        .select({ c: sql<number>`count(*)` })
        .from(metalBookings)
        .where(
          and(
            eq(metalBookings.firmId, firmId),
            eq(metalBookings.partyType, 'CUSTOMER'),
            eq(metalBookings.partyId, customerId)
          )
        )
        .get()?.c ?? 0;

    return invCount + payCount + ledgerCount + estCount + bookingCount;
  },

  /**
   * FIX-PARTY-HARDDELETE-1 (v5.50): Hard-deletes a customer by (firmId, id).
   * MUST ONLY be invoked by customerService.deleteCustomer() after zero-transaction verification & audit.
   * Supports (firmId, id, tx?) and (tx, firmId, id).
   */
  hardDelete(arg1: any, arg2: any, arg3?: any): void {
    let firmId: string;
    let id: string;
    let customTx: any;

    if (typeof arg1 === 'string' && typeof arg2 === 'string') {
      firmId = arg1;
      id = arg2;
      customTx = arg3;
    } else {
      customTx = arg1;
      firmId = arg2;
      id = arg3;
    }

    const conn = getDb(customTx);
    conn
      .delete(customers)
      .where(and(eq(customers.firmId, firmId), eq(customers.id, id)))
      .run();
  },
};
