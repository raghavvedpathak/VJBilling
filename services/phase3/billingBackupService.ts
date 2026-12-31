// services/phase3/billingBackupService.ts — Phase 3 STEP 21 Billing Backup Extension (v5.80)
// Exports ONLY Phase 3 financial & tax-master tables (FIX-P3-BACKUPKEYS-1, FIX-P3-BACKUPKEYS-2,
// FIX-BACKUP-PII-1, FIX-P4-BACKUP-GST-1). Cross-phase assembly lives in centralBackupService.ts.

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
import { taxRates, taxGroups, taxGroupComponents } from '@/db/schema/phase1_core';
import { registerBackupExporter } from '@/services/phase1/backupService';
import db, { db as dbNamed, expoDb } from '@/db/client';

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

function safeQueryTable(tableName: string): any[] {
  try {
    if (expoDb && typeof expoDb.getAllSync === 'function') {
      const tableCheck = expoDb.getFirstSync<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type='table' AND name=?`,
        [tableName]
      );
      if (tableCheck?.name) {
        return expoDb.getAllSync(`SELECT * FROM ${tableName}`) || [];
      }
    }
  } catch {
    // Table absent on fresh post-v5.16 installs
  }
  return [];
}

export interface BillingBackupPayload {
  customers: (typeof customers.$inferSelect)[];
  suppliers: (typeof suppliers.$inferSelect)[];
  karigars: (typeof karigar.$inferSelect)[];
  karigar: (typeof karigar.$inferSelect)[];
  karigarLedger: (typeof karigarLedger.$inferSelect)[];
  bankAccounts: (typeof bankAccounts.$inferSelect)[];
  invoiceNumberConfig: (typeof invoiceNumberConfig.$inferSelect)[];
  metalBookings: (typeof metalBookings.$inferSelect)[];
  metalBookingEvents: (typeof metalBookingEvents.$inferSelect)[];
  saleInvoices: (typeof saleInvoices.$inferSelect)[];
  saleInvoiceItems: (typeof saleInvoiceItems.$inferSelect)[];
  purchaseInvoices: (typeof purchaseInvoices.$inferSelect)[];
  purchaseInvoiceItems: (typeof purchaseInvoiceItems.$inferSelect)[];
  payments: (typeof payments.$inferSelect)[];
  supplierMetalPayments: (typeof supplierMetalPayments.$inferSelect)[];
  ledgerEntries: (typeof ledgerEntries.$inferSelect)[];
  creditNotes: (typeof creditNotes.$inferSelect)[];
  debitNotes: (typeof debitNotes.$inferSelect)[];
  migrationLog: any[];
  rateEngineConfig: (typeof rateEngineConfig.$inferSelect)[];
  invoicePrintSettings: (typeof invoicePrintSettings.$inferSelect)[];
  estimateInvoices: (typeof estimateInvoices.$inferSelect)[];
  estimateItems: (typeof estimateItems.$inferSelect)[];
  taxRates: (typeof taxRates.$inferSelect)[];
  taxGroups: (typeof taxGroups.$inferSelect)[];
  taxGroupComponents: (typeof taxGroupComponents.$inferSelect)[];
}

/**
 * Reads all Phase 3 billing tables synchronously inside the active backup transaction.
 * Exports canonical camelCase keys (zero Phase 1/2/4 duplication, zero retired gstConfig).
 */
export function exportBillingData(tx: any): BillingBackupPayload {
  const targetTx = getDb(tx);
  const karigarRows = targetTx.select().from(karigar).all();

  return {
    customers: targetTx.select().from(customers).all(),
    suppliers: targetTx.select().from(suppliers).all(),
    karigars: karigarRows,
    karigar: karigarRows, // Alias preserved for legacy backup readers
    karigarLedger: targetTx.select().from(karigarLedger).all(),
    bankAccounts: targetTx.select().from(bankAccounts).all(),
    invoiceNumberConfig: targetTx.select().from(invoiceNumberConfig).all(),
    metalBookings: targetTx.select().from(metalBookings).all(),
    metalBookingEvents: targetTx.select().from(metalBookingEvents).all(),
    saleInvoices: targetTx.select().from(saleInvoices).all(),
    saleInvoiceItems: targetTx.select().from(saleInvoiceItems).all(),
    purchaseInvoices: targetTx.select().from(purchaseInvoices).all(),
    purchaseInvoiceItems: targetTx.select().from(purchaseInvoiceItems).all(),
    payments: targetTx.select().from(payments).all(),
    supplierMetalPayments: targetTx.select().from(supplierMetalPayments).all(),
    ledgerEntries: targetTx.select().from(ledgerEntries).all(),
    creditNotes: targetTx.select().from(creditNotes).all(),
    debitNotes: targetTx.select().from(debitNotes).all(),
    migrationLog: safeQueryTable('migration_log'),
    rateEngineConfig: targetTx.select().from(rateEngineConfig).all(),
    invoicePrintSettings: targetTx.select().from(invoicePrintSettings).all(),
    estimateInvoices: targetTx.select().from(estimateInvoices).all(),
    estimateItems: targetTx.select().from(estimateItems).all(),
    taxRates: targetTx.select().from(taxRates).all(),
    taxGroups: targetTx.select().from(taxGroups).all(),
    taxGroupComponents: targetTx.select().from(taxGroupComponents).all(),
  };
}

registerBackupExporter('phase3_billing', exportBillingData);

export const billingBackupService = {
  exportBillingData,
};

export default billingBackupService;
