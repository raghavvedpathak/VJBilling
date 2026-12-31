// services/phase3/billingBackupService.ts — Phase 3 STEP 21 Billing Backup Extension (v5.80)
// Canonical camelCase payload keys (FIX-P3-BACKUPKEYS-1), includes metalBookings &
// metalBookingEvents (FIX-P3-BACKUPKEYS-2), bisLogos (FIX-P3-BACKUP-BISLOGOS-1),
// fineStockMovements (FIX-P3-SCHEMAVER-BUMP-2), and purchaseInvoiceItems (FIX-BACKUP-PII-1).

import quickCrypto from 'react-native-quick-crypto';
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
  firms,
  financialYears,
  appSettings,
  auditLogs,
  safeModeState,
  bisLogos,
  taxRates,
  taxGroups,
  taxGroupComponents,
} from '@/db/schema/phase1_core';
import {
  categories,
  designs,
  designPurityThresholds,
  designCategoryMap,
  stones,
  gemstoneLots,
  hsnCodes,
  sequenceCounters,
  items,
  oldMetalLots,
  urdPurchases,
  itemEvents,
  looseStockLots,
  looseStockEvents,
  fineStockMovements,
} from '@/db/schema/phase2_inventory';
import { registerBackupExporter } from '@/services/phase1/backupService';
import db, { db as dbNamed, expoDb } from '@/db/client';
import { BACKUP_SCHEMA_VERSION } from '@/constants';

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
  gstConfig: any[];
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
 * Exports canonical camelCase keys (zero duplicate snake_case payload bloat).
 */
export function exportBillingData(tx: any): BillingBackupPayload {
  const targetTx = getDb(tx);
  const karigarRows = targetTx.select().from(karigar).all();

  return {
    customers: targetTx.select().from(customers).all(),
    suppliers: targetTx.select().from(suppliers).all(),
    karigars: karigarRows,
    karigar: karigarRows, // Alias preserved for Phase 4 / legacy backup readers
    karigarLedger: targetTx.select().from(karigarLedger).all(),
    bankAccounts: targetTx.select().from(bankAccounts).all(),
    gstConfig: safeQueryTable('gst_config'), // Downgrade compatibility only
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

/**
 * Assembles the complete STEP 21 plaintext backupPayload (Phase 1 + 15 Phase 2 + all Phase 3 tables).
 */
export function assembleBackupPayload(tx?: any): Record<string, any> {
  const targetTx = getDb(tx);
  const exportedAt = new Date().toISOString();
  const safeModeStateRows = targetTx.select().from(safeModeState).all();

  const payload: Record<string, any> = {
    schemaVersion: BACKUP_SCHEMA_VERSION ?? 10,
    exportedAt,
    // Phase 1 tables (including bisLogos per FIX-P3-BACKUP-BISLOGOS-1)
    firms: targetTx.select().from(firms).all(),
    financialYears: targetTx.select().from(financialYears).all(),
    settings: targetTx.select().from(appSettings).all(),
    auditLogs: targetTx.select().from(auditLogs).all(),
    safeModeState: safeModeStateRows.length > 0 ? safeModeStateRows[0] : null,
    bisLogos: targetTx.select().from(bisLogos).all(),
    // Phase 2 tables — all 15 tables (including fineStockMovements per FIX-P3-SCHEMAVER-BUMP-2)
    categories: targetTx.select().from(categories).all(),
    designs: targetTx.select().from(designs).all(),
    designPurityThresholds: targetTx.select().from(designPurityThresholds).all(),
    designCategoryMap: targetTx.select().from(designCategoryMap).all(),
    stones: targetTx.select().from(stones).all(),
    gemstoneLots: targetTx.select().from(gemstoneLots).all(),
    hsnCodes: targetTx.select().from(hsnCodes).all(),
    sequenceCounters: targetTx.select().from(sequenceCounters).all(),
    items: targetTx.select().from(items).all(),
    oldMetalLots: targetTx.select().from(oldMetalLots).all(),
    urdPurchases: targetTx.select().from(urdPurchases).all(),
    itemEvents: targetTx.select().from(itemEvents).all(),
    looseStockLots: targetTx.select().from(looseStockLots).all(),
    looseStockEvents: targetTx.select().from(looseStockEvents).all(),
    fineStockMovements: targetTx.select().from(fineStockMovements).all(),
    // Phase 3 tables
    ...exportBillingData(targetTx),
  };

  payload.checksum = quickCrypto
    .createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('hex');

  return payload;
}

registerBackupExporter('phase3_billing', exportBillingData);

export const billingBackupService = {
  exportBillingData,
  assembleBackupPayload,
};

export default billingBackupService;
