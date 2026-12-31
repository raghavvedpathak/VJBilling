// repositories/phase3/supplierRepository.ts — Phase 3 Supplier Master Data Access Layer (v5.80)
// STEP 2: External purchase parties only (SUPPLIER | REFINERY | VENDOR — never KARIGAR).
// Uses isArchived (FIX-SUPPLIER-SEARCH-COL-1), returns archived rows in findById (FIX-PARTY-INPUT-1),
// and supports zero-transaction hard delete (FIX-PARTY-HARDDELETE-1 / FIX-P3-BOOKDEL-1).

import * as Crypto from 'expo-crypto';
import { eq, and, or, like, asc, sql } from 'drizzle-orm';
import db, { db as dbNamed } from '@/db/client';
import {
  suppliers,
  purchaseInvoices,
  supplierMetalPayments,
  payments,
  ledgerEntries,
  metalBookings,
} from '@/db/schema/phase3_money_truth';
import { Supplier, NewSupplier, UpdateSupplierInput } from '@/types/phase3/phase3.types';
import { now } from '@/utils/now';

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

export const supplierRepository = {
  /**
   * Inserts a new supplier record.
   * Supports (supplier, tx?) and (tx, supplier).
   */
  insert(arg1: any, arg2?: any): Supplier {
    let supplierData: NewSupplier;
    let customTx: any;

    if (arg1 && typeof arg1 === 'object' && 'name' in arg1 && 'firmId' in arg1) {
      supplierData = arg1;
      customTx = arg2;
    } else {
      customTx = arg1;
      supplierData = arg2;
    }

    const conn = getDb(customTx);
    const timestamp = now();

    const toInsert = {
      id: supplierData.id || Crypto.randomUUID(),
      firmId: supplierData.firmId,
      name: supplierData.name,
      mobile: supplierData.mobile ?? null,
      gstin: supplierData.gstin ?? null,
      address: supplierData.address ?? null,
      type: supplierData.type || 'SUPPLIER',
      bankName: supplierData.bankName ?? null,
      bankAccount: supplierData.bankAccount ?? null,
      ifsc: supplierData.ifsc ?? null,
      isArchived: supplierData.isArchived ?? 0,
      createdAt: supplierData.createdAt || timestamp,
      updatedAt: supplierData.updatedAt || timestamp,
    };

    conn.insert(suppliers).values(toInsert).run();
    return toInsert as Supplier;
  },

  /**
   * FIX-PARTY-INPUT-1 (v5.52): Returns supplier by ID within firm INCLUDING archived rows
   * (no isArchived filter) — required by reactivateSupplier(), deleteSupplier(), and historical reads.
   * Supports (firmId, id, tx?) and (tx, firmId, id).
   */
  findById(arg1: any, arg2: any, arg3?: any): Supplier | null {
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
      .from(suppliers)
      .where(and(eq(suppliers.firmId, firmId), eq(suppliers.id, id)))
      .get();

    return (res as Supplier) || null;
  },

  /**
   * Finds an active supplier by mobile number within a firm.
   * Supports (firmId, mobile, tx?) and (tx, firmId, mobile).
   */
  findByMobile(arg1: any, arg2: any, arg3?: any): Supplier | null {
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
      .from(suppliers)
      .where(
        and(
          eq(suppliers.firmId, firmId),
          eq(suppliers.mobile, mobile),
          eq(suppliers.isArchived, 0)
        )
      )
      .get();

    return (res as Supplier) || null;
  },

  /**
   * SEARCH-P3 (v5.5) + FIX-SUPPLIER-SEARCH-COL-1 (v5.52):
   * Supplier name/mobile typeahead search (is_archived = 0, limit 20).
   */
  searchByNameOrMobile(firmId: string, query: string, customTx?: any): Supplier[] {
    if (!firmId) return [];
    const trimmed = query.trim();
    if (!trimmed) return [];

    const conn = getDb(customTx);
    const results = conn
      .select()
      .from(suppliers)
      .where(
        and(
          eq(suppliers.firmId, firmId),
          eq(suppliers.isArchived, 0),
          or(like(suppliers.name, `%${trimmed}%`), like(suppliers.mobile, `%${trimmed}%`))
        )
      )
      .orderBy(asc(suppliers.name))
      .limit(20)
      .all();

    return (results as Supplier[]) || [];
  },

  /**
   * Lists suppliers for a firm ordered by name ASC.
   */
  listByFirm(firmId: string, customTx?: any, includeArchived = false): Supplier[] {
    if (!firmId) return [];
    const conn = getDb(customTx);
    const condition = includeArchived
      ? eq(suppliers.firmId, firmId)
      : and(eq(suppliers.firmId, firmId), eq(suppliers.isArchived, 0));

    const results = conn
      .select()
      .from(suppliers)
      .where(condition)
      .orderBy(asc(suppliers.name))
      .all();

    return (results as Supplier[]) || [];
  },

  /**
   * Updates whitelisted editable fields on a supplier row.
   * Supports (firmId, id, updates, tx?) and (tx, firmId, id, updates).
   */
  update(arg1: any, arg2: any, arg3?: any, arg4?: any): Supplier {
    let firmId: string;
    let id: string;
    let updates: UpdateSupplierInput;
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
    if (updates.type !== undefined) updatePayload.type = updates.type;
    if (updates.bankName !== undefined) updatePayload.bankName = updates.bankName;
    if (updates.bankAccount !== undefined) updatePayload.bankAccount = updates.bankAccount;
    if (updates.ifsc !== undefined) updatePayload.ifsc = updates.ifsc;

    conn
      .update(suppliers)
      .set(updatePayload)
      .where(and(eq(suppliers.firmId, firmId), eq(suppliers.id, id)))
      .run();

    const updated = this.findById(firmId, id, customTx);
    if (!updated) throw new Error('SUPPLIER_NOT_FOUND');
    return updated;
  },

  /**
   * Sets isArchived flag (1 = deactivated, 0 = active).
   * Supports (firmId, id, isArchived, tx?) and (tx, firmId, id, isArchived).
   */
  setArchived(arg1: any, arg2: any, arg3: any, arg4?: any): void {
    let firmId: string;
    let id: string;
    let isArchived: 0 | 1;
    let customTx: any;

    if (typeof arg1 === 'string' && typeof arg2 === 'string') {
      firmId = arg1;
      id = arg2;
      isArchived = arg3;
      customTx = arg4;
    } else {
      customTx = arg1;
      firmId = arg2;
      id = arg3;
      isArchived = arg4;
    }

    const conn = getDb(customTx);
    conn
      .update(suppliers)
      .set({ isArchived, updatedAt: now() })
      .where(and(eq(suppliers.firmId, firmId), eq(suppliers.id, id)))
      .run();
  },

  /**
   * Soft-archives a supplier record (delegates to setArchived).
   * Supports (firmId, id, tx?) and (tx, firmId, id).
   */
  archive(arg1: any, arg2: any, arg3?: any): void {
    if (typeof arg1 === 'string' && typeof arg2 === 'string') {
      this.setArchived(arg1, arg2, 1, arg3);
    } else {
      this.setArchived(arg1, arg2, arg3, 1);
    }
  },

  /**
   * FIX-PARTY-COUNT-1 (v5.52) + FIX-P3-BOOKDEL-1 (v5.80):
   * Counts all transactions referencing this supplier across ALL FYs:
   * (a) purchase_invoices, (b) supplier_metal_payments, (c) payments (SUPPLIER),
   * (d) ledger_entries (SUPPLIER), (e) metal_bookings (SUPPLIER).
   * Supports (firmId, supplierId, tx?) and (tx, firmId, supplierId).
   */
  countTransactions(arg1: any, arg2: any, arg3?: any): number {
    let firmId: string;
    let supplierId: string;
    let customTx: any;

    if (typeof arg1 === 'string' && typeof arg2 === 'string') {
      firmId = arg1;
      supplierId = arg2;
      customTx = arg3;
    } else {
      customTx = arg1;
      firmId = arg2;
      supplierId = arg3;
    }

    const conn = getDb(customTx);

    const purCount =
      conn
        .select({ c: sql<number>`count(*)` })
        .from(purchaseInvoices)
        .where(
          and(eq(purchaseInvoices.firmId, firmId), eq(purchaseInvoices.supplierId, supplierId))
        )
        .get()?.c ?? 0;

    const smpCount =
      conn
        .select({ c: sql<number>`count(*)` })
        .from(supplierMetalPayments)
        .where(
          and(
            eq(supplierMetalPayments.firmId, firmId),
            eq(supplierMetalPayments.supplierId, supplierId)
          )
        )
        .get()?.c ?? 0;

    const payCount =
      conn
        .select({ c: sql<number>`count(*)` })
        .from(payments)
        .where(
          and(
            eq(payments.firmId, firmId),
            eq(payments.partyType, 'SUPPLIER'),
            eq(payments.partyId, supplierId)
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
            eq(ledgerEntries.partyType, 'SUPPLIER'),
            eq(ledgerEntries.partyId, supplierId)
          )
        )
        .get()?.c ?? 0;

    const bookingCount =
      conn
        .select({ c: sql<number>`count(*)` })
        .from(metalBookings)
        .where(
          and(
            eq(metalBookings.firmId, firmId),
            eq(metalBookings.partyType, 'SUPPLIER'),
            eq(metalBookings.partyId, supplierId)
          )
        )
        .get()?.c ?? 0;

    return purCount + smpCount + payCount + ledgerCount + bookingCount;
  },

  /**
   * FIX-PARTY-HARDDELETE-1 (v5.50): Hard-deletes a supplier by (firmId, id).
   * MUST ONLY be invoked by supplierService.deleteSupplier() after zero-transaction check & audit.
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
      .delete(suppliers)
      .where(and(eq(suppliers.firmId, firmId), eq(suppliers.id, id)))
      .run();
  },
};
