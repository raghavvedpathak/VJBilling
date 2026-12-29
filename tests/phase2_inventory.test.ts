// tests/phase2_inventory.test.ts — Phase 2 v2.66 Full Verification Test Suite
// Preserves all Tests 1–20 and adds Tests 21–36 covering v2.37–v2.66 contracts & seams P2-1..P2-19.

// ─── MOCK db/client FIRST ──────────────────────────
jest.mock('@/db/client', () => {
  const Database = require('better-sqlite3');
  const { drizzle } = require('drizzle-orm/better-sqlite3');
  const sqlite = new Database(':memory:');
  const schema = require('@/db/schema');
  const dbInstance = drizzle(sqlite, { schema });

  dbInstance.transaction = (cb: any) => {
    return cb(dbInstance);
  };

  dbInstance.__rawClient = {
    execute: async (query: string) => {
      sqlite.exec(query);
    },
  };
  return {
    db: dbInstance,
    default: dbInstance,
    expoDb: {
      execSync: (query: string) => sqlite.exec(query),
      runSync: (query: string, params: any[] = []) => sqlite.prepare(query).run(...params),
      getFirstSync: (query: string, params: any[] = []) => sqlite.prepare(query).get(...params),
      getAllSync: (query: string, params: any[] = []) => sqlite.prepare(query).all(...params),
    },
    useDatabase: () => ({ isLoaded: true, error: null }),
  };
});

jest.mock('@/services/phase1/safeModeService', () => ({
  safeModeService: {
    assertNotInSafeMode: jest.fn(),
    clear: jest.fn(),
    activate: jest.fn().mockResolvedValue(undefined),
  },
}));

// ─── IMPORTS ───────────────────────────────────────
import { db } from '@/db/client';
import { safeTransaction } from '@/db/safeTransaction';
import { eq, and, sql } from 'drizzle-orm';
import {
  categories,
  designs,
  items,
  itemEvents,
  sequenceCounters,
  oldMetalLots,
  gemstoneLots,
  stones,
  hsnCodes,
  auditLogs,
  auditArchiveIndex,
  designCategoryMap,
  financialYears,
  firms,
  appSettings,
  safeModeState,
  bisLogos,
  auditDeleteGate,
  designPurityThresholds,
  looseStockLots,
  looseStockEvents,
  fineStockMovements,
  urdPurchases,
  schemaVersion,
  writerLeases,
} from '@/db/schema';
import { generateDesignPrefix } from '@/services/phase2/skuEngine';
import { formatSKUDisplay } from '@/utils/skuDisplay';
import { ERR } from '@/constants/errorCodes';
import { SCHEMA_VERSION } from '@/constants/dbVersion';
import {
  computeEffectivePricePaisePerGram,
  computeEstTotalCostPaise,
  computeFineGoldChargedMg,
  fineSqlExpr,
  getDisplayPurity,
  resolveFineWeightMg,
} from '@/utils/purity.constants';
import { fineStockService } from '@/services/phase2/fineStockService';
import { inventorySearchService } from '@/services/phase2/inventorySearchService';
import { gemstoneLotService } from '@/services/phase2/gemstoneLotService';
import { oldMetalLotService } from '@/services/phase2/oldMetalLotService';
import { inventoryDrillDownService } from '@/services/phase2/inventoryDrillDownService';
import { itemService } from '@/services/phase2/itemService';
import { looseStockService } from '@/services/phase2/looseStockService';
import { designService } from '@/services/phase2/designService';
import { barcodeLabelService } from '@/services/phase2/barcodeLabelService';
import { inventoryAuditService } from '@/services/phase2/inventoryAuditService';
import { inventoryVerifyService } from '@/services/phase2/inventoryVerifyService';
import { itemRepository } from '@/repositories/phase2/itemRepository';
import { itemEventRepository } from '@/repositories/phase2/itemEventRepository';
import { looseStockLotRepository } from '@/repositories/phase2/looseStockLotRepository';
import { oldMetalLotRepository } from '@/repositories/phase2/oldMetalLotRepository';
import { fyInventoryService as fyService } from '@/services/phase2/fyInventoryService';
import { urdPurchaseService, URD_MAX_TOTAL_PAISE } from '@/services/phase2/urdPurchaseService';
import { urdPrintService } from '@/services/phase2/urdPrintService';
import {
  URD_PRINT_FORMATS,
  getFirmURDDeclarationTemplateId,
  setFirmURDDeclarationTemplateId,
  renderURDTemplate1,
  renderURDCustomerDeclaration1,
  renderURDCustomerDeclaration2,
} from '@/templates/urd';

// ─── SETUP & TEARDOWN ──────────────────────────────────────────────────
beforeAll(async () => {
  const _rawClient = (db as any).__rawClient;

  // Phase 1 tables
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY, event_type TEXT NOT NULL, firm_id TEXT, entity_id TEXT, device_id TEXT NOT NULL, payload TEXT, created_at TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS audit_archive_index (
    id TEXT PRIMARY KEY, firm_id TEXT NOT NULL, fy_id TEXT NOT NULL, fy_label TEXT NOT NULL, archive_date TEXT NOT NULL, row_count INTEGER NOT NULL, storage_ref TEXT
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS writer_leases (
    id TEXT PRIMARY KEY, lease_type TEXT NOT NULL, firm_id TEXT, acquired_at TEXT NOT NULL, expires_at TEXT NOT NULL, device_id TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS safe_mode_state (
    id INTEGER PRIMARY KEY DEFAULT 1, is_active INTEGER NOT NULL DEFAULT 0, reason TEXT, activated_at TEXT, cleared_at TEXT
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS app_settings (
    id INTEGER PRIMARY KEY DEFAULT 1, theme TEXT NOT NULL DEFAULT 'system', audit_retention_days INTEGER NOT NULL DEFAULT 30, audit_retention_last_run_at TEXT, currency TEXT NOT NULL DEFAULT 'INR', currency_symbol TEXT NOT NULL DEFAULT '₹', currency_decimal_places INTEGER NOT NULL DEFAULT 2, date_format_token TEXT NOT NULL DEFAULT 'dd/MM/yyyy', warn_unsaved_changes INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS bis_logos (
    id TEXT PRIMARY KEY, firm_id TEXT NOT NULL, file_ref TEXT NOT NULL, is_archived INTEGER NOT NULL DEFAULT 0, archived_at TEXT, archived_reason TEXT, created_at TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS audit_delete_gate (
    id INTEGER PRIMARY KEY DEFAULT 1, gate_open INTEGER NOT NULL DEFAULT 0
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS schema_version (
    id INTEGER PRIMARY KEY DEFAULT 1, current_version INTEGER NOT NULL DEFAULT 1
  )`);

  // Phase 2 v2.59 canonical tables
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY, firm_id TEXT NOT NULL, name TEXT NOT NULL, code TEXT NOT NULL DEFAULT '', description TEXT, is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS designs (
    id TEXT PRIMARY KEY, firm_id TEXT NOT NULL, name TEXT NOT NULL, code TEXT NOT NULL DEFAULT '', description TEXT, default_hsn TEXT, metal TEXT NOT NULL, stock_type TEXT NOT NULL DEFAULT 'SERIALIZED', is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS design_purity_thresholds (
    design_id TEXT NOT NULL, purity_percent REAL NOT NULL, low_stock_threshold INTEGER NOT NULL, PRIMARY KEY (design_id, purity_percent)
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY, firm_id TEXT NOT NULL, sku TEXT NOT NULL, barcode TEXT NOT NULL, huid TEXT, design_id TEXT NOT NULL, category_id TEXT NOT NULL DEFAULT '', hsn_code TEXT NOT NULL DEFAULT '',
    metal TEXT NOT NULL CHECK (metal IN ('GOLD','SILVER')), purity_percent REAL NOT NULL, purity_karat REAL NOT NULL,
    gross_weight_mg INTEGER NOT NULL, stone_weight_mg INTEGER NOT NULL DEFAULT 0, beads_weight_mg INTEGER NOT NULL DEFAULT 0, net_weight_mg INTEGER NOT NULL,
    fine_weight_mg INTEGER NOT NULL, wastage_percent REAL NOT NULL DEFAULT 0, fine_gold_charged_mg INTEGER, purchase_rate_paise INTEGER, making_charge_paise INTEGER, stone_cost_paise INTEGER, purity_rounding_delta_mg INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL, metal_source TEXT NOT NULL, primary_stone_id TEXT, location TEXT, sale_invoice_id TEXT, purchase_invoice_id TEXT, phantom_stock_id TEXT DEFAULT NULL, barcode_reprint_required INTEGER NOT NULL DEFAULT 0,
    size_value REAL, size_unit TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    CHECK ((size_value IS NULL AND size_unit IS NULL) OR (size_value IS NOT NULL AND size_unit IS NOT NULL))
  )`);
  await _rawClient.execute(`CREATE UNIQUE INDEX IF NOT EXISTS uq_items_firm_sku ON items(firm_id, sku)`);
  await _rawClient.execute(`CREATE UNIQUE INDEX IF NOT EXISTS uq_items_firm_barcode ON items(firm_id, barcode)`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS item_events (
    id TEXT PRIMARY KEY, item_id TEXT NOT NULL, firm_id TEXT NOT NULL, karigar_id TEXT, event_type TEXT NOT NULL, severity TEXT NOT NULL, performed_by TEXT NOT NULL, reason TEXT, old_value TEXT, new_value TEXT, timestamp TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS sequence_counters (
    id TEXT PRIMARY KEY, firm_id TEXT NOT NULL, month TEXT NOT NULL, year TEXT NOT NULL, current_seq INTEGER NOT NULL, last_used_at TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS stones (
    id TEXT PRIMARY KEY, firm_id TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS gemstone_lots (
    id TEXT PRIMARY KEY, firm_id TEXT NOT NULL, stone_id TEXT NOT NULL, name TEXT NOT NULL, weight_carat_x100 INTEGER NOT NULL, quantity INTEGER NOT NULL, purchase_rate_paise_per_carat INTEGER, total_purchase_amount_paise INTEGER, supplier_name TEXT, certification_ref TEXT, notes TEXT, status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS old_metal_lots (
    id TEXT PRIMARY KEY, firm_id TEXT NOT NULL, received_from TEXT NOT NULL, received_date TEXT NOT NULL, customer_id TEXT, sale_invoice_id TEXT, urd_purchase_id TEXT, gross_weight_mg INTEGER NOT NULL, metal TEXT NOT NULL DEFAULT 'GOLD', purity_percent REAL NOT NULL, fine_weight_mg INTEGER NOT NULL DEFAULT 0, purity_rounding_delta_mg INTEGER NOT NULL DEFAULT 0, purchase_rate_paise INTEGER, total_amount_paise INTEGER, metal_source TEXT NOT NULL, notes TEXT, status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE VIEW IF NOT EXISTS old_gold_lots AS SELECT * FROM old_metal_lots`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS urd_purchases (
    id TEXT PRIMARY KEY, firm_id TEXT NOT NULL, fy_id TEXT NOT NULL, urd_number TEXT, purchase_date TEXT NOT NULL,
    customer_id TEXT, customer_name TEXT NOT NULL, customer_address TEXT, customer_mobile TEXT, customer_aadhaar TEXT, customer_pan TEXT,
    metal_type TEXT NOT NULL, gross_weight_mg INTEGER NOT NULL, purity_percent REAL NOT NULL, fine_weight_mg INTEGER NOT NULL,
    purity_rounding_delta_mg INTEGER NOT NULL DEFAULT 0,
    rate_per_gram_paise INTEGER NOT NULL, total_value_paise INTEGER NOT NULL, payment_mode TEXT NOT NULL, bank_account_id TEXT,
    old_metal_lot_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'DRAFT', cancelled_at TEXT, cancel_reason TEXT, notes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS loose_stock_lots (
    id TEXT PRIMARY KEY, firm_id TEXT NOT NULL, design_id TEXT NOT NULL, category_id TEXT, purity_percent REAL NOT NULL, purity_karat REAL NOT NULL, metal TEXT NOT NULL, piece_count INTEGER NOT NULL DEFAULT 0, total_weight_mg INTEGER NOT NULL DEFAULT 0, hsn_code TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ACTIVE', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS loose_stock_events (
    id TEXT PRIMARY KEY, lot_id TEXT NOT NULL, firm_id TEXT NOT NULL, event_type TEXT NOT NULL, piece_count_delta INTEGER NOT NULL, weight_mg_delta INTEGER NOT NULL, purchase_rate_paise INTEGER, wastage_percent REAL, sale_invoice_id TEXT, credit_note_id TEXT, performed_by TEXT NOT NULL, timestamp TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS fine_stock_movements (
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
    )
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS hsn_codes (
    id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, description TEXT NOT NULL, chapter TEXT NOT NULL DEFAULT '71', is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS design_category_map (
    id TEXT PRIMARY KEY, design_id TEXT NOT NULL, category_id TEXT NOT NULL, firm_id TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(design_id, category_id, firm_id)
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS financial_years (
    id TEXT PRIMARY KEY, firm_id TEXT NOT NULL, label TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS firms (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, firm_code TEXT NOT NULL UNIQUE, proprietor TEXT NOT NULL,
    gstin TEXT, bis_licence TEXT, bis_logo_ref TEXT, firm_logo_ref TEXT,
    address_line1 TEXT NOT NULL, address_line2 TEXT, city TEXT NOT NULL,
    state_code TEXT NOT NULL, state_name TEXT NOT NULL, pincode TEXT NOT NULL,
    phone1 TEXT NOT NULL, phone2 TEXT, phone3 TEXT, is_archived INTEGER DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
});

beforeEach(async () => {
  fyService.clearFYCloseHooks();

  // Child-first FK-safe delete order (FIX-FKON-RESTORE-ORDER-1)
  await db.delete(fineStockMovements);
  await db.delete(looseStockEvents);
  await db.delete(looseStockLots);
  await db.delete(urdPurchases);
  await db.delete(oldMetalLots);
  await db.delete(itemEvents);
  await db.delete(items);
  await db.delete(gemstoneLots);
  await db.delete(designCategoryMap);
  await db.delete(designPurityThresholds);
  await db.delete(sequenceCounters);
  await db.delete(designs);
  await db.delete(categories);
  await db.delete(stones);
  await db.delete(hsnCodes);
  await db.delete(auditLogs);
  await db.delete(auditArchiveIndex);
  await db.delete(financialYears);
  await db.delete(appSettings);
  await db.delete(safeModeState);
  await db.delete(bisLogos);
  await db.delete(auditDeleteGate);
  await db.delete(schemaVersion);
  await db.delete(writerLeases);
  await db.delete(firms);

  await db.insert(appSettings).values({
    id: 1,
    theme: 'system',
    auditRetentionDays: 30,
    currency: 'INR',
    currencySymbol: '₹',
    currencyDecimalPlaces: 2,
    dateFormatToken: 'dd/MM/yyyy',
    warnUnsavedChanges: 1,
    updatedAt: new Date().toISOString(),
  });
  await db.insert(safeModeState).values({
    id: 1,
    isActive: 0,
    reason: null,
    activatedAt: null,
    clearedAt: null,
  });
  await db.insert(auditDeleteGate).values({ id: 1, gateOpen: 0 });
  await db.insert(schemaVersion).values({ id: 1, currentVersion: SCHEMA_VERSION });

  await db.insert(firms).values({
    id: FIRM_ID,
    name: 'Test Firm',
    firmCode: 'TST',
    proprietor: 'Tester',
    addressLine1: 'Road 1',
    city: 'Mumbai',
    stateCode: '27',
    stateName: 'Maharashtra',
    pincode: '400001',
    phone1: '9999999999',
    isArchived: 0,
    isActive: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  await db.insert(categories).values({
    id: 'CAT_1',
    firmId: FIRM_ID,
    name: 'Test Category',
    code: 'CAT0001',
    isActive: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  await db.insert(hsnCodes).values({
    id: 'HSN_7113',
    code: '7113',
    description: 'Jewellery',
    chapter: '71',
    isActive: 1,
    createdAt: new Date().toISOString(),
  });
  await db.insert(financialYears).values({
    id: 'mock_fy',
    firmId: FIRM_ID,
    label: '2020-2030',
    startDate: '2020-01-01',
    endDate: '2030-12-31',
    status: 'ACTIVE',
    createdAt: new Date().toISOString(),
  });
});

// ─── FIXTURES ──────────────────────────────────────
const FIRM_ID = 'TEST_FIRM_1';
let designCounter = 1;
async function createTestDesign(
  metal: 'GOLD' | 'SILVER' = 'GOLD',
  stockType: 'SERIALIZED' | 'LOOSE' = 'SERIALIZED'
) {
  const num = designCounter++;
  const designId = 'mock_design_' + num;
  const name = metal === 'GOLD' ? 'Test Ring' : 'Silver Anklet';
  const code = `DES${String(num).padStart(4, '0')}`;
  await db.insert(designs).values({
    id: designId,
    firmId: FIRM_ID,
    name,
    code,
    metal,
    stockType,
    defaultHsn: '7113',
    isActive: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  return { id: designId, name, code, metal, stockType };
}

// ============================================================================
// TEST 1: SKU Engine & Price Preview Calculations
// ============================================================================
describe('SKU Engine & Price Preview Calculations', () => {
  it('generates correct Design Prefix (generateDesignPrefix)', () => {
    expect(generateDesignPrefix('Ring', 'GOLD')).toBe('RIN');
    expect(generateDesignPrefix('Ladies Ring', 'GOLD')).toBe('LRIN');
    expect(generateDesignPrefix('Gold Chain', 'GOLD')).toBe('GCHA');
    expect(generateDesignPrefix('Silver Payal', 'SILVER')).toBe('SPAY');
  });

  it('formats SKU Display correctly (formatSKUDisplay)', () => {
    expect(formatSKUDisplay('RIN-1225-0001')).toBe('RIN-1225-01');
    expect(formatSKUDisplay('LRIN-0125-0010')).toBe('LRIN-0125-10');
    expect(formatSKUDisplay('CHA-1225-0100')).toBe('CHA-1225-100');
  });

  it('computes effective price per gram, est total cost, and 24KS display', () => {
    const effPrice22K = computeEffectivePricePaisePerGram(600000, 91.6, 5, 'GOLD');
    expect(effPrice22K).toBe(579600);

    const estTotalCost = computeEstTotalCostPaise(effPrice22K, 12000);
    expect(estTotalCost).toBe(6955200);

    const effPrice24K = computeEffectivePricePaisePerGram(700000, 99.9, 0, 'GOLD');
    expect(effPrice24K).toBe(700000);

    expect(getDisplayPurity(99.5, 24, 'GOLD')).toBe('24KS');
    expect(getDisplayPurity(99.9, 24, 'GOLD')).toBe('24K');
    expect(getDisplayPurity(92.5, 0, 'SILVER')).toBe('92.5%');
  });
});

// ============================================================================
// TEST 2 & 3 & 11: createItem Validation, Wastage, Fine Weight
// ============================================================================
describe('createItem Validation & Weight Calculations', () => {
  it('throws ITEM_GROSS_WEIGHT_INVALID for <= 0 gross weight', async () => {
    const d = await createTestDesign();
    await expect(
      itemService.createItem(
        {
          designId: d.id,
          categoryId: 'CAT_1',
          hsnCode: '7113',
          purityPercent: 91.6,
          purityKarat: 22,
          grossWeightMg: 0,
        },
        FIRM_ID
      )
    ).rejects.toThrow(ERR.ITEM_GROSS_WEIGHT_INVALID);
  });

  it('throws ITEM_PURITY_PERCENT_INVALID for > 100 purity', async () => {
    const d = await createTestDesign();
    await expect(
      itemService.createItem(
        {
          designId: d.id,
          categoryId: 'CAT_1',
          hsnCode: '7113',
          purityPercent: 105,
          purityKarat: 22,
          grossWeightMg: 1000,
        },
        FIRM_ID
      )
    ).rejects.toThrow(ERR.ITEM_PURITY_PERCENT_INVALID);
  });

  it('throws ITEM_NET_WEIGHT_INVALID if stone+beads >= gross', async () => {
    const d = await createTestDesign();
    await expect(
      itemService.createItem(
        {
          designId: d.id,
          categoryId: 'CAT_1',
          hsnCode: '7113',
          purityPercent: 91.6,
          purityKarat: 22,
          grossWeightMg: 1000,
          stoneWeightMg: 800,
          beadsWeightMg: 200,
        },
        FIRM_ID
      )
    ).rejects.toThrow(ERR.ITEM_NET_WEIGHT_INVALID);
  });

  it('calculates netWeightMg, fineWeightMg, and fineGoldChargedMg correctly', async () => {
    const d = await createTestDesign();
    const item = await itemService.createItem(
      {
        designId: d.id,
        categoryId: 'CAT_1',
        hsnCode: '7113',
        purityPercent: 91.6,
        purityKarat: 22,
        grossWeightMg: 10000,
        stoneWeightMg: 1000,
        wastagePercent: 10,
      },
      FIRM_ID
    );

    expect(item.netWeightMg).toBe(9000);
    expect(item.fineWeightMg).toBe(8244);
    expect(item.fineGoldChargedMg).toBe(9144);
  });

  it('leaves fineGoldChargedMg as null when wastage is 0', async () => {
    const d = await createTestDesign();
    const item = await itemService.createItem(
      {
        designId: d.id,
        categoryId: 'CAT_1',
        hsnCode: '7113',
        purityPercent: 91.6,
        purityKarat: 22,
        grossWeightMg: 10000,
        wastagePercent: 0,
      },
      FIRM_ID
    );
    expect(item.fineGoldChargedMg).toBeNull();
  });
});

// ============================================================================
// TEST 4: adjustWeight Guard & Logic
// ============================================================================
describe('adjustWeight Guard', () => {
  it('succeeds for DRAFT items and recalculates properly', async () => {
    const d = await createTestDesign();
    const item = await itemService.createItem(
      {
        designId: d.id,
        categoryId: 'CAT_1',
        hsnCode: '7113',
        purityPercent: 91.6,
        purityKarat: 22,
        grossWeightMg: 10000,
        wastagePercent: 10,
      },
      FIRM_ID
    );

    await itemService.adjustWeight(
      item.id,
      FIRM_ID,
      12000,
      item.stoneWeightMg || 0,
      item.beadsWeightMg || 0,
      'Typo'
    );

    const [updated] = await db.select().from(items).where(eq(items.id, item.id));
    expect(updated?.netWeightMg).toBe(12000);
    expect(updated?.fineWeightMg).toBe(Math.round(12000 * 0.916));
    expect(updated?.fineGoldChargedMg).toBe(12192);

    const events = await db.select().from(itemEvents).where(eq(itemEvents.itemId, item.id));
    expect(events.map((e: any) => e.eventType)).toContain('WEIGHT_ADJUSTED');
  });

  it('throws ITEM_EDIT_LOCKED_TERMINAL_STATUS for SOLD items', async () => {
    const mockDesign = await createTestDesign();
    const item = await itemService.createItem(
      {
        designId: mockDesign.id,
        categoryId: 'CAT_1',
        hsnCode: '7113',
        grossWeightMg: 10000,
        stoneWeightMg: 0,
        beadsWeightMg: 0,
        purityPercent: 91.6,
        purityKarat: 22,
      },
      FIRM_ID
    );

    await db.update(items).set({ status: 'SOLD' }).where(eq(items.id, item.id));

    await expect(
      itemService.adjustWeight(
        item.id,
        FIRM_ID,
        12000,
        item.stoneWeightMg || 0,
        item.beadsWeightMg || 0,
        'Typo'
      )
    ).rejects.toThrow(ERR.ITEM_EDIT_LOCKED_TERMINAL_STATUS);
  });
});

// ============================================================================
// TEST 6: Gemstone Validation
// ============================================================================
describe('Gemstone Validation', () => {
  it('throws for zero/negative weight and quantity', async () => {
    await db.insert(stones).values({
      id: 'S1',
      firmId: FIRM_ID,
      name: 'Ruby',
      type: 'RUBY',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await expect(
      gemstoneLotService.createGemstoneLot(
        { stoneId: 'S1', name: 'Test', weightCaratX100: 0, quantity: 1 },
        FIRM_ID
      )
    ).rejects.toThrow(ERR.GEMSTONE_WEIGHT_INVALID);

    await expect(
      gemstoneLotService.createGemstoneLot(
        { stoneId: 'S1', name: 'Test', weightCaratX100: 100, quantity: 0 },
        FIRM_ID
      )
    ).rejects.toThrow(ERR.GEMSTONE_QUANTITY_INVALID);
  });
});

// ============================================================================
// TEST 7: Design Soft-Delete
// ============================================================================
describe('Design Soft-Delete', () => {
  it('throws DESIGN_HAS_ACTIVE_ITEMS if design has AVAILABLE/DRAFT/KARIGAR items', async () => {
    const d = await createTestDesign();
    await itemService.createItem(
      {
        designId: d.id,
        categoryId: 'CAT_1',
        hsnCode: '7113',
        purityPercent: 91.6,
        purityKarat: 22,
        grossWeightMg: 1000,
      },
      FIRM_ID
    );

    await expect(designService.softDeleteDesign(d.id, FIRM_ID)).rejects.toThrow(
      ERR.DESIGN_HAS_ACTIVE_ITEMS
    );
  });

  it('succeeds if items are SOLD', async () => {
    const d = await createTestDesign();
    const item = await itemService.createItem(
      {
        designId: d.id,
        categoryId: 'CAT_1',
        hsnCode: '7113',
        purityPercent: 91.6,
        purityKarat: 22,
        grossWeightMg: 1000,
      },
      FIRM_ID
    );
    await itemService.updateItemStatus(item.id, FIRM_ID, 'AVAILABLE');
    // FIX-P2-STATUSGUARD-1: SOLD is owned by Phase 3 postInvoice(); seed SOLD state directly for soft-delete test
    db.update(items).set({ status: 'SOLD' }).where(eq(items.id, item.id)).run();

    await expect(designService.softDeleteDesign(d.id, FIRM_ID)).resolves.not.toThrow();
  });
});

// ============================================================================
// TEST 10: FY Close
// ============================================================================
describe('FY Close', () => {
  it('is blocked by DRAFT items, deleteItem() unblocks it', async () => {
    const d = await createTestDesign();
    const item = await itemService.createItem(
      {
        designId: d.id,
        categoryId: 'CAT_1',
        hsnCode: '7113',
        purityPercent: 91.6,
        purityKarat: 22,
        grossWeightMg: 1000,
      },
      FIRM_ID
    );

    await db.delete(financialYears).where(eq(financialYears.firmId, FIRM_ID));
    await db.insert(financialYears).values({
      id: 'FY1',
      firmId: FIRM_ID,
      label: '2026-27',
      startDate: '2026-04-01',
      endDate: '2027-03-31',
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
    });

    const preClose = await fyService.preCloseChecks('FY1', FIRM_ID);
    expect(preClose.issues.some((i) => i.code === ERR.FY_CLOSE_BLOCKED_DRAFT_ITEMS)).toBe(true);

    await itemService.deleteItem(item.id, FIRM_ID, 'Draft block resolution');

    const preCloseAfter = await fyService.preCloseChecks('FY1', FIRM_ID);
    expect(preCloseAfter.issues.some((i) => i.code === ERR.FY_CLOSE_BLOCKED_DRAFT_ITEMS)).toBe(
      false
    );
  });

  it('successfully closes the financial year and records audit retention archive', async () => {
    await db.delete(financialYears).where(eq(financialYears.firmId, FIRM_ID));
    await db.insert(financialYears).values({
      id: 'FY1',
      firmId: FIRM_ID,
      label: '2026-27',
      startDate: '2026-04-01',
      endDate: '2027-03-31',
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
    });

    let hookFired = false;
    const hook = (_tx: any, _firmId: string, _fyId: string) => {
      hookFired = true;
      return {
        karigarOutstandingFineMg: 500,
        refineryOutstandingFineMg: 250,
        silver: { karigarOutstandingFineMg: 100, refineryOutstandingFineMg: 50 },
      };
    };
    // FIX-HOOKIDEM-1: registering twice runs once
    fyService.registerFYCloseHook(hook);
    fyService.registerFYCloseHook(hook);

    await fyService.closeFY('FY1', FIRM_ID);

    const closedFy = (await db
      .select()
      .from(financialYears)
      .where(eq(financialYears.id, 'FY1'))
      .limit(1)
      .get()) as any;
    expect(closedFy.status).toBe('CLOSED');
    expect(hookFired).toBe(true);

    const archiveRow = (await db
      .select()
      .from(auditArchiveIndex)
      .where(eq(auditArchiveIndex.fyId, 'FY1'))
      .limit(1)
      .get()) as any;
    expect(archiveRow).toBeDefined();
    expect(archiveRow.fyLabel).toBe('2026-27');

    // Verify silver block & summed hook values in FY_CLOSE_FINE_BALANCE
    const fyLogs = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, 'FY1'), eq(auditLogs.eventType, 'FY_CLOSE_FINE_BALANCE')));
    expect(fyLogs.length).toBe(1);
    const parsed = JSON.parse(fyLogs[0].payload || '{}');
    expect(parsed.fineBalanceComponents.karigarOutstandingFineMg).toBe(500);
    expect(parsed.fineBalanceComponents.refineryOutstandingFineMg).toBe(250);
    expect(parsed.fineBalanceComponents.silver.karigarOutstandingFineMg).toBe(100);
    expect(parsed.fineBalanceComponents.silver.refineryOutstandingFineMg).toBe(50);
  });
});

// ============================================================================
// TEST 12: updateItem Guard & Extensions
// ============================================================================
describe('updateItem Guard', () => {
  it('allows updates for non-terminal items, records sparse changes, and recomputes purity-derived weights', async () => {
    const d = await createTestDesign();
    const item = await itemService.createItem(
      {
        designId: d.id,
        categoryId: 'CAT_1',
        hsnCode: '7113',
        purityPercent: 91.6,
        purityKarat: 22,
        grossWeightMg: 10000,
        wastagePercent: 5,
      },
      FIRM_ID
    );

    await itemService.updateItem(item.id, FIRM_ID, { location: 'LOCKER' });

    // FIX-UPDATEITEM-PURITY-1 (v2.41): editing purity recomputes fineWeightMg & fineGoldChargedMg
    await itemService.updateItem(item.id, FIRM_ID, { purityPercent: 75.0, purityKarat: 18 });
    const [afterPurity] = await db.select().from(items).where(eq(items.id, item.id));
    expect(afterPurity.fineWeightMg).toBe(7500);
    expect(afterPurity.fineGoldChargedMg).toBe(8000);

    await db.update(items).set({ status: 'SOLD' }).where(eq(items.id, item.id));
    await expect(itemService.updateItem(item.id, FIRM_ID, { location: 'SHOP' })).rejects.toThrow(
      ERR.ITEM_EDIT_LOCKED_TERMINAL_STATUS
    );
  });

  it('handles sizeValue and sizeUnit editing with pairing guard (GAP-P2-SIZE-EDIT-1)', async () => {
    const d = await createTestDesign();
    const item = await itemService.createItem(
      {
        designId: d.id,
        categoryId: 'CAT_1',
        hsnCode: '7113',
        purityPercent: 91.6,
        purityKarat: 22,
        grossWeightMg: 1000,
      },
      FIRM_ID
    );

    await expect(itemService.updateItem(item.id, FIRM_ID, { sizeValue: 10 })).rejects.toThrow(
      ERR.ITEM_SIZE_PAIRING_INVALID
    );
    await expect(itemService.updateItem(item.id, FIRM_ID, { sizeUnit: 'INCH' })).rejects.toThrow(
      ERR.ITEM_SIZE_PAIRING_INVALID
    );

    await itemService.updateItem(item.id, FIRM_ID, { sizeValue: 10, sizeUnit: 'INCH' });
    const detail = await inventoryDrillDownService.getItemDetail(FIRM_ID, item.id);
    expect(detail.sizeValue).toBe(10);
    expect(detail.sizeUnit).toBe('INCH');

    await itemService.updateItem(item.id, FIRM_ID, { sizeValue: null, sizeUnit: null });
    const detailCleared = await inventoryDrillDownService.getItemDetail(FIRM_ID, item.id);
    expect(detailCleared.sizeValue).toBeNull();
    expect(detailCleared.sizeUnit).toBeNull();
  });
});

// ============================================================================
// TEST 14: Phantom Inventory
// ============================================================================
describe('Phantom Inventory', () => {
  it('creates and reconciles phantom items properly', async () => {
    const d = await createTestDesign();
    const phantom = await itemService.createPhantomItem(
      {
        designId: d.id,
        categoryId: 'CAT_1',
        hsnCode: '7113',
        purityPercent: 91.6,
        purityKarat: 22,
        grossWeightMg: 5000,
      },
      FIRM_ID
    );

    expect(phantom.status).toBe('PHANTOM_AVAILABLE');

    const realItem = await itemService.createItem(
      {
        designId: d.id,
        categoryId: 'CAT_1',
        hsnCode: '7113',
        purityPercent: 91.6,
        purityKarat: 22,
        grossWeightMg: 5000,
      },
      FIRM_ID
    );

    await db.update(items).set({ status: 'PHANTOM_SOLD' }).where(eq(items.id, phantom.id));
    await itemService.updateItemStatus(realItem.id, FIRM_ID, 'AVAILABLE');
    await itemService.reconcilePhantomItem(phantom.id, realItem.id, FIRM_ID);

    const [pAfter] = await db.select().from(items).where(eq(items.id, phantom.id));
    const [rAfter] = await db.select().from(items).where(eq(items.id, realItem.id));

    expect(pAfter?.status).toBe('PHANTOM_SOLD');
    expect(pAfter?.phantomStockId).toBe(realItem.id);
    expect(rAfter?.status).toBe('SOLD');
    expect(rAfter?.phantomStockId).toBe(phantom.id);
  });
});

// ============================================================================
// TEST 15 & 16: Old Metal Lots, Traceability & VOIDED Lifecycle
// ============================================================================
describe('Old Metal Lots & VOIDED Lifecycle', () => {
  it('creates old metal lot with transaction link and finds by saleInvoiceId', async () => {
    const lot = await oldMetalLotService.createOldMetalLot(
      {
        receivedFrom: 'Customer Exchange',
        receivedDate: '2026-07-14',
        metal: 'GOLD',
        grossWeightMg: 8000,
        purityPercent: 91.6,
        saleInvoiceId: 'INV_1001',
      },
      FIRM_ID
    );

    expect(lot.status).toBe('RECEIVED');
    expect(lot.saleInvoiceId).toBe('INV_1001');

    const found = await oldMetalLotRepository.findBySaleInvoiceId(FIRM_ID, 'INV_1001');
    expect(found?.id).toBe(lot.id);
  });

  it('allows transition to VOIDED from RECEIVED and PENDING only', async () => {
    const lot = await oldMetalLotService.createOldMetalLot(
      {
        receivedFrom: 'Test Seller',
        receivedDate: '2026-07-14',
        metal: 'GOLD',
        grossWeightMg: 5000,
        purityPercent: 91.6,
      },
      FIRM_ID
    );

    await expect(
      oldMetalLotService.updateOldMetalLotStatus(lot.id, FIRM_ID, 'VOIDED', 'Sale cancelled')
    ).resolves.not.toThrow();

    const lotPending = await oldMetalLotService.createOldMetalLot(
      {
        receivedFrom: 'Test Seller 2',
        receivedDate: '2026-07-14',
        metal: 'GOLD',
        grossWeightMg: 5000,
        purityPercent: 91.6,
      },
      FIRM_ID
    );

    await oldMetalLotService.updateOldMetalLotStatus(lotPending.id, FIRM_ID, 'PENDING');
    await expect(
      oldMetalLotService.updateOldMetalLotStatus(
        lotPending.id,
        FIRM_ID,
        'VOIDED',
        'Exchange reversed'
      )
    ).resolves.not.toThrow();
  });

  it('rejects VOIDED transition from SENT_TO_REFINERY or SETTLED', async () => {
    const lot = await oldMetalLotService.createOldMetalLot(
      {
        receivedFrom: 'Test Seller 3',
        receivedDate: '2026-07-14',
        metal: 'GOLD',
        grossWeightMg: 5000,
        purityPercent: 91.6,
      },
      FIRM_ID
    );

    await oldMetalLotService.updateOldMetalLotStatus(lot.id, FIRM_ID, 'PENDING');
    await oldMetalLotService.updateOldMetalLotStatus(lot.id, FIRM_ID, 'SENT_TO_REFINERY');

    await expect(
      oldMetalLotService.updateOldMetalLotStatus(lot.id, FIRM_ID, 'VOIDED')
    ).rejects.toThrow(ERR.INVALID_LOT_TRANSITION);
  });
});

// ============================================================================
// TEST 17: URD Purchases
// ============================================================================
describe('URD Purchases', () => {
  it('creates and confirms URD purchase with correct sequence numbering & lot link', async () => {
    const urd = await urdPurchaseService.createURDPurchase(
      {
        customerName: 'Customer Test',
        purchaseDate: '2026-07-14',
        metalType: 'GOLD',
        grossWeightMg: 10000,
        purityPercent: 91.6,
        ratePerGramPaise: 600000,
        paymentMode: 'CASH',
      },
      FIRM_ID
    );

    expect(urd.status).toBe('DRAFT');
    expect(urd.urdNumber).toBeNull();

    const oldMetalLot = await oldMetalLotRepository.getById(db as any, urd.oldMetalLotId, FIRM_ID);
    expect(oldMetalLot?.receivedFrom).toBe('Customer Test');
    expect(oldMetalLot?.grossWeightMg).toBe(10000);
    expect(oldMetalLot?.status).toBe('RECEIVED');
    expect(oldMetalLot?.urdPurchaseId).toBe(urd.id);

    const confirmed = await urdPurchaseService.confirmURDPurchase(urd.id, FIRM_ID);
    expect(confirmed.status).toBe('CONFIRMED');
    expect(confirmed.urdNumber).toBe('URD/2020-2030/0001');
  });

  it('correctly calculates 100% fine weight for 99.5% GOLD and 99.9% SILVER URD purchases', async () => {
    const urd995 = await urdPurchaseService.createURDPurchase(
      {
        customerName: 'Bullion Seller',
        purchaseDate: '2026-07-15',
        metalType: 'GOLD',
        grossWeightMg: 10000,
        purityPercent: 99.5,
        ratePerGramPaise: 700000,
        paymentMode: 'CASH',
      },
      FIRM_ID
    );
    expect(urd995.fineWeightMg).toBe(10000);

    const urdSilver999 = await urdPurchaseService.createURDPurchase(
      {
        customerName: 'Silver Bullion Seller',
        purchaseDate: '2026-07-15',
        metalType: 'SILVER',
        grossWeightMg: 50000,
        purityPercent: 99.9,
        ratePerGramPaise: 8000,
        paymentMode: 'CASH',
      },
      FIRM_ID
    );
    expect(urdSilver999.fineWeightMg).toBe(50000);
  });
});

// ============================================================================
// TEST 18: Barcode Label and HUID Services
// ============================================================================
describe('Barcode Label and HUID Services', () => {
  it('generates barcode label data via getFirmForLabel and logs reprint events', async () => {
    const d = await createTestDesign();
    const item = await itemService.createItem(
      {
        designId: d.id,
        categoryId: 'CAT_1',
        hsnCode: '7113',
        purityPercent: 91.6,
        purityKarat: 22,
        grossWeightMg: 5000,
        stoneWeightMg: 500,
        beadsWeightMg: 500,
      },
      FIRM_ID
    );

    const label = await barcodeLabelService.generateBarcodeLabel(item.id, FIRM_ID);
    expect(label.frontSide.designName).toBe(d.name);
    expect(label.frontSide.purityDisplay).toBe('22K');
    expect(label.frontSide.grossWeightDisplay).toBe('5.000 g');
    expect(label.frontSide.netWeightDisplay).toBe('4.000 g');
    expect(label.backSide.firmCode).toBe('TST');
    expect(label.backSide.barcodeValue).toBe(item.sku);
    expect(label.backSide.skuDisplay).toBe(formatSKUDisplay(item.sku));

    const updatedItem = await itemService.addHUID(item.id, FIRM_ID, 'HU1234');
    expect(updatedItem.huid).toBe('HU1234');
    expect(updatedItem.barcodeReprintRequired).toBe(1);

    await expect(itemService.addHUID(item.id, FIRM_ID, 'HU5678')).rejects.toThrow(
      ERR.HUID_ALREADY_SET
    );

    await barcodeLabelService.logBarcodeReprint(item.id, FIRM_ID);
    const itemInDb = (await db
      .select()
      .from(items)
      .where(eq(items.id, item.id))
      .limit(1)
      .get()) as any;
    expect(itemInDb.barcodeReprintRequired).toBe(0);
  });
});

// ============================================================================
// TEST 19: Low Stock Threshold (v2.13 + v2.38 Loose Stock)
// ============================================================================
describe('Low Stock Threshold (v2.13 + v2.38)', () => {
  it('enforces low stock threshold alerts on (design, purity) grain', async () => {
    const d = await createTestDesign();

    await designService.updateDesignPurityLowStockThreshold(d.id, FIRM_ID, 91.6, 2);

    const [thresh] = await db
      .select()
      .from(designPurityThresholds)
      .where(
        and(
          eq(designPurityThresholds.designId, d.id),
          eq(designPurityThresholds.purityPercent, 91.6)
        )
      );
    expect(thresh.lowStockThreshold).toBe(2);

    let lowStock = await inventoryDrillDownService.getLowStockDesignPurityVariants(FIRM_ID);
    expect(lowStock.some((c) => c.designId === d.id && c.purityPercent === 91.6)).toBe(true);

    for (let i = 0; i < 3; i++) {
      const item = await itemService.createItem(
        {
          designId: d.id,
          categoryId: 'CAT_1',
          hsnCode: '7113',
          purityPercent: 91.6,
          purityKarat: 22,
          grossWeightMg: 5000,
        },
        FIRM_ID
      );
      await itemService.updateItemStatus(item.id, FIRM_ID, 'AVAILABLE');
    }

    lowStock = await inventoryDrillDownService.getLowStockDesignPurityVariants(FIRM_ID);
    expect(lowStock.some((c) => c.designId === d.id && c.purityPercent === 91.6)).toBe(false);
  });
});

// ============================================================================
// TEST 20: URD Print Page Specifications & Template Registry
// ============================================================================
describe('TEST 20: URD Print Page Specifications & Template Registry', () => {
  it('enforces A5 Landscape for URD Bill and A4 Portrait for Declaration', () => {
    expect(URD_PRINT_FORMATS.BILL).toMatchObject({
      paperSize: 'A5',
      orientation: 'landscape',
      width: 595,
      height: 420,
    });
    expect(URD_PRINT_FORMATS.DECLARATION).toMatchObject({
      paperSize: 'A4',
      orientation: 'portrait',
      width: 595,
      height: 842,
    });
  });

  it('persists and isolates declaration template preferences per firmId', () => {
    const firmA = 'firm_alpha_test';
    const firmB = 'firm_beta_test';

    expect(getFirmURDDeclarationTemplateId(firmA)).toBe('urdDeclaration1');
    setFirmURDDeclarationTemplateId(firmA, 'urdDeclaration2');
    expect(getFirmURDDeclarationTemplateId(firmA)).toBe('urdDeclaration2');
    expect(getFirmURDDeclarationTemplateId(firmB)).toBe('urdDeclaration1');

    setFirmURDDeclarationTemplateId(firmA, 'urdDeclaration1');
    expect(getFirmURDDeclarationTemplateId(firmA)).toBe('urdDeclaration1');
  });

  it('renders URD Purchase Bill and Declarations with correct @page rules', () => {
    const mockUrd: any = {
      id: 'urd_test_1',
      urdNumber: 'URD-2026-0001',
      purchaseDate: '2026-09-04',
      customerName: 'Suresh Patil',
      customerAddress: 'Station Road, Pune',
      customerMobile: '9876543210',
      metalType: 'GOLD',
      grossWeightMg: 10500,
      fineWeightMg: 9160,
      purityPercent: 91.6,
      ratePerGramPaise: 720000,
      totalValuePaise: 6595200,
      paymentMode: 'CASH',
    };
    const mockFirm: any = {
      id: FIRM_ID,
      name: 'V. J. Jewellers',
      proprietor: 'Vijay Joshi',
      phone1: '9822000000',
      city: 'Pune',
      stateName: 'Maharashtra',
      pincode: '411002',
    };

    const billHtml = renderURDTemplate1({
      urd: mockUrd,
      firm: mockFirm,
      bisLogoUri: null,
      firmLogoUri: null,
      symbol: '₹',
      grossGrams: '10.500',
      fineGrams: '9.160',
      grossValueRupees: '65952.00',
      totalRupees: '65952.00',
      rateRupees: '7200.00',
      words: 'Rupees Sixty-Five Thousand Nine Hundred Fifty-Two Only',
      formattedDate: '04/09/2026',
      idProofHtml: '',
      cashAmt: '65952.00',
      bankAmt: '0.00',
      chequeAmt: '0.00',
      upiAmt: '0.00',
      discountRupees: '0.00',
      hasDiscount: false,
    });
    expect(billHtml).toContain('size: A5 landscape');

    const decHtml = renderURDCustomerDeclaration1({
      urd: mockUrd,
      firm: mockFirm,
      firmLogoUri: null,
      symbol: '₹',
      grossGrams: '10.500',
      fineGrams: '9.160',
      ratePerGram: '7200.00',
      totalRupees: '65952.00',
      formattedDate: '04/09/2026',
      idProofType: 'ID Card',
      idProofNumber: '[Aadhaar Redacted]',
    });
    expect(decHtml).toContain('size: A4 portrait');

    const decHtml2 = renderURDCustomerDeclaration2({
      urd: mockUrd,
      firm: mockFirm,
      symbol: '₹',
      grossGrams: '10.500',
      fineGrams: '9.160',
      grossValueRupees: '65952.00',
      totalRupees: '65952.00',
      rateRupees: '7200.00',
      words: 'Rupees Sixty-Five Thousand Nine Hundred Fifty-Two Only',
      formattedDate: '04/09/2026',
      idProofHtml: '',
      cashAmt: '65952.00',
      bankAmt: '0.00',
      chequeAmt: '0.00',
      upiAmt: '0.00',
      discountRupees: '0.00',
      hasDiscount: false,
    });
    expect(decHtml2).toContain('size: A4 portrait');
  });
});

// ============================================================================
// TEST 21: FIX-FGC-ROUND-1 (v2.41) — 4-Arg computeFineGoldChargedMg
// ============================================================================
describe('TEST 21: computeFineGoldChargedMg 100%-purity rounding (v2.41)', () => {
  it('charges on (100 + wastage) at 99.5/99.9/99.99 GOLD and 99.9 SILVER', () => {
    expect(computeFineGoldChargedMg(10000, 99.5, 0.2, 'GOLD')).toBe(10020);
    expect(computeFineGoldChargedMg(10000, 99.9, 1, 'GOLD')).toBe(10100);
    expect(computeFineGoldChargedMg(10000, 99.9, 1, 'SILVER')).toBe(10100);
    expect(computeFineGoldChargedMg(10000, 99.5, 1, 'SILVER')).toBe(10050); // 99.5 is NOT rounded for SILVER
    expect(computeFineGoldChargedMg(10000, 91.6, 0, 'GOLD')).toBeNull();
  });
});

// ============================================================================
// TEST 22: Seam P2-9 createItemTx, LOOSE Guard, Bulk & deleteItem Audit
// ============================================================================
describe('TEST 22: createItemTx (P2-9), LOOSE Guard, Bulk & deleteItem Audit', () => {
  it('rejects LOOSE design with ITEM_DESIGN_IS_LOOSE_STOCK across single & bulk create', async () => {
    const looseDesign = await createTestDesign('GOLD', 'LOOSE');
    await expect(
      itemService.createItem(
        {
          designId: looseDesign.id,
          categoryId: 'CAT_1',
          hsnCode: '7113',
          purityPercent: 91.6,
          purityKarat: 22,
          grossWeightMg: 5000,
        },
        FIRM_ID
      )
    ).rejects.toThrow(ERR.ITEM_DESIGN_IS_LOOSE_STOCK);
  });

  it('creates items via createItemTx with purchaseInvoiceId and deletes with itemId in audit', async () => {
    const d = await createTestDesign();
    const created = safeTransaction((tx) =>
      itemService.createItemTx(
        tx,
        {
          designId: d.id,
          categoryId: 'CAT_1',
          hsnCode: '7113',
          purityPercent: 91.6,
          purityKarat: 22,
          grossWeightMg: 4000,
          purchaseInvoiceId: 'PINV-99',
        },
        FIRM_ID,
        '2026-07-15'
      )
    );
    expect(created.purchaseInvoiceId).toBe('PINV-99');
    expect(created.status).toBe('DRAFT');

    await itemService.deleteItem(created.id, FIRM_ID, 'Test cleanup');
    const delAudit = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, created.id), eq(auditLogs.eventType, 'ITEM_DELETED')));
    expect(JSON.parse(delAudit[0].payload || '{}').itemId).toBe(created.id);
  });
});

// ============================================================================
// TEST 23: Loose Stock v2.37–v2.42 (P2-4, P2-5, Category, Depletion Invariant)
// ============================================================================
describe('TEST 23: Loose Stock v2.37–v2.42 Contracts', () => {
  it('enforces categoryId, piece/weight zero-coupling invariant, and P2-4 restoreToLooseLot', async () => {
    const looseDesign = await createTestDesign('SILVER', 'LOOSE');

    const lot = await looseStockService.addLooseStock(
      {
        designId: looseDesign.id,
        categoryId: 'CAT_1',
        purityPercent: 92.5,
        purityKarat: 0,
        pieceCount: 5,
        totalWeightMg: 50000,
        hsnCode: '7113',
      },
      FIRM_ID
    );
    expect(lot.categoryId).toBe('CAT_1');

    // Seam P2-5: firm-scoped getById returns itemName
    const withDesign = safeTransaction((tx) =>
      looseStockLotRepository.getById(tx, lot.id, FIRM_ID)
    );
    expect(withDesign?.itemName).toBe(looseDesign.name);

    // FIX-LOOSE-INVARIANT-1 (v2.41): selling final piece with weight remaining throws
    expect(() =>
      safeTransaction((tx) =>
        looseStockService.sellFromLooseLot(tx, lot.id, FIRM_ID, 5, 40000, 'INV-L1')
      )
    ).toThrow(ERR.LOOSE_STOCK_WEIGHT_INVALID);

    // Selling all pieces + all weight depletes the lot
    safeTransaction((tx) =>
      looseStockService.sellFromLooseLot(tx, lot.id, FIRM_ID, 5, 50000, 'INV-L1')
    );
    const depleted = await looseStockLotRepository.getById(lot.id, FIRM_ID);
    expect(depleted?.status).toBe('DEPLETED');

    // Seam P2-4: restoreToLooseLot re-activates DEPLETED lot with STOCK_RESTORED event
    safeTransaction((tx) =>
      looseStockService.restoreToLooseLot(tx, lot.id, FIRM_ID, 2, 20000, 'CN-L1')
    );
    const restored = await looseStockLotRepository.getById(lot.id, FIRM_ID);
    expect(restored?.status).toBe('ACTIVE');
    expect(restored?.pieceCount).toBe(2);
    expect(restored?.totalWeightMg).toBe(20000);
  });
});

// ============================================================================
// TEST 24: Old Metal Lots v2.40–v2.56 (Link Conflict, GIVEN_TO_SUPPLIER, Fine Issuance)
// ============================================================================
describe('TEST 24: Old Metal Lots v2.40–v2.56 Contracts', () => {
  it('throws OLD_METAL_LINK_CONFLICT if both saleInvoiceId and urdPurchaseId are provided', async () => {
    await expect(
      oldMetalLotService.createOldMetalLot(
        {
          receivedFrom: 'Conflict Test',
          receivedDate: '2026-07-15',
          metal: 'GOLD',
          grossWeightMg: 5000,
          purityPercent: 91.6,
          saleInvoiceId: 'INV-1',
          urdPurchaseId: 'URD-1',
        },
        FIRM_ID
      )
    ).rejects.toThrow(ERR.OLD_METAL_LINK_CONFLICT);
  });

  it('allows GIVEN_TO_SUPPLIER & reversal only on fine-stage lots and exposes REFINERY_OUTPUT for issuance', async () => {
    const rawLot = await oldMetalLotService.createOldMetalLot(
      {
        receivedFrom: 'Raw Customer',
        receivedDate: '2026-07-15',
        metal: 'GOLD',
        grossWeightMg: 5000,
        purityPercent: 91.6,
        metalSource: 'CUSTOMER',
      },
      FIRM_ID
    );
    await expect(
      oldMetalLotService.updateOldMetalLotStatus(rawLot.id, FIRM_ID, 'GIVEN_TO_SUPPLIER')
    ).rejects.toThrow(ERR.INVALID_LOT_TRANSITION);

    const refinedLot = await oldMetalLotService.createOldMetalLot(
      {
        receivedFrom: 'Refinery House',
        receivedDate: '2026-07-15',
        metal: 'GOLD',
        grossWeightMg: 5000,
        purityPercent: 99.9,
        metalSource: 'REFINERY_OUTPUT',
      },
      FIRM_ID
    );

    const issuable = await oldMetalLotService.findAvailableForIssuance(FIRM_ID, 'GOLD');
    expect(issuable.some((l) => l.id === refinedLot.id)).toBe(true);
    expect(issuable.some((l) => l.id === rawLot.id)).toBe(false);

    // GIVEN_TO_SUPPLIER -> RECEIVED reversal (v2.56)
    await oldMetalLotService.updateOldMetalLotStatus(refinedLot.id, FIRM_ID, 'GIVEN_TO_SUPPLIER');
    await oldMetalLotService.updateOldMetalLotStatus(
      refinedLot.id,
      FIRM_ID,
      'RECEIVED',
      'Supplier payment reversed'
    );
    const afterRev = await oldMetalLotRepository.getById(refinedLot.id, FIRM_ID);
    expect(afterRev?.status).toBe('RECEIVED');
  });
});

// ============================================================================
// TEST 25 & 26: URD Cancellation (P2-15), Amount Cap (v2.53), Print Guard & DRAFT URD FY Block (v2.58)
// ============================================================================
describe('TEST 25 & 26: URD Cancellation (P2-15), Cap, Print Guard & FY Close Block', () => {
  it('enforces URD_MAX_TOTAL_PAISE = 99999999999 boundary (v2.53)', async () => {
    expect(URD_MAX_TOTAL_PAISE).toBe(99999999999);
    await expect(
      urdPurchaseService.createURDPurchase(
        {
          customerName: 'Max OK',
          purchaseDate: '2026-07-15',
          metalType: 'GOLD',
          grossWeightMg: 10000,
          purityPercent: 99.9,
          ratePerGramPaise: 100000,
          totalValuePaise: 99999999999,
          paymentMode: 'CASH',
        },
        FIRM_ID
      )
    ).resolves.toBeDefined();

    await expect(
      urdPurchaseService.createURDPurchase(
        {
          customerName: 'Too High',
          purchaseDate: '2026-07-15',
          metalType: 'GOLD',
          grossWeightMg: 10000,
          purityPercent: 99.9,
          ratePerGramPaise: 100000,
          totalValuePaise: 100000000000,
          paymentMode: 'CASH',
        },
        FIRM_ID
      )
    ).rejects.toThrow(ERR.URD_AMOUNT_EXCEEDS_MAX);
  });

  it('blocks FY close on DRAFT URD, unblocks via cancelURDPurchase, and blocks printing DRAFT/CANCELLED', async () => {
    const urd = await urdPurchaseService.createURDPurchase(
      {
        customerName: 'Draft URD Customer',
        purchaseDate: '2026-07-15',
        metalType: 'GOLD',
        grossWeightMg: 10000,
        purityPercent: 91.6,
        ratePerGramPaise: 600000,
        paymentMode: 'CASH',
      },
      FIRM_ID
    );

    // Printing DRAFT fails with URD_NOT_CONFIRMED
    await expect(urdPrintService.generateURDPurchaseBill(urd.id, FIRM_ID)).rejects.toThrow(
      ERR.URD_NOT_CONFIRMED
    );

    // FY Close blocked by DRAFT URD (v2.58)
    const pre = await fyService.preCloseChecks('mock_fy', FIRM_ID);
    expect(pre.issues.some((i) => i.code === ERR.FY_CLOSE_BLOCKED_DRAFT_URDS)).toBe(true);

    // Cancel DRAFT URD -> voids lot, unblocks FY close
    const cancelled = await urdPurchaseService.cancelURDPurchase(
      urd.id,
      FIRM_ID,
      'Customer cancelled'
    );
    expect(cancelled.status).toBe('CANCELLED');
    const lotAfter = await oldMetalLotRepository.getById(urd.oldMetalLotId, FIRM_ID);
    expect(lotAfter?.status).toBe('VOIDED');

    // Printing CANCELLED also fails with URD_NOT_CONFIRMED
    await expect(urdPrintService.generateURDPurchaseBill(urd.id, FIRM_ID)).rejects.toThrow(
      ERR.URD_NOT_CONFIRMED
    );

    const preAfter = await fyService.preCloseChecks('mock_fy', FIRM_ID);
    expect(preAfter.issues.some((i) => i.code === ERR.FY_CLOSE_BLOCKED_DRAFT_URDS)).toBe(false);
  });

  it('rejects public cancelURDPurchase on CONFIRMED URD with URD_CANCEL_VIA_PHASE3', async () => {
    const urd = await urdPurchaseService.createURDPurchase(
      {
        customerName: 'Confirmed URD Customer',
        purchaseDate: '2026-07-15',
        metalType: 'GOLD',
        grossWeightMg: 10000,
        purityPercent: 91.6,
        ratePerGramPaise: 600000,
        paymentMode: 'CASH',
      },
      FIRM_ID
    );
    await urdPurchaseService.confirmURDPurchase(urd.id, FIRM_ID);

    await expect(
      urdPurchaseService.cancelURDPurchase(urd.id, FIRM_ID, 'Wrong entry')
    ).rejects.toThrow(ERR.URD_CANCEL_VIA_PHASE3);
  });
});

// ============================================================================
// TEST 27 & 28: Verify Check 8, STEP 11 Repair & Remaining Seams (P2-1/2/3/8/11, v2.48)
// ============================================================================
describe('TEST 27 & 28: Check 8, Sequence Repair & Cross-Phase Seams', () => {
  it('flags SEQUENCE_COUNTER_BEHIND as WARNING in Check 8 and repairs raise-only', async () => {
    const d = await createTestDesign();
    const item = await itemService.createItem(
      {
        designId: d.id,
        categoryId: 'CAT_1',
        hsnCode: '7113',
        purityPercent: 91.6,
        purityKarat: 22,
        grossWeightMg: 5000,
      },
      FIRM_ID
    );
    // Simulate a counter behind the issued SKU
    const mmyy = item.sku.slice(-8, -4);
    const counterId = `${FIRM_ID}_${mmyy}`;
    await db
      .update(sequenceCounters)
      .set({ currentSeq: 0 })
      .where(eq(sequenceCounters.id, counterId));

    const issues = await inventoryVerifyService.runInventoryChecks(FIRM_ID);
    const behind = issues.find((i) => i.code === 'SEQUENCE_COUNTER_BEHIND');
    expect(behind?.severity).toBe('WARNING');

    const repaired = await inventoryAuditService.repairSequenceCounter(counterId, FIRM_ID);
    expect(repaired.oldSeq).toBe(0);
    expect(repaired.newSeq).toBe(1);

    await expect(
      inventoryAuditService.repairSequenceCounter(counterId, FIRM_ID)
    ).rejects.toThrow(ERR.SEQUENCE_COUNTER_NO_REPAIR_NEEDED);
  });

  it('supports P2-8 getByIdWithDesign, P2-11 setSaleInvoiceId, and v2.48 RETURNED origin lookup', async () => {
    const d = await createTestDesign();
    const item = await itemService.createItem(
      {
        designId: d.id,
        categoryId: 'CAT_1',
        hsnCode: '7113',
        purityPercent: 91.6,
        purityKarat: 22,
        grossWeightMg: 5000,
      },
      FIRM_ID
    );
    await itemService.updateItemStatus(item.id, FIRM_ID, 'DAMAGED');
    await itemService.updateItemStatus(item.id, FIRM_ID, 'RETURNED', 'Supplier return');

    const view = safeTransaction((tx) => itemRepository.getByIdWithDesign(tx, item.id, FIRM_ID));
    expect(view?.itemName).toBe(d.name);

    safeTransaction((tx) => itemRepository.setSaleInvoiceId(tx, FIRM_ID, item.id, 'INV-77'));
    const latestReturn = safeTransaction((tx) =>
      itemEventRepository.getLatestByItemIdAndNewValue(
        tx,
        item.id,
        'ITEM_STATUS_CHANGED',
        'RETURNED',
        FIRM_ID
      )
    );
    expect(latestReturn?.oldValue).toBe('DAMAGED');
  });
});

// ============================================================================
// TEST 29: FIX-P2-FINESTOCK-1 (v2.60) + FIX-P2-PURCHFINE-1/TEST-1 (v2.61–v2.62)
// ============================================================================
describe('TEST 29: Fine Stock Movements (P2-17), PURCHASE_RECEIPT & FY Close', () => {
  it('records IN/OUT including PURCHASE_RECEIPT, enforces FINE_STOCK_INSUFFICIENT, and includes balance in closeFY()', async () => {
    const openingId = await fineStockService.recordOpeningFineStock(
      { metal: 'GOLD', fineWeightMg: 25000, entryDate: '2026-07-01', notes: 'Opening bar' },
      FIRM_ID
    );

    // FIX-P2-PURCHFINE-TEST-1 (v2.62): PURCHASE_RECEIPT enters fine stock (IN only)
    safeTransaction((tx) => {
      fineStockService.recordInTx(tx, {
        firmId: FIRM_ID,
        metal: 'GOLD',
        fineWeightMg: 15000,
        movementType: 'PURCHASE_RECEIPT',
        movementDate: '2026-07-05',
        refType: 'PURCHASE_INVOICE',
        refId: 'PINV-BULLION-1',
      });
    });

    // Rejects wrong direction & non-positive weights
    expect(() =>
      safeTransaction((tx) =>
        fineStockService.recordOutTx(tx, {
          firmId: FIRM_ID,
          metal: 'GOLD',
          fineWeightMg: 1000,
          movementType: 'PURCHASE_RECEIPT',
          movementDate: '2026-07-06',
        })
      )
    ).toThrow(ERR.FINE_STOCK_MOVEMENT_INVALID);

    expect(() =>
      safeTransaction((tx) =>
        fineStockService.recordOutTx(tx, {
          firmId: FIRM_ID,
          metal: 'GOLD',
          fineWeightMg: 50000, // exceeds 40000 balance
          movementType: 'ISSUED_TO_KARIGAR',
          movementDate: '2026-07-06',
        })
      )
    ).toThrow(ERR.FINE_STOCK_INSUFFICIENT);

    // Valid OUT
    safeTransaction((tx) => {
      fineStockService.recordOutTx(tx, {
        firmId: FIRM_ID,
        metal: 'GOLD',
        fineWeightMg: 10000,
        movementType: 'GIVEN_TO_SUPPLIER',
        movementDate: '2026-07-07',
        refType: 'SUPPLIER_PAYMENT',
        refId: 'SPAY-1',
      });
    });

    const balAsOf04 = safeTransaction((tx) =>
      fineStockService.getBalanceTx(tx, FIRM_ID, 'GOLD', '2026-07-04')
    );
    expect(balAsOf04).toBe(25000);

    const balNow = safeTransaction((tx) => fineStockService.getBalanceTx(tx, FIRM_ID, 'GOLD'));
    expect(balNow).toBe(30000);

    // listMovements newest-first with running balance
    const list = await fineStockService.listMovements(FIRM_ID, 'GOLD');
    expect(list.length).toBe(3);
    expect(list[0].runningBalanceMg).toBe(30000);
    expect(list[1].movementType).toBe('PURCHASE_RECEIPT');
    expect(list[1].runningBalanceMg).toBe(40000);

    // Reverse opening entry once; second reversal fails
    await fineStockService.reverseOpeningFineStock(openingId, 'Entered wrong bar', FIRM_ID);
    await expect(
      fineStockService.reverseOpeningFineStock(openingId, 'Duplicate reversal', FIRM_ID)
    ).rejects.toThrow(ERR.FINE_STOCK_MOVEMENT_INVALID);

    // Remaining balance: 5000mg (15000 PURCHASE_RECEIPT - 10000 GIVEN_TO_SUPPLIER)
    const extra = await inventoryDrillDownService.getInventoryExtraStockSummary(FIRM_ID);
    expect(extra.fineStockGold.fineWeightMg).toBe(5000);
    expect(extra.fineStockSilver.fineWeightMg).toBe(0);

    // closeFY() includes fine stock balance in openGoldLotFineMg / totalOpeningFineMg
    await fyService.closeFY('mock_fy', FIRM_ID);
    const fyLogs = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, 'mock_fy'), eq(auditLogs.eventType, 'FY_CLOSE_FINE_BALANCE')));
    const parsed = JSON.parse(fyLogs[0].payload || '{}');
    expect(parsed.fineBalanceComponents.openGoldLotFineMg).toBe(5000);
    expect(parsed.fineBalanceComponents.totalOpeningFineMg).toBe(5000);
  });
});

// ============================================================================
// TEST 30: FIX-P2-LOTCOST-1 (v2.60, Seam P2-16) — totalAmountPaise on OldMetalLot
// ============================================================================
describe('TEST 30: Old Metal Lot totalAmountPaise Cost Basis (P2-16)', () => {
  it('derives purchaseRatePaise from totalAmountPaise and rejects conflicts/invalid amounts', async () => {
    const lot = await oldMetalLotService.createOldMetalLot(
      {
        receivedFrom: 'Melt Batch #1',
        receivedDate: '2026-07-15',
        metal: 'GOLD',
        grossWeightMg: 10000,
        purityPercent: 99.5, // rounds to 10000mg fine
        metalSource: 'MELT_OUTPUT',
        totalAmountPaise: 7000000, // ₹70,000 for 10g -> ₹7,000/g (700000 paise/g)
      },
      FIRM_ID
    );
    expect(lot.totalAmountPaise).toBe(7000000);
    expect(lot.purchaseRatePaise).toBe(700000);

    await expect(
      oldMetalLotService.createOldMetalLot(
        {
          receivedFrom: 'Conflict',
          receivedDate: '2026-07-15',
          metal: 'GOLD',
          grossWeightMg: 10000,
          purityPercent: 91.6,
          purchaseRatePaise: 600000,
          totalAmountPaise: 5000000,
        },
        FIRM_ID
      )
    ).rejects.toThrow(ERR.OLD_METAL_COST_CONFLICT);

    await expect(
      oldMetalLotService.createOldMetalLot(
        {
          receivedFrom: 'Negative',
          receivedDate: '2026-07-15',
          metal: 'GOLD',
          grossWeightMg: 10000,
          purityPercent: 91.6,
          totalAmountPaise: -100,
        },
        FIRM_ID
      )
    ).rejects.toThrow(ERR.OLD_METAL_TOTAL_AMOUNT_INVALID);
  });
});

// ============================================================================
// TEST 31 & 32: Seams P2-18/P2-19 & FIX-P2-PURITYSQL-1 (v2.60)
// ============================================================================
describe('TEST 31 & 32: Karigar Return Search (P2-18), Item Fine Sums (P2-19) & fineSqlExpr()', () => {
  it('supports findItemsForKarigarReturn, getByIdForReturnTx, sumFineInStockTx & sumFineCreatedTx', async () => {
    const goldDesign = await createTestDesign('GOLD', 'SERIALIZED');
    const silverDesign = await createTestDesign('SILVER', 'SERIALIZED');

    const returnedGold = await itemService.createItem(
      {
        designId: goldDesign.id,
        categoryId: 'CAT_1',
        hsnCode: '7113',
        purityPercent: 91.6,
        purityKarat: 22,
        grossWeightMg: 10000,
        metalSource: 'JOB_WORK_RETURN',
        entryDate: '2026-07-10',
      },
      FIRM_ID
    );
    await itemService.updateItemStatus(returnedGold.id, FIRM_ID, 'AVAILABLE');

    const openingGold = await itemService.createItem(
      {
        designId: goldDesign.id,
        categoryId: 'CAT_1',
        hsnCode: '7113',
        purityPercent: 99.5, // rounds to 5000mg fine
        purityKarat: 24,
        grossWeightMg: 5000,
        metalSource: 'OPENING_BALANCE',
        entryDate: '2026-07-12',
      },
      FIRM_ID
    );
    await itemService.updateItemStatus(openingGold.id, FIRM_ID, 'DAMAGED');

    const silverItem = await itemService.createItem(
      {
        designId: silverDesign.id,
        categoryId: 'CAT_1',
        hsnCode: '7113',
        purityPercent: 92.5,
        purityKarat: 0,
        grossWeightMg: 20000,
        metalSource: 'JOB_WORK_RETURN',
        entryDate: '2026-07-12',
      },
      FIRM_ID
    );
    await itemService.updateItemStatus(silverItem.id, FIRM_ID, 'AVAILABLE');

    const goldReturns = await inventorySearchService.findItemsForKarigarReturn(FIRM_ID, 'GOLD');
    expect(goldReturns.map((r) => r.itemId)).toEqual([returnedGold.id]);

    const txRow = safeTransaction((tx) => itemRepository.getByIdForReturnTx(tx, returnedGold.id));
    expect(txRow?.id).toBe(returnedGold.id);

    const fineInStockGold = safeTransaction((tx) =>
      itemRepository.sumFineInStockTx(tx, FIRM_ID, 'GOLD')
    );
    expect(fineInStockGold).toBe(9160 + 5000);

    const openingGoldFine = safeTransaction((tx) =>
      itemRepository.sumFineCreatedTx(tx, FIRM_ID, 'GOLD', 'OPENING_BALANCE', '2026-07-01', '2026-07-31')
    );
    expect(openingGoldFine).toBe(5000);
  });

  it('fineSqlExpr() matches resolveFineWeightMg() across rounded and standard purities', () => {
    const expr = fineSqlExpr('weight_mg', 'purity_pct', 'metal');
    const cases: Array<{ weight: number; purity: number; metal: 'GOLD' | 'SILVER' }> = [
      { weight: 10000, purity: 99.5, metal: 'GOLD' },
      { weight: 10000, purity: 99.9, metal: 'GOLD' },
      { weight: 10000, purity: 99.99, metal: 'GOLD' },
      { weight: 10000, purity: 91.6, metal: 'GOLD' },
      { weight: 10000, purity: 99.9, metal: 'SILVER' },
      { weight: 10000, purity: 99.5, metal: 'SILVER' },
      { weight: 10000, purity: 92.5, metal: 'SILVER' },
    ];

    for (const c of cases) {
      const row = db.get<{ fine: number }>(
        sql.raw(
          `SELECT ROUND(${expr}) AS fine FROM (SELECT ${c.weight} AS weight_mg, ${c.purity} AS purity_pct, '${c.metal}' AS metal)`
        )
      );
      expect(row?.fine).toBe(resolveFineWeightMg(c.weight, c.purity, c.metal).fineWeightMg);
    }
  });
});

// ============================================================================
// TEST 33: FIX-P2-KPAY-1 (v2.63) + FIX-P2-KPAYREV-1 (v2.64) + FIX-P2-BATCHCANCEL-1 (v2.63)
// ============================================================================
describe('TEST 33: Karigar Fine Payment/Reversal & Batch-Cancel Lot Transitions (v2.63–v2.64)', () => {
  it('supports PAID_TO_KARIGAR (OUT only) and KARIGAR_PAYMENT_REVERSAL (IN only) in fine stock', async () => {
    await fineStockService.recordOpeningFineStock(
      { metal: 'GOLD', fineWeightMg: 20000, entryDate: '2026-07-01' },
      FIRM_ID
    );

    // PAID_TO_KARIGAR is OUT only
    expect(() =>
      safeTransaction((tx) =>
        fineStockService.recordInTx(tx, {
          firmId: FIRM_ID,
          metal: 'GOLD',
          fineWeightMg: 5000,
          movementType: 'PAID_TO_KARIGAR',
          movementDate: '2026-07-05',
        })
      )
    ).toThrow(ERR.FINE_STOCK_MOVEMENT_INVALID);

    safeTransaction((tx) => {
      fineStockService.recordOutTx(tx, {
        firmId: FIRM_ID,
        metal: 'GOLD',
        fineWeightMg: 8000,
        movementType: 'PAID_TO_KARIGAR',
        movementDate: '2026-07-05',
        refType: 'KARIGAR_PAYMENT',
        refId: 'KPAY-1',
      });
    });

    expect(safeTransaction((tx) => fineStockService.getBalanceTx(tx, FIRM_ID, 'GOLD'))).toBe(12000);

    // KARIGAR_PAYMENT_REVERSAL is IN only
    expect(() =>
      safeTransaction((tx) =>
        fineStockService.recordOutTx(tx, {
          firmId: FIRM_ID,
          metal: 'GOLD',
          fineWeightMg: 8000,
          movementType: 'KARIGAR_PAYMENT_REVERSAL',
          movementDate: '2026-07-06',
        })
      )
    ).toThrow(ERR.FINE_STOCK_MOVEMENT_INVALID);

    safeTransaction((tx) => {
      fineStockService.recordInTx(tx, {
        firmId: FIRM_ID,
        metal: 'GOLD',
        fineWeightMg: 8000,
        movementType: 'KARIGAR_PAYMENT_REVERSAL',
        movementDate: '2026-07-06',
        refType: 'KARIGAR_PAYMENT',
        refId: 'KPAY-1',
      });
    });

    expect(safeTransaction((tx) => fineStockService.getBalanceTx(tx, FIRM_ID, 'GOLD'))).toBe(20000);
  });

  it('allows SENT_TO_MELT -> RECEIVED and SENT_TO_REFINERY -> RECEIVED on unfinished batch cancel', async () => {
    const meltLot = await oldMetalLotService.createOldMetalLot(
      {
        receivedFrom: 'Melt Cancel Lot',
        receivedDate: '2026-07-10',
        metal: 'GOLD',
        grossWeightMg: 10000,
        purityPercent: 91.6,
      },
      FIRM_ID
    );
    await oldMetalLotService.updateOldMetalLotStatus(meltLot.id, FIRM_ID, 'SENT_TO_MELT');
    await oldMetalLotService.updateOldMetalLotStatus(
      meltLot.id,
      FIRM_ID,
      'RECEIVED',
      'Melt batch cancelled'
    );
    expect((await oldMetalLotRepository.getById(meltLot.id, FIRM_ID))?.status).toBe('RECEIVED');

    const refLot = await oldMetalLotService.createOldMetalLot(
      {
        receivedFrom: 'Refinery Cancel Lot',
        receivedDate: '2026-07-10',
        metal: 'GOLD',
        grossWeightMg: 10000,
        purityPercent: 91.6,
      },
      FIRM_ID
    );
    await oldMetalLotService.updateOldMetalLotStatus(refLot.id, FIRM_ID, 'PENDING');
    await oldMetalLotService.updateOldMetalLotStatus(refLot.id, FIRM_ID, 'SENT_TO_REFINERY');
    await oldMetalLotService.updateOldMetalLotStatus(
      refLot.id,
      FIRM_ID,
      'RECEIVED',
      'Refinery batch cancelled'
    );
    expect((await oldMetalLotRepository.getById(refLot.id, FIRM_ID))?.status).toBe('RECEIVED');
  });
});

// ============================================================================
// TEST 34: FIX-P2-WEIGHTGUARD-1 & FIX-P2-STATUSGUARD-1 (v2.66)
// ============================================================================
describe('TEST 34: Item Weight Guards & Status Guards (v2.66)', () => {
  it('rejects fractional weights and negative stone/beads in createItem, createPhantomItem & adjustWeight', async () => {
    const d = await createTestDesign();

    await expect(
      itemService.createItem(
        {
          designId: d.id,
          categoryId: 'CAT_1',
          hsnCode: '7113',
          purityPercent: 91.6,
          purityKarat: 22,
          grossWeightMg: 1000.5,
        },
        FIRM_ID
      )
    ).rejects.toThrow(ERR.ITEM_GROSS_WEIGHT_INVALID);

    await expect(
      itemService.createItem(
        {
          designId: d.id,
          categoryId: 'CAT_1',
          hsnCode: '7113',
          purityPercent: 91.6,
          purityKarat: 22,
          grossWeightMg: 5000,
          stoneWeightMg: -10,
        },
        FIRM_ID
      )
    ).rejects.toThrow(ERR.ITEM_NET_WEIGHT_INVALID);

    await expect(
      itemService.createItem(
        {
          designId: d.id,
          categoryId: 'CAT_1',
          hsnCode: '7113',
          purityPercent: 91.6,
          purityKarat: 22,
          grossWeightMg: 5000,
          beadsWeightMg: 12.5,
        },
        FIRM_ID
      )
    ).rejects.toThrow(ERR.ITEM_NET_WEIGHT_INVALID);

    await expect(
      itemService.createPhantomItem(
        {
          designId: d.id,
          categoryId: 'CAT_1',
          hsnCode: '7113',
          purityPercent: 91.6,
          grossWeightMg: 5000.25,
        },
        FIRM_ID
      )
    ).rejects.toThrow(ERR.ITEM_GROSS_WEIGHT_INVALID);

    await expect(
      itemService.createPhantomItem(
        {
          designId: d.id,
          categoryId: 'CAT_1',
          hsnCode: '7113',
          purityPercent: 91.6,
          grossWeightMg: 5000,
          stoneWeightMg: -5,
        },
        FIRM_ID
      )
    ).rejects.toThrow(ERR.ITEM_NET_WEIGHT_INVALID);

    const item = await itemService.createItem(
      {
        designId: d.id,
        categoryId: 'CAT_1',
        hsnCode: '7113',
        purityPercent: 91.6,
        purityKarat: 22,
        grossWeightMg: 5000,
      },
      FIRM_ID
    );

    await expect(
      itemService.adjustWeight(item.id, FIRM_ID, 6000.5, 0, 0, 'Fractional')
    ).rejects.toThrow(ERR.ITEM_GROSS_WEIGHT_INVALID);

    await expect(
      itemService.adjustWeight(item.id, FIRM_ID, 6000, 0, -1, 'Negative beads')
    ).rejects.toThrow(ERR.ITEM_NET_WEIGHT_INVALID);
  });

  it('refuses SOLD and karigar transitions via updateItemStatus()', async () => {
    const d = await createTestDesign();
    const item = await itemService.createItem(
      {
        designId: d.id,
        categoryId: 'CAT_1',
        hsnCode: '7113',
        purityPercent: 91.6,
        purityKarat: 22,
        grossWeightMg: 5000,
      },
      FIRM_ID
    );

    await itemService.updateItemStatus(item.id, FIRM_ID, 'AVAILABLE');
    await expect(itemService.updateItemStatus(item.id, FIRM_ID, 'SOLD')).rejects.toThrow(
      ERR.INVALID_TRANSITION
    );

    await itemService.updateItemStatus(item.id, FIRM_ID, 'DAMAGED');
    await expect(
      itemService.updateItemStatus(item.id, FIRM_ID, 'SENT_TO_KARIGAR')
    ).rejects.toThrow(ERR.INVALID_TRANSITION);

    await itemService.sendToKarigar(item.id, FIRM_ID, 'Ramesh Karigar', 'Polish');
    await expect(itemService.updateItemStatus(item.id, FIRM_ID, 'AVAILABLE')).rejects.toThrow(
      ERR.INVALID_TRANSITION
    );
  });
});

// ============================================================================
// TEST 35: FIX-P2-LINKEDVOID-1 & FIX-P2-VOIDSEAM-1 (v2.66)
// ============================================================================
describe('TEST 35: Linked Old-Metal Lot Void Guard & Voided-Lot URD Confirm Guard (v2.66)', () => {
  it('refuses direct public void of URD/sale lots, allows tx seam void, and blocks confirming VOIDED-lot URD', async () => {
    const saleLot = await oldMetalLotService.createOldMetalLot(
      {
        receivedFrom: 'Sale Exchange',
        receivedDate: '2026-07-15',
        metal: 'GOLD',
        grossWeightMg: 6000,
        purityPercent: 91.6,
        saleInvoiceId: 'INV-VOID-TEST',
      },
      FIRM_ID
    );

    await expect(
      oldMetalLotService.updateOldMetalLotStatus(saleLot.id, FIRM_ID, 'VOIDED', 'Direct void')
    ).rejects.toThrow(ERR.INVALID_LOT_TRANSITION);

    // Tx seam (P2-7) used by Phase 3 credit notes still voids the linked lot atomically
    safeTransaction((tx) => {
      oldMetalLotService.updateOldMetalLotStatusTx(
        tx,
        saleLot.id,
        FIRM_ID,
        'VOIDED',
        'Credit note reversal'
      );
    });
    expect((await oldMetalLotRepository.getById(saleLot.id, FIRM_ID))?.status).toBe('VOIDED');

    const urd = await urdPurchaseService.createURDPurchase(
      {
        customerName: 'Linked URD Seller',
        purchaseDate: '2026-07-15',
        metalType: 'GOLD',
        grossWeightMg: 10000,
        purityPercent: 91.6,
        ratePerGramPaise: 600000,
        paymentMode: 'CASH',
      },
      FIRM_ID
    );

    await expect(
      oldMetalLotService.updateOldMetalLotStatus(
        urd.oldMetalLotId,
        FIRM_ID,
        'VOIDED',
        'Direct void'
      )
    ).rejects.toThrow(ERR.INVALID_LOT_TRANSITION);

    // Simulate a VOIDED lot on a still-DRAFT URD -> confirmURDPurchaseTx must refuse before consuming sequence
    safeTransaction((tx) => {
      oldMetalLotService.updateOldMetalLotStatusTx(tx, urd.oldMetalLotId, FIRM_ID, 'VOIDED');
    });

    await expect(urdPurchaseService.confirmURDPurchase(urd.id, FIRM_ID)).rejects.toThrow(
      ERR.INVALID_LOT_TRANSITION
    );
    const urdCounters = await db
      .select()
      .from(sequenceCounters)
      .where(eq(sequenceCounters.id, `${FIRM_ID}_URD_2020-2030`));
    expect(urdCounters.length).toBe(0);
  });
});

// ============================================================================
// TEST 36: FIX-P2-WEIGHTGUARD-2 (v2.66 Addendum 1) — URD, Old-Metal & Loose Stock
// ============================================================================
describe('TEST 36: Fractional Weight & Count Rejection in Old-Metal, URD & Loose Stock (v2.66)', () => {
  it('rejects fractional weights and piece counts across oldMetalLot, URD & looseStock services', async () => {
    await expect(
      oldMetalLotService.createOldMetalLot(
        {
          receivedFrom: 'Fractional Lot',
          receivedDate: '2026-07-15',
          metal: 'GOLD',
          grossWeightMg: 5000.5,
          purityPercent: 91.6,
        },
        FIRM_ID
      )
    ).rejects.toThrow(ERR.OLD_METAL_GROSS_WEIGHT_INVALID);

    await expect(
      urdPurchaseService.createURDPurchase(
        {
          customerName: 'Fractional URD',
          purchaseDate: '2026-07-15',
          metalType: 'GOLD',
          grossWeightMg: 10000.25,
          purityPercent: 91.6,
          ratePerGramPaise: 600000,
          paymentMode: 'CASH',
        },
        FIRM_ID
      )
    ).rejects.toThrow(ERR.URD_GROSS_WEIGHT_INVALID);

    const urd = await urdPurchaseService.createURDPurchase(
      {
        customerName: 'Valid URD',
        purchaseDate: '2026-07-15',
        metalType: 'GOLD',
        grossWeightMg: 10000,
        purityPercent: 91.6,
        ratePerGramPaise: 600000,
        paymentMode: 'CASH',
      },
      FIRM_ID
    );
    await expect(
      urdPurchaseService.updateURDPurchase(urd.id, FIRM_ID, { grossWeightMg: 10000.5 })
    ).rejects.toThrow(ERR.URD_GROSS_WEIGHT_INVALID);

    const looseDesign = await createTestDesign('GOLD', 'LOOSE');
    await expect(
      looseStockService.addLooseStock(
        {
          designId: looseDesign.id,
          categoryId: 'CAT_1',
          purityPercent: 91.6,
          purityKarat: 22,
          pieceCount: 2.5,
          totalWeightMg: 10000,
          hsnCode: '7113',
        },
        FIRM_ID
      )
    ).rejects.toThrow(ERR.LOOSE_STOCK_QUANTITY_INVALID);

    await expect(
      looseStockService.addLooseStock(
        {
          designId: looseDesign.id,
          categoryId: 'CAT_1',
          purityPercent: 91.6,
          purityKarat: 22,
          pieceCount: 2,
          totalWeightMg: 10000.5,
          hsnCode: '7113',
        },
        FIRM_ID
      )
    ).rejects.toThrow(ERR.LOOSE_STOCK_WEIGHT_INVALID);

    const lot = await looseStockService.addLooseStock(
      {
        designId: looseDesign.id,
        categoryId: 'CAT_1',
        purityPercent: 91.6,
        purityKarat: 22,
        pieceCount: 4,
        totalWeightMg: 20000,
        hsnCode: '7113',
      },
      FIRM_ID
    );

    expect(() =>
      safeTransaction((tx) =>
        looseStockService.sellFromLooseLot(tx, lot.id, FIRM_ID, 1.5, 5000, 'INV-F1')
      )
    ).toThrow(ERR.LOOSE_STOCK_QUANTITY_INVALID);

    expect(() =>
      safeTransaction((tx) =>
        looseStockService.sellFromLooseLot(tx, lot.id, FIRM_ID, 1, 5000.5, 'INV-F1')
      )
    ).toThrow(ERR.LOOSE_STOCK_WEIGHT_INVALID);

    expect(() =>
      safeTransaction((tx) =>
        looseStockService.restoreToLooseLot(tx, lot.id, FIRM_ID, 1.5, 5000, 'CN-F1')
      )
    ).toThrow(ERR.LOOSE_STOCK_QUANTITY_INVALID);

    expect(() =>
      safeTransaction((tx) =>
        looseStockService.restoreToLooseLot(tx, lot.id, FIRM_ID, 1, 5000.5, 'CN-F1')
      )
    ).toThrow(ERR.LOOSE_STOCK_WEIGHT_INVALID);
  });
});
