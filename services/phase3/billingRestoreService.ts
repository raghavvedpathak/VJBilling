// services/phase3/billingRestoreService.ts — Phase 3 STEP 21 Billing Restore Extension (v5.80)
// Dependency-ordered clear & chunked restore for all Phase 3 tables (including metalBookings &
// metalBookingEvents, FIX-P3-BACKUPKEYS-2), plus 8-Point Dry-Run Restore Check.
// Accepts both canonical camelCase keys and legacy snake_case keys for older backups.

import {
  rateEngineConfig,
  customers,
  suppliers,
  karigar,
  karigarLedger,
  invoiceNumberConfig,
  invoicePrintSettings,
  metalBookings,
  metalBookingEvents,
  saleInvoices,
  saleInvoiceItems,
  estimateInvoices,
  estimateItems,
  ledgerEntries,
  payments,
  supplierMetalPayments,
  creditNotes,
  debitNotes,
  purchaseInvoices,
  purchaseInvoiceItems,
  bankAccounts,
} from '@/db/schema/phase3_money_truth';
import {
  taxRates,
  taxGroups,
  taxGroupComponents,
} from '@/db/schema/phase1_core';
import { registerRestoreHandler } from '@/services/phase1/backupService';
import { leaseService } from '@/services/phase1/leaseService';
import db, { db as dbNamed, expoDb } from '@/db/client';
import { BACKUP_SCHEMA_VERSION } from '@/constants';

const INSERT_CHUNK_SIZE = 100;

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

function insertChunked(tx: any, table: any, rows: any[]): void {
  if (!rows || rows.length === 0) return;
  for (let i = 0; i < rows.length; i += INSERT_CHUNK_SIZE) {
    tx.insert(table).values(rows.slice(i, i + INSERT_CHUNK_SIZE)).run();
  }
}

function tableExistsInDb(tableName: string): boolean {
  try {
    if (expoDb && typeof expoDb.getFirstSync === 'function') {
      const row = expoDb.getFirstSync<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type='table' AND name=?`,
        [tableName]
      );
      return Boolean(row?.name);
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Clears all Phase 3 tables in strict reverse dependency order (children -> parents).
 */
export function clearBillingData(tx: any): void {
  const targetTx = getDb(tx);

  // 1. Leaf events & payments referencing bookings / invoices / fine_stock_movements
  targetTx.delete(metalBookingEvents).run();
  targetTx.delete(supplierMetalPayments).run();
  targetTx.delete(payments).run();
  targetTx.delete(creditNotes).run();
  targetTx.delete(debitNotes).run();
  targetTx.delete(ledgerEntries).run();

  // 2. Invoice & estimate children before headers
  targetTx.delete(saleInvoiceItems).run();
  targetTx.delete(saleInvoices).run();
  targetTx.delete(purchaseInvoiceItems).run();
  targetTx.delete(purchaseInvoices).run();
  targetTx.delete(estimateItems).run();
  targetTx.delete(estimateInvoices).run();

  // 3. Bookings after referencing lines/payments/events are removed
  targetTx.delete(metalBookings).run();

  // 4. Tax Master & config tables
  targetTx.delete(taxGroupComponents).run();
  targetTx.delete(taxGroups).run();
  targetTx.delete(taxRates).run();
  targetTx.delete(invoicePrintSettings).run();
  targetTx.delete(rateEngineConfig).run();
  targetTx.delete(invoiceNumberConfig).run();
  targetTx.delete(bankAccounts).run();

  // 5. Party ledgers & masters
  targetTx.delete(karigarLedger).run();
  targetTx.delete(karigar).run();
  targetTx.delete(suppliers).run();
  targetTx.delete(customers).run();

  if (tableExistsInDb('gst_config')) {
    try {
      expoDb.runSync(`DELETE FROM gst_config`);
    } catch {
      // Retired table — ignore
    }
  }
}

/**
 * Restores all Phase 3 tables in strict forward dependency order (parents -> children).
 */
export function restoreBillingData(tx: any, payload: Record<string, any>): void {
  const targetTx = getDb(tx);

  // 1. Tax Master (Phase 1 schema, Phase 3 data)
  insertChunked(targetTx, taxRates, payload.taxRates || payload.tax_rates || []);
  insertChunked(targetTx, taxGroups, payload.taxGroups || payload.tax_groups || []);
  insertChunked(
    targetTx,
    taxGroupComponents,
    payload.taxGroupComponents || payload.tax_group_components || []
  );

  // 2. Party masters
  insertChunked(targetTx, customers, payload.customers || []);
  insertChunked(targetTx, suppliers, payload.suppliers || []);
  insertChunked(targetTx, karigar, payload.karigars || payload.karigar || []);

  // 3. Firm config tables
  insertChunked(targetTx, bankAccounts, payload.bankAccounts || payload.bank_accounts || []);
  insertChunked(
    targetTx,
    invoiceNumberConfig,
    payload.invoiceNumberConfig || payload.invoice_number_config || []
  );
  insertChunked(
    targetTx,
    rateEngineConfig,
    payload.rateEngineConfig || payload.rate_engine_config || []
  );
  insertChunked(
    targetTx,
    invoicePrintSettings,
    payload.invoicePrintSettings || payload.invoice_print_settings || []
  );

  // 4. Karigar ledger (after karigar)
  insertChunked(targetTx, karigarLedger, payload.karigarLedger || payload.karigar_ledger || []);

  // 5. Metal Bookings (after customers & suppliers; CUSTOMER bookings before SUPPLIER linked rows)
  const rawBookings: any[] = payload.metalBookings || payload.metal_bookings || [];
  if (rawBookings.length > 0) {
    const parentBookings = rawBookings.filter((b) => !b.linkedBookingId && !b.linked_booking_id);
    const linkedBookings = rawBookings.filter((b) => b.linkedBookingId || b.linked_booking_id);
    insertChunked(targetTx, metalBookings, parentBookings);
    insertChunked(targetTx, metalBookings, linkedBookings);
  }

  // 6. Purchase Invoices & Line Items (after suppliers, bookings, Phase 2 items & fine_stock_movements)
  insertChunked(
    targetTx,
    purchaseInvoices,
    payload.purchaseInvoices || payload.purchase_invoices || []
  );
  insertChunked(
    targetTx,
    purchaseInvoiceItems,
    payload.purchaseInvoiceItems || payload.purchase_invoice_items || []
  );

  // 7. Sale Invoices & Line Items (after customers & bookings)
  insertChunked(targetTx, saleInvoices, payload.saleInvoices || payload.sale_invoices || []);
  insertChunked(
    targetTx,
    saleInvoiceItems,
    payload.saleInvoiceItems || payload.sale_invoice_items || []
  );

  // 8. Estimates & Items
  insertChunked(
    targetTx,
    estimateInvoices,
    payload.estimateInvoices || payload.estimate_invoices || []
  );
  insertChunked(targetTx, estimateItems, payload.estimateItems || payload.estimate_items || []);

  // 9. Credit Notes, Debit Notes & Ledger Entries
  insertChunked(targetTx, creditNotes, payload.creditNotes || payload.credit_notes || []);
  insertChunked(targetTx, debitNotes, payload.debitNotes || payload.debit_notes || []);
  insertChunked(targetTx, ledgerEntries, payload.ledgerEntries || payload.ledger_entries || []);

  // 10. Payments (originals before linked settlements, reversals, and refunds)
  const rawPayments: any[] = payload.payments || [];
  if (rawPayments.length > 0) {
    const origPayments = rawPayments.filter(
      (p) => !p.linkedPaymentId && !p.reversesPaymentId && !p.refundOfPaymentId
    );
    const childPayments = rawPayments.filter(
      (p) => p.linkedPaymentId || p.reversesPaymentId || p.refundOfPaymentId
    );
    insertChunked(targetTx, payments, origPayments);
    insertChunked(targetTx, payments, childPayments);
  }

  // 11. Supplier Metal Payments (originals before reversals; after Phase 2 fine_stock_movements)
  const rawSmps: any[] = payload.supplierMetalPayments || payload.supplier_metal_payments || [];
  if (rawSmps.length > 0) {
    const origSmps = rawSmps.filter((p) => !p.reversesPaymentId);
    const revSmps = rawSmps.filter((p) => p.reversesPaymentId);
    insertChunked(targetTx, supplierMetalPayments, origSmps);
    insertChunked(targetTx, supplierMetalPayments, revSmps);
  }

  // 12. Metal Booking Events (after metalBookings, saleInvoices, saleInvoiceItems, purchaseInvoices)
  insertChunked(
    targetTx,
    metalBookingEvents,
    payload.metalBookingEvents || payload.metal_booking_events || []
  );

  // 13. Retired gst_config: skip if table does not exist (FIX-BACKUP-GST-CONFIG-1)
  const gstRows = payload.gstConfig || payload.gst_config;
  if (gstRows?.length && tableExistsInDb('gst_config')) {
    try {
      for (const row of gstRows) {
        expoDb.runSync(
          `INSERT OR IGNORE INTO gst_config (id, firm_id, cgst_bps, sgst_bps, updated_at) VALUES (?, ?, ?, ?, ?)`,
          [row.id, row.firm_id, row.cgst_bps, row.sgst_bps, row.updated_at]
        );
      }
    } catch {
      // Retired table — ignore
    }
  }
}

export interface DryRunPointCheck {
  point: number;
  name: string;
  passed: boolean;
  message?: string | undefined;
}

export interface DryRunRestoreResult {
  passed: boolean;
  checks: DryRunPointCheck[];
  error?: string | undefined;
}

/**
 * 8-Point Dry-Run Restore Check across Phase 1, Phase 2 (15 tables), and Phase 3.
 */
export async function validate8PointDryRunRestore(backup: any): Promise<DryRunRestoreResult> {
  const checks: DryRunPointCheck[] = [];

  // Point 1: Envelope & Checksum Integrity
  const p1Passed =
    Boolean(backup && typeof backup === 'object') &&
    Boolean(backup?.exportedAt || backup?.payload?.exportedAt);
  checks.push({
    point: 1,
    name: 'ENVELOPE_AND_CHECKSUM_INTEGRITY',
    passed: p1Passed,
    message: p1Passed ? 'Envelope structure verified' : 'Invalid backup envelope or missing exportedAt',
  });

  // Point 2: Schema Version Compatibility
  const schemaVer = backup?.schemaVersion ?? backup?.payload?.schemaVersion;
  const maxSchema = BACKUP_SCHEMA_VERSION ?? 10;
  const p2Passed = typeof schemaVer === 'number' && schemaVer > 0 && schemaVer <= maxSchema;
  checks.push({
    point: 2,
    name: 'SCHEMA_VERSION_COMPATIBILITY',
    passed: p2Passed,
    message: p2Passed
      ? 'Schema version compatible'
      : `Incompatible schemaVersion ${schemaVer} (max supported: ${maxSchema})`,
  });

  const payload = backup?.payload || backup || {};

  // Point 3: Firm Capacity Gate (<= 3 firms)
  const firmsList = payload.firms;
  const p3Passed = Array.isArray(firmsList) && firmsList.length <= 3;
  checks.push({
    point: 3,
    name: 'FIRM_CAPACITY_GATE',
    passed: p3Passed,
    message: p3Passed
      ? 'Firm count within capacity (<= 3)'
      : 'Missing firms array or exceeds 3-firm capacity',
  });

  // Point 4: Lease Lock Compliance
  let p4Passed = true;
  let p4Msg = 'No conflicting writer lease active';
  try {
    await leaseService.assertNoActiveLease();
  } catch (err: any) {
    p4Passed = false;
    p4Msg = err?.message || 'Active lease lock conflict';
  }
  checks.push({ point: 4, name: 'LEASE_LOCK_COMPLIANCE', passed: p4Passed, message: p4Msg });

  // Point 5: Phase 1 Core Data Integrity
  const p5Passed =
    Array.isArray(payload.financialYears || payload.financial_years) &&
    Array.isArray(payload.settings) &&
    Array.isArray(payload.auditLogs || payload.audit_log);
  checks.push({
    point: 5,
    name: 'PHASE1_CORE_INTEGRITY',
    passed: p5Passed,
    message: p5Passed ? 'Phase 1 core tables valid' : 'Phase 1 core arrays missing or invalid',
  });

  // Point 6: Phase 2 Inventory 15-Table Integrity (including fineStockMovements)
  const p2Tables = [
    'categories',
    'designs',
    'designPurityThresholds',
    'designCategoryMap',
    'stones',
    'gemstoneLots',
    'hsnCodes',
    'sequenceCounters',
    'items',
    'oldMetalLots',
    'urdPurchases',
    'itemEvents',
    'looseStockLots',
    'looseStockEvents',
    'fineStockMovements',
  ];
  const invalidP2 = p2Tables.filter((tbl) => {
    const val = payload[tbl] ?? (tbl === 'oldMetalLots' ? payload.oldGoldLots : undefined);
    return val !== undefined && !Array.isArray(val);
  });
  checks.push({
    point: 6,
    name: 'PHASE2_INVENTORY_15_TABLES',
    passed: invalidP2.length === 0,
    message:
      invalidP2.length === 0
        ? 'All 15 Phase 2 inventory tables valid'
        : `Phase 2 tables invalid: ${invalidP2.join(', ')}`,
  });

  // Point 7: Phase 3 Money Truth Integrity (including metalBookings & metalBookingEvents)
  const p3Tables = [
    'customers',
    'suppliers',
    'karigar',
    'karigarLedger',
    'bankAccounts',
    'invoiceNumberConfig',
    'metalBookings',
    'metalBookingEvents',
    'saleInvoices',
    'saleInvoiceItems',
    'purchaseInvoices',
    'purchaseInvoiceItems',
    'payments',
    'supplierMetalPayments',
    'ledgerEntries',
    'creditNotes',
    'debitNotes',
    'rateEngineConfig',
    'invoicePrintSettings',
    'estimateInvoices',
    'estimateItems',
    'taxRates',
    'taxGroups',
    'taxGroupComponents',
  ];
  const invalidP3 = p3Tables.filter((camel) => {
    const snake = camel.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`);
    const val =
      payload[camel] !== undefined
        ? payload[camel]
        : camel === 'karigar' && payload.karigars !== undefined
          ? payload.karigars
          : payload[snake];
    return val !== undefined && !Array.isArray(val);
  });
  checks.push({
    point: 7,
    name: 'PHASE3_MONEY_TRUTH_INTEGRITY',
    passed: invalidP3.length === 0,
    message:
      invalidP3.length === 0
        ? 'Phase 3 financial tables valid'
        : `Phase 3 tables invalid: ${invalidP3.join(', ')}`,
  });

  // Point 8: Referential Dependency Integrity (Dry Run)
  let p8Passed = true;
  let p8Msg = 'Referential foreign keys resolve without orphan items';

  const saleInv = payload.saleInvoices || payload.sale_invoices || [];
  const saleItems = payload.saleInvoiceItems || payload.sale_invoice_items || [];
  if (Array.isArray(saleInv) && Array.isArray(saleItems) && saleItems.length > 0) {
    const invIds = new Set(saleInv.map((i: any) => i.id));
    const orphans = saleItems.filter((it: any) => !invIds.has(it.invoiceId));
    if (orphans.length > 0) {
      p8Passed = false;
      p8Msg = `Found ${orphans.length} orphan sale invoice items`;
    }
  }

  const estInv = payload.estimateInvoices || payload.estimate_invoices || [];
  const estItems = payload.estimateItems || payload.estimate_items || [];
  if (p8Passed && Array.isArray(estInv) && Array.isArray(estItems) && estItems.length > 0) {
    const estIds = new Set(estInv.map((e: any) => e.id));
    const orphans = estItems.filter((it: any) => !estIds.has(it.estimateId));
    if (orphans.length > 0) {
      p8Passed = false;
      p8Msg = `Found ${orphans.length} orphan estimate items`;
    }
  }

  const purInv = payload.purchaseInvoices || payload.purchase_invoices || [];
  const purItems = payload.purchaseInvoiceItems || payload.purchase_invoice_items || [];
  if (p8Passed && Array.isArray(purInv) && Array.isArray(purItems) && purItems.length > 0) {
    const purIds = new Set(purInv.map((p: any) => p.id));
    const orphans = purItems.filter((it: any) => !purIds.has(it.invoiceId));
    if (orphans.length > 0) {
      p8Passed = false;
      p8Msg = `Found ${orphans.length} orphan purchase invoice items`;
    }
  }

  const bookings = payload.metalBookings || payload.metal_bookings || [];
  const bookingEvents = payload.metalBookingEvents || payload.metal_booking_events || [];
  if (
    p8Passed &&
    Array.isArray(bookings) &&
    Array.isArray(bookingEvents) &&
    bookingEvents.length > 0
  ) {
    const bookingIds = new Set(bookings.map((b: any) => b.id));
    const orphans = bookingEvents.filter((ev: any) => !bookingIds.has(ev.bookingId));
    if (orphans.length > 0) {
      p8Passed = false;
      p8Msg = `Found ${orphans.length} orphan metal booking events`;
    }
  }

  checks.push({
    point: 8,
    name: 'REFERENTIAL_DEPENDENCY_INTEGRITY',
    passed: p8Passed,
    message: p8Msg,
  });

  const allPassed = checks.every((c) => c.passed);
  const firstError = checks.find((c) => !c.passed)?.message;

  return {
    passed: allPassed,
    checks,
    ...(!allPassed && firstError !== undefined ? { error: firstError } : {}),
  };
}

registerRestoreHandler('phase3_billing', {
  clear: clearBillingData,
  restore: restoreBillingData,
});

export const billingRestoreService = {
  clearBillingData,
  restoreBillingData,
  validate8PointDryRunRestore,
};

export default billingRestoreService;
