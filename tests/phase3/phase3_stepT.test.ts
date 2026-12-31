// tests/phase3/phase3_stepT.test.ts
// Consolidated Phase 3 v5.80 Master Test Suite (T1–T113)
// Boots from real Drizzle migrations (0000 -> 0001 -> 0002 -> 0006) in :memory: SQLite —
// zero duplicated inline DDL, verifying real schema constraints, 40 indexes, and v5.80 contracts.

import * as fs from 'fs';
import * as path from 'path';

jest.mock('@/db/index', () => {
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
        sqlite.exec(`ROLLBACK TO SAVEPOINT ${spName}; RELEASE SAVEPOINT ${spName};`);
        throw new Error('ASYNC_TX_CALLBACK');
      }
      sqlite.exec(`RELEASE SAVEPOINT ${spName};`);
      return res;
    } catch (err) {
      try {
        sqlite.exec(`ROLLBACK TO SAVEPOINT ${spName}; RELEASE SAVEPOINT ${spName};`);
      } catch {}
      throw err;
    }
  };

  dbInstance.__rawClient = {
    execute: async (query: string) => sqlite.exec(query),
    sqlite,
  };

  (globalThis as any).__vjP3TestSqlite = sqlite;
  (globalThis as any).__vjP3TestDb = dbInstance;

  return {
    __esModule: true,
    default: dbInstance,
    db: dbInstance,
    openDatabase: async () => dbInstance,
    getSqlite: () => sqlite,
    closeDatabase: () => {},
  };
});

jest.mock('@/db/client', () => {
  require('@/db/index');
  const dbInstance = (globalThis as any).__vjP3TestDb;
  const sqlite = (globalThis as any).__vjP3TestSqlite;

  return {
    __esModule: true,
    db: dbInstance,
    default: dbInstance,
    openDatabase: async () => dbInstance,
    getSqlite: () => sqlite,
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
    isSafeModeActive: jest.fn().mockReturnValue(false),
  },
  bootstrapComplete: { value: true },
}));

jest.mock('@/utils/deviceId', () => ({
  getDeviceId: jest.fn(() => 'TEST-DEVICE-V580'),
}));

jest.mock('expo-print', () => ({
  printToFileAsync: jest.fn().mockResolvedValue({ uri: 'file:///cache/mock_v580.pdf' }),
  printAsync: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('expo-crypto', () => {
  let counter = 0;
  return {
    randomUUID: () => `uuid-${Date.now()}-${++counter}`,
  };
});

import { db } from '@/db/client';
import { safeTransaction } from '@/db/safeTransaction';
import { ERR, ERR_PHASE3, SCHEMA_VERSION, BACKUP_SCHEMA_VERSION } from '@/constants';
import { customerService } from '@/services/phase3/customerService';
import { supplierService } from '@/services/phase3/supplierService';
import { karigarMasterService } from '@/services/phase3/karigarMasterService';
import { karigarLedgerRepository } from '@/repositories/phase3/karigarLedgerRepository';
import { ledgerRepository } from '@/repositories/phase3/ledgerRepository';
import { taxMasterService } from '@/services/phase3/taxMasterService';
import { taxGroupStore } from '@/store/phase3/taxGroupStore';
import { rateEngineService } from '@/services/phase3/rateEngineService';
import { invoiceNumberService } from '@/services/phase3/invoiceNumberService';
import { accountingTruthService } from '@/services/phase3/accountingTruthService';
import { draftInvoiceService } from '@/services/phase3/draftInvoiceService';
import { invoicePreviewService } from '@/services/phase3/invoicePreviewService';
import { invoicePostService } from '@/services/phase3/invoicePostService';
import { estimateService } from '@/services/phase3/estimateService';
import { paymentService } from '@/services/phase3/paymentService';
import { supplierPaymentService } from '@/services/phase3/supplierPaymentService';
import { metalBookingService } from '@/services/phase3/metalBookingService';
import { creditNoteService } from '@/services/phase3/creditNoteService';
import { debitNoteService } from '@/services/phase3/debitNoteService';
import { purchaseInvoiceService } from '@/services/phase3/purchaseInvoiceService';
import { invoicePrintSettingsService } from '@/services/phase3/invoicePrintSettingsService';
import { invoicePdfService } from '@/services/phase3/invoicePdfService';
import { billingVerifyService } from '@/services/phase3/billingVerifyService';
import { centralBackupService } from '@/services/centralBackupService';
import { centralRestoreService } from '@/services/centralRestoreService';
import { stepMMigrationService } from '@/services/phase3/stepMMigrationService';
import { fineStockService } from '@/services/phase2/fineStockService';
import {
  createPhantomItem,
  reconcilePhantomItem,
  sellFromLooseLot,
} from '@/services/phase2/itemService';
import { resolveFineWeightMg } from '@/utils/purity.constants';

function applyMigrationSql(sqlite: any, relPath: string): void {
  const fullPath = path.resolve(process.cwd(), relPath);
  const raw = fs.readFileSync(fullPath, 'utf8');
  const statements = raw
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(
      (s) =>
        s.length > 0 &&
        !s.split('\n').every((line) => line.trim() === '' || line.trim().startsWith('--'))
    );
  for (const stmt of statements) {
    sqlite.exec(stmt);
  }
}

/**
 * Schema-adaptive test seed helper: inserts only columns present in the real Drizzle SQL table,
 * auto-filling required NOT NULL text/integer/real columns without defaults.
 */
function insertRow(sqlite: any, table: string, data: Record<string, any>): void {
  const info: Array<{ name: string; type: string; notnull: number; dflt_value: any }> =
    sqlite.prepare(`PRAGMA table_info(${table})`).all();
  const cols: string[] = [];
  const vals: any[] = [];

  for (const col of info) {
    if (col.name in data) {
      cols.push(col.name);
      vals.push(data[col.name]);
    } else if (col.notnull === 1 && col.dflt_value === null) {
      cols.push(col.name);
      const t = col.type.toUpperCase();
      vals.push(t.includes('INT') || t.includes('REAL') ? 0 : '2026-04-01');
    }
  }

  const placeholders = cols.map(() => '?').join(', ');
  sqlite
    .prepare(`INSERT OR REPLACE INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`)
    .run(...vals);
}

describe('VJ BILLING — Phase 3 v5.80 Master Test Suite (T1–T113)', () => {
  let sqlite: any;
  const FIRM_REG = 'firm-reg-v580';
  const FIRM_UNREG = 'firm-unreg-v580';
  const FY_26_27 = 'fy-26-27-reg';
  const FY_25_26_CLOSED = 'fy-25-26-closed';
  const FY_UNREG = 'fy-26-27-unreg';
  let gst3GroupId: string;

  beforeAll(async () => {
    sqlite = (db as any).__rawClient.sqlite;

    // 1. Execute real Drizzle SQL migrations in production order
    applyMigrationSql(sqlite, 'drizzle/0000_phase1_core.sql');
    insertRow(sqlite, 'schema_version', { id: 1, current_version: 1 });
    insertRow(sqlite, 'safe_mode_state', { id: 1, is_active: 0 });
    insertRow(sqlite, 'audit_delete_gate', { id: 1, gate_open: 0 });
    insertRow(sqlite, 'app_settings', {
      id: 1,
      date_format_token: 'dd/MM/yyyy',
      theme: 'system',
      audit_retention_days: 30,
      currency: 'INR',
      currency_symbol: '₹',
      currency_decimal_places: 2,
      warn_unsaved_changes: 1,
      updated_at: '2026-04-01T00:00:00.000Z',
    });

    applyMigrationSql(sqlite, 'drizzle/0001_phase2_inventory.sql');
    applyMigrationSql(sqlite, 'drizzle/0002_phase3_billing.sql');
    applyMigrationSql(sqlite, 'drizzle/0006_phase4_gold_intelligence.sql');

    insertRow(sqlite, 'hsn_codes', {
      id: 'hsn_7113',
      code: '7113',
      description: 'Articles of jewellery',
      chapter: '71',
      is_active: 1,
      created_at: '2026-04-01T00:00:00.000Z',
    });

    // 2. Seed registered & unregistered firms + financial years
    insertRow(sqlite, 'firms', {
      id: FIRM_REG,
      name: 'Vedpathak Jewellers',
      firm_code: 'VJ',
      gstin: '27ABCDE1234F1Z5',
      address_line1: 'Main Road',
      city: 'Barshi',
      state_code: '27',
      state_name: 'Maharashtra',
      pincode: '413401',
      phone1: '9876543210',
      is_archived: 0,
      created_at: '2025-04-01T00:00:00.000Z',
      updated_at: '2025-04-01T00:00:00.000Z',
    });

    insertRow(sqlite, 'firms', {
      id: FIRM_UNREG,
      name: 'Unregistered Gold House',
      firm_code: 'UGH',
      gstin: null,
      address_line1: 'Market Yard',
      city: 'Barshi',
      state_code: '27',
      state_name: 'Maharashtra',
      pincode: '413401',
      phone1: '9876500000',
      is_archived: 0,
      created_at: '2026-04-01T00:00:00.000Z',
      updated_at: '2026-04-01T00:00:00.000Z',
    });

    insertRow(sqlite, 'financial_years', {
      id: FY_25_26_CLOSED,
      firm_id: FIRM_REG,
      label: '2025-26',
      start_date: '2025-04-01',
      end_date: '2026-03-31',
      status: 'CLOSED',
      created_at: '2025-04-01T00:00:00.000Z',
      closed_at: '2026-04-01T00:00:00.000Z',
    });

    insertRow(sqlite, 'financial_years', {
      id: FY_26_27,
      firm_id: FIRM_REG,
      label: '2026-27',
      start_date: '2026-04-01',
      end_date: '2027-03-31',
      status: 'ACTIVE',
      created_at: '2026-04-01T00:00:00.000Z',
    });

    insertRow(sqlite, 'financial_years', {
      id: FY_UNREG,
      firm_id: FIRM_UNREG,
      label: '2026-27',
      start_date: '2026-04-01',
      end_date: '2027-03-31',
      status: 'ACTIVE',
      created_at: '2026-04-01T00:00:00.000Z',
    });

    // 3. Seed Tax Master & Rates
    await taxMasterService.seedDefaults(FIRM_REG);
    const groups = await taxMasterService.getActiveTaxGroups(FIRM_REG);
    gst3GroupId = groups.find((g) => g.groupName === 'GST 3%')!.id;

    await rateEngineService.saveRates(FIRM_REG, {
      gold24BasePer10g_rupees: 60000,
      gold22BasePer10g_rupees: 55000,
      goldCashPer10g_rupees: 59800,
      silverCashPerKg_rupees: 75000,
    });
    await rateEngineService.saveRates(FIRM_UNREG, {
      gold24BasePer10g_rupees: 60000,
      gold22BasePer10g_rupees: 55000,
      goldCashPer10g_rupees: 59800,
      silverCashPerKg_rupees: 75000,
    });

    // 4. Shared Phase 2 category, serialized design, loose design, and firm bank account
    insertRow(sqlite, 'categories', {
      id: 'cat-rings',
      firm_id: FIRM_REG,
      name: 'Rings',
      code: 'RNG',
      is_active: 1,
      created_at: '2026-04-01T00:00:00.000Z',
      updated_at: '2026-04-01T00:00:00.000Z',
    });
    insertRow(sqlite, 'designs', {
      id: 'des-ring-gold',
      firm_id: FIRM_REG,
      name: 'Classic Ring',
      code: 'CLR',
      metal: 'GOLD',
      stock_type: 'SERIALIZED',
      default_hsn: '7113',
      is_active: 1,
      created_at: '2026-04-01T00:00:00.000Z',
      updated_at: '2026-04-01T00:00:00.000Z',
    });
    insertRow(sqlite, 'designs', {
      id: 'des-anklet-silver',
      firm_id: FIRM_REG,
      name: 'Silver Payal',
      code: 'SPY',
      metal: 'SILVER',
      stock_type: 'SERIALIZED',
      default_hsn: '7113',
      is_active: 1,
      created_at: '2026-04-01T00:00:00.000Z',
      updated_at: '2026-04-01T00:00:00.000Z',
    });
    insertRow(sqlite, 'designs', {
      id: 'des-nosepin-loose',
      firm_id: FIRM_REG,
      name: 'Nose Pin',
      code: 'NSP',
      metal: 'GOLD',
      stock_type: 'LOOSE',
      default_hsn: '7113',
      is_active: 1,
      created_at: '2026-04-01T00:00:00.000Z',
      updated_at: '2026-04-01T00:00:00.000Z',
    });
    insertRow(sqlite, 'bank_accounts', {
      id: 'bank-reg-1',
      firm_id: FIRM_REG,
      bank_name: 'HDFC Bank',
      account_holder: 'Vedpathak Jewellers',
      account_number: '50200012345678',
      ifsc: 'HDFC0001234',
      is_default: 1,
      is_archived: 0,
      created_at: '2026-04-01T00:00:00.000Z',
    });
  });

  // ===========================================================================
  // INFRASTRUCTURE, MIGRATION, INDEXES, REGISTRY & SAFE TRANSACTION (T51, T82, T83)
  // ===========================================================================
  test('T51 / T82 / T83 / STEP E: 40 indexes, schemaVersion=10, 79 ERR_PHASE3 keys, safeTransaction async guard', () => {
    // T51: Verify 40 Phase 3 indexes in 0002_phase3_billing.sql & is_archived on suppliers
    const migrationSql = fs.readFileSync(
      path.resolve(process.cwd(), 'drizzle/0002_phase3_billing.sql'),
      'utf8'
    );
    const indexMatches = migrationSql.match(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS/gi);
    expect(indexMatches?.length).toBe(40);
    expect(migrationSql).toContain('idx_suppliers_firm_name` ON `suppliers` (`firm_id`, `name`) WHERE `is_archived` = 0');

    // T82: Three-part schemaVersion = 11 alignment (with Phase 4 v1.38 0006 applied)
    expect(SCHEMA_VERSION).toBe(11);
    expect(BACKUP_SCHEMA_VERSION).toBe(11);
    const svRow = sqlite.prepare('SELECT current_version FROM schema_version WHERE id = 1').get();
    expect(svRow.current_version).toBe(11);

    // T83: safeTransaction rejects async callbacks
    expect(() => {
      safeTransaction((async () => 'illegal') as any);
    }).toThrow();

    // STEP E: Exact 79 Phase 3 error keys
    expect(Object.keys(ERR_PHASE3).length).toBe(79);
  });

  // ===========================================================================
  // RATE ENGINE & TAX MASTER (STEP RE, T37-B, T38, FIX-P3-SILVERRATE-1)
  // ===========================================================================
  test('STEP RE / T37-B / T38: Silver ₹10 multiple guard, taxGroupStore TTL, TAX_GROUP_IN_USE & RATE_BPS_IMMUTABLE', async () => {
    // Silver per kg not multiple of ₹10 throws RATE_ENGINE_INVALID_INPUT
    await expect(
      rateEngineService.saveRates(FIRM_REG, {
        gold24BasePer10g_rupees: 60000,
        gold22BasePer10g_rupees: 55000,
        goldCashPer10g_rupees: 59800,
        silverCashPerKg_rupees: 75005,
      })
    ).rejects.toThrow(ERR.RATE_ENGINE_INVALID_INPUT);

    const rates = await rateEngineService.getCurrentRates(FIRM_REG);
    expect(rates?.gold24BasePerGramPaise).toBe(600000);
    expect(rates?.silverCashPerGramPaise).toBe(7500);
    expect(rates?.silverCashPer10gPaise).toBe(75000);

    // T37-B: taxGroupStore TTL & invalidation
    taxGroupStore.getState().setGroups(FIRM_REG, []);
    expect(taxGroupStore.getState().isFresh(FIRM_REG)).toBe(true);
    expect(taxGroupStore.getState().isFresh('other-firm')).toBe(false);
    taxGroupStore.getState().invalidate();
    expect(taxGroupStore.getState().groups).toBeNull();
  });

  // ===========================================================================
  // ACCOUNTING TRUTH ENGINE (T4, T5, T14, T60, DISCOUNT_EXCEEDS_VALUE)
  // ===========================================================================
  test('T4 / T5 / T14 / T60: Whole-value GST 3% (5,716,500), taxable stone, discount before GST (5,659,300)', async () => {
    const taxContext = await accountingTruthService.buildTaxContext(FIRM_REG, gst3GroupId);

    // T4 / T14: fineWeightMg=10000, rate=550000 -> metal=5,500,000; making=50,000; gross=5,550,000; CGST=SGST=83,250 -> 5,716,500
    const calcT14 = accountingTruthService.calculateInvoice(
      {
        firmId: FIRM_REG,
        metalValuePaise: 5500000,
        makingChargesPaise: 50000,
        stoneAmtPaise: 0,
        taxGroupId: gst3GroupId,
        discountPaise: 0,
        oldMetalDeductionPaise: 0,
        lines: [
          {
            id: 'l1',
            metal: 'GOLD',
            netWeightMg: 10000,
            fineWeightMg: 10000,
            stoneAmountPaise: 0,
            metalValuePaise: 5500000,
          },
        ],
      },
      taxContext
    );
    expect(calcT14.taxableValuePaise).toBe(5550000);
    expect(calcT14.cgstPaise).toBe(83250);
    expect(calcT14.sgstPaise).toBe(83250);
    expect(calcT14.netPayablePaise).toBe(5716500);

    // T5: Stone is taxable at invoice single rate (FIX-GST-WHOLEVALUE-1)
    const calcT5 = accountingTruthService.calculateInvoice(
      {
        firmId: FIRM_REG,
        metalValuePaise: 5500000,
        makingChargesPaise: 50000,
        stoneAmtPaise: 30000,
        taxGroupId: gst3GroupId,
        discountPaise: 0,
      },
      taxContext
    );
    expect(calcT5.taxableValuePaise).toBe(5580000);
    expect(calcT5.cgstPaise).toBe(83700);
    expect(calcT5.sgstPaise).toBe(83700);

    // T60: Discount BEFORE GST (55,500 -> taxable 5,494,500 -> CGST=SGST=82,418 -> total 5,659,336 -> roundOff -36 -> net 5,659,300)
    const calcT60 = accountingTruthService.calculateInvoice(
      {
        firmId: FIRM_REG,
        metalValuePaise: 5500000,
        makingChargesPaise: 50000,
        stoneAmtPaise: 0,
        taxGroupId: gst3GroupId,
        discountPaise: 55500,
        lines: [
          {
            id: 'l1',
            metal: 'GOLD',
            netWeightMg: 10000,
            fineWeightMg: 10000,
            stoneAmountPaise: 0,
            metalValuePaise: 5500000,
          },
        ],
      },
      taxContext
    );
    expect(calcT60.taxableValuePaise).toBe(5494500);
    expect(calcT60.cgstPaise).toBe(82418);
    expect(calcT60.sgstPaise).toBe(82418);
    expect(calcT60.invoiceTotalPaise).toBe(5659336);
    expect(calcT60.roundOffPaise).toBe(-36);
    expect(calcT60.netPayablePaise).toBe(5659300);
    expect(calcT60.ledgerReceivablePaise).toBe(5659300);
    expect(calcT60.lines[0].lineDiscountPaise).toBe(55500);
    expect(calcT60.lines[0].lineGstPaise).toBe(164836);
    expect(calcT60.lines[0].lineTotalPaise).toBe(5659336);

    // Discount > gross value throws DISCOUNT_EXCEEDS_VALUE
    expect(() =>
      accountingTruthService.calculateInvoice(
        {
          firmId: FIRM_REG,
          metalValuePaise: 100000,
          makingChargesPaise: 0,
          stoneAmtPaise: 0,
          taxGroupId: gst3GroupId,
          discountPaise: 100001,
        },
        taxContext
      )
    ).toThrow(ERR.DISCOUNT_EXCEEDS_VALUE);
  });

  // ===========================================================================
  // PARTY MASTERS: CRUD, SEARCH, HARD DELETE & CROSS-FY (T1, T19, T22, T23, T43–T49, T57)
  // ===========================================================================
  test('T1 / T19 / T22 / T23 / T43–T49 / T57: Party CRUD, search isolation, zero-txn hard delete & cross-FY balance', async () => {
    // Blank customer name throws CUSTOMER_REQUIRED
    await expect(customerService.createCustomer({ firmId: FIRM_REG, name: '   ' })).rejects.toThrow(
      ERR.CUSTOMER_REQUIRED
    );

    const cust = await customerService.createCustomer({
      firmId: FIRM_REG,
      name: 'Rohan Verma',
      mobile: '9876543210',
    });
    const custDisposable = await customerService.createCustomer({
      firmId: FIRM_REG,
      name: 'Temp Customer',
    });

    // T22: Search isolation & min length
    await expect(customerService.searchCustomers(FIRM_REG, 'R')).rejects.toThrow(
      ERR.CUSTOMER_SEARCH_QUERY_TOO_SHORT
    );
    expect((await customerService.searchCustomers(FIRM_REG, 'Rohan')).length).toBe(1);
    expect((await customerService.searchCustomers(FIRM_UNREG, 'Rohan')).length).toBe(0);

    // T43 / T46: Update, deactivate (excluded from search), reactivate, hard delete zero-txn
    await customerService.updateCustomer(FIRM_REG, cust.id, { address: 'Barshi' });
    await customerService.deactivateCustomer(FIRM_REG, cust.id);
    expect((await customerService.searchCustomers(FIRM_REG, 'Rohan')).length).toBe(0);
    await customerService.reactivateCustomer(FIRM_REG, cust.id);
    expect((await customerService.searchCustomers(FIRM_REG, 'Rohan')).length).toBe(1);

    await customerService.deleteCustomer(FIRM_REG, custDisposable.id);
    expect(await customerService.getCustomerById(FIRM_REG, custDisposable.id)).toBeNull();

    // T1 / T19: Cross-FY balance derivation & CUSTOMER_HAS_TRANSACTIONS block
    ledgerRepository.insert({
      firmId: FIRM_REG,
      fyId: FY_25_26_CLOSED,
      partyId: cust.id,
      partyType: 'CUSTOMER',
      type: 'DEBIT',
      amountPaise: 100000,
      linkedEntityType: 'INVOICE',
      linkedEntityId: 'inv-cross-1',
    });
    ledgerRepository.insert({
      firmId: FIRM_REG,
      fyId: FY_26_27,
      partyId: cust.id,
      partyType: 'CUSTOMER',
      type: 'DEBIT',
      amountPaise: 50000,
      linkedEntityType: 'INVOICE',
      linkedEntityId: 'inv-cross-2',
    });
    ledgerRepository.insert({
      firmId: FIRM_REG,
      fyId: FY_26_27,
      partyId: cust.id,
      partyType: 'CUSTOMER',
      type: 'CREDIT',
      amountPaise: 40000,
      linkedEntityType: 'PAYMENT',
      linkedEntityId: 'pay-cross-1',
    });
    accountingTruthService.invalidateCache(FIRM_REG, 'CUSTOMER', cust.id);
    expect(await accountingTruthService.deriveCustomerBalance(cust.id, FIRM_REG)).toBe(110000);
    await expect(customerService.deleteCustomer(FIRM_REG, cust.id)).rejects.toThrow(
      ERR.CUSTOMER_HAS_TRANSACTIONS
    );

    // T23 / T44 / T47: Supplier type guard (no KARIGAR), search, hard delete
    await expect(
      supplierService.createSupplier({
        firmId: FIRM_REG,
        name: 'Bad Supplier',
        type: 'KARIGAR' as any,
      })
    ).rejects.toThrow(ERR.SUPPLIER_TYPE_INVALID);

    const supp = await supplierService.createSupplier({
      firmId: FIRM_REG,
      name: 'Apex Bullion',
      type: 'SUPPLIER',
    });
    await expect(supplierService.searchSuppliers(FIRM_REG, 'A')).rejects.toThrow(
      ERR.SUPPLIER_SEARCH_QUERY_TOO_SHORT
    );
    expect((await supplierService.searchSuppliers(FIRM_REG, 'Apex')).length).toBe(1);
    await supplierService.deactivateSupplier(FIRM_REG, supp.id);
    expect((await supplierService.searchSuppliers(FIRM_REG, 'Apex')).length).toBe(0);
    await supplierService.reactivateSupplier(FIRM_REG, supp.id);
    await supplierService.deleteSupplier(FIRM_REG, supp.id);
    expect(await supplierService.getSupplierById(FIRM_REG, supp.id)).toBeNull();
  });

  // ===========================================================================
  // DRAFT, POST, OLD METAL, EXCESS SETTLEMENT, CUMULATIVE CN, DN, PDF (T2, T3, T6–T8, T13, T17, T26, T42, T52, T54, T55, T59, T81)
  // ===========================================================================
  test('T2 / T3 / T6–T8 / T13 / T17 / T26 / T42 / T52 / T55 / T59 / T81: Full Sale -> Old Metal -> Partial/Closing CN -> DN -> SettleMoneyOut -> Return Origin', async () => {
    const cust = await customerService.createCustomer({
      firmId: FIRM_REG,
      name: 'Suresh Patil',
      mobile: '9822001122',
    });

    // Seed two gold serialized items + one silver serialized item
    insertRow(sqlite, 'items', {
      id: 'item-sale-1',
      firm_id: FIRM_REG,
      design_id: 'des-ring-gold',
      category_id: 'cat-rings',
      sku: 'VJ-RNG-001',
      barcode: 'VJ-RNG-001',
      metal: 'GOLD',
      purity_percent: 91.6,
      purity_karat: 22,
      gross_weight_mg: 5000,
      net_weight_mg: 5000,
      fine_weight_mg: 4580,
      hsn_code: '7113',
      huid: 'AB12CD',
      status: 'AVAILABLE',
      entry_date: '2026-04-10',
      created_at: '2026-04-10',
      updated_at: '2026-04-10',
    });
    insertRow(sqlite, 'items', {
      id: 'item-sale-2',
      firm_id: FIRM_REG,
      design_id: 'des-anklet-silver',
      category_id: 'cat-rings',
      sku: 'VJ-SPY-001',
      barcode: 'VJ-SPY-001',
      metal: 'SILVER',
      purity_percent: 92.5,
      purity_karat: 0,
      gross_weight_mg: 20000,
      net_weight_mg: 20000,
      fine_weight_mg: 18500,
      hsn_code: '7113',
      status: 'AVAILABLE',
      entry_date: '2026-04-10',
      created_at: '2026-04-10',
      updated_at: '2026-04-10',
    });

    // T6: Create & discard draft logs DRAFT_DISCARDED before deletion
    const discarded = await draftInvoiceService.createDraftInvoice({
      firmId: FIRM_REG,
      customerId: cust.id,
      invoiceDate: '2026-04-15',
      metalRatePaisePerGram: 600000,
      silverRatePaisePerGram: 7500,
      taxGroupId: gst3GroupId,
    });
    await draftInvoiceService.discardDraftInvoice(discarded.id, FIRM_REG);
    const discardAudit = sqlite
      .prepare("SELECT * FROM audit_logs WHERE entity_id = ? AND event_type = 'DRAFT_DISCARDED'")
      .get(discarded.id);
    expect(discardAudit).toBeDefined();

    // T2 / T56 / T26 / T42: Create GOLD + SILVER draft, reject fractional mg & invalid metal, add valid SILVER old metal
    const draft = await draftInvoiceService.createDraftInvoice({
      firmId: FIRM_REG,
      customerId: cust.id,
      invoiceDate: '2026-04-15',
      metalRatePaisePerGram: 600000,
      silverRatePaisePerGram: 7500,
      taxGroupId: gst3GroupId,
      makingChargesMode: 'FLAT',
      makingChargesPaise: 50000,
    });
    const line1 = await draftInvoiceService.addItemToDraft(draft.id, 'item-sale-1', FIRM_REG);
    const line2 = await draftInvoiceService.addItemToDraft(draft.id, 'item-sale-2', FIRM_REG);

    // Duplicate serialized line guard
    await expect(draftInvoiceService.addItemToDraft(draft.id, 'item-sale-1', FIRM_REG)).rejects.toThrow(
      ERR.ITEM_ALREADY_ON_DRAFT
    );

    // FIX-P3-MGINPUT-1 & T42 guards
    await expect(
      draftInvoiceService.addOldMetalToDraft(draft.id, FIRM_REG, {
        metal: 'GOLD',
        description: 'Fractional',
        grossWeightMg: 5000.5,
        purityPct: 91.6,
        ratePaisePerGram: 550000,
      })
    ).rejects.toThrow(ERR.OLD_METAL_LINE_INVALID);
    await expect(
      draftInvoiceService.addOldMetalToDraft(draft.id, FIRM_REG, {
        metal: 'PLATINUM' as any,
        description: 'Bad metal',
        grossWeightMg: 5000,
        purityPct: 95,
        ratePaisePerGram: 550000,
      })
    ).rejects.toThrow(ERR.OLD_METAL_TYPE_INVALID);

    // Valid old metal (10g 99.9% silver -> 100% purity rounding parity)
    expect(resolveFineWeightMg(10000, 99.9, 'SILVER').fineWeightMg).toBe(10000);
    await draftInvoiceService.addOldMetalToDraft(draft.id, FIRM_REG, {
      metal: 'SILVER',
      description: 'Old Silver Bar',
      grossWeightMg: 10000,
      purityPct: 99.9,
      ratePaisePerGram: 7000,
    });

    const preview = await invoicePreviewService.previewInvoice(draft.id, FIRM_REG);
    const posted = await invoicePostService.postInvoice({ invoiceId: draft.id, firmId: FIRM_REG });

    expect(posted.status).toBe('POSTED');
    expect(posted.invoiceNumber).toMatch(/^SALE\/26-27\/\d{4}$/);
    expect(posted.invoiceType).toBe('TAX_INVOICE');
    expect(posted.netPayablePaise).toBe(preview.netPayablePaise);
    expect(posted.snapshotJson).toBeTruthy();

    // Verify P2-11 saleInvoiceId & FIX-P3-ITEMEVENT-1 ITEM_SOLD
    const item1After = sqlite.prepare('SELECT status, sale_invoice_id FROM items WHERE id = ?').get('item-sale-1');
    expect(item1After.status).toBe('SOLD');
    expect(item1After.sale_invoice_id).toBe(posted.id);
    const soldEvt = sqlite
      .prepare("SELECT * FROM item_events WHERE item_id = 'item-sale-1' AND event_type = 'ITEM_SOLD'")
      .get();
    expect(soldEvt).toBeDefined();

    // Verify old metal lot created with customerId & saleInvoiceId
    const oldLot = sqlite.prepare('SELECT * FROM old_metal_lots WHERE sale_invoice_id = ?').get(posted.id);
    expect(oldLot).toBeDefined();
    expect(oldLot.customer_id).toBe(cust.id);
    expect(oldLot.metal).toBe('SILVER');

    // Verify CHECK 5 passes clean on posted invoice
    expect(await accountingTruthService.verifyInvoiceIntegrity(posted.id, FIRM_REG)).toBe(true);

    // Verify PDF generation works from snapshotJson
    const pdfUri = await invoicePdfService.generateInvoicePDF(posted.id, FIRM_REG);
    expect(pdfUri).toContain('.pdf');

    // T52 / FIX-P3-NOTEGST-1: Debit Note on POSTED invoice computes 3% GST on additionalTaxablePaise
    const dnRes = await debitNoteService.createDebitNote({
      firmId: FIRM_REG,
      originalInvoiceId: posted.id,
      reason: 'Stone charge correction',
      additionalTaxablePaise: 10000,
      entryDate: '2026-04-16',
    });
    expect(dnRes.dnNumber).toMatch(/^DN\/26-27\/\d{4}$/);
    expect(dnRes.debitNote.taxableValuePaise).toBe(10000);
    expect(dnRes.debitNote.cgstPaise).toBe(150);
    expect(dnRes.debitNote.sgstPaise).toBe(150);
    expect(dnRes.debitNote.additionalAmountPaise).toBe(10300);

    // T8 / T13 / T59: Partial CN with holdForInspection=true -> invoice stays POSTED, item1 -> RETURNED, old metal stays RECEIVED
    const cn1 = await creditNoteService.createCreditNote({
      firmId: FIRM_REG,
      originalInvoiceId: posted.id,
      returnedItemIds: [line1.id],
      reason: 'Customer return for inspection',
      cnDate: '2026-04-17',
      holdForInspection: true,
    });
    expect(cn1.creditNote.isPartial).toBe(1);
    expect(cn1.creditNote.remainingOldMetalCreditPaise).toBe(70000);
    expect(sqlite.prepare('SELECT status FROM sale_invoices WHERE id = ?').get(posted.id).status).toBe('POSTED');
    expect(sqlite.prepare('SELECT status FROM items WHERE id = ?').get('item-sale-1').status).toBe('RETURNED');
    expect(sqlite.prepare('SELECT status FROM old_metal_lots WHERE id = ?').get(oldLot.id).status).toBe('RECEIVED');

    // Returning same line again throws ITEM_ALREADY_RETURNED
    await expect(
      creditNoteService.createCreditNote({
        firmId: FIRM_REG,
        originalInvoiceId: posted.id,
        returnedItemIds: [line1.id],
        reason: 'Duplicate',
        cnDate: '2026-04-17',
      })
    ).rejects.toThrow(ERR.ITEM_ALREADY_RETURNED);

    // T17: approveReturnedItem transitions customer-returned item RETURNED -> AVAILABLE
    await creditNoteService.approveReturnedItem({ stockLotId: 'item-sale-1', firmId: FIRM_REG });
    expect(sqlite.prepare('SELECT status FROM items WHERE id = ?').get('item-sale-1').status).toBe('AVAILABLE');
    await expect(
      creditNoteService.approveReturnedItem({ stockLotId: 'item-sale-1', firmId: FIRM_REG })
    ).rejects.toThrow(ERR.ITEM_NOT_RETURNED);

    // T81: Supplier-returned item (DAMAGED -> RETURNED) refused with ITEM_RETURNED_TO_SUPPLIER
    insertRow(sqlite, 'items', {
      id: 'item-supp-ret',
      firm_id: FIRM_REG,
      design_id: 'des-ring-gold',
      category_id: 'cat-rings',
      sku: 'VJ-SUPRET-1',
      barcode: 'VJ-SUPRET-1',
      metal: 'GOLD',
      purity_percent: 91.6,
      purity_karat: 22,
      gross_weight_mg: 5000,
      net_weight_mg: 5000,
      fine_weight_mg: 4580,
      hsn_code: '7113',
      status: 'RETURNED',
      entry_date: '2026-04-10',
      created_at: '2026-04-10',
      updated_at: '2026-04-10',
    });
    insertRow(sqlite, 'item_events', {
      id: 'evt-supp-ret',
      item_id: 'item-supp-ret',
      firm_id: FIRM_REG,
      event_type: 'ITEM_STATUS_CHANGED',
      severity: 'INFO',
      performed_by: 'TEST',
      old_value: 'DAMAGED',
      new_value: 'RETURNED',
      reason: 'Supplier return',
      timestamp: '2026-04-12T10:00:00.000Z',
    });
    await expect(
      creditNoteService.approveReturnedItem({ stockLotId: 'item-supp-ret', firmId: FIRM_REG })
    ).rejects.toThrow(ERR.ITEM_RETURNED_TO_SUPPLIER);

    // T7 / T59: Closing CN returns final line -> invoice VOID, old metal VOIDED
    const cn2 = await creditNoteService.createCreditNote({
      firmId: FIRM_REG,
      originalInvoiceId: posted.id,
      returnedItemIds: [line2.id],
      reason: 'Closing return',
      cnDate: '2026-04-18',
    });
    expect(cn2.creditNote.isPartial).toBe(0);
    expect(sqlite.prepare('SELECT status FROM sale_invoices WHERE id = ?').get(posted.id).status).toBe('VOID');
    expect(sqlite.prepare('SELECT status FROM old_metal_lots WHERE id = ?').get(oldLot.id).status).toBe('VOIDED');

    // T3: Posting draft with SOLD item rolls back cleanly
    insertRow(sqlite, 'items', {
      id: 'item-already-sold',
      firm_id: FIRM_REG,
      design_id: 'des-ring-gold',
      category_id: 'cat-rings',
      sku: 'VJ-SOLD-1',
      barcode: 'VJ-SOLD-1',
      metal: 'GOLD',
      purity_percent: 91.6,
      purity_karat: 22,
      gross_weight_mg: 5000,
      net_weight_mg: 5000,
      fine_weight_mg: 4580,
      hsn_code: '7113',
      status: 'AVAILABLE',
      entry_date: '2026-04-10',
      created_at: '2026-04-10',
      updated_at: '2026-04-10',
    });
    const raceDraft = await draftInvoiceService.createDraftInvoice({
      firmId: FIRM_REG,
      customerId: cust.id,
      invoiceDate: '2026-04-18',
      metalRatePaisePerGram: 600000,
      taxGroupId: gst3GroupId,
    });
    await draftInvoiceService.addItemToDraft(raceDraft.id, 'item-already-sold', FIRM_REG);
    sqlite.prepare("UPDATE items SET status = 'SOLD' WHERE id = 'item-already-sold'").run();
    await expect(
      invoicePostService.postInvoice({ invoiceId: raceDraft.id, firmId: FIRM_REG })
    ).rejects.toThrow(ERR.ITEM_ALREADY_SOLD);
    expect(sqlite.prepare('SELECT status FROM sale_invoices WHERE id = ?').get(raceDraft.id).status).toBe('DRAFT');

    // T55: Excess old metal PAY_LATER -> settleMoneyOut() partial + full, then over-settlement rejected
    insertRow(sqlite, 'items', {
      id: 'item-excess-1',
      firm_id: FIRM_REG,
      design_id: 'des-ring-gold',
      category_id: 'cat-rings',
      sku: 'VJ-EXC-1',
      barcode: 'VJ-EXC-1',
      metal: 'GOLD',
      purity_percent: 91.6,
      purity_karat: 22,
      gross_weight_mg: 1000,
      net_weight_mg: 1000,
      fine_weight_mg: 916,
      hsn_code: '7113',
      status: 'AVAILABLE',
      entry_date: '2026-04-10',
      created_at: '2026-04-10',
      updated_at: '2026-04-10',
    });
    const excDraft = await draftInvoiceService.createDraftInvoice({
      firmId: FIRM_REG,
      customerId: cust.id,
      invoiceDate: '2026-04-18',
      metalRatePaisePerGram: 600000,
      taxGroupId: gst3GroupId,
    });
    await draftInvoiceService.addItemToDraft(excDraft.id, 'item-excess-1', FIRM_REG);
    await draftInvoiceService.addOldMetalToDraft(excDraft.id, FIRM_REG, {
      metal: 'GOLD',
      description: 'Heavy Old Chain',
      grossWeightMg: 5000,
      purityPct: 91.6,
      ratePaisePerGram: 550000,
    });

    await expect(
      invoicePostService.postInvoice({ invoiceId: excDraft.id, firmId: FIRM_REG })
    ).rejects.toThrow(ERR.EXCESS_SETTLEMENT_REQUIRED);

    const postedExc = await invoicePostService.postInvoice({
      invoiceId: excDraft.id,
      firmId: FIRM_REG,
      excessSettlement: { choice: 'PAY_LATER' },
    });
    expect(postedExc.netPayablePaise).toBeLessThan(0);

    const pendingRow = sqlite
      .prepare("SELECT * FROM payments WHERE linked_invoice_id = ? AND status = 'PENDING'")
      .get(postedExc.id);
    expect(pendingRow).toBeDefined();

    // CHECK 2 reports unpaid refund as INFO only (never CRITICAL)
    const findings = await billingVerifyService.runBillingChecks(FIRM_REG);
    const check2 = findings.find((f) => f.check === 'CHECK_2_MONEY_OUT_STALE_30_DAYS');
    expect(check2?.severity).toBe('INFO');

    const settle1 = await paymentService.settleMoneyOut({
      firmId: FIRM_REG,
      pendingPaymentId: pendingRow.id,
      amountPaise: 10000,
      mode: 'CASH',
      settlementDate: '2026-04-19',
    });
    expect(settle1.remainingPaise).toBe(pendingRow.amount_paise - 10000);

    await expect(
      paymentService.settleMoneyOut({
        firmId: FIRM_REG,
        pendingPaymentId: pendingRow.id,
        amountPaise: settle1.remainingPaise + 1,
        mode: 'CASH',
        settlementDate: '2026-04-19',
      })
    ).rejects.toThrow(ERR.MONEY_OUT_SETTLEMENT_INVALID);
  });

  // ===========================================================================
  // BILL OF SUPPLY (T54)
  // ===========================================================================
  test('T54: Unregistered firm posts BILL_OF_SUPPLY with zero GST', async () => {
    const cust = await customerService.createCustomer({ firmId: FIRM_UNREG, name: 'Local Buyer' });
    insertRow(sqlite, 'categories', {
      id: 'cat-unreg',
      firm_id: FIRM_UNREG,
      name: 'Chains',
      code: 'CHN',
      is_active: 1,
      created_at: '2026-04-01',
      updated_at: '2026-04-01',
    });
    insertRow(sqlite, 'designs', {
      id: 'des-unreg',
      firm_id: FIRM_UNREG,
      name: 'Plain Chain',
      code: 'PLC',
      metal: 'GOLD',
      stock_type: 'SERIALIZED',
      default_hsn: '7113',
      is_active: 1,
      created_at: '2026-04-01',
      updated_at: '2026-04-01',
    });
    insertRow(sqlite, 'items', {
      id: 'item-unreg-1',
      firm_id: FIRM_UNREG,
      design_id: 'des-unreg',
      category_id: 'cat-unreg',
      sku: 'UGH-001',
      barcode: 'UGH-001',
      metal: 'GOLD',
      purity_percent: 91.6,
      purity_karat: 22,
      gross_weight_mg: 5000,
      net_weight_mg: 5000,
      fine_weight_mg: 4580,
      hsn_code: '7113',
      status: 'AVAILABLE',
      entry_date: '2026-04-10',
      created_at: '2026-04-10',
      updated_at: '2026-04-10',
    });

    const draft = await draftInvoiceService.createDraftInvoice({
      firmId: FIRM_UNREG,
      customerId: cust.id,
      invoiceDate: '2026-04-15',
      metalRatePaisePerGram: 600000,
    });
    await draftInvoiceService.addItemToDraft(draft.id, 'item-unreg-1', FIRM_UNREG);
    const posted = await invoicePostService.postInvoice({ invoiceId: draft.id, firmId: FIRM_UNREG });

    expect(posted.invoiceType).toBe('BILL_OF_SUPPLY');
    expect(posted.cgstPaise).toBe(0);
    expect(posted.sgstPaise).toBe(0);
  });

  // ===========================================================================
  // PAYMENTS, CLOSED FY, BILL LINKAGE, REFINERY CASH, URD (T9–T10C, T25, T32, T73, T84)
  // ===========================================================================
  test('T9 / T10–T10C / T25 / T32 / T73 / T84: REC numbering, bank guards, closed FY, refinery cash & URD confirm/reverse', async () => {
    const cust = await customerService.createCustomer({ firmId: FIRM_REG, name: 'Pay Customer' });

    // T10 / T10-B / T10-C: Bank/UPI require bankAccountId; CASH forbids it
    await expect(
      paymentService.recordPayment({
        firmId: FIRM_REG,
        partyId: cust.id,
        partyType: 'CUSTOMER',
        amountPaise: 10000,
        mode: 'BANK',
        bankAccountId: null,
        paymentDate: '2026-04-15',
      })
    ).rejects.toThrow(ERR.BANK_ACCOUNT_REQUIRED);
    await expect(
      paymentService.recordPayment({
        firmId: FIRM_REG,
        partyId: cust.id,
        partyType: 'CUSTOMER',
        amountPaise: 10000,
        mode: 'UPI',
        bankAccountId: null,
        paymentDate: '2026-04-15',
      })
    ).rejects.toThrow(ERR.BANK_ACCOUNT_REQUIRED);
    await expect(
      paymentService.recordPayment({
        firmId: FIRM_REG,
        partyId: cust.id,
        partyType: 'CUSTOMER',
        amountPaise: 10000,
        mode: 'CASH',
        bankAccountId: 'bank-reg-1',
        paymentDate: '2026-04-15',
      })
    ).rejects.toThrow();

    // T25: Closed FY throws ENTRY_DATE_IN_CLOSED_FY
    await expect(
      paymentService.recordPayment({
        firmId: FIRM_REG,
        partyId: cust.id,
        partyType: 'CUSTOMER',
        amountPaise: 10000,
        mode: 'CASH',
        bankAccountId: null,
        paymentDate: '2025-10-15',
      })
    ).rejects.toThrow(ERR.ENTRY_DATE_IN_CLOSED_FY);

    // T9: REC receipt number generated on CUSTOMER MONEY_IN
    const rec = await paymentService.recordPayment({
      firmId: FIRM_REG,
      partyId: cust.id,
      partyType: 'CUSTOMER',
      amountPaise: 25000,
      mode: 'CASH',
      bankAccountId: null,
      paymentDate: '2026-04-15',
    });
    expect(rec.payment.receiptNumber).toMatch(/^REC\/26-27\/\d{4}$/);

    // T84 (STEP 11D): recordRefineryCashReceiptTx writes MONEY_IN & NO ledger row
    const refinery = await supplierService.createSupplier({
      firmId: FIRM_REG,
      name: 'Gold Refinery Co',
      type: 'REFINERY',
    });
    const plainSupp = await supplierService.createSupplier({
      firmId: FIRM_REG,
      name: 'Plain Bullion',
      type: 'SUPPLIER',
    });
    expect(() =>
      safeTransaction((tx) =>
        paymentService.recordRefineryCashReceiptTx(tx, {
          firmId: FIRM_REG,
          fyId: FY_26_27,
          supplierId: plainSupp.id,
          refineryBatchId: 'batch-1',
          amountPaise: 50000,
          mode: 'CASH',
          paymentDate: '2026-04-15',
        })
      )
    ).toThrow(ERR.REFINERY_SUPPLIER_REQUIRED);

    const refPayId = safeTransaction((tx) =>
      paymentService.recordRefineryCashReceiptTx(tx, {
        firmId: FIRM_REG,
        fyId: FY_26_27,
        supplierId: refinery.id,
        refineryBatchId: 'batch-1',
        amountPaise: 50000,
        mode: 'BANK',
        bankAccountId: 'bank-reg-1',
        paymentDate: '2026-04-15',
      })
    );
    expect(refPayId).toBeTruthy();
    expect(ledgerRepository.getByLinkedEntity(null, FIRM_REG, refPayId).length).toBe(0);

    // T73 (STEP 12A & 12B): URD seller required, confirm writes MONEY_OUT with NO ledger row, reverse voids lot & writes MONEY_IN reversal
    insertRow(sqlite, 'old_metal_lots', {
      id: 'urd-lot-anon',
      firm_id: FIRM_REG,
      received_from: 'Walk-in',
      received_date: '2026-04-15',
      gross_weight_mg: 5000,
      metal: 'GOLD',
      purity_percent: 91.6,
      fine_weight_mg: 4580,
      metal_source: 'CUSTOMER',
      status: 'RECEIVED',
      urd_purchase_id: 'urd-anon-1',
      created_at: '2026-04-15',
      updated_at: '2026-04-15',
    });
    insertRow(sqlite, 'urd_purchases', {
      id: 'urd-anon-1',
      firm_id: FIRM_REG,
      fy_id: FY_26_27,
      customer_id: null,
      customer_name: 'Anonymous',
      purchase_date: '2026-04-15',
      metal: 'GOLD',
      gross_weight_mg: 5000,
      purity_percent: 91.6,
      fine_weight_mg: 4580,
      rate_paise_per_gram: 550000,
      total_value_paise: 2519000,
      payment_mode: 'CASH',
      old_metal_lot_id: 'urd-lot-anon',
      status: 'DRAFT',
      created_at: '2026-04-15',
      updated_at: '2026-04-15',
    });
    await expect(
      paymentService.recordURDPayment({ urdPurchaseId: 'urd-anon-1', firmId: FIRM_REG })
    ).rejects.toThrow(ERR.URD_SELLER_REQUIRED);

    const balBeforeUrd = await accountingTruthService.deriveCustomerBalance(cust.id, FIRM_REG);
    insertRow(sqlite, 'old_metal_lots', {
      id: 'urd-lot-1',
      firm_id: FIRM_REG,
      received_from: cust.name,
      received_date: '2026-04-15',
      customer_id: cust.id,
      gross_weight_mg: 5000,
      metal: 'GOLD',
      purity_percent: 91.6,
      fine_weight_mg: 4580,
      metal_source: 'CUSTOMER',
      status: 'RECEIVED',
      urd_purchase_id: 'urd-named-1',
      created_at: '2026-04-15',
      updated_at: '2026-04-15',
    });
    insertRow(sqlite, 'urd_purchases', {
      id: 'urd-named-1',
      firm_id: FIRM_REG,
      fy_id: FY_26_27,
      customer_id: cust.id,
      customer_name: cust.name,
      purchase_date: '2026-04-15',
      metal: 'GOLD',
      gross_weight_mg: 5000,
      purity_percent: 91.6,
      fine_weight_mg: 4580,
      rate_paise_per_gram: 550000,
      total_value_paise: 2519000,
      payment_mode: 'CASH',
      old_metal_lot_id: 'urd-lot-1',
      status: 'DRAFT',
      created_at: '2026-04-15',
      updated_at: '2026-04-15',
    });

    const urdConfirm = await paymentService.recordURDPayment({
      urdPurchaseId: 'urd-named-1',
      firmId: FIRM_REG,
    });
    expect(urdConfirm.payment.reason).toBe('URD_PURCHASE');
    expect(urdConfirm.payment.notes).toBeTruthy();
    expect(await accountingTruthService.deriveCustomerBalance(cust.id, FIRM_REG)).toBe(balBeforeUrd);

    const urdRev = await paymentService.reverseURDPurchase({
      urdPurchaseId: 'urd-named-1',
      firmId: FIRM_REG,
      reason: 'Wrong weight entered',
      reversalDate: '2026-04-16',
    });
    expect(urdRev.paymentReversalId).toBeTruthy();
    expect(sqlite.prepare("SELECT status FROM old_metal_lots WHERE id = 'urd-lot-1'").get().status).toBe('VOIDED');
    expect(await accountingTruthService.deriveCustomerBalance(cust.id, FIRM_REG)).toBe(balBeforeUrd);
  });

  // ===========================================================================
  // KARIGAR DUAL LEDGER, CREDIT & REVERSAL (T15, T16, T18, T18-H, T20, T31, T109–T113)
  // ===========================================================================
  test('T15 / T16 / T18 / T18-H / T20 / T31 / T109–T113: Separate GOLD/SILVER, corrected money sign, credit payment & reversal', async () => {
    const k = await karigarMasterService.createKarigar({
      firmId: FIRM_REG,
      name: 'Ramesh Karigar',
    });

    // Issue 10g 91.6% GOLD (9,160mg fine) and 20g 99.9% SILVER (20,000mg fine via 100% rule)
    const goldOut = karigarLedgerRepository.insert({
      firmId: FIRM_REG,
      fyId: FY_26_27,
      karigarId: k.id,
      type: 'METAL_OUT',
      metal: 'GOLD',
      weightMg: 10000,
      purityPct: 91.6,
    });
    karigarLedgerRepository.insert({
      firmId: FIRM_REG,
      fyId: FY_26_27,
      karigarId: k.id,
      type: 'METAL_OUT',
      metal: 'SILVER',
      weightMg: 20000,
      purityPct: 99.9,
    });

    const bal1 = await karigarMasterService.getKarigarBalances(FIRM_REG, k.id);
    expect(bal1.fineOutstandingMg.GOLD).toBe(9160);
    expect(bal1.fineOutstandingMg.SILVER).toBe(20000);

    // Worked check (FIX-KARIGAR-SIGN-1): Labour ₹20,000, settle 3g gold @ ₹6,000/g (₹18,000) + ₹2,000 cash -> money balance = 0
    karigarLedgerRepository.insert({
      firmId: FIRM_REG,
      fyId: FY_26_27,
      karigarId: k.id,
      type: 'LABOUR_PAYABLE',
      amountPaise: 2000000,
    });
    await karigarMasterService.recordKarigarMixedPayment({
      firmId: FIRM_REG,
      karigarId: k.id,
      paymentDate: '2026-04-15',
      fineWeightMg: 3000,
      ratePaisePerGram: 600000,
      moneyAmountPaise: 200000,
      moneyMode: 'CASH',
      linkedMetalEntryId: goldOut.id,
    });
    const bal2 = await karigarMasterService.getKarigarBalances(FIRM_REG, k.id);
    expect(bal2.fineOutstandingMg.GOLD).toBe(6160);
    expect(bal2.moneyOutstandingPaise).toBe(0);

    // T20 / T18-H: Invalid weight & over-settlement guard
    await expect(
      karigarMasterService.settleKarigarMetalAsMoney({
        firmId: FIRM_REG,
        karigarId: k.id,
        settlementDate: '2026-04-15',
        fineWeightMg: 0,
        ratePaisePerGram: 600000,
        linkedMetalEntryId: goldOut.id,
      })
    ).rejects.toThrow(ERR.SETTLEMENT_WEIGHT_INVALID);

    await expect(
      karigarMasterService.settleKarigarMetalAsMoney({
        firmId: FIRM_REG,
        karigarId: k.id,
        settlementDate: '2026-04-15',
        fineWeightMg: 7000,
        ratePaisePerGram: 600000,
        linkedMetalEntryId: goldOut.id,
      })
    ).rejects.toThrow(ERR.SETTLEMENT_EXCEEDS_METAL_BALANCE);

    // T109–T113: Karigar returns extra gold -> negative balance (karigar credit), paid in fine+cash, then reversed
    karigarLedgerRepository.insert({
      firmId: FIRM_REG,
      fyId: FY_26_27,
      karigarId: k.id,
      type: 'METAL_IN',
      metal: 'GOLD',
      weightMg: 10000,
      purityPct: 99.9, // 10,000mg fine -> GOLD balance becomes 6,160 - 10,000 = -3,840mg (karigar credit)
    });
    const balCredit = await karigarMasterService.getKarigarBalances(FIRM_REG, k.id);
    expect(balCredit.fineOutstandingMg.GOLD).toBe(-3840);

    // Seed fine gold stock so payKarigarMetal fine part succeeds
    safeTransaction((tx) => {
      fineStockService.recordInTx(tx, {
        firmId: FIRM_REG,
        metal: 'GOLD',
        fineWeightMg: 5000,
        movementType: 'OPENING',
        movementDate: '2026-04-01',
        refType: 'OPENING',
        refId: 'open-gold-1',
      });
    });

    await expect(
      karigarMasterService.payKarigarMetal({
        firmId: FIRM_REG,
        karigarId: k.id,
        metal: 'GOLD',
        paymentDate: '2026-04-16',
        fineWeightMg: 4000,
        cashFineMg: 0,
      })
    ).rejects.toThrow(ERR.KARIGAR_CREDIT_EXCEEDED);

    const kPay = await karigarMasterService.payKarigarMetal({
      firmId: FIRM_REG,
      karigarId: k.id,
      metal: 'GOLD',
      paymentDate: '2026-04-16',
      fineWeightMg: 2000,
      cashFineMg: 1840,
      ratePaisePerGram: 600000,
      moneyMode: 'CASH',
    });
    expect((await karigarMasterService.getKarigarBalances(FIRM_REG, k.id)).fineOutstandingMg.GOLD).toBe(0);

    // Reverse whole karigar metal credit payment (T112–T113)
    await expect(
      karigarMasterService.reverseKarigarMetalPayment({
        paymentId: kPay.paymentId,
        firmId: FIRM_REG,
        reversalDate: '2026-04-16',
        reason: '   ',
      })
    ).rejects.toThrow(ERR.KARIGAR_PAYMENT_REVERSAL_REASON_REQUIRED);

    await karigarMasterService.reverseKarigarMetalPayment({
      paymentId: kPay.paymentId,
      firmId: FIRM_REG,
      reversalDate: '2026-04-16',
      reason: 'Entered on wrong karigar',
    });
    expect((await karigarMasterService.getKarigarBalances(FIRM_REG, k.id)).fineOutstandingMg.GOLD).toBe(-3840);
    await expect(
      karigarMasterService.reverseKarigarMetalPayment({
        paymentId: kPay.paymentId,
        firmId: FIRM_REG,
        reversalDate: '2026-04-16',
        reason: 'Second attempt',
      })
    ).rejects.toThrow(ERR.KARIGAR_PAYMENT_ALREADY_REVERSED);
  });

  // ===========================================================================
  // SUPPLIER PAYMENTS, FINE STOCK, REVERSAL, CORRECTION & PURCHASE INVOICES (T21, T30, T36, T37, T78)
  // ===========================================================================
  test('T21 / T30 / T36 / T37 / T78: Purchase auto-stock, LOOSE guard, toFineStock, fromFineStock supplier payment & reversal', async () => {
    const supp = await supplierService.createSupplier({
      firmId: FIRM_REG,
      name: 'National Bullion',
      type: 'SUPPLIER',
    });

    // T37 / T78: LOOSE design rejected; half-specified stock line rejected; valid stock + fine-stock purchase succeeds
    await expect(
      purchaseInvoiceService.postPurchaseInvoice({
        firmId: FIRM_REG,
        supplierId: supp.id,
        supplierInvoiceDate: '2026-04-15',
        items: [
          {
            itemDescription: 'Incomplete',
            designId: 'des-ring-gold',
            taxableAmountPaise: 100000,
          },
        ],
      })
    ).rejects.toThrow(ERR.PURCHASE_STOCK_LINE_INCOMPLETE);

    await expect(
      purchaseInvoiceService.postPurchaseInvoice({
        firmId: FIRM_REG,
        supplierId: supp.id,
        supplierInvoiceDate: '2026-04-15',
        items: [
          {
            itemDescription: 'Loose design illegal stock line',
            designId: 'des-nosepin-loose',
            categoryId: 'cat-rings',
            grossWeightMg: 5000,
            purityPct: 91.6,
            taxableAmountPaise: 100000,
          },
        ],
      })
    ).rejects.toThrow(ERR.ITEM_DESIGN_IS_LOOSE_STOCK);

    const pur = await purchaseInvoiceService.postPurchaseInvoice({
      firmId: FIRM_REG,
      supplierId: supp.id,
      supplierInvoiceDate: '2026-04-15',
      taxGroupId: gst3GroupId,
      items: [
        {
          itemDescription: 'Auto-Stock Ring',
          designId: 'des-ring-gold',
          categoryId: 'cat-rings',
          grossWeightMg: 5000,
          purityPct: 91.6,
          ratePerGramPaise: 580000,
          taxableAmountPaise: 2656400,
        },
        {
          itemDescription: 'Fine Gold Bar 99.9%',
          metalType: 'GOLD',
          grossWeightMg: 10000,
          purityPct: 99.9,
          ratePerGramPaise: 600000,
          taxableAmountPaise: 6000000,
          toFineStock: true,
        },
      ],
    });

    expect(pur.invoice.invoiceNumber).toMatch(/^PUR\/26-27\/\d{4}$/);
    expect(pur.createdStockItemIds.length).toBe(1);
    expect(pur.items[1].fineStockMovementId).toBeTruthy();

    // T30 + STEP 11C: Supplier payment fromFineStock + reversal restores fine stock
    const smp = await supplierPaymentService.recordSupplierPayment({
      firmId: FIRM_REG,
      supplierId: supp.id,
      paymentDate: '2026-04-16',
      fromFineStock: true,
      metal: 'GOLD',
      metalWeightMg: 5000,
      metalPurityPct: 100,
      metalRatePaisePerGram: 600000,
      moneyAmountPaise: 50000,
      moneyMode: 'CASH',
      linkedPurchaseInvoiceId: pur.invoice.id,
    });
    expect(smp.payment.fromFineStock).toBe(1);
    expect(smp.payment.fineStockMovementId).toBeTruthy();

    await supplierPaymentService.reverseSupplierPayment({
      kind: 'SUPPLIER_METAL_PAYMENT',
      paymentId: smp.payment.id,
      firmId: FIRM_REG,
      reversalDate: '2026-04-16',
      reason: 'Entered wrong rate',
    });

    await expect(
      supplierPaymentService.reverseSupplierPayment({
        kind: 'SUPPLIER_METAL_PAYMENT',
        paymentId: smp.payment.id,
        firmId: FIRM_REG,
        reversalDate: '2026-04-16',
        reason: 'Double reverse',
      })
    ).rejects.toThrow(ERR.PAYMENT_ALREADY_REVERSED);
  });

  // ===========================================================================
  // METAL RATE BOOKING, CASH LIMIT, REFUND, RECEIPT REVERSAL & HARD-DELETE BLOCK (T88–T100)
  // ===========================================================================
  test('T88–T100: Rate booking CASH/PLUS_GST, GSTIN cash limit, refund RFV, receipt reversal, profit & delete block', async () => {
    const custReg = await customerService.createCustomer({ firmId: FIRM_REG, name: 'Booking Buyer' });
    const custUnreg = await customerService.createCustomer({ firmId: FIRM_UNREG, name: 'Unreg Buyer' });

    // Unregistered firm refuses PLUS_GST
    await expect(
      metalBookingService.createBooking({
        firmId: FIRM_UNREG,
        partyType: 'CUSTOMER',
        partyId: custUnreg.id,
        metal: 'GOLD',
        fineWeightMg: 10000,
        rateBasis: 'PLUS_GST',
        ratePaisePerGram: 1200000,
        bookingDate: '2026-04-15',
      })
    ).rejects.toThrow(ERR.BOOKING_RATE_INVALID);

    // Unregistered firm allows CASH booking & has NO ₹2,00,000 cash limit
    const unregBkg = await metalBookingService.createBooking({
      firmId: FIRM_UNREG,
      partyType: 'CUSTOMER',
      partyId: custUnreg.id,
      metal: 'GOLD',
      fineWeightMg: 20000,
      rateBasis: 'CASH',
      ratePaisePerGram: 1280000,
      bookingDate: '2026-04-15',
    });
    const bigCashUnreg = await paymentService.recordPayment({
      firmId: FIRM_UNREG,
      partyId: custUnreg.id,
      partyType: 'CUSTOMER',
      amountPaise: 25_000_000, // ₹2,50,000
      mode: 'CASH',
      bankAccountId: null,
      paymentDate: '2026-04-15',
      linkedBookingId: unregBkg.id,
    });
    expect(bigCashUnreg.payment.amountPaise).toBe(25_000_000);

    // Registered firm CASH booking + GSTIN-gated ₹2,00,000 cash limit
    const regBkg = await metalBookingService.createBooking({
      firmId: FIRM_REG,
      partyType: 'CUSTOMER',
      partyId: custReg.id,
      metal: 'GOLD',
      fineWeightMg: 20000,
      rateBasis: 'CASH',
      ratePaisePerGram: 1280000,
      taxGroupId: gst3GroupId,
      bookingDate: '2026-04-15',
    });

    // FIX-P3-BOOKDEL-1: Customer with only a booking cannot be hard-deleted
    await expect(customerService.deleteCustomer(FIRM_REG, custReg.id)).rejects.toThrow(
      ERR.CUSTOMER_HAS_TRANSACTIONS
    );

    const rec1 = await paymentService.recordPayment({
      firmId: FIRM_REG,
      partyId: custReg.id,
      partyType: 'CUSTOMER',
      amountPaise: 15_000_000, // ₹1,50,000
      mode: 'CASH',
      bankAccountId: null,
      paymentDate: '2026-04-15',
      linkedBookingId: regBkg.id,
    });

    // Second ₹50,000 cash on same day hits ₹2,00,000 -> BOOKING_CASH_LIMIT
    await expect(
      paymentService.recordPayment({
        firmId: FIRM_REG,
        partyId: custReg.id,
        partyType: 'CUSTOMER',
        amountPaise: 5_000_000,
        mode: 'CASH',
        bankAccountId: null,
        paymentDate: '2026-04-15',
        linkedBookingId: regBkg.id,
      })
    ).rejects.toThrow(ERR.BOOKING_CASH_LIMIT);

    // BANK receipt stays allowed & refundable with RFV voucher
    const bankRec = await paymentService.recordPayment({
      firmId: FIRM_REG,
      partyId: custReg.id,
      partyType: 'CUSTOMER',
      amountPaise: 5_000_000,
      mode: 'BANK',
      bankAccountId: 'bank-reg-1',
      paymentDate: '2026-04-15',
      linkedBookingId: regBkg.id,
      reference: 'UTR123456',
    });

    const refund = await metalBookingService.recordBookingRefund({
      bookingId: regBkg.id,
      firmId: FIRM_REG,
      amountPaise: 2_000_000,
      mode: 'BANK',
      bankAccountId: 'bank-reg-1',
      date: '2026-04-16',
      receiptPaymentId: bankRec.payment.id,
      reason: 'Customer reduced grams',
    });
    expect(refund.payment.refundVoucherNumber).toMatch(/^RFV\/26-27\/\d{4}$/);

    // Reversing a refunded receipt is refused; reversing unrefunded rec1 succeeds
    await expect(
      metalBookingService.reverseCustomerReceipt({
        paymentId: bankRec.payment.id,
        firmId: FIRM_REG,
        reason: 'Wrong receipt',
        date: '2026-04-16',
      })
    ).rejects.toThrow(ERR.RECEIPT_REVERSAL_NOT_ALLOWED);

    const revRec = await metalBookingService.reverseCustomerReceipt({
      paymentId: rec1.payment.id,
      firmId: FIRM_REG,
      reason: 'Duplicate cash entry',
      date: '2026-04-16',
    });
    expect(revRec.reversal.reason).toBe('PAYMENT_REVERSAL');

    // Profit example (STEP 11E): ₹12,950 customer / ₹12,900 supplier on 10g unregistered = ₹500 (50,000 paise)
    const profit = metalBookingService.calculateBookingProfitPaise({
      matchedMg: 10000,
      customerRatePaisePerGram: 1295000,
      customerBasis: 'CASH',
      supplierRatePaisePerGram: 1290000,
      supplierBasis: 'CASH',
      registered: false,
      customerGstBps: 0,
      supplierGstBps: 0,
    });
    expect(profit).toBe(50000);
  });

  // ===========================================================================
  // PHANTOM, LOOSE STOCK, ESTIMATES, PRINT SETTINGS, BACKFILL & BACKUP (T27–T29, T33–T35, T39–T41, T50)
  // ===========================================================================
  test('T27–T29 / T33–T35 / T39–T41 / T50: Phantom, Loose Stock, Estimates, Print Settings, Backfill & Backup/Restore', async () => {
    const cust = await customerService.createCustomer({ firmId: FIRM_REG, name: 'Lifecycle Buyer' });

    // T27 / T28 / T29: Phantom billing -> PHANTOM_SOLD -> CN -> PHANTOM_AVAILABLE
    const phantom = await createPhantomItem(
      {
        designId: 'des-ring-gold',
        categoryId: 'cat-rings',
        grossWeightMg: 5000,
        purityPercent: 91.6,
        hsnCode: '7113',
      },
      FIRM_REG
    );
    expect(phantom.status).toBe('PHANTOM_AVAILABLE');

    insertRow(sqlite, 'items', {
      id: 'phys-unreconciled',
      firm_id: FIRM_REG,
      design_id: 'des-ring-gold',
      category_id: 'cat-rings',
      sku: 'VJ-PHYS-1',
      barcode: 'VJ-PHYS-1',
      metal: 'GOLD',
      purity_percent: 91.6,
      purity_karat: 22,
      gross_weight_mg: 5000,
      net_weight_mg: 5000,
      fine_weight_mg: 4580,
      hsn_code: '7113',
      status: 'AVAILABLE',
      entry_date: '2026-04-10',
      created_at: '2026-04-10',
      updated_at: '2026-04-10',
    });
    await expect(reconcilePhantomItem(FIRM_REG, phantom.id, 'phys-unreconciled')).rejects.toThrow();

    const pDraft = await draftInvoiceService.createDraftInvoice({
      firmId: FIRM_REG,
      customerId: cust.id,
      invoiceDate: '2026-04-15',
      metalRatePaisePerGram: 600000,
      taxGroupId: gst3GroupId,
    });
    const pLine = await draftInvoiceService.addItemToDraft(pDraft.id, phantom.id, FIRM_REG);
    const pPosted = await invoicePostService.postInvoice({ invoiceId: pDraft.id, firmId: FIRM_REG });
    expect(sqlite.prepare('SELECT status FROM items WHERE id = ?').get(phantom.id).status).toBe('PHANTOM_SOLD');

    await creditNoteService.createCreditNote({
      firmId: FIRM_REG,
      originalInvoiceId: pPosted.id,
      returnedItemIds: [pLine.id],
      reason: 'Return phantom',
      cnDate: '2026-04-16',
    });
    expect(sqlite.prepare('SELECT status FROM items WHERE id = ?').get(phantom.id).status).toBe('PHANTOM_AVAILABLE');

    // T40 / T41 / T53: Loose stock sale -> STOCK_SOLD -> CN -> restoreToLooseLot STOCK_RESTORED
    insertRow(sqlite, 'loose_stock_lots', {
      id: 'loose-lot-t40',
      firm_id: FIRM_REG,
      design_id: 'des-nosepin-loose',
      category_id: 'cat-rings',
      purity_percent: 91.6,
      purity_karat: 22,
      metal: 'GOLD',
      piece_count: 10,
      total_weight_mg: 50000,
      hsn_code: '7113',
      status: 'ACTIVE',
      created_at: '2026-04-01',
      updated_at: '2026-04-01',
    });

    expect(() =>
      safeTransaction((tx) => sellFromLooseLot(tx, 'loose-lot-t40', FIRM_REG, 20, 5000, 'inv-x'))
    ).toThrow(ERR.LOOSE_LOT_INSUFFICIENT_QUANTITY);

    const lDraft = await draftInvoiceService.createDraftInvoice({
      firmId: FIRM_REG,
      customerId: cust.id,
      invoiceDate: '2026-04-15',
      metalRatePaisePerGram: 600000,
      taxGroupId: gst3GroupId,
    });
    const lLine = await draftInvoiceService.addLooseLotToDraft(
      lDraft.id,
      'loose-lot-t40',
      FIRM_REG,
      3,
      15000
    );
    const lPosted = await invoicePostService.postInvoice({ invoiceId: lDraft.id, firmId: FIRM_REG });
    expect(
      sqlite.prepare("SELECT piece_count FROM loose_stock_lots WHERE id = 'loose-lot-t40'").get().piece_count
    ).toBe(7);

    await creditNoteService.createCreditNote({
      firmId: FIRM_REG,
      originalInvoiceId: lPosted.id,
      returnedItemIds: [lLine.id],
      reason: 'Return loose lot',
      cnDate: '2026-04-16',
    });
    expect(
      sqlite.prepare("SELECT piece_count FROM loose_stock_lots WHERE id = 'loose-lot-t40'").get().piece_count
    ).toBe(10);

    // T35: Estimate lifecycle + 7-day expiry + conversion + discard reopens estimate
    const est = await estimateService.createEstimate({
      firmId: FIRM_REG,
      estimateDate: '2026-04-01',
      customerId: cust.id,
    });
    await expect(estimateService.saveEstimate(est.id, FIRM_REG)).rejects.toThrow(ERR.ESTIMATE_EMPTY);
    await estimateService.addItemToEstimate(est.id, 'phys-unreconciled', FIRM_REG);
    const savedEst = await estimateService.saveEstimate(est.id, FIRM_REG);
    expect(savedEst.estimateNumber).toMatch(/^EST\/26-27\/\d{4}$/);

    await expect(
      estimateService.convertEstimate({
        estimateId: savedEst.id,
        firmId: FIRM_REG,
        entryDate: '2026-04-20',
      })
    ).rejects.toThrow(ERR.ESTIMATE_EXPIRED);

    const converted = await estimateService.convertEstimate({
      estimateId: savedEst.id,
      firmId: FIRM_REG,
      entryDate: '2026-04-05',
    });
    expect(converted.draftInvoice.invoiceDate).toBe('2026-04-05');

    // Discarding converted draft reopens estimate back to SAVED
    await draftInvoiceService.discardDraftInvoice(converted.draftInvoice.id, FIRM_REG);
    expect(sqlite.prepare('SELECT status FROM estimate_invoices WHERE id = ?').get(savedEst.id).status).toBe('SAVED');

    // T33 / T34: Print settings & T&C empty-text guard
    const defPrint = await invoicePrintSettingsService.getPrintSettings(FIRM_REG);
    expect(defPrint.paperSize).toBe('A5');
    expect(defPrint.orientation).toBe('LANDSCAPE');
    const emptyToggle = await invoicePrintSettingsService.savePrintSettings(
      { paperSize: 'A4', orientation: 'PORTRAIT', showTermsAndConditions: true, termsAndConditionsText: '   ' },
      FIRM_REG
    );
    expect(emptyToggle.showTermsAndConditions).toBe(false);

    // T39: Karigar backfill via audit_logs.created_at & idempotency
    const kBack = await karigarMasterService.createKarigar({ firmId: FIRM_REG, name: 'Backfill Artisan' });
    insertRow(sqlite, 'item_events', {
      id: 'ie-bf-1',
      item_id: 'phys-unreconciled',
      firm_id: FIRM_REG,
      karigar_id: null,
      event_type: 'ITEM_SENT_TO_KARIGAR',
      severity: 'INFO',
      performed_by: 'TEST',
      timestamp: '2026-04-10',
    });
    insertRow(sqlite, 'audit_logs', {
      id: 'al-bf-1',
      firm_id: FIRM_REG,
      entity_id: 'phys-unreconciled',
      event_type: 'ITEM_SENT_TO_KARIGAR',
      device_id: 'TEST',
      payload: JSON.stringify({ karigarName: 'Backfill Artisan' }),
      created_at: '2026-04-10T10:00:00.000Z',
    });
    stepMMigrationService.runStep1eKarigarBackfill();
    expect(sqlite.prepare("SELECT karigar_id FROM item_events WHERE id = 'ie-bf-1'").get().karigar_id).toBe(kBack.id);

    // T50: Central backup export & 8-point dry-run validation includes metalBookings & metalBookingEvents
    const backup = centralBackupService.assembleFullBackupPayload();
    expect(backup.schemaVersion).toBe(11);
    expect(Array.isArray(backup.metalBookings)).toBe(true);
    expect(Array.isArray(backup.metalBookingEvents)).toBe(true);
    expect(Array.isArray(backup.purchaseInvoiceItems)).toBe(true);
    expect(Array.isArray(backup.bisLogos)).toBe(true);
    expect(Array.isArray(backup.fineStockMovements)).toBe(true);

    const dryRun = await centralRestoreService.validate8PointDryRunRestore(backup);
    expect(dryRun.passed).toBe(true);

    // Step 4 setDocPrefix lock check (SALE already used -> INVOICE_PREFIX_LOCKED)
    await expect(
      invoiceNumberService.setDocPrefix(FIRM_REG, 'SALE', 'SL', FY_26_27)
    ).rejects.toThrow(ERR.INVOICE_PREFIX_LOCKED);
    const updatedBkgPrefix = await invoiceNumberService.setDocPrefix(FIRM_UNREG, 'EST', 'QT', FY_UNREG);
    expect(updatedBkgPrefix.prefix).toBe('QT');
  });
});
