// db/client.ts — Phase 1 v8.2 + Phase 2 v2.66 + Phase 3 v5.80 + Phase 4 Migration Runner
// Delegates database opening exclusively to db/index.ts (FIX-V740-13, FIX-V741-1).
// Phase 3 DDL & 40 indexes are owned exclusively by drizzle/0002_phase3_billing.sql (fresh installs)
// and services/phase3/stepMMigrationService.ts (idempotent PRAGMA-guarded upgrades).

import { useEffect, useState } from 'react';
import type * as SQLite from 'expo-sqlite';
import { migrate } from 'drizzle-orm/expo-sqlite/migrator';
import migrations from '../drizzle/migrations';
import { SCHEMA_VERSION } from '../constants';
import db, { openDatabase, getSqlite, closeDatabase as closeIndexDb } from './index';

// Lazy proxy for expoDb so nothing opens the database at module load (FIX-V741-1)
export const expoDb = new Proxy({} as SQLite.SQLiteDatabase, {
  get(_t, prop) {
    const sqlite = getSqlite();
    const v = (sqlite as any)[prop];
    return typeof v === 'function' ? v.bind(sqlite) : v;
  },
});

export { db, openDatabase, getSqlite };

let isDbInitialized = false;
let initPromise: Promise<void> | null = null;

export function resetDatabaseInitializationState(): void {
  closeIndexDb();
  isDbInitialized = false;
  initPromise = null;
}

export async function runDatabaseMigrations(): Promise<void> {
  if (isDbInitialized) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    // 0. Ensure SQLCipher database is opened and PRAGMAs verified (FIX-V741-1)
    const openedDb = await openDatabase();
    const sqlite = getSqlite();

    // 1. Execute Drizzle migrations sequentially (0000 -> 0001 -> 0002 -> 0006)
    await migrate(openedDb, migrations);

    // 2. Synchronize schema_version to current active app schema (never downgrades)
    try {
      sqlite.execSync(
        `UPDATE schema_version SET current_version = ${SCHEMA_VERSION} WHERE id = 1 AND current_version < ${SCHEMA_VERSION};`
      );
    } catch (e) {
      console.warn('[DB Client] Updating schema_version:', e);
    }

    // 3. Self-healing schema check for design_purity_thresholds (Phase 2 v2.13)
    try {
      sqlite.execSync(`
        CREATE TABLE IF NOT EXISTS design_purity_thresholds (
          design_id TEXT NOT NULL,
          purity_percent REAL NOT NULL,
          low_stock_threshold INTEGER NOT NULL,
          PRIMARY KEY (design_id, purity_percent),
          FOREIGN KEY (design_id) REFERENCES designs(id) ON UPDATE NO ACTION ON DELETE NO ACTION
        );
      `);

      const designCols = sqlite.getAllSync<{ name: string }>('PRAGMA table_info(designs)');
      if (designCols.some((c) => c.name === 'low_stock_threshold')) {
        sqlite.execSync('ALTER TABLE designs DROP COLUMN low_stock_threshold;');
      }
    } catch (e) {
      console.warn('[DB Client] Self-healing design_purity_thresholds check:', e);
    }

    // 3b. Self-healing schema check for Phase 2 v2.66 table, column & index upgrades on existing DBs
    try {
      const looseLotCols = sqlite.getAllSync<{ name: string }>('PRAGMA table_info(loose_stock_lots)');
      if (looseLotCols.length > 0 && !looseLotCols.some((c) => c.name === 'category_id')) {
        sqlite.execSync('ALTER TABLE loose_stock_lots ADD COLUMN category_id TEXT;');
      }
      const looseEventCols = sqlite.getAllSync<{ name: string }>('PRAGMA table_info(loose_stock_events)');
      if (looseEventCols.length > 0 && !looseEventCols.some((c) => c.name === 'credit_note_id')) {
        sqlite.execSync('ALTER TABLE loose_stock_events ADD COLUMN credit_note_id TEXT;');
      }
      const urdCols = sqlite.getAllSync<{ name: string }>('PRAGMA table_info(urd_purchases)');
      if (urdCols.length > 0 && !urdCols.some((c) => c.name === 'cancelled_at')) {
        sqlite.execSync('ALTER TABLE urd_purchases ADD COLUMN cancelled_at TEXT;');
      }
      if (urdCols.length > 0 && !urdCols.some((c) => c.name === 'cancel_reason')) {
        sqlite.execSync('ALTER TABLE urd_purchases ADD COLUMN cancel_reason TEXT;');
      }

      const fineStockCreateSql = `
        CREATE TABLE IF NOT EXISTS fine_stock_movements (
          id TEXT PRIMARY KEY NOT NULL,
          firm_id TEXT NOT NULL,
          metal TEXT NOT NULL CHECK (metal IN ('GOLD', 'SILVER')),
          direction TEXT NOT NULL CHECK (direction IN ('IN', 'OUT')),
          fine_weight_mg INTEGER NOT NULL CHECK (fine_weight_mg > 0),
          movement_type TEXT NOT NULL CHECK (movement_type IN ('REFINERY_RECEIPT', 'SUPPLIER_PAYMENT_REVERSAL', 'KARIGAR_RETURN', 'KARIGAR_ISSUE_REVERSAL', 'OPENING', 'PURCHASE_RECEIPT', 'KARIGAR_PAYMENT_REVERSAL', 'ISSUED_TO_KARIGAR', 'GIVEN_TO_SUPPLIER', 'OPENING_REVERSAL', 'PAID_TO_KARIGAR')),
          movement_date TEXT NOT NULL,
          ref_type TEXT,
          ref_id TEXT,
          notes TEXT,
          created_at TEXT NOT NULL,
          CHECK (
            (direction = 'IN' AND movement_type IN ('REFINERY_RECEIPT', 'SUPPLIER_PAYMENT_REVERSAL', 'KARIGAR_RETURN', 'KARIGAR_ISSUE_REVERSAL', 'OPENING', 'PURCHASE_RECEIPT', 'KARIGAR_PAYMENT_REVERSAL'))
            OR
            (direction = 'OUT' AND movement_type IN ('ISSUED_TO_KARIGAR', 'GIVEN_TO_SUPPLIER', 'OPENING_REVERSAL', 'PAID_TO_KARIGAR'))
          ),
          FOREIGN KEY (firm_id) REFERENCES firms(id) ON UPDATE NO ACTION ON DELETE NO ACTION
        );
      `;

      const existingFineMeta = sqlite.getFirstSync<{ sql: string }>(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'fine_stock_movements'"
      );
      if (
        existingFineMeta?.sql &&
        (!existingFineMeta.sql.includes('PAID_TO_KARIGAR') ||
          !existingFineMeta.sql.includes('KARIGAR_PAYMENT_REVERSAL'))
      ) {
        sqlite.execSync(`
          BEGIN IMMEDIATE;
          ALTER TABLE fine_stock_movements RENAME TO _fine_stock_movements_v262_old;
          ${fineStockCreateSql}
          INSERT INTO fine_stock_movements (id, firm_id, metal, direction, fine_weight_mg, movement_type, movement_date, ref_type, ref_id, notes, created_at)
          SELECT id, firm_id, metal, direction, fine_weight_mg, movement_type, movement_date, ref_type, ref_id, notes, created_at
          FROM _fine_stock_movements_v262_old;
          DROP TABLE _fine_stock_movements_v262_old;
          COMMIT;
        `);
      } else {
        sqlite.execSync(fineStockCreateSql);
      }

      sqlite.execSync(`
        CREATE INDEX IF NOT EXISTS idx_fine_stock_firm_metal_date ON fine_stock_movements(firm_id, metal, movement_date);
        CREATE INDEX IF NOT EXISTS idx_fine_stock_ref ON fine_stock_movements(movement_type, ref_id) WHERE ref_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_item_events_karigar ON item_events(firm_id, karigar_id) WHERE karigar_id IS NOT NULL;
        CREATE INDEX IF NOT EXISTS idx_loose_stock_lots_firm_status ON loose_stock_lots(firm_id, status);
        CREATE INDEX IF NOT EXISTS idx_loose_stock_lots_category ON loose_stock_lots(firm_id, category_id);
      `);
      for (const uqSql of [
        'CREATE UNIQUE INDEX IF NOT EXISTS uq_design_firm_name ON designs (firm_id, lower(name), metal);',
        'CREATE UNIQUE INDEX IF NOT EXISTS uq_items_firm_sku ON items (firm_id, sku);',
        'CREATE UNIQUE INDEX IF NOT EXISTS uq_items_firm_barcode ON items (firm_id, barcode);',
      ]) {
        try {
          sqlite.execSync(uqSql);
        } catch {
          /* ignore if existing data has legacy collisions */
        }
      }
    } catch (e) {
      try {
        sqlite.execSync('ROLLBACK;');
      } catch {
        /* ignore if no transaction active */
      }
      console.warn('[DB Client] Self-healing Phase 2 v2.66 upgrade check:', e);
    }

    // 9. STEP M — Phase 3 v5.80 Migrations (PRAGMA-guarded upgrades, backfill, 40 indexes)
    try {
      const { stepMMigrationService } = require('@/services/phase3/stepMMigrationService');
      stepMMigrationService.runAllStepMMigrations(sqlite);
    } catch (e) {
      console.warn('[DB Client] Step M Migrations check:', e);
    }

    // 10. PHASE 4 STEP M — Migrations
    try {
      const { stepMMigrationPhase4Service } = require('@/services/phase4/stepMMigrationPhase4Service');
      stepMMigrationPhase4Service.runAllStepMMigrations(sqlite);
    } catch (e) {
      console.warn('[DB Client] Phase 4 Step M Migrations check:', e);
    }

    // 11. Migration Zero Seed Fallback
    const seedCheck = sqlite.getFirstSync<{ count: number }>(
      'SELECT count(*) as count FROM schema_version'
    );

    if (seedCheck && seedCheck.count === 0) {
      const isoNow = new Date().toISOString();

      sqlite.execSync(`INSERT OR IGNORE INTO safe_mode_state (id, is_active) VALUES (1, 0);`);
      sqlite.execSync(
        `INSERT OR IGNORE INTO schema_version (id, current_version) VALUES (1, ${SCHEMA_VERSION});`
      );
      sqlite.execSync(`INSERT OR IGNORE INTO audit_delete_gate (id, gate_open) VALUES (1, 0);`);

      sqlite.runSync(
        `INSERT OR IGNORE INTO app_settings
          (id, date_format_token, theme, audit_retention_days, audit_retention_last_run_at,
           currency, currency_symbol, currency_decimal_places,
           warn_unsaved_changes, updated_at)
          VALUES (1, ?, ?, ?, NULL, ?, ?, ?, ?, ?);`,
        ['dd/MM/yyyy', 'system', 30, 'INR', '\u20B9', 2, 1, isoNow]
      );
    }

    // 11b. Phase 2 Chapter 71 HSN Seed Fallback (since hsnMasterRepository is strictly read-only)
    try {
      const { CANONICAL_HSN_CODES } = require('./seed');
      const hsnNow = new Date().toISOString();
      for (const hsn of CANONICAL_HSN_CODES) {
        sqlite.runSync(
          `INSERT OR IGNORE INTO hsn_codes (id, code, description, chapter, is_active, created_at)
           VALUES (?, ?, ?, '71', 1, ?);`,
          [`hsn_${hsn.code}`, hsn.code, hsn.description, hsnNow]
        );
      }
    } catch (e) {
      console.warn('[DB Client] HSN Seed Fallback check:', e);
    }

    isDbInitialized = true;
  })().finally(() => {
    initPromise = null;
  });

  return initPromise;
}

export function useDatabase(shouldStart: boolean = true) {
  const [isLoaded, setIsLoaded] = useState(isDbInitialized);
  const [triggerError, setTriggerError] = useState<Error | null>(null);

  useEffect(() => {
    if (!shouldStart) return;
    if (isDbInitialized) {
      setIsLoaded(true);
      return;
    }

    let isMounted = true;
    runDatabaseMigrations()
      .then(() => {
        if (isMounted) setIsLoaded(true);
      })
      .catch((e) => {
        console.error('[DB Client] Failed to open DB, apply migrations or PRAGMAs:', e);
        if (isMounted) setTriggerError(e as Error);
      });

    return () => {
      isMounted = false;
    };
  }, [shouldStart]);

  return {
    isLoaded,
    error: triggerError,
  };
}

export default db;
