// tests/phase4/phase4_stepT.test.ts
// Phase 4: Metal Intelligence Layer v1.38 — Unified Canonical Step T Gate Test Suite
// Consolidates STEP E, STEP M, Steps 4–12, STEP 21, and all v1.22–v1.38 fixes against real 0000–0006 migrations.

jest.mock('@/db/client', () => {
  const Database = require('better-sqlite3');
  const { drizzle } = require('drizzle-orm/better-sqlite3');
  const schema = require('@/db/schema');

  const sqlite = new Database(':memory:');
  const dbInstance = drizzle(sqlite, { schema });

  let spCounter = 0;
  dbInstance.transaction = (cb: any) => {
    const spName = `sp_${++spCounter}`;
    sqlite.exec(`SAVEPOINT ${spName};`);
    try {
      const res = cb(dbInstance);
      if (res && typeof res.then === 'function') {
        return res
          .then((val: any) => {
            sqlite.exec(`RELEASE SAVEPOINT ${spName};`);
            return val;
          })
          .catch((err: any) => {
            sqlite.exec(`ROLLBACK TO SAVEPOINT ${spName};`);
            sqlite.exec(`RELEASE SAVEPOINT ${spName};`);
            throw err;
          });
      }
      sqlite.exec(`RELEASE SAVEPOINT ${spName};`);
      return res;
    } catch (err) {
      sqlite.exec(`ROLLBACK TO SAVEPOINT ${spName};`);
      sqlite.exec(`RELEASE SAVEPOINT ${spName};`);
      throw err;
    }
  };

  dbInstance.__rawClient = {
    execute: async (query: string) => sqlite.exec(query),
    sqlite,
  };

  return {
    db: dbInstance,
    default: dbInstance,
    expoDb: {
      execSync: (query: string) => sqlite.exec(query),
      runSync: (query: string, params: any[] = []) => sqlite.prepare(query).run(...params),
      getFirstSync: (query: string, params: any[] = []) => sqlite.prepare(query).get(...params),
      getAllSync: (query: string, params: any[] = []) => sqlite.prepare(query).all(...params),
      prepare: (query: string) => sqlite.prepare(query),
    },
    useDatabase: () => ({ isLoaded: true, error: null }),
  };
});

jest.mock('@/services/phase1/leaseService', () => ({
  leaseService: {
    assertNoActiveLease: jest.fn().mockResolvedValue(undefined),
    acquire: jest.fn().mockResolvedValue('test-lease-id'),
    release: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('@/services/phase1/safeModeService', () => ({
  safeModeService: {
    assertNotInSafeMode: jest.fn(),
    activate: jest.fn().mockResolvedValue(undefined),
    clear: jest.fn().mockResolvedValue(undefined),
    isSafeModeActive: jest.fn().mockReturnValue(false),
  },
  bootstrapComplete: { value: true },
}));

jest.mock('@/services/phase2/inventoryVerifyService', () => ({
  phase2VerifyService: {
    runVerify: jest.fn().mockResolvedValue([]),
  },
  inventoryVerifyService: {
    runVerify: jest.fn().mockResolvedValue([]),
  },
}));

import * as fs from 'fs';
import * as path from 'path';
import Database from 'better-sqlite3';
import * as FileSystem from 'expo-file-system/legacy';
import { db } from '@/db/client';
import { ERR, ERR_PHASE4 } from '@/constants/errorCodes';
import { SCHEMA_VERSION, BACKUP_SCHEMA_VERSION } from '@/constants/dbVersion';
import { ERROR_MESSAGES, getUserFriendlyErrorMessage } from '@/constants/errorMessageMap';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { oldMetalLotRepository } from '@/repositories/phase2/oldMetalLotRepository';
import { karigarLedgerRepository } from '@/repositories/phase3/karigarLedgerRepository';
import { karigarFlowRepository } from '@/repositories/phase4/karigarFlowRepository';
import { metalFyBalanceRepository } from '@/repositories/phase4/metalFyBalanceRepository';
import { backupService } from '@/services/phase1/backupService';
import { restoreService } from '@/services/phase1/restoreService';
import '@/services/centralBackupService';
import '@/services/centralRestoreService';
import { centralBackupService } from '@/services/centralBackupService';
import { centralRestoreService } from '@/services/centralRestoreService';
import { centralVerifyService } from '@/services/centralVerifyService';
import { fineStockService } from '@/services/phase2/fineStockService';
import { closeFY, clearFYCloseHooks } from '@/services/phase2/fyInventoryService';
import { stepMMigrationPhase4Service } from '@/services/phase4/stepMMigrationPhase4Service';
import { refineryBatchService } from '@/services/phase4/refineryBatchService';
import { meltBatchService } from '@/services/phase4/meltBatchService';
import { karigarFlowService } from '@/services/phase4/karigarFlowService';
import { metalFlowService } from '@/services/phase4/metalFlowService';
import {
  registerPhase4FYCloseHook,
  resetPhase4FYCloseHookRegistration,
} from '@/services/phase4/bootstrapPhase4';
import { goldIntelligenceVerifyService } from '@/services/phase4/goldIntelligenceVerifyService';
import {
  exportGoldIntelligenceData,
  getGoldIntelligenceRecordCounts,
} from '@/services/phase4/goldIntelligenceBackupService';
import {
  clearGoldIntelligenceData,
  restoreGoldIntelligenceData,
  getPhase4RestoreWarning,
} from '@/services/phase4/goldIntelligenceRestoreService';
import { VALID_LOT_TRANSITIONS } from '@/types/phase2/phase2.types';
import type { Phase4AuditPayload } from '@/types/phase4/phase4.types';

const MIGRATION_FILES = [
  '0000_phase1_core.sql',
  '0001_phase2_inventory.sql',
  '0002_phase3_billing.sql',
  '0006_phase4_gold_intelligence.sql',
];

function applySqlFile(sqlite: any, filename: string): void {
  const fullPath = path.join(process.cwd(), 'drizzle', filename);
  const rawSql = fs.readFileSync(fullPath, 'utf8');
  const chunks = rawSql.split('--> statement-breakpoint');
  for (const chunk of chunks) {
    const trimmed = chunk
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n')
      .trim();
    if (trimmed.length > 0) {
      sqlite.exec(trimmed);
    }
  }
}

function seedFirmAndFy(
  sqlite: any,
  firmId: string,
  firmCode: string,
  fyId: string,
  startDate = '2025-04-01',
  endDate = '2027-03-31'
): void {
  const ts = '2025-04-01T00:00:00.000Z';
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO firms (
        id, name, firm_code, proprietor, address_line1, city, state_code, state_name,
        pincode, phone1, is_archived, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, 'Owner', 'Main Rd', 'Pune', '27', 'Maharashtra', '411001', '9876543210', 0, 1, ?, ?)`
    )
    .run(firmId, `Firm ${firmCode}`, firmCode, ts, ts);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO financial_years (id, firm_id, label, start_date, end_date, status, created_at)
       VALUES (?, ?, 'FY-TEST', ?, ?, 'ACTIVE', ?)`
    )
    .run(fyId, firmId, startDate, endDate, ts);
}

function seedSupplier(
  sqlite: any,
  id: string,
  firmId: string,
  type: 'SUPPLIER' | 'REFINERY' | 'VENDOR'
): void {
  const ts = '2025-04-01T00:00:00.000Z';
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO suppliers (id, firm_id, name, type, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(id, firmId, `Supplier ${id}`, type, ts, ts);
}

function seedKarigar(sqlite: any, id: string, firmId: string, name = 'Ramesh Karigar'): void {
  const ts = '2025-04-01T00:00:00.000Z';
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO karigar (id, firm_id, name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(id, firmId, name, ts, ts);
}

function seedOldLot(
  sqlite: any,
  opts: {
    id: string;
    firmId: string;
    metal?: 'GOLD' | 'SILVER';
    grossWeightMg: number;
    purityPercent: number;
    fineWeightMg: number;
    totalAmountPaise?: number | null;
    metalSource?: string;
    status?: string;
    receivedDate?: string;
  }
): void {
  const ts = '2025-05-01T00:00:00.000Z';
  sqlite
    .prepare(
      `INSERT INTO old_metal_lots (
        id, firm_id, received_from, received_date, gross_weight_mg, metal, purity_percent,
        fine_weight_mg, purity_rounding_delta_mg, total_amount_paise, metal_source, status,
        created_at, updated_at
      ) VALUES (?, ?, 'Customer', ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`
    )
    .run(
      opts.id,
      opts.firmId,
      opts.receivedDate ?? '2025-05-01',
      opts.grossWeightMg,
      opts.metal ?? 'GOLD',
      opts.purityPercent,
      opts.fineWeightMg,
      opts.totalAmountPaise === undefined ? null : opts.totalAmountPaise,
      opts.metalSource ?? 'CUSTOMER',
      opts.status ?? 'RECEIVED',
      ts,
      ts
    );
}

function seedCatalogForItemCreation(sqlite: any, firmId: string): {
  categoryId: string;
  goldDesignId: string;
  silverDesignId: string;
} {
  const ts = '2025-04-01T00:00:00.000Z';
  const categoryId = `cat-${firmId}`;
  const goldDesignId = `des-g-${firmId}`;
  const silverDesignId = `des-s-${firmId}`;

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO hsn_codes (id, code, description, chapter, is_active, created_at)
       VALUES ('hsn-7113', '7113', 'Gold Jewellery', '71', 1, ?)`
    )
    .run(ts);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO categories (id, firm_id, name, code, is_active, created_at, updated_at)
       VALUES (?, ?, 'Rings', 'RN', 1, ?, ?)`
    )
    .run(categoryId, firmId, ts, ts);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO designs (id, firm_id, name, code, default_hsn, metal, stock_type, is_active, created_at, updated_at)
       VALUES (?, ?, 'Gold Ring', 'GR', '7113', 'GOLD', 'SERIALIZED', 1, ?, ?)`
    )
    .run(goldDesignId, firmId, ts, ts);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO designs (id, firm_id, name, code, default_hsn, metal, stock_type, is_active, created_at, updated_at)
       VALUES (?, ?, 'Silver Ring', 'SR', '7113', 'SILVER', 'SERIALIZED', 1, ?, ?)`
    )
    .run(silverDesignId, firmId, ts, ts);

  return { categoryId, goldDesignId, silverDesignId };
}

function seedOpeningFineStock(
  sqlite: any,
  id: string,
  firmId: string,
  metal: 'GOLD' | 'SILVER',
  fineWeightMg: number,
  movementDate = '2025-05-01'
): void {
  sqlite
    .prepare(
      `INSERT INTO fine_stock_movements (
        id, firm_id, metal, direction, fine_weight_mg, movement_type, movement_date, created_at
      ) VALUES (?, ?, ?, 'IN', ?, 'OPENING', ?, ?)`
    )
    .run(id, firmId, metal, fineWeightMg, movementDate, `${movementDate}T00:00:00.000Z`);
}

describe('PHASE 4 v1.38 — METAL INTELLIGENCE LAYER (STEP T MASTER GATE)', () => {
  let sqlite: any;

  beforeAll(() => {
    sqlite = (db as any).__rawClient.sqlite;
    for (const file of MIGRATION_FILES) {
      applySqlFile(sqlite, file);
    }
    sqlite.exec(`INSERT OR IGNORE INTO audit_delete_gate (id, gate_open) VALUES (1, 0);`);
    sqlite.exec(`INSERT OR IGNORE INTO safe_mode_state (id, is_active) VALUES (1, 0);`);
    sqlite.exec(
      `INSERT OR IGNORE INTO app_settings (id, updated_at) VALUES (1, '2025-04-01T00:00:00.000Z');`
    );
  });

  // ===========================================================================
  // SUITE 1: STEP E — ERROR CODE REGISTRY & FRACTIONAL WEIGHT GATE (v1.38)
  // ===========================================================================
  describe('Suite 1 — STEP E Error Registry & FIX-P4-TEST-MG-1 (v1.38)', () => {
    const firmId = 'firm-p4-ver';
    const fyId = 'fy-p4-ver';

    beforeAll(() => {
      seedFirmAndFy(sqlite, firmId, 'P4E', fyId);
      seedSupplier(sqlite, 'sup-err-ref', firmId, 'REFINERY');
      seedKarigar(sqlite, 'kar-err-1', firmId);
      seedOpeningFineStock(sqlite, 'fs-err-1', firmId, 'GOLD', 50000);
    });

    test('All 28 canonical ERR_PHASE4 keys exist, map to friendly UI messages, and exclude retired/cross-phase keys', () => {
      const canonical28 = [
        'INVALID_LOT_SOURCE',
        'KARIGAR_ISSUE_WEIGHT_INVALID',
        'KARIGAR_RETURN_WEIGHT_INVALID',
        'KARIGAR_REVERSAL_HAS_RETURNS',
        'KARIGAR_REVERSAL_HAS_SETTLEMENT',
        'KARIGAR_WASTAGE_INVALID',
        'KARIGAR_CHARGE_INVALID',
        'BATCH_NOT_CANCELLABLE',
        'KARIGAR_REVERSAL_NOT_ISSUED',
        'REFINERY_OUTPUT_WEIGHT_INVALID',
        'REFINERY_OUTPUT_PURITY_INVALID',
        'REFINERY_BATCH_NOT_SENT',
        'REFINERY_BATCH_NOT_RECEIVED',
        'REFINERY_BATCH_NO_LOTS',
        'REFINERY_BATCH_NOT_ALL_SETTLED',
        'REFINERY_LOT_ALREADY_SETTLED',
        'MELT_BATCH_NOT_CREATED',
        'MELT_OUTPUT_WEIGHT_INVALID',
        'REFINERY_MIXED_METAL',
        'MELT_MIXED_METAL',
        'KARIGAR_LABOUR_AMOUNT_INVALID',
        'REFINERY_RECEIVE_INPUT_INVALID',
        'REFINERY_RATE_REQUIRED',
        'REFINERY_METAL_EXCEEDS_TESTED_FINE',
        'REFINERY_SETTLEMENT_SUM_MISMATCH',
        'KARIGAR_RETURN_EMPTY',
        'KARIGAR_RETURN_ITEM_INVALID',
        'REFINERY_SETTLEMENT_VARIANCE',
      ] as const;

      expect(canonical28).toHaveLength(28);
      for (const key of canonical28) {
        const code = (ERR_PHASE4 as Record<string, string>)[key];
        expect(code).toBe(key);
        expect(ERROR_MESSAGES[code]).toBeDefined();
        expect(getUserFriendlyErrorMessage(code)).toBe(ERROR_MESSAGES[code]);
        expect(getUserFriendlyErrorMessage(code)).not.toBe(code);
      }

      // Retired v1.31 keys MUST NOT exist in ERR_PHASE4
      expect((ERR_PHASE4 as Record<string, unknown>).KARIGAR_ISSUE_EXCEEDS_LOT).toBeUndefined();
      expect((ERR_PHASE4 as Record<string, unknown>).KARIGAR_LOT_LOOP_LIMIT_EXCEEDED).toBeUndefined();
      expect((ERR_PHASE4 as Record<string, unknown>).REFINERY_OUTPUT_EXCEEDS_INPUT).toBeUndefined();

      // Cross-phase keys MUST NOT be duplicated in ERR_PHASE4
      expect((ERR_PHASE4 as Record<string, unknown>).INVALID_TEXT_CONTENT).toBeUndefined();
      expect((ERR_PHASE4 as Record<string, unknown>).FINE_STOCK_INSUFFICIENT).toBeUndefined();
      expect((ERR_PHASE4 as Record<string, unknown>).FINE_STOCK_WEIGHT_INVALID).toBeUndefined();
      expect((ERR_PHASE4 as Record<string, unknown>).FINE_STOCK_MOVEMENT_INVALID).toBeUndefined();
    });

    test('FIX-P4-TEST-MG-1 (v1.38): Fractional mg rejected at entry and writes nothing across melt, refinery, and karigar return', async () => {
      const todayIso = new Date().toISOString().slice(0, 10);

      // 1. Melt batch fractional outputNetWeightMg
      seedOldLot(sqlite, {
        id: 'lot-mg-melt',
        firmId,
        grossWeightMg: 10000,
        purityPercent: 90,
        fineWeightMg: 9000,
        receivedDate: todayIso,
      });
      const melt = await meltBatchService.createMeltBatch(['lot-mg-melt'], todayIso, firmId);
      await expect(
        meltBatchService.closeMeltBatch(melt.id, 9950.5, todayIso, firmId)
      ).rejects.toThrow(ERR.MELT_OUTPUT_WEIGHT_INVALID);
      expect((await meltBatchService.getBatchById(melt.id, firmId))?.status).toBe('CREATED');

      // 2. Refinery batch fractional outputNetWeightMg & metal.netWeightMg
      seedOldLot(sqlite, {
        id: 'lot-mg-ref',
        firmId,
        grossWeightMg: 10000,
        purityPercent: 90,
        fineWeightMg: 9000,
        receivedDate: todayIso,
      });
      const refBatch = await refineryBatchService.createRefineryBatch(
        { supplierId: 'sup-err-ref', metal: 'GOLD', lotIds: ['lot-mg-ref'] },
        firmId
      );
      await refineryBatchService.sendRefineryBatch(refBatch.id, todayIso, firmId);

      await expect(
        refineryBatchService.receiveRefineryOutput(
          refBatch.id,
          {
            receivedDate: todayIso,
            outputNetWeightMg: 9950.25,
            testedPurityPct: 91.6,
            settlementMode: 'METAL',
          },
          firmId
        )
      ).rejects.toThrow(ERR.REFINERY_OUTPUT_WEIGHT_INVALID);

      await expect(
        refineryBatchService.receiveRefineryOutput(
          refBatch.id,
          {
            receivedDate: todayIso,
            outputNetWeightMg: 9950,
            testedPurityPct: 91.6,
            settlementMode: 'BOTH',
            metal: { netWeightMg: 5000.7, purityPct: 99.9 },
            ratePerGramPaise: 1000000,
            paymentMode: 'CASH',
          },
          firmId
        )
      ).rejects.toThrow(ERR.REFINERY_OUTPUT_WEIGHT_INVALID);
      expect((await refineryBatchService.getBatchById(refBatch.id, firmId))?.status).toBe('SENT');

      // 3. Karigar return fractional looseFineMg
      const issue = await karigarFlowService.issueMetalToKarigar(
        { karigarId: 'kar-err-1', metal: 'GOLD', fineWeightMg: 5000, issueDate: todayIso },
        firmId
      );
      await expect(
        karigarFlowService.recordKarigarReturn(
          issue.id,
          { returnDate: todayIso, looseFineMg: 2500.4 },
          firmId
        )
      ).rejects.toThrow(ERR.KARIGAR_RETURN_WEIGHT_INVALID);
      expect(await karigarFlowService.getReturnsByIssueId(issue.id)).toHaveLength(0);
    });
  });

  // ===========================================================================
  // SUITE 2: STEP M — MIGRATION, 8 TABLES, 19 INDEXES, IDEMPOTENCY & AUDIT UNION
  // ===========================================================================
  describe('Suite 2 — STEP M Migration & Deployment Order (v1.38)', () => {
    test('0006 SQL does not redefine Phase 3 karigar_ledger indexes, has no retired P4-M5 ALTER, and sets schema_version = 11', () => {
      const p4Sql = fs.readFileSync(
        path.join(process.cwd(), 'drizzle', '0006_phase4_gold_intelligence.sql'),
        'utf8'
      );
      expect(p4Sql).not.toMatch(/CREATE\s+INDEX[^\n]+idx_karigar_ledger_firm_karigar/i);
      expect(p4Sql).not.toMatch(/CREATE\s+INDEX[^\n]+idx_karigar_ledger_firm_type/i);
      expect(p4Sql).not.toMatch(/ALTER\s+TABLE\s+`?karigar`?/i);
      expect(p4Sql).toContain('`metal_fy_balances`');
      expect(p4Sql).toContain('uq_karigar_returns_item');
      expect(p4Sql).toContain('uq_metal_fy_balances_firm_fy_metal');
      expect(p4Sql).toMatch(/UPDATE\s+`?schema_version`?\s+SET\s+`?current_version`?\s*=\s*11/i);
    });

    test('stepMMigrationPhase4Service creates all 8 tables, 19 indexes, sets schema_version=11, leaves karigar untouched, and is idempotent', () => {
      const freshDb = new Database(':memory:');
      try {
        applySqlFile(freshDb, '0000_phase1_core.sql');
        applySqlFile(freshDb, '0001_phase2_inventory.sql');
        applySqlFile(freshDb, '0002_phase3_billing.sql');

        const s1 = stepMMigrationPhase4Service.runAllStepMMigrations(freshDb);
        expect(s1.deployComplete).toBe(true);
        expect(s1.migrationLogEntries).toContain('STEP_P4_M6_TABLES_AND_INDEXES');
        expect(s1.migrationLogEntries).toContain('STEP_P4_MIGRATION_ORDER');

        // Idempotent second run
        const s2 = stepMMigrationPhase4Service.runAllStepMMigrations(freshDb);
        expect(s2.deployComplete).toBe(true);

        // Verify all 8 Phase 4 tables exist (+ Phase 2 fine_stock_movements)
        const tables = (
          freshDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>
        ).map((t) => t.name);
        for (const t of [
          'refinery_batches',
          'refinery_batch_lots',
          'refinery_output_lots',
          'melt_batches',
          'melt_batch_inputs',
          'karigar_issues',
          'karigar_returns',
          'metal_fy_balances',
          'fine_stock_movements',
        ]) {
          expect(tables).toContain(t);
        }

        // Verify all 19 Phase 4 indexes exist
        const indexes = (
          freshDb.prepare("SELECT name FROM sqlite_master WHERE type='index'").all() as Array<{ name: string }>
        ).map((i) => i.name);
        for (const idx of [
          'uq_karigar_returns_item',
          'uq_metal_fy_balances_firm_fy_metal',
          'idx_refinery_batches_firm',
          'idx_refinery_batch_lots_batch',
          'idx_refinery_batch_lots_lot',
          'idx_refinery_output_lots_batch',
          'idx_melt_batches_firm',
          'idx_melt_batch_inputs_batch',
          'idx_melt_batch_inputs_lot',
          'idx_karigar_issues_firm',
          'idx_karigar_issues_karigar',
          'idx_karigar_returns_issue',
          'idx_refinery_batches_firm_status',
          'idx_refinery_batch_lots_settled',
          'idx_melt_batches_firm_status',
          'idx_karigar_issues_status_date',
          'idx_karigar_returns_issue_created',
          'idx_refinery_output_lots_batch_received',
          'idx_karigar_issues_source_lot',
        ]) {
          expect(indexes).toContain(idx);
        }

        // Verify schema_version bumped to 11
        const sv = freshDb.prepare('SELECT current_version FROM schema_version WHERE id = 1').get() as {
          current_version: number;
        };
        expect(sv.current_version).toBe(11);

        // Verify P4-M5 retired: no wastage columns added by Phase 4 on karigar
        const karigarCols = (freshDb.prepare('PRAGMA table_info(karigar)').all() as Array<{ name: string }>).map(
          (c) => c.name
        );
        expect(karigarCols).not.toContain('wastage_type');
        expect(karigarCols).not.toContain('wastage_fixed_mg');
      } finally {
        freshDb.close();
      }
    });

    test('P4-M3 VALID_LOT_TRANSITIONS & FIX-P4-AUDITPAYLOAD-1 union match v1.38', () => {
      expect(VALID_LOT_TRANSITIONS.RECEIVED).toEqual([
        'PENDING',
        'SENT_TO_MELT',
        'ISSUED_TO_KARIGAR',
        'VOIDED',
        'GIVEN_TO_SUPPLIER',
      ]);
      expect(VALID_LOT_TRANSITIONS.PENDING).toEqual(['SENT_TO_REFINERY', 'RECEIVED', 'VOIDED']);
      expect(VALID_LOT_TRANSITIONS.SENT_TO_REFINERY).toEqual(['SETTLED', 'RECEIVED']);
      expect(VALID_LOT_TRANSITIONS.SENT_TO_MELT).toEqual(['RECEIVED']);
      expect(VALID_LOT_TRANSITIONS.SETTLED).toEqual([]);
      expect(VALID_LOT_TRANSITIONS.VOIDED).toEqual([]);

      const samplePayloads: Phase4AuditPayload[] = [
        {
          eventType: 'REFINERY_BATCH_CANCELLED',
          payload: { batchId: 'rb-1', reason: 'mistake', lotIds: ['l1'] },
        },
        {
          eventType: 'MELT_BATCH_CANCELLED',
          payload: { batchId: 'mb-1', reason: 'mistake', lotIds: ['l1'] },
        },
        {
          eventType: 'KARIGAR_METAL_ISSUED',
          payload: { karigarId: 'k1', metal: 'GOLD', fineWeightMg: 5000, fineStockMovementId: 'm1' },
        },
        {
          eventType: 'KARIGAR_LABOUR_METAL_RECORDED',
          payload: { issueId: 'i1', karigarId: 'k1', metal: 'GOLD', wastageMg: 200, purityPct: 0 },
        },
        {
          eventType: 'KARIGAR_LABOUR_PAYABLE_RECORDED',
          payload: { issueId: 'i1', karigarId: 'k1', labourAmountPaise: 50000 },
        },
      ];
      expect(samplePayloads).toHaveLength(5);
    });
  });

  // ===========================================================================
  // SUITE 3: STEP 5 & 6 — MELT & REFINERY LIFECYCLE, CASH/METAL/BOTH, PROFIT
  // ===========================================================================
  describe('Suite 3 — Steps 5, 6 & 10 Melt & Refinery Batches (v1.38)', () => {
    const firmId = 'firm-p4-refmelt';
    const fyId = 'fy-p4-refmelt';

    beforeAll(() => {
      seedFirmAndFy(sqlite, firmId, 'P4R', fyId);
      seedSupplier(sqlite, 'sup-rm-ref', firmId, 'REFINERY');
      seedSupplier(sqlite, 'sup-rm-nonref', firmId, 'SUPPLIER');
      sqlite
        .prepare(
          `INSERT OR IGNORE INTO bank_accounts (
            id, firm_id, bank_name, account_holder, account_number, ifsc, is_default, is_archived, created_at
          ) VALUES ('bank-rm-1', ?, 'SBI', 'Owner', '1234567890', 'SBIN0001234', 1, 0, '2025-04-01')`
        )
        .run(firmId);
    });

    test('Worked Example (FIX-P4-NETWT-1 / MELTNOASSAY-1 / REFSETTLE-1 CASH / PROFIT-1): URD -> Melt -> Refinery CASH -> Chain & Profit', async () => {
      // URD 10,000 mg @ 90% = 9,000 mg fine, cost 9,000,000 paise
      seedOldLot(sqlite, {
        id: 'lot-we-1',
        firmId,
        metal: 'GOLD',
        grossWeightMg: 10000,
        purityPercent: 90,
        fineWeightMg: 9000,
        totalAmountPaise: 9000000,
        receivedDate: '2025-06-01',
      });

      // Step 1: Melt to 9,950 mg (no purity arg!) -> weighted purity 90%, fine 8,955, loss net 50 / fine 45, pooled cost 9,000,000
      const melt = await meltBatchService.createMeltBatch(['lot-we-1'], '2025-06-02', firmId);
      await meltBatchService.closeMeltBatch(melt.id, 9950, '2025-06-02', firmId);

      const closedMelt = await meltBatchService.getBatchById(melt.id, firmId);
      expect(closedMelt?.status).toBe('CLOSED');
      expect(closedMelt?.outputPurityPct).toBe(90);
      expect(closedMelt?.outputFineWeightMg).toBe(8955);
      expect(closedMelt?.meltLossNetMg).toBe(50);
      expect(closedMelt?.meltLossFineMg).toBe(45);
      expect(closedMelt?.outputLotId).toBeTruthy();

      const meltLot = oldMetalLotRepository.getById(db as any, closedMelt!.outputLotId!, firmId);
      expect(meltLot?.metalSource).toBe('MELT_OUTPUT');
      expect(meltLot?.totalAmountPaise).toBe(9000000);

      // Step 2: Refine that MELT_OUTPUT lot (FIX-P4-MELTREFINE-1 allows MELT_OUTPUT) in CASH mode
      const refBatch = await refineryBatchService.createRefineryBatch(
        { supplierId: 'sup-rm-ref', metal: 'GOLD', lotIds: [closedMelt!.outputLotId!] },
        firmId
      );
      await refineryBatchService.sendRefineryBatch(refBatch.id, '2025-06-03', firmId);

      await refineryBatchService.receiveRefineryOutput(
        refBatch.id,
        {
          receivedDate: '2025-06-04',
          outputNetWeightMg: 9950,
          testedPurityPct: 91.6,
          settlementMode: 'CASH',
          ratePerGramPaise: 1000000,
          paymentMode: 'CASH',
        },
        firmId
      );

      const received = await refineryBatchService.getBatchById(refBatch.id, firmId);
      expect(received?.totalOutputFineMg).toBe(9114);
      expect(received?.cashFineMg).toBe(9114);
      expect(received?.metalFineMg).toBe(0);
      expect(received?.cashValuePaise).toBe(9114000);
      expect(received?.cashPaymentId).toBeTruthy();
      expect(received?.fineStockMovementId).toBeNull();

      // Verify MONEY_IN payment created with NO supplier ledger row (D27)
      const payRow = sqlite
        .prepare('SELECT type, party_type, amount_paise FROM payments WHERE id = ?')
        .get(received!.cashPaymentId);
      expect(payRow.type).toBe('MONEY_IN');
      expect(payRow.party_type).toBe('SUPPLIER');
      expect(payRow.amount_paise).toBe(9114000);

      const suppLedgerRows = sqlite
        .prepare('SELECT * FROM ledger_entries WHERE firm_id = ? AND linked_entity_id = ?')
        .all(firmId, received!.cashPaymentId);
      expect(suppLedgerRows).toHaveLength(0);

      // Settle & Close
      const settleRes = await refineryBatchService.settleRefineryBatchLot(
        refBatch.id,
        closedMelt!.outputLotId!,
        undefined,
        firmId
      );
      expect(settleRes.varianceWarning).toBe(false);
      await refineryBatchService.closeRefineryBatch(refBatch.id, firmId);

      const result = await metalFlowService.getRefineryBatchResult(refBatch.id, firmId);
      expect(result.gainLossMg).toBe(159);
      expect(result.profitPaise).toBe(114000);
      expect(result.costNotRecorded).toBe(false);

      const chains = await metalFlowService.getUrdToFineChain(firmId, fyId, 'GOLD');
      const weChain = chains.find((c) => c.urdLotId === 'lot-we-1');
      expect(weChain?.meltLossNetMg).toBe(50);
      expect(weChain?.meltLossFineMg).toBe(45);
      expect(weChain?.purityGainMg).toBe(159);
      expect(weChain?.endToEndGainMg).toBe(114);
      expect(weChain?.allocatedProfitPaise).toBe(114000);
    });

    test('No yield guard (D22), BOTH settlement (FIX-P4-REFBOTH-1), 100%-rule METAL, exact sum guard, & cancel flows', async () => {
      // 1. Melt gain accepted (negative meltLossNetMg)
      seedOldLot(sqlite, {
        id: 'lot-gain-melt',
        firmId,
        metal: 'GOLD',
        grossWeightMg: 10000,
        purityPercent: 90,
        fineWeightMg: 9000,
        totalAmountPaise: null,
      });
      const gainMelt = await meltBatchService.createMeltBatch(['lot-gain-melt'], '2025-06-05', firmId);
      await meltBatchService.closeMeltBatch(gainMelt.id, 10050, '2025-06-05', firmId);
      expect((await meltBatchService.getBatchById(gainMelt.id, firmId))?.meltLossNetMg).toBe(-50);

      // 2. Cancel CREATED melt & refinery batches (FIX-P4-BATCHCANCEL-1)
      seedOldLot(sqlite, {
        id: 'lot-cancel-m',
        firmId,
        metal: 'GOLD',
        grossWeightMg: 5000,
        purityPercent: 90,
        fineWeightMg: 4500,
      });
      const cm = await meltBatchService.createMeltBatch(['lot-cancel-m'], '2025-06-06', firmId);
      await meltBatchService.cancelMeltBatch(cm.id, 'Wrong lot', firmId);
      expect((await meltBatchService.getBatchById(cm.id, firmId))?.status).toBe('CANCELLED');
      expect(oldMetalLotRepository.getById(db as any, 'lot-cancel-m', firmId)?.status).toBe('RECEIVED');
      await expect(meltBatchService.cancelMeltBatch(gainMelt.id, 'Already closed', firmId)).rejects.toThrow(
        ERR.BATCH_NOT_CANCELLABLE
      );

      // 3. Refinery eligibility guards: non-refinery, REFINERY_OUTPUT, mixed metal
      await expect(
        refineryBatchService.createRefineryBatch(
          { supplierId: 'sup-rm-nonref', metal: 'GOLD', lotIds: ['lot-cancel-m'] },
          firmId
        )
      ).rejects.toThrow(ERR.SUPPLIER_NOT_REFINERY);

      seedOldLot(sqlite, {
        id: 'lot-silver-1',
        firmId,
        metal: 'SILVER',
        grossWeightMg: 10000,
        purityPercent: 99.9,
        fineWeightMg: 10000,
      });
      await expect(
        refineryBatchService.createRefineryBatch(
          { supplierId: 'sup-rm-ref', metal: 'GOLD', lotIds: ['lot-cancel-m', 'lot-silver-1'] },
          firmId
        )
      ).rejects.toThrow(ERR.REFINERY_MIXED_METAL);

      seedOldLot(sqlite, {
        id: 'lot-ref-out-legacy',
        firmId,
        metal: 'GOLD',
        grossWeightMg: 5000,
        purityPercent: 99.9,
        fineWeightMg: 5000,
        metalSource: 'REFINERY_OUTPUT',
      });
      await expect(
        refineryBatchService.createRefineryBatch(
          { supplierId: 'sup-rm-ref', metal: 'GOLD', lotIds: ['lot-ref-out-legacy'] },
          firmId
        )
      ).rejects.toThrow(ERR.INVALID_LOT_SOURCE);

      // 4. Refinery BOTH mode + error guards + exact sum mismatch + >20% variance warning
      seedOldLot(sqlite, {
        id: 'lot-both-1',
        firmId,
        metal: 'GOLD',
        grossWeightMg: 5000,
        purityPercent: 90,
        fineWeightMg: 4500,
        totalAmountPaise: 4500000,
      });
      seedOldLot(sqlite, {
        id: 'lot-both-2',
        firmId,
        metal: 'GOLD',
        grossWeightMg: 4950,
        purityPercent: 90,
        fineWeightMg: 4455,
        totalAmountPaise: 4500000,
      });
      const bothBatch = await refineryBatchService.createRefineryBatch(
        { supplierId: 'sup-rm-ref', metal: 'GOLD', lotIds: ['lot-both-1', 'lot-both-2'] },
        firmId
      );
      await refineryBatchService.sendRefineryBatch(bothBatch.id, '2025-06-07', firmId);

      // Cannot cancel SENT batch
      await expect(
        refineryBatchService.cancelRefineryBatch(bothBatch.id, 'Too late', firmId)
      ).rejects.toThrow(ERR.BATCH_NOT_CANCELLABLE);

      // Metal exceeding F throws REFINERY_METAL_EXCEEDS_TESTED_FINE
      await expect(
        refineryBatchService.receiveRefineryOutput(
          bothBatch.id,
          {
            receivedDate: '2025-06-08',
            outputNetWeightMg: 9950,
            testedPurityPct: 91.6,
            settlementMode: 'BOTH',
            metal: { netWeightMg: 9500, purityPct: 99.9 },
            ratePerGramPaise: 1000000,
            paymentMode: 'CASH',
          },
          firmId
        )
      ).rejects.toThrow(ERR.REFINERY_METAL_EXCEEDS_TESTED_FINE);

      // Missing rate throws REFINERY_RATE_REQUIRED
      await expect(
        refineryBatchService.receiveRefineryOutput(
          bothBatch.id,
          {
            receivedDate: '2025-06-08',
            outputNetWeightMg: 9950,
            testedPurityPct: 91.6,
            settlementMode: 'BOTH',
            metal: { netWeightMg: 5000, purityPct: 99.9 },
            paymentMode: 'CASH',
          },
          firmId
        )
      ).rejects.toThrow(ERR.REFINERY_RATE_REQUIRED);

      // Valid BOTH: F=9114, metal=5000 @ 99.9% (100% rule -> 5000), cash=4114 -> 4,114,000 paise
      await refineryBatchService.receiveRefineryOutput(
        bothBatch.id,
        {
          receivedDate: '2025-06-08',
          outputNetWeightMg: 9950,
          testedPurityPct: 91.6,
          settlementMode: 'BOTH',
          metal: { netWeightMg: 5000, purityPct: 99.9 },
          ratePerGramPaise: 1000000,
          paymentMode: 'BANK',
          bankAccountId: 'bank-rm-1',
        },
        firmId
      );

      const bRecv = await refineryBatchService.getBatchById(bothBatch.id, firmId);
      expect(bRecv?.metalFineMg).toBe(5000);
      expect(bRecv?.cashFineMg).toBe(4114);
      expect(bRecv?.cashValuePaise).toBe(4114000);
      expect(await metalFlowService.getFineStockBalance(firmId, 'GOLD')).toBe(5000);

      // Verify largest-remainder auto-allocation sums to 9,114 exactly
      const autoLots = await refineryBatchService.getBatchLots(bothBatch.id);
      expect(autoLots.reduce((s, l) => s + (l.outputFineMg ?? 0), 0)).toBe(9114);

      // Settle lot 1 with >20% deviation (triggers warning) and mismatched sum -> close throws REFINERY_SETTLEMENT_SUM_MISMATCH
      const varRes = await refineryBatchService.settleRefineryBatchLot(
        bothBatch.id,
        'lot-both-1',
        7000,
        firmId
      );
      expect(varRes.varianceWarning).toBe(true);
      await refineryBatchService.settleRefineryBatchLot(bothBatch.id, 'lot-both-2', 2000, firmId);
      await expect(refineryBatchService.closeRefineryBatch(bothBatch.id, firmId)).rejects.toThrow(
        ERR.REFINERY_SETTLEMENT_SUM_MISMATCH
      );
    });
  });

  // ===========================================================================
  // SUITE 4: STEP 7 & 9 — KARIGAR FLOW (FINE STOCK, ITEM RETURNS, WASTAGE, REVERSAL)
  // ===========================================================================
  describe('Suite 4 — Steps 7 & 9 Karigar Flow (v1.38)', () => {
    const firmId = 'firm-p4-ver';
    const fyId = 'fy-p4-ver';
    let catalog: { categoryId: string; goldDesignId: string; silverDesignId: string };

    beforeAll(() => {
      seedFirmAndFy(sqlite, firmId, 'P4K', fyId);
      seedKarigar(sqlite, 'kar-flow-1', firmId, 'Mohan');
      catalog = seedCatalogForItemCreation(sqlite, firmId);
      seedOpeningFineStock(sqlite, 'fs-kar-g', firmId, 'GOLD', 200000);
      seedOpeningFineStock(sqlite, 'fs-kar-s', firmId, 'SILVER', 50000);
    });

    test('v1.35 worked example: issue 8,000mg from fine stock -> return 10,200mg@91.6% item with 4% wastage + charges -> credit -1,751', async () => {
      const todayIso = new Date().toISOString().slice(0, 10);
      const issue = await karigarFlowService.issueMetalToKarigar(
        { karigarId: 'kar-flow-1', metal: 'GOLD', fineWeightMg: 8000, issueDate: todayIso },
        firmId
      );
      expect(issue.sourceLotId).toBeNull();
      expect(issue.issuedPurityPct).toBe(100);
      expect(issue.issuedFineWeightMg).toBe(8000);

      // Overdraw refused (D23)
      await expect(
        karigarFlowService.issueMetalToKarigar(
          { karigarId: 'kar-flow-1', metal: 'GOLD', fineWeightMg: 999999, issueDate: todayIso },
          firmId
        )
      ).rejects.toThrow(ERR.FINE_STOCK_INSUFFICIENT);

      // Return 10,200 mg net @ 91.6% (fine 9,343), wastage 4% (= 408 mg), charges = 25,000 paise
      const ret = await karigarFlowService.recordKarigarReturn(
        issue.id,
        {
          returnDate: todayIso,
          newItems: [
            {
              categoryId: catalog.categoryId,
              designId: catalog.goldDesignId,
              hsnCode: '7113',
              metal: 'GOLD',
              grossWeightMg: 10200,
              stoneWeightMg: 0,
              beadsWeightMg: 0,
              purityPercent: 91.6,
              purityKarat: 22,
              wastagePct: 4,
              makingChargesPaise: 15000,
              castingChargesPaise: 5000,
              stoneChargesPaise: 5000,
            } as any,
          ],
        },
        firmId
      );

      expect(ret.returnedFineMg).toBe(9343);
      expect(ret.wastageMg).toBe(408);
      expect(ret.chargesPaise).toBe(25000);
      expect(ret.outstandingFineMg).toBe(-1751);

      const closedIssue = await karigarFlowService.getIssueById(issue.id, firmId);
      expect(closedIssue?.status).toBe('CLOSED');

      // Verify item created with JOB_WORK_RETURN & AVAILABLE, and duplicate booking rejected
      const retRows = await karigarFlowService.getReturnsByIssueId(issue.id);
      expect(retRows).toHaveLength(1);
      expect(retRows[0].itemId).toBeTruthy();

      const itemRow = sqlite
        .prepare('SELECT status, metal_source, fine_weight_mg FROM items WHERE id = ?')
        .get(retRows[0].itemId);
      expect(itemRow.status).toBe('AVAILABLE');
      expect(itemRow.metal_source).toBe('JOB_WORK_RETURN');
      expect(itemRow.fine_weight_mg).toBe(9343);

      // Verify ONE LABOUR_PAYABLE row for 25,000 paise & recordKarigarLabourPayable() works
      const lpRows = sqlite
        .prepare(
          `SELECT amount_paise FROM karigar_ledger WHERE firm_id = ? AND linked_entity_id = ? AND type = 'LABOUR_PAYABLE'`
        )
        .all(firmId, issue.id);
      expect(lpRows).toHaveLength(1);
      expect(lpRows[0].amount_paise).toBe(25000);

      await karigarFlowService.recordKarigarLabourPayable(issue.id, 10000, firmId);
      await expect(karigarFlowService.recordKarigarLabourPayable(issue.id, 0, firmId)).rejects.toThrow(
        ERR.KARIGAR_LABOUR_AMOUNT_INVALID
      );
    });

    test('reverseKarigarIssue restores fine stock, writes ZERO item_events, blocks on settlement/returns/bad text', async () => {
      const todayIso = new Date().toISOString().slice(0, 10);
      const stockBefore = await metalFlowService.getFineStockBalance(firmId, 'SILVER');
      const iss = await karigarFlowService.issueMetalToKarigar(
        { karigarId: 'kar-flow-1', metal: 'SILVER', fineWeightMg: 10000, issueDate: todayIso },
        firmId
      );
      expect(await metalFlowService.getFineStockBalance(firmId, 'SILVER')).toBe(stockBefore - 10000);

      // Bad text rejected (FIX-P4-SANITIZE-1)
      await expect(
        karigarFlowService.reverseKarigarIssue(iss.id, '<script></script>', firmId)
      ).rejects.toThrow(ERR.INVALID_TEXT_CONTENT);

      // Valid reversal
      await karigarFlowService.reverseKarigarIssue(iss.id, 'Operator selected wrong artisan', firmId);
      expect((await karigarFlowService.getIssueById(iss.id, firmId))?.status).toBe('REVERSED');
      expect(await metalFlowService.getFineStockBalance(firmId, 'SILVER')).toBe(stockBefore);
      expect(
        (await karigarFlowService.getKarigarMetalBalance('kar-flow-1', firmId, 'SILVER')).outstandingFineMg
      ).toBe(0);

      // Zero item_events written (FIX-P4-REVERSEEVENT-1)
      const ieCount = sqlite
        .prepare(`SELECT COUNT(*) as c FROM item_events WHERE firm_id = ? AND event_type = 'KARIGAR_ISSUE_REVERSED'`)
        .get(firmId).c;
      expect(ieCount).toBe(0);

      // Settlement blocks reversal (FIX-P4-REVSETTLE-1 v1.35)
      const iss2 = await karigarFlowService.issueMetalToKarigar(
        { karigarId: 'kar-flow-1', metal: 'SILVER', fineWeightMg: 5000, issueDate: todayIso },
        firmId
      );
      const outRow = sqlite
        .prepare(
          `SELECT id FROM karigar_ledger WHERE firm_id = ? AND linked_entity_id = ? AND type = 'METAL_OUT'`
        )
        .get(firmId, iss2.id);
      karigarLedgerRepository.insert(db as any, {
        firmId,
        fyId,
        karigarId: 'kar-flow-1',
        type: 'METAL_SETTLED_AS_MONEY',
        metal: 'SILVER',
        weightMg: 1000,
        purityPct: 0,
        amountPaise: 100000,
        linkedEntityId: outRow.id,
      });

      await expect(
        karigarFlowService.reverseKarigarIssue(iss2.id, 'Trying after settlement', firmId)
      ).rejects.toThrow(ERR.KARIGAR_REVERSAL_HAS_SETTLEMENT);
    });
  });

  // ===========================================================================
  // SUITE 5: STEP 8, 10, 11, 11A, 11B — FINE BALANCE ENGINE & FY CLOSE HOOK
  // ===========================================================================
  describe('Suite 5 — Steps 8, 10, 11, 11A & 11B Fine Balance & FY Carry-Forward', () => {
    const firmId = 'firm-p4-bal';
    const fy1 = 'fy-p4-bal-1';
    const fy2 = 'fy-p4-bal-2';

    beforeAll(() => {
      seedFirmAndFy(sqlite, firmId, 'P4B', fy1, '2024-04-01', '2025-03-31');
      seedSupplier(sqlite, 'sup-bal-ref', firmId, 'REFINERY');
      seedKarigar(sqlite, 'kar-bal-a', firmId, 'Karigar A');
      seedKarigar(sqlite, 'kar-bal-b', firmId, 'Karigar B');
    });

    test('FIX-P4-FINEBAL-1 & FIX-P4-PURCHFINE-1 & FIX-P4-KPAYREV-1: No LABOUR_IN_METAL double-count; purchase & karigar payment reversals net cleanly', async () => {
      // Opening fine stock 100,000 mg gold
      seedOpeningFineStock(sqlite, 'fs-bal-open', firmId, 'GOLD', 100000, '2024-05-01');
      expect(await metalFlowService.getFineBalance(firmId, fy1, 'GOLD')).toBe(100000);

      // Issue 100g -> return 95g loose + 5g LABOUR_IN_METAL -> firm balance = 100g - 5g = 95g (NOT 90g!)
      const iss = await karigarFlowService.issueMetalToKarigar(
        { karigarId: 'kar-bal-a', metal: 'GOLD', fineWeightMg: 100000, issueDate: '2024-05-02' },
        firmId
      );
      await karigarFlowService.recordKarigarReturn(
        iss.id,
        { returnDate: '2024-05-03', looseFineMg: 95000 },
        firmId
      );
      karigarLedgerRepository.insert(db as any, {
        firmId,
        fyId: fy1,
        karigarId: 'kar-bal-a',
        type: 'LABOUR_IN_METAL',
        metal: 'GOLD',
        weightMg: 5000,
        purityPct: 0,
        linkedEntityId: iss.id,
      });

      expect(await metalFlowService.getFineBalance(firmId, fy1, 'GOLD')).toBe(95000);
      expect(
        (await karigarFlowService.getKarigarMetalBalance('kar-bal-a', firmId, 'GOLD')).outstandingFineMg
      ).toBe(0);

      // PURCHASE_RECEIPT +10,000 mg (FIX-P4-PURCHFINE-1 v1.32)
      fineStockService.recordInTx(db as any, {
        firmId,
        metal: 'GOLD',
        fineWeightMg: 10000,
        movementType: 'PURCHASE_RECEIPT',
        movementDate: '2024-05-04',
        refType: 'PURCHASE_INVOICE',
        refId: 'pi-1',
      });
      expect(await metalFlowService.getFineBalance(firmId, fy1, 'GOLD')).toBe(105000);

      // PAID_TO_KARIGAR -2,000 then KARIGAR_PAYMENT_REVERSAL +2,000 (FIX-P4-KPAY-1 / FIX-P4-KPAYREV-1)
      fineStockService.recordOutTx(db as any, {
        firmId,
        metal: 'GOLD',
        fineWeightMg: 2000,
        movementType: 'PAID_TO_KARIGAR',
        movementDate: '2024-05-05',
        refType: 'KARIGAR_PAYMENT',
        refId: 'kp-1',
      });
      expect(await metalFlowService.getFineBalance(firmId, fy1, 'GOLD')).toBe(103000);

      fineStockService.recordInTx(db as any, {
        firmId,
        metal: 'GOLD',
        fineWeightMg: 2000,
        movementType: 'KARIGAR_PAYMENT_REVERSAL',
        movementDate: '2024-05-06',
        refType: 'KARIGAR_PAYMENT',
        refId: 'kp-1',
      });
      expect(await metalFlowService.getFineBalance(firmId, fy1, 'GOLD')).toBe(105000);

      // SILVER stays isolated at 0
      expect(await metalFlowService.getFineBalance(firmId, fy1, 'SILVER')).toBe(0);
    });

    test('closeFY() + Phase 4 hook persists metal_fy_balances (openLot + openItem + floored karigar credit + open melt) and carries into FY2', async () => {
      clearFYCloseHooks();
      resetPhase4FYCloseHookRegistration();
      registerPhase4FYCloseHook();

      // Karigar A holds 50,000 mg; Karigar B has -10,000 mg credit -> FY karigar outstanding must be 50,000 (NOT 40,000!)
      await karigarFlowService.issueMetalToKarigar(
        { karigarId: 'kar-bal-a', metal: 'GOLD', fineWeightMg: 50000, issueDate: '2024-06-01' },
        firmId
      );
      karigarLedgerRepository.insert(db as any, {
        firmId,
        fyId: fy1,
        karigarId: 'kar-bal-b',
        type: 'METAL_IN',
        metal: 'GOLD',
        weightMg: 10000,
        purityPct: 100,
      });

      // Open CREATED melt batch of 9,000 mg fine (FIX-P4-MELTHOOK-1)
      seedOldLot(sqlite, {
        id: 'lot-bal-melt',
        firmId,
        metal: 'GOLD',
        grossWeightMg: 10000,
        purityPercent: 90,
        fineWeightMg: 9000,
        receivedDate: '2024-06-02',
      });
      await meltBatchService.createMeltBatch(['lot-bal-melt'], '2024-06-03', firmId);

      // One AVAILABLE inventory item of 30,000 mg fine (FIX-P4-ITEMCARRY-1)
      const cat = seedCatalogForItemCreation(sqlite, firmId);
      sqlite
        .prepare(
          `INSERT INTO items (
            id, firm_id, sku, barcode, design_id, category_id, hsn_code, metal,
            purity_percent, purity_karat, gross_weight_mg, stone_weight_mg, beads_weight_mg,
            net_weight_mg, fine_weight_mg, status, metal_source, created_at, updated_at
          ) VALUES (
            'item-carry-1', ?, 'SKU-C1', 'BC-C1', ?, ?, '7113', 'GOLD',
            91.6, 22, 32751, 0, 0, 32751, 30000, 'AVAILABLE', 'SUPPLIER_PURCHASE',
            '2024-06-05T00:00:00.000Z', '2024-06-05T00:00:00.000Z'
          )`
        )
        .run(firmId, cat.goldDesignId, cat.categoryId);

      await closeFY(fy1, firmId);

      // Verify metal_fy_balances persisted for GOLD and SILVER
      const goldCarry = metalFyBalanceRepository.findByFirmFyMetal(firmId, fy1, 'GOLD');
      expect(goldCarry).toBeDefined();
      expect(goldCarry?.karigarOutstandingFineMg).toBe(50000);
      expect(goldCarry?.refineryOutstandingFineMg).toBe(9000); // open melt batch included
      expect(goldCarry?.openLotFineMg).toBe(55000); // remaining fine stock (105,000 - 50,000)
      expect(goldCarry?.openItemFineMg).toBe(30000);
      expect(goldCarry?.totalOpeningFineMg).toBe(50000 + 9000 + 55000);

      // Cross-check against Phase 2 FY_CLOSE_FINE_BALANCE audit payload
      const auditEvt = await auditRepository.findLatest(db as any, {
        eventType: 'FY_CLOSE_FINE_BALANCE',
        firmId,
      });
      expect(auditEvt?.payload?.fineBalanceComponents?.karigarOutstandingFineMg).toBe(50000);
      expect(auditEvt?.payload?.fineBalanceComponents?.refineryOutstandingFineMg).toBe(9000);

      // Open FY2 and verify opening balance = openLotFineMg (55,000) + openItemFineMg (30,000) = 85,000 (D24)
      sqlite
        .prepare(
          `INSERT INTO financial_years (id, firm_id, label, start_date, end_date, status, created_at)
           VALUES (?, ?, 'FY2', '2025-04-01', '2026-03-31', 'ACTIVE', '2025-04-01')`
        )
        .run(fy2, firmId);

      const fy2Breakdown = await metalFlowService.getFineBalanceBreakdown(firmId, fy2, 'GOLD');
      expect(fy2Breakdown.openingFineBalanceMg).toBe(85000);
      expect(fy2Breakdown.currentFineBalanceMg).toBe(85000);
    });
  });

  // ===========================================================================
  // SUITE 6: STEP 12 — VERIFY-MY-DATA CHECKS 1–17 (CHECK 12 RETIRED)
  // ===========================================================================
  describe('Suite 6 — STEP 12 VerifyMyData Checks 1–17 (v1.38)', () => {
    const firmId = 'firm-p4-ver';
    const fyId = 'fy-p4-ver';

    beforeAll(() => {
      seedFirmAndFy(sqlite, firmId, 'P4V', fyId);
      seedSupplier(sqlite, 'sup-ver-ref', firmId, 'REFINERY');
      seedKarigar(sqlite, 'kar-ver-1', firmId);
    });

    test('Clean firm produces zero findings; Check 12 retired; Check 8 allows karigar credit; Checks 1–17 catch real faults', async () => {
      expect(await goldIntelligenceVerifyService.runGoldIntelligenceChecks(firmId)).toHaveLength(0);

      // Check 2: MELT_OUTPUT in refinery is VALID; REFINERY_OUTPUT in refinery is CRITICAL
      seedOldLot(sqlite, {
        id: 'lot-ver-melt-ok',
        firmId,
        grossWeightMg: 5000,
        purityPercent: 90,
        fineWeightMg: 4500,
        metalSource: 'MELT_OUTPUT',
        status: 'SENT_TO_REFINERY',
      });
      seedOldLot(sqlite, {
        id: 'lot-ver-ref-bad',
        firmId,
        grossWeightMg: 5000,
        purityPercent: 99.9,
        fineWeightMg: 5000,
        metalSource: 'REFINERY_OUTPUT',
        status: 'SENT_TO_REFINERY',
      });
      sqlite
        .prepare(
          `INSERT INTO refinery_batches (id, firm_id, supplier_id, metal, status, total_output_fine_mg, metal_fine_mg, cash_fine_mg, created_at, updated_at)
           VALUES ('rb-ver-1', ?, 'sup-ver-ref', 'GOLD', 'CLOSED', 9500, 9500, 0, '2025-05-01', '2025-05-01')`
        )
        .run(firmId);
      sqlite
        .prepare(
          `INSERT INTO refinery_batch_lots (id, batch_id, lot_id, input_net_weight_mg, input_fine_mg, output_fine_mg, share_ratio, settled, created_at)
           VALUES ('rbl-v1', 'rb-ver-1', 'lot-ver-melt-ok', 5000, 4500, 4500, 0.5, 1, '2025-05-01'),
                  ('rbl-v2', 'rb-ver-1', 'lot-ver-ref-bad', 5000, 5000, 4999, 0.5, 1, '2025-05-01')`
        )
        .run();

      // Check 8: Negative karigar balance (credit) is NOT a fault; over-settlement IS CRITICAL
      karigarLedgerRepository.insert(db as any, {
        firmId,
        fyId,
        karigarId: 'kar-ver-1',
        type: 'METAL_IN',
        metal: 'GOLD',
        weightMg: 5000,
        purityPct: 100,
      });
      karigarLedgerRepository.insert(db as any, {
        firmId,
        fyId,
        karigarId: 'kar-ver-1',
        type: 'METAL_SETTLED_AS_MONEY',
        metal: 'GOLD',
        weightMg: 100,
        purityPct: 0,
      });

      // Check 12 retired: CLOSED karigar issue with 0 wastage produces NO warning
      karigarFlowRepository.insertIssue(db as any, {
        id: 'ki-ver-closed',
        firmId,
        karigarId: 'kar-ver-1',
        metal: 'GOLD',
        sourceLotId: null,
        issuedGrossWeightMg: 5000,
        issuedPurityPct: 100,
        issuedFineWeightMg: 5000,
        fineStockMovementId: null,
        status: 'CLOSED',
        issueDate: '2025-05-01',
      });

      // Check 15: Negative fine stock (exceeds Suite 4's remaining SILVER stock so net < 0)
      sqlite
        .prepare(
          `INSERT INTO fine_stock_movements (id, firm_id, metal, direction, fine_weight_mg, movement_type, movement_date, created_at)
           VALUES ('fs-ver-neg', ?, 'SILVER', 'OUT', 100000, 'GIVEN_TO_SUPPLIER', '2025-05-01', '2025-05-01')`
        )
        .run(firmId);

      // Check 16: Karigar return referencing missing item_id
      karigarFlowRepository.insertReturn(db as any, {
        id: 'kr-ver-baditem',
        issueId: 'ki-ver-closed',
        itemId: 'non-existent-item-id',
        grossWeightMg: 5000,
        purityPct: 100,
        fineWeightMg: 5000,
        fineStockMovementId: null,
        wastagePct: 0,
        wastageMg: 0,
        makingChargesPaise: 0,
        castingChargesPaise: 0,
        stoneChargesPaise: 0,
        returnDate: '2025-05-02',
      });

      const findings = await goldIntelligenceVerifyService.runGoldIntelligenceChecks(firmId);
      const codes = new Set(findings.map((f) => f.check));

      expect(codes.has(ERR.OLD_METAL_SENT_TO_REFINERY_WITHOUT_OPEN_BATCH)).toBe(true); // Check 1 (batch is CLOSED)
      expect(codes.has(ERR.REFINERY_OUTPUT_LOT_IN_REFINERY_BATCH)).toBe(true); // Check 2
      expect(codes.has(ERR.KARIGAR_OVER_SETTLED_METAL)).toBe(true); // Check 8
      expect(codes.has(ERR.REFINERY_BATCH_LOT_SHARES_DISCREPANCY)).toBe(true); // Check 11 (exact 1mg delta flagged!)
      expect(codes.has(ERR.FINE_STOCK_RECONCILIATION_MISMATCH)).toBe(true); // Check 14 (metal_fine_mg=9500 with 0 stock IN)
      expect(codes.has(ERR.FINE_STOCK_NEGATIVE_BALANCE)).toBe(true); // Check 15
      expect(codes.has(ERR.KARIGAR_RETURN_ITEM_INVALID_DATA)).toBe(true); // Check 16
      expect(codes.has(ERR.REFINERY_BATCH_MISSING_SETTLEMENT_LINK)).toBe(true); // Check 17 (metal_fine_mg > 0, no movement link)
      expect(centralVerifyService.getRegisteredCheckIds().firm).toEqual(
        expect.arrayContaining(['phase3_billing', 'phase4_gold_intelligence'])
      );
    });
  });

  // ===========================================================================
  // SUITE 7: STEP 21 — BACKUP & RESTORE (SCHEMA v11, FLAT CAMELCASE, 8 TABLES)
  // ===========================================================================
  describe('Suite 7 — STEP 21 Backup & Restore Extension (schemaVersion 11)', () => {
    test('SCHEMA_VERSION = 11, flat camelCase payload covers all 8 Phase 4 + Phase 1–3 tables with zero phantoms', () => {
      expect(SCHEMA_VERSION).toBe(11);
      expect(BACKUP_SCHEMA_VERSION).toBe(11);

      const payload = centralBackupService.assembleFullBackupPayload(db as any);
      expect(payload.schemaVersion).toBe(11);
      expect(typeof payload.checksum).toBe('string');

      // All 8 Phase 4 tables + critical Phase 2/3 tables present at top level (flat camelCase)
      for (const key of [
        'firms',
        'financialYears',
        'auditLogs',
        'urdPurchases',
        'fineStockMovements',
        'rateEngineConfig',
        'metalBookings',
        'metalBookingEvents',
        'refineryBatches',
        'refineryBatchLots',
        'refineryOutputLots',
        'meltBatches',
        'meltBatchInputs',
        'karigarIssues',
        'karigarReturns',
        'metalFyBalances',
      ]) {
        expect(Array.isArray(payload[key])).toBe(true);
      }

      // Zero phantom or retired tables
      expect(payload.devices).toBeUndefined();
      expect(payload.gst_entries).toBeUndefined();
      expect(payload.gstConfig).toBeUndefined();
      expect(payload.gst_config).toBeUndefined();
    });

    test('Downgrade restore warnings for schemaVersion <5, 5, 9, 10, and null for 11', async () => {
      expect(getPhase4RestoreWarning(4)).toContain('Metal Intelligence');
      expect(getPhase4RestoreWarning(5)).toContain('Refinery batches, melt batches, and karigar issue history');
      expect(getPhase4RestoreWarning(9)).toContain('Opening metal balances are not in this backup');
      expect(getPhase4RestoreWarning(10)).toContain('Refinery, melt and karigar metal records are not in this backup');
      expect(getPhase4RestoreWarning(11)).toBeNull();

      // Phase 1 restoreService.validateBackupSchema delegates to registered warning providers (STEP 21)
      expect(centralBackupService.getRegisteredExporterIds()).toEqual([
        'phase2_inventory',
        'phase3_billing',
        'phase4_gold_intelligence',
      ]);
      expect(centralRestoreService.getRegisteredWarningProviderIds()).toContain(
        'phase4_gold_intelligence'
      );
      const warn4 = await restoreService.validateBackupSchema({ schemaVersion: 4 } as any);
      expect(warn4?.warning).toContain('Metal Intelligence');
      const warn5 = await restoreService.validateBackupSchema({ schemaVersion: 5 } as any);
      expect(warn5?.warning).toContain('Refinery batches, melt batches, and karigar issue history');
      const warn9 = await restoreService.validateBackupSchema({ schemaVersion: 9 } as any);
      expect(warn9?.warning).toContain('Opening metal balances are not in this backup');
      const warn10 = await restoreService.validateBackupSchema({ schemaVersion: 10 } as any);
      expect(warn10?.warning).toContain('Refinery, melt and karigar metal records are not in this backup');
      const ok11 = await restoreService.validateBackupSchema({ schemaVersion: 11 } as any);
      expect(ok11).toBeUndefined();
      await expect(
        restoreService.validateBackupSchema({ schemaVersion: 12 } as any)
      ).rejects.toThrow(ERR.RESTORE_VALIDATION_FAILED);
    });

    test('Reverse-FK clear + FK-safe restore round-trip across all 8 Phase 4 tables & legacy gstConfig skip', async () => {
      const beforeCounts = getGoldIntelligenceRecordCounts(db as any);
      expect(beforeCounts.refineryBatches).toBeGreaterThanOrEqual(1);
      expect(beforeCounts.meltBatches).toBeGreaterThanOrEqual(1);
      expect(beforeCounts.karigarIssues).toBeGreaterThanOrEqual(1);
      expect(beforeCounts.metalFyBalances).toBeGreaterThanOrEqual(1);

      const exported = exportGoldIntelligenceData(db as any);
      clearGoldIntelligenceData(db as any);

      const clearedCounts = getGoldIntelligenceRecordCounts(db as any);
      for (const val of Object.values(clearedCounts)) {
        expect(val).toBe(0);
      }

      // Include legacy gstConfig key to verify FIX-P4-BACKUP-GST-1 skip
      restoreGoldIntelligenceData(db as any, { ...exported, gstConfig: [{ legacy: true }] });
      expect(getGoldIntelligenceRecordCounts(db as any)).toEqual(beforeCounts);

      // End-to-end encrypted createBackup() -> clear -> restore()
      const backupRes = await backupService.createBackup();
      const rawEnvelope = await FileSystem.readAsStringAsync(backupRes.filePath, {
        encoding: 'utf8' as any,
      });
      const parsedEnvelope = JSON.parse(rawEnvelope);
      expect(parsedEnvelope.schemaVersion).toBe(11);

      clearGoldIntelligenceData(db as any);
      await restoreService.restore(rawEnvelope);
      expect(getGoldIntelligenceRecordCounts(db as any)).toEqual(beforeCounts);
    });
  });
});
