// services/phase3/stepMMigrationService.ts
// STEP M — MIGRATION & DEPLOYMENT ORDER (Phase 3 v5.80)
// Idempotent runtime upgrade & backfill service guarded by PRAGMA table_info + migration_log.
// Preserves Phase 1, Phase 2, and Phase 4 schema/data (never downgrades schema_version > 10).

import db, { db as dbNamed, expoDb } from '@/db/client';
import { now } from '@/utils/now';

export interface UnresolvedKarigarEvent {
  id: string;
  itemId: string;
  firmId?: string;
}

export interface StepMStatus {
  deploy1Complete: boolean;
  v580UpgradeComplete: boolean;
  migrationLogEntries: string[];
  unresolvedBackfillCount: number;
}

function getNativeDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object') {
    if (typeof customTx.execSync === 'function') return customTx;
    if (typeof customTx.run === 'function') return customTx;
    if (customTx.__rawClient?.sqlite) return customTx.__rawClient.sqlite;
  }
  const fallback = dbNamed || db;
  if ((fallback as any)?.__rawClient?.sqlite) return (fallback as any).__rawClient.sqlite;
  if ((fallback as any)?.expoDb) return (fallback as any).expoDb;
  return expoDb;
}

function executeRawSql(conn: any, sql: string, params: any[] = []): void {
  if (!conn) return;
  if (params.length > 0) {
    if (typeof conn.runSync === 'function') {
      conn.runSync(sql, params);
    } else if (typeof conn.prepare === 'function') {
      conn.prepare(sql).run(...params);
    } else if (typeof conn.execute === 'function') {
      conn.execute(sql, params);
    }
    return;
  }
  if (typeof conn.execSync === 'function') {
    conn.execSync(sql);
  } else if (typeof conn.exec === 'function') {
    conn.exec(sql);
  } else if (typeof conn.execute === 'function') {
    conn.execute(sql);
  } else if (typeof conn.prepare === 'function') {
    conn.prepare(sql).run();
  } else if (typeof conn.runSync === 'function') {
    conn.runSync(sql);
  }
}

function queryAllRaw(conn: any, sql: string, params: any[] = []): any[] {
  if (!conn) return [];
  try {
    if (typeof conn.getAllSync === 'function') {
      return conn.getAllSync(sql, params) || [];
    }
    if (typeof conn.prepare === 'function') {
      return conn.prepare(sql).all(...params) || [];
    }
  } catch (e) {
    console.warn('[stepMMigrationService] queryAllRaw error:', e);
  }
  return [];
}

/**
 * PRAGMA-guarded column addition (FIX-MIGRATION-FRESH-1 v5.55).
 * Safely no-ops if the table does not exist or already has the column.
 */
function ensureColumn(conn: any, table: string, column: string, columnDef: string): void {
  const cols = queryAllRaw(conn, `PRAGMA table_info(${table})`);
  if (cols.length === 0) return;
  const colNames = new Set(cols.map((c: any) => String(c.name)));
  if (!colNames.has(column)) {
    executeRawSql(conn, `ALTER TABLE ${table} ADD COLUMN ${column} ${columnDef};`);
  }
}

/**
 * Authoritative 40 Phase 3 indexes (FIX-INDEXDDL-COMPLETE-1 v5.52 + v5.53 + v5.55 + v5.70).
 */
const PHASE3_INDEXES_40: readonly string[] = [
  // Original 14 explicit DDL indexes (with FIX-SUPPLIER-SEARCH-COL-1 is_archived = 0)
  'CREATE INDEX IF NOT EXISTS idx_customers_firm_name ON customers (firm_id, name) WHERE is_deleted = 0;',
  'CREATE INDEX IF NOT EXISTS idx_customers_firm_mobile ON customers (firm_id, mobile) WHERE is_deleted = 0;',
  'CREATE INDEX IF NOT EXISTS idx_suppliers_firm_name ON suppliers (firm_id, name) WHERE is_archived = 0;',
  'CREATE INDEX IF NOT EXISTS idx_karigar_ledger_job_work ON karigar_ledger (linked_job_work_id) WHERE linked_job_work_id IS NOT NULL;',
  'CREATE INDEX IF NOT EXISTS idx_karigar_ledger_firm_karigar ON karigar_ledger (firm_id, karigar_id, type);',
  'CREATE INDEX IF NOT EXISTS idx_karigar_ledger_firm_type ON karigar_ledger (firm_id, type, karigar_id);',
  'CREATE INDEX IF NOT EXISTS idx_smp_firm_supplier ON supplier_metal_payments (firm_id, supplier_id);',
  'CREATE INDEX IF NOT EXISTS idx_smp_invoice ON supplier_metal_payments (linked_purchase_invoice_id) WHERE linked_purchase_invoice_id IS NOT NULL;',
  'CREATE INDEX IF NOT EXISTS idx_pii_invoice ON purchase_invoice_items (invoice_id);',
  'CREATE INDEX IF NOT EXISTS idx_purchase_invoices_firm_status ON purchase_invoices (firm_id, status);',
  'CREATE INDEX IF NOT EXISTS idx_estimate_invoices_firm_status ON estimate_invoices (firm_id, status);',
  'CREATE INDEX IF NOT EXISTS idx_invoice_print_settings_firm ON invoice_print_settings (firm_id);',
  'CREATE INDEX IF NOT EXISTS idx_estimate_items_estimate ON estimate_items (estimate_id);',
  'CREATE INDEX IF NOT EXISTS idx_ledger_entries_firm_party ON ledger_entries (firm_id, party_id);',
  // 20 completed indexes (FIX-INDEXDDL-COMPLETE-1 + v5.55 single tax_group_id & UNIQUE numbers)
  'CREATE INDEX IF NOT EXISTS idx_sale_invoices_firm_status ON sale_invoices (firm_id, status);',
  'CREATE INDEX IF NOT EXISTS idx_sale_invoices_firm_customer ON sale_invoices (firm_id, customer_id);',
  'CREATE INDEX IF NOT EXISTS idx_sale_invoices_firm_fy_date ON sale_invoices (firm_id, fy_id, invoice_date);',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_sale_invoices_firm_number ON sale_invoices (firm_id, invoice_number) WHERE invoice_number IS NOT NULL;',
  'CREATE INDEX IF NOT EXISTS idx_sii_invoice ON sale_invoice_items (invoice_id);',
  'CREATE INDEX IF NOT EXISTS idx_sii_stock_lot ON sale_invoice_items (stock_lot_id);',
  'CREATE INDEX IF NOT EXISTS idx_sii_tax_group ON sale_invoice_items (tax_group_id) WHERE tax_group_id IS NOT NULL;',
  'CREATE INDEX IF NOT EXISTS idx_purchase_invoices_firm_supplier ON purchase_invoices (firm_id, supplier_id);',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_purchase_invoices_firm_number ON purchase_invoices (firm_id, invoice_number) WHERE invoice_number IS NOT NULL;',
  'CREATE INDEX IF NOT EXISTS idx_payments_firm_party ON payments (firm_id, party_id, party_type);',
  'CREATE INDEX IF NOT EXISTS idx_payments_linked_invoice ON payments (linked_invoice_id) WHERE linked_invoice_id IS NOT NULL;',
  'CREATE INDEX IF NOT EXISTS idx_payments_firm_type_status ON payments (firm_id, type, status);',
  'CREATE INDEX IF NOT EXISTS idx_ledger_entries_linked ON ledger_entries (linked_entity_type, linked_entity_id);',
  'CREATE INDEX IF NOT EXISTS idx_karigar_firm_archived ON karigar (firm_id, is_archived);',
  'CREATE INDEX IF NOT EXISTS idx_credit_notes_invoice ON credit_notes (original_invoice_id);',
  'CREATE INDEX IF NOT EXISTS idx_credit_notes_firm_fy ON credit_notes (firm_id, fy_id);',
  'CREATE INDEX IF NOT EXISTS idx_debit_notes_firm_status ON debit_notes (firm_id, status);',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_invoice_number_config_key ON invoice_number_config (firm_id, fy_id, doc_type);',
  'CREATE INDEX IF NOT EXISTS idx_bank_accounts_firm ON bank_accounts (firm_id, is_archived);',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_rate_engine_config_firm ON rate_engine_config (firm_id);',
  // v5.53 + v5.55 (2 indexes -> 36)
  'CREATE INDEX IF NOT EXISTS idx_payments_linked_payment ON payments (linked_payment_id) WHERE linked_payment_id IS NOT NULL;',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_firm_receipt ON payments (firm_id, receipt_number) WHERE receipt_number IS NOT NULL;',
  // v5.70 Booking indexes (4 indexes -> 40, FIX-P3-INDEXCOUNT-1)
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_booking_firm_number ON metal_bookings (firm_id, booking_number);',
  'CREATE INDEX IF NOT EXISTS idx_booking_party ON metal_bookings (firm_id, party_type, party_id);',
  'CREATE INDEX IF NOT EXISTS idx_booking_events ON metal_booking_events (booking_id);',
  'CREATE INDEX IF NOT EXISTS idx_payments_booking ON payments (linked_booking_id) WHERE linked_booking_id IS NOT NULL;',
];

export const stepMMigrationService = {
  ensureMigrationLogTable(customDb?: any): void {
    const conn = getNativeDb(customDb);
    executeRawSql(
      conn,
      `CREATE TABLE IF NOT EXISTS migration_log (
        id TEXT PRIMARY KEY NOT NULL,
        step_key TEXT NOT NULL UNIQUE,
        description TEXT,
        applied_at TEXT NOT NULL
      );`
    );
  },

  isStepApplied(stepKey: string, customDb?: any): boolean {
    this.ensureMigrationLogTable(customDb);
    const conn = getNativeDb(customDb);
    const rows = queryAllRaw(
      conn,
      'SELECT step_key FROM migration_log WHERE step_key = ?',
      [stepKey]
    );
    return rows.length > 0;
  },

  recordStep(stepKey: string, description?: string, customDb?: any): void {
    this.ensureMigrationLogTable(customDb);
    const conn = getNativeDb(customDb);
    const id = `mig_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    executeRawSql(
      conn,
      'INSERT OR IGNORE INTO migration_log (id, step_key, description, applied_at) VALUES (?, ?, ?, ?);',
      [id, stepKey, description ?? null, now()]
    );
  },

  /**
   * Step 1 — DEPLOY 1: PRAGMA-guarded legacy column checks (karigar_ledger, invoice_number_config, masters).
   */
  runStep1LegacyColumnChecks(customDb?: any): void {
    const STEP_KEY = 'STEP_1_LEGACY_COLUMN_CHECKS';
    if (this.isStepApplied(STEP_KEY, customDb)) return;

    const conn = getNativeDb(customDb);
    ensureColumn(conn, 'karigar_ledger', 'rate_paise_per_gram', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn(conn, 'karigar_ledger', 'is_manual_rate', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn(conn, 'karigar_ledger', 'linked_job_work_id', 'TEXT');
    ensureColumn(conn, 'invoice_number_config', 'created_at', 'TEXT');
    ensureColumn(conn, 'invoice_number_config', 'updated_at', 'TEXT');
    ensureColumn(conn, 'suppliers', 'updated_at', 'TEXT');
    ensureColumn(conn, 'karigar', 'updated_at', 'TEXT');
    ensureColumn(conn, 'customers', 'aadhaar_number', 'TEXT');
    ensureColumn(conn, 'customers', 'pan_number', 'TEXT');

    this.recordStep(STEP_KEY, 'Verified legacy Phase 3 columns (Steps 1, 1c, 1d)', customDb);
  },

  /**
   * Step 1e — DEPLOY 1 (FIX-KARIGAR-BACKFILL-1):
   * Backfills item_events.karigar_id by case/whitespace-insensitive name match
   * against audit_logs.created_at (v5.58). Unresolved rows remain NULL for manual review.
   */
  runStep1eKarigarBackfill(customDb?: any): { updatedCount: number; unresolvedCount: number } {
    const STEP_KEY = 'STEP_1E_BACKFILL_ITEM_EVENTS_KARIGAR';
    const conn = getNativeDb(customDb);

    const beforeUnresolved = this.getUnresolvedKarigarBackfillRows(undefined, customDb).length;

    executeRawSql(
      conn,
      `UPDATE item_events
       SET karigar_id = (
         SELECT k.id
         FROM karigar k
         WHERE k.firm_id = item_events.firm_id
           AND TRIM(LOWER(k.name)) = TRIM(LOWER((
             SELECT json_extract(al.payload, '$.karigarName')
             FROM audit_logs al
             WHERE al.entity_id = item_events.item_id
               AND al.event_type = item_events.event_type
               AND al.firm_id = item_events.firm_id
             ORDER BY al.created_at DESC
             LIMIT 1
           )))
       )
       WHERE item_events.event_type IN ('ITEM_SENT_TO_KARIGAR', 'ITEM_RETURNED_FROM_KARIGAR')
         AND item_events.karigar_id IS NULL;`
    );

    const afterUnresolved = this.getUnresolvedKarigarBackfillRows(undefined, customDb).length;
    const updatedCount = Math.max(0, beforeUnresolved - afterUnresolved);

    if (!this.isStepApplied(STEP_KEY, customDb)) {
      this.recordStep(
        STEP_KEY,
        `Backfilled item_events.karigar_id via audit_logs.created_at (resolved=${updatedCount}, unresolved=${afterUnresolved})`,
        customDb
      );
    }

    return { updatedCount, unresolvedCount: afterUnresolved };
  },

  getUnresolvedKarigarBackfillRows(firmId?: string, customDb?: any): UnresolvedKarigarEvent[] {
    const conn = getNativeDb(customDb);
    try {
      let query = `
        SELECT id, item_id AS itemId, firm_id AS firmId
        FROM item_events
        WHERE event_type IN ('ITEM_SENT_TO_KARIGAR', 'ITEM_RETURNED_FROM_KARIGAR')
          AND karigar_id IS NULL
      `;
      const params: any[] = [];
      if (firmId) {
        query += ' AND firm_id = ?';
        params.push(firmId);
      }
      return queryAllRaw(conn, query, params).map((r: any) => ({
        id: String(r.id),
        itemId: String(r.itemId),
        ...(r.firmId ? { firmId: String(r.firmId) } : {}),
      }));
    } catch {
      return [];
    }
  },

  /**
   * Step 9 & 10 — DEPLOY 1 (v5.52–v5.80 PRAGMA-guarded upgrade for existing DBs):
   * Ensures all v5.52–v5.80 columns and booking tables exist without touching existing data.
   */
  runV580SchemaUpgrade(customDb?: any): void {
    const STEP_KEY = 'STEP_9_10_V580_SCHEMA_UPGRADE';
    if (this.isStepApplied(STEP_KEY, customDb)) return;

    const conn = getNativeDb(customDb);

    // Booking tables (v5.70 FEAT-RATEBOOK-1)
    executeRawSql(
      conn,
      `CREATE TABLE IF NOT EXISTS metal_bookings (
        id TEXT PRIMARY KEY NOT NULL,
        firm_id TEXT NOT NULL REFERENCES firms(id),
        fy_id TEXT NOT NULL REFERENCES financial_years(id),
        booking_number TEXT NOT NULL,
        party_type TEXT NOT NULL,
        party_id TEXT NOT NULL,
        metal TEXT NOT NULL,
        fine_weight_mg INTEGER NOT NULL,
        rate_basis TEXT NOT NULL,
        rate_paise_per_gram INTEGER NOT NULL,
        tax_group_id TEXT,
        booking_date TEXT NOT NULL,
        due_date TEXT,
        linked_booking_id TEXT REFERENCES metal_bookings(id),
        notes TEXT,
        created_at TEXT NOT NULL
      );`
    );
    executeRawSql(
      conn,
      `CREATE TABLE IF NOT EXISTS metal_booking_events (
        id TEXT PRIMARY KEY NOT NULL,
        firm_id TEXT NOT NULL REFERENCES firms(id),
        booking_id TEXT NOT NULL REFERENCES metal_bookings(id),
        type TEXT NOT NULL,
        fine_weight_mg INTEGER NOT NULL,
        sale_invoice_id TEXT,
        sale_invoice_item_id TEXT,
        purchase_invoice_id TEXT,
        event_date TEXT NOT NULL,
        reason TEXT,
        created_at TEXT NOT NULL
      );`
    );

    // karigar_ledger (v5.69, v5.73, v5.75)
    ensureColumn(conn, 'karigar_ledger', 'metal', 'TEXT');
    ensureColumn(conn, 'karigar_ledger', 'money_mode', 'TEXT');
    ensureColumn(conn, 'karigar_ledger', 'bank_account_id', 'TEXT');
    ensureColumn(conn, 'karigar_ledger', 'payment_date', 'TEXT');

    // sale_invoices (v5.52, v5.53, v5.55)
    ensureColumn(conn, 'sale_invoices', 'silver_rate_paise_per_gram', 'INTEGER');
    ensureColumn(conn, 'sale_invoices', 'making_rate_per_gram_paise', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn(conn, 'sale_invoices', 'taxable_value_paise', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn(conn, 'sale_invoices', 'tax_group_id', 'TEXT');
    ensureColumn(conn, 'sale_invoices', 'old_metal_lines_json', 'TEXT');
    ensureColumn(conn, 'sale_invoices', 'snapshot_json', 'TEXT');
    ensureColumn(conn, 'sale_invoices', 'invoice_type', 'TEXT');

    // sale_invoice_items (v5.53, v5.55, v5.70)
    ensureColumn(conn, 'sale_invoice_items', 'huid', 'TEXT');
    ensureColumn(conn, 'sale_invoice_items', 'line_discount_paise', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn(conn, 'sale_invoice_items', 'tax_group_id', 'TEXT');
    ensureColumn(conn, 'sale_invoice_items', 'metal_rate_paise_per_gram', 'INTEGER');
    ensureColumn(conn, 'sale_invoice_items', 'booking_id', 'TEXT');
    ensureColumn(conn, 'sale_invoice_items', 'booked_fine_mg', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn(conn, 'sale_invoice_items', 'booked_metal_value_paise', 'INTEGER NOT NULL DEFAULT 0');

    // estimate_invoices & estimate_items (v5.53, v5.55)
    ensureColumn(conn, 'estimate_invoices', 'silver_rate_paise_per_gram', 'INTEGER');
    ensureColumn(conn, 'estimate_invoices', 'making_rate_per_gram_paise', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn(conn, 'estimate_invoices', 'discount_paise', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn(conn, 'estimate_invoices', 'tax_group_id', 'TEXT');
    ensureColumn(conn, 'estimate_items', 'stone_amount_paise', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn(conn, 'estimate_items', 'line_type', "TEXT NOT NULL DEFAULT 'SERIALIZED_ITEM'");
    ensureColumn(conn, 'estimate_items', 'qty_sold', 'INTEGER');
    ensureColumn(conn, 'estimate_items', 'weight_sold_mg', 'INTEGER');

    // payments (v5.53, v5.55, v5.66, v5.69, v5.70)
    ensureColumn(conn, 'payments', 'linked_payment_id', 'TEXT');
    ensureColumn(conn, 'payments', 'reverses_payment_id', 'TEXT');
    ensureColumn(conn, 'payments', 'linked_refinery_batch_id', 'TEXT');
    ensureColumn(conn, 'payments', 'receipt_number', 'TEXT');
    ensureColumn(conn, 'payments', 'linked_booking_id', 'TEXT');
    ensureColumn(conn, 'payments', 'reference', 'TEXT');
    ensureColumn(conn, 'payments', 'payment_date', 'TEXT');
    ensureColumn(conn, 'payments', 'refund_voucher_number', 'TEXT');
    ensureColumn(conn, 'payments', 'refund_of_payment_id', 'TEXT');

    // supplier_metal_payments (v5.65, v5.66, v5.69, v5.70)
    ensureColumn(conn, 'supplier_metal_payments', 'source_lot_id', 'TEXT');
    ensureColumn(conn, 'supplier_metal_payments', 'from_fine_stock', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn(conn, 'supplier_metal_payments', 'fine_stock_movement_id', 'TEXT');
    ensureColumn(conn, 'supplier_metal_payments', 'metal', 'TEXT');
    ensureColumn(conn, 'supplier_metal_payments', 'linked_booking_id', 'TEXT');
    ensureColumn(conn, 'supplier_metal_payments', 'reference', 'TEXT');
    ensureColumn(conn, 'supplier_metal_payments', 'reverses_payment_id', 'TEXT');

    // credit_notes & debit_notes (v5.73 FIX-P3-NOTEGST-1)
    ensureColumn(conn, 'credit_notes', 'taxable_value_paise', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn(conn, 'credit_notes', 'cgst_paise', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn(conn, 'credit_notes', 'sgst_paise', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn(conn, 'debit_notes', 'taxable_value_paise', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn(conn, 'debit_notes', 'cgst_paise', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn(conn, 'debit_notes', 'sgst_paise', 'INTEGER NOT NULL DEFAULT 0');

    // purchase_invoices & purchase_invoice_items (v5.55, v5.70)
    ensureColumn(conn, 'purchase_invoices', 'tax_group_id', 'TEXT');
    ensureColumn(conn, 'purchase_invoice_items', 'booking_id', 'TEXT');
    ensureColumn(conn, 'purchase_invoice_items', 'to_fine_stock', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn(conn, 'purchase_invoice_items', 'fine_stock_movement_id', 'TEXT');

    // Rebuild idx_suppliers_firm_name if an older build created it with is_deleted = 0
    executeRawSql(conn, 'DROP INDEX IF EXISTS idx_suppliers_firm_name;');

    // Bump schema_version to 10 (never downgrade Phase 4's version 11)
    try {
      executeRawSql(
        conn,
        'UPDATE schema_version SET current_version = 10 WHERE id = 1 AND current_version < 10;'
      );
    } catch {
      // schema_version table may not exist in isolated unit-test DBs
    }

    this.recordStep(STEP_KEY, 'Applied v5.80 schema columns, booking tables, and schema_version >= 10', customDb);
  },

  /**
   * Step 8 — DEPLOY 1 (FIX-P3-INDEXCOUNT-1):
   * Ensures all 40 authoritative Phase 3 indexes exist idempotently.
   */
  runStep8Phase3Indexes(customDb?: any): void {
    const STEP_KEY = 'STEP_8_PHASE3_INDEXES_V580_40';
    if (this.isStepApplied(STEP_KEY, customDb)) return;

    const conn = getNativeDb(customDb);
    for (const idxSql of PHASE3_INDEXES_40) {
      executeRawSql(conn, idxSql);
    }

    this.recordStep(STEP_KEY, 'Created all 40 authoritative Phase 3 indexes (v5.80)', customDb);
  },

  executeDeploy1(customDb?: any): void {
    this.runStep1LegacyColumnChecks(customDb);
    this.runV580SchemaUpgrade(customDb);
    this.runStep1eKarigarBackfill(customDb);
    this.runStep8Phase3Indexes(customDb);
  },

  runAllStepMMigrations(customDb?: any): StepMStatus {
    this.ensureMigrationLogTable(customDb);
    this.executeDeploy1(customDb);

    const unresolved = this.getUnresolvedKarigarBackfillRows(undefined, customDb);
    const conn = getNativeDb(customDb);
    const stepKeys = queryAllRaw(conn, 'SELECT step_key FROM migration_log').map((r: any) =>
      String(r.step_key)
    );

    const v580UpgradeComplete =
      stepKeys.includes('STEP_9_10_V580_SCHEMA_UPGRADE') &&
      stepKeys.includes('STEP_8_PHASE3_INDEXES_V580_40');

    return {
      deploy1Complete: stepKeys.includes('STEP_1_LEGACY_COLUMN_CHECKS') && v580UpgradeComplete,
      v580UpgradeComplete,
      migrationLogEntries: stepKeys,
      unresolvedBackfillCount: unresolved.length,
    };
  },
};

export default stepMMigrationService;
