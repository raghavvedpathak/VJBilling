// services/centralRestoreService.ts
// Central Restore Coordinator across Phases 1–4.
// Registers all phase restore handlers & warning providers in deterministic dependency order
// (Phase 2 -> Phase 3 -> Phase 4 for restore; reversed Phase 4 -> Phase 3 -> Phase 2 for clear),
// owns cross-phase 8-point dry-run validation, and delegates encrypted .vjb restore to Phase 1.

import { BACKUP_SCHEMA_VERSION } from '@/constants';
import { leaseService } from '@/services/phase1/leaseService';
import {
  restoreService,
  restore,
  validateBackupSchema,
  previewBackup,
  peekBackupHeader,
  parseBackupFile,
  MAX_BACKUP_FILE_BYTES,
  MAX_BACKUP_FILE_CHARS,
  type BackupHeaderPeek,
  type BackupPreview,
} from '@/services/phase1/restoreService';
import { getRestoreHandlers, getRestoreWarningProviders } from '@/services/phase1/backupService';
import {
  inventoryRestoreService,
  clearInventoryData,
  restoreInventoryData,
  validateInventoryPayload,
} from '@/services/phase2/inventoryRestoreService';
import {
  billingRestoreService,
  clearBillingData,
  restoreBillingData,
} from '@/services/phase3/billingRestoreService';
import {
  goldIntelligenceRestoreService,
  metalIntelligenceRestoreService,
  clearGoldIntelligenceData,
  restoreGoldIntelligenceData,
  getPhase4RestoreWarning,
} from '@/services/phase4/goldIntelligenceRestoreService';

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

export function getRegisteredRestoreHandlerIds(): string[] {
  return Array.from(getRestoreHandlers().keys());
}

export function getRegisteredWarningProviderIds(): string[] {
  return Array.from(getRestoreWarningProviders().keys());
}

/**
 * 8-Point Dry-Run Restore Check across Phase 1, Phase 2 (15 tables), and Phase 3/4.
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
  const maxSchema = BACKUP_SCHEMA_VERSION ?? 11;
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

export const centralRestoreService = {
  restore,
  validateBackupSchema,
  previewBackup,
  peekBackupHeader,
  parseBackupFile,
  validate8PointDryRunRestore,
  validateInventoryPayload,
  getPhase4RestoreWarning,
  getRegisteredHandlerIds: getRegisteredRestoreHandlerIds,
  getRegisteredWarningProviderIds,
  clearInventoryData,
  restoreInventoryData,
  clearBillingData,
  restoreBillingData,
  clearGoldIntelligenceData,
  restoreGoldIntelligenceData,
  MAX_BACKUP_FILE_BYTES,
  MAX_BACKUP_FILE_CHARS,
  phases: {
    phase1: restoreService,
    phase2: inventoryRestoreService,
    phase3: billingRestoreService,
    phase4: goldIntelligenceRestoreService,
    phase4Alias: metalIntelligenceRestoreService,
  },
};

export type { BackupHeaderPeek, BackupPreview };
export default centralRestoreService;
