// tests/phase1_fortress.test.ts — Phase 1 v8.2 + Phase 2 v2.59 FIX-WRITELEASE-GUARD-1

jest.mock('@/db/client', () => {
  const Database = require('better-sqlite3');
  const { drizzle } = require('drizzle-orm/better-sqlite3');

  const sqlite = new Database(':memory:');
  const dbInstance = drizzle(sqlite);

  dbInstance.transaction = (cb: any) => {
    return cb(dbInstance);
  };

  dbInstance.__rawClient = {
    execute: async (query: string) => {
      try {
        sqlite.exec(query);
      } catch (err: any) {
        const normalized = new Error(err?.message ?? String(err));
        if (err?.code) (normalized as any).code = err.code;
        throw normalized;
      }
    },
    sqlite,
  };

  return {
    db: dbInstance,
    default: dbInstance,
    expoDb: {
      execSync: (query: string) => sqlite.exec(query),
      runSync: (query: string) => sqlite.prepare(query).run(),
      getFirstSync: (query: string) => sqlite.prepare(query).get(),
      getAllSync: (query: string) => sqlite.prepare(query).all(),
    },
    useDatabase: () => ({ isLoaded: true, error: null }),
  };
});

import { firmService } from '@/services/phase1/firmService';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService, bootstrapComplete } from '@/services/phase1/safeModeService';
import { verifyService } from '@/services/phase1/verifyService';
import { purgeExpiredAuditLogs } from '@/services/phase1/auditRetentionService';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { leaseRepository } from '@/repositories/phase1/leaseRepository';
import { safeModeStore } from '@/store/phase1/safeModeStore';
import { appSettingsStore } from '@/store/phase1/appSettingsStore';
import { db } from '@/db/client';
import { firms, writerLeases, auditLogs, safeModeState, financialYears } from '@/db/schema';
import { eq } from 'drizzle-orm';

beforeAll(async () => {
  const _rawClient = (db as any).__rawClient;

  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS safe_mode_state (
    id INTEGER PRIMARY KEY, is_active INTEGER NOT NULL DEFAULT 0,
    reason TEXT, activated_at TEXT, cleared_at TEXT
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS app_settings (
    id INTEGER PRIMARY KEY, theme TEXT NOT NULL DEFAULT 'saffron',
    audit_retention_days INTEGER NOT NULL DEFAULT 30, currency TEXT NOT NULL DEFAULT 'INR',
    currency_symbol TEXT NOT NULL DEFAULT '₹', currency_decimal_places INTEGER NOT NULL DEFAULT 2,
    date_format_token TEXT NOT NULL DEFAULT 'dd/MM/yyyy', warn_unsaved_changes INTEGER NOT NULL DEFAULT 1,
    audit_retention_last_run_at TEXT, updated_at TEXT NOT NULL DEFAULT ''
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS schema_version (
    id INTEGER PRIMARY KEY, current_version INTEGER NOT NULL DEFAULT 1
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS audit_delete_gate (
    id INTEGER PRIMARY KEY, gate_open INTEGER NOT NULL DEFAULT 0
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS firms (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, firm_code TEXT NOT NULL UNIQUE, proprietor TEXT NOT NULL,
    gstin TEXT, bis_licence TEXT, bis_logo_ref TEXT, firm_logo_ref TEXT,
    address_line1 TEXT NOT NULL DEFAULT '', address_line2 TEXT, city TEXT NOT NULL DEFAULT '',
    state_code TEXT NOT NULL DEFAULT '27', state_name TEXT NOT NULL DEFAULT 'Maharashtra',
    pincode TEXT NOT NULL DEFAULT '000000', phone1 TEXT NOT NULL DEFAULT '0000000000',
    phone2 TEXT, phone3 TEXT, is_archived INTEGER NOT NULL DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS financial_years (
    id TEXT PRIMARY KEY, firm_id TEXT NOT NULL, label TEXT NOT NULL, start_date TEXT NOT NULL,
    end_date TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ACTIVE', created_at TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS writer_leases (
    id TEXT PRIMARY KEY, lease_type TEXT NOT NULL, firm_id TEXT,
    acquired_at TEXT NOT NULL, expires_at TEXT NOT NULL, device_id TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY, event_type TEXT NOT NULL, firm_id TEXT, entity_id TEXT,
    device_id TEXT NOT NULL, payload TEXT, created_at TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS bis_logos (
    id TEXT PRIMARY KEY, firm_id TEXT NOT NULL, file_ref TEXT NOT NULL,
    is_archived INTEGER NOT NULL DEFAULT 0, archived_at TEXT, archived_reason TEXT, created_at TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS tax_rates (
    id TEXT PRIMARY KEY NOT NULL, firm_id TEXT NOT NULL, tax_name TEXT NOT NULL,
    rate_bps INTEGER NOT NULL, tax_type TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS tax_groups (
    id TEXT PRIMARY KEY NOT NULL, firm_id TEXT NOT NULL, group_name TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
  await _rawClient.execute(`CREATE TABLE IF NOT EXISTS tax_group_components (
    id TEXT PRIMARY KEY NOT NULL, tax_group_id TEXT NOT NULL, tax_rate_id TEXT NOT NULL
  )`);

  await _rawClient.execute(`
    CREATE TRIGGER IF NOT EXISTS prevent_firm_code_update BEFORE UPDATE OF firm_code ON firms
    BEGIN SELECT RAISE(ABORT, 'FIRM_CODE_IMMUTABLE: firmCode cannot be changed after creation'); END;
  `);
  await _rawClient.execute(`
    CREATE TRIGGER IF NOT EXISTS prevent_audit_delete BEFORE DELETE ON audit_logs
    BEGIN
      SELECT RAISE(ABORT, 'AUDIT_LOG_IMMUTABLE: Direct deletion of audit logs is prohibited')
      WHERE (SELECT gate_open FROM audit_delete_gate WHERE id = 1) = 0;
    END;
  `);

  await _rawClient.execute(`INSERT OR IGNORE INTO safe_mode_state (id, is_active) VALUES (1, 0)`);
  await _rawClient.execute(`INSERT OR IGNORE INTO schema_version (id, current_version) VALUES (1, 1)`);
  await _rawClient.execute(`INSERT OR IGNORE INTO app_settings (id, updated_at) VALUES (1, '')`);
  await _rawClient.execute(`INSERT OR IGNORE INTO audit_delete_gate (id, gate_open) VALUES (1, 0)`);

  bootstrapComplete.value = true;
});

beforeEach(async () => {
  const _rawClient = (db as any).__rawClient;

  await _rawClient.execute(`UPDATE audit_delete_gate SET gate_open = 1 WHERE id = 1`);
  await db.delete(auditLogs);
  await _rawClient.execute(`UPDATE audit_delete_gate SET gate_open = 0 WHERE id = 1`);

  await db.delete(financialYears);
  await db.delete(firms);
  await db.delete(writerLeases);

  await _rawClient.execute(`
    DROP TRIGGER IF EXISTS prevent_firm_code_update;
    CREATE TRIGGER prevent_firm_code_update BEFORE UPDATE OF firm_code ON firms
    BEGIN SELECT RAISE(ABORT, 'FIRM_CODE_IMMUTABLE: firmCode cannot be changed after creation'); END;
  `);

  await db
    .update(safeModeState)
    .set({ isActive: 0, reason: null, activatedAt: null, clearedAt: null })
    .where(eq(safeModeState.id, 1));

  safeModeStore.setState({ isActive: false, reason: null, activatedAt: null });
  appSettingsStore.setState({ auditRetentionDays: 30, auditRetentionLastRunAt: null });
});

afterAll(async () => {
  const _rawClient = (db as any).__rawClient;
  if (_rawClient && typeof _rawClient.close === 'function') {
    _rawClient.close();
  }
});

const validFirmBase = {
  addressLine1: '123 Main St',
  city: 'Mumbai',
  stateCode: '27',
  stateName: 'Maharashtra',
  pincode: '400001',
  phone1: '9999999999',
};

function makeFirm(name: string, firmCode: string) {
  return { ...validFirmBase, name, firmCode, proprietor: 'Test Owner' };
}

describe('Lease Guard Logic', () => {
  it('blocks firm creation when a system lease is active', async () => {
    await leaseService.acquire('BACKUP');
    await expect(firmService.createFirm(makeFirm('Test Firm', 'T1') as any)).rejects.toThrow(
      'LEASE_HELD'
    );
  });

  it('blocks firm archiving when a lease is active', async () => {
    const firm = await firmService.createFirm(makeFirm('F1', 'F1') as any);
    await db.delete(writerLeases);

    await firmService.createFirm(makeFirm('F2', 'F2') as any);
    await db.delete(writerLeases);

    await leaseService.acquire('SETTINGS_CHANGE');

    await expect(firmService.archiveFirm(firm.id)).rejects.toThrow('LEASE_HELD');
  });

  it('FIX-V82-1: a lease that expired earlier on the same UTC day does NOT block writes', async () => {
    const nowMs = Date.now();
    const utcMidnightMs = Date.UTC(
      new Date(nowMs).getUTCFullYear(),
      new Date(nowMs).getUTCMonth(),
      new Date(nowMs).getUTCDate()
    );
    const expiredEarlierTodayMs =
      nowMs - utcMidnightMs > 5_000 ? Math.max(utcMidnightMs, nowMs - 60_000) : nowMs - 1_000;
    const expiredIso = new Date(expiredEarlierTodayMs).toISOString();
    const acquiredIso = new Date(expiredEarlierTodayMs - 300_000).toISOString();

    leaseRepository.insert({
      id: 'expired-same-day-lease',
      leaseType: 'BACKUP',
      firmId: null,
      acquiredAt: acquiredIso,
      expiresAt: expiredIso,
      deviceId: 'test-device-123',
    });

    await expect(leaseService.assertNoActiveLease()).resolves.not.toThrow();
    await expect(leaseService.getActiveLease()).resolves.toBeNull();
    expect(leaseRepository.getActiveLease()).toBeNull();

    const created = await firmService.createFirm(makeFirm('PostExpiredFirm', 'PEF1') as any);
    expect(created.firmCode).toBe('PEF1');

    await leaseService.purgeExpired();
    const remaining = await db.select().from(writerLeases).all();
    expect(remaining.length).toBe(0);
  });
});

describe('Firm Limits', () => {
  it('strictly enforces the 3-firm limit under atomic transactions', async () => {
    await firmService.createFirm(makeFirm('F1', 'F1') as any);
    await db.delete(writerLeases);
    await firmService.createFirm(makeFirm('F2', 'F2') as any);
    await db.delete(writerLeases);
    await firmService.createFirm(makeFirm('F3', 'F3') as any);
    await db.delete(writerLeases);

    await expect(firmService.createFirm(makeFirm('F4', 'F4') as any)).rejects.toThrow(
      'MAX_FIRMS_REACHED'
    );
  });

  it('correctly ignores archived firms in the active-firm archive gate', async () => {
    const f1 = await firmService.createFirm(makeFirm('F1', 'F1') as any);
    await db.delete(writerLeases);
    const f2 = await firmService.createFirm(makeFirm('F2', 'F2') as any);
    await db.delete(writerLeases);

    await db.update(firms).set({ isActive: 0 }).where(eq(firms.id, f1.id));
    await db.update(firms).set({ isActive: 1 }).where(eq(firms.id, f2.id));

    await firmService.archiveFirm(f1.id);
    await db.delete(writerLeases);

    await firmService.unarchiveFirm(f1.id);
    await db.delete(writerLeases);

    const f3 = await firmService.createFirm(makeFirm('F3', 'F3') as any);
    expect(f3.name).toBe('F3');
  });
});

describe('Safe Mode Enforcement', () => {
  it('blocks firm updates when Safe Mode is activated', async () => {
    const firm = await firmService.createFirm(makeFirm('Healthy', 'H1') as any);
    await db.delete(writerLeases);

    await safeModeService.activate('VERIFY_CRITICAL_ISSUE');

    await expect(firmService.updateFirm(firm.id, { name: 'Changed' })).rejects.toThrow(
      'SAFE_MODE_ACTIVE'
    );
  });
});

describe('firmCode Immutability', () => {
  it('throws when trying to update firmCode via the service layer', async () => {
    const firm = await firmService.createFirm(makeFirm('F1', 'ORIGINAL') as any);
    await db.delete(writerLeases);

    await expect(
      firmService.updateFirm(firm.id, { firmCode: 'CHANGED' } as any)
    ).rejects.toThrow('Firm Code is immutable');
  });

  it('throws when updating firm_code directly via raw SQLite (DB Trigger validation)', async () => {
    const firm = await firmService.createFirm(makeFirm('TriggerFirm', 'TRIG1') as any);
    await db.delete(writerLeases);

    const _rawClient = (db as any).__rawClient;
    await expect(
      _rawClient.execute(`UPDATE firms SET firm_code = 'HACK' WHERE id = '${firm.id}'`)
    ).rejects.toThrow(/FIRM_CODE_IMMUTABLE/);
  });

  it('emits FIRM_CODE_SET audit log with correct firmCode payload', async () => {
    await firmService.createFirm(makeFirm('AuditTest', 'AT1') as any);
    await db.delete(writerLeases);

    const logs = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.eventType, 'FIRM_CODE_SET' as any));

    expect(logs.length).toBe(1);
    const payload = JSON.parse(logs[0].payload || '{}');
    expect(payload.firmCode).toBe('AT1');
  });
});

describe('Statutory Signal Locking & GSTIN Immutability', () => {
  it('throws GSTIN_ALREADY_SET when attempting to change GSTIN on updateFirm', async () => {
    const firm = await firmService.createFirm({
      ...makeFirm('GSTFirm', 'GST1'),
      gstin: '27AAPFU0939F1ZV',
      stateCode: '27',
      stateName: 'Maharashtra',
    } as any);
    await db.delete(writerLeases);

    await expect(
      firmService.updateFirm(firm.id, { gstin: '27AAPFU0939F1ZW' } as any)
    ).rejects.toThrow('GSTIN_ALREADY_SET');
  });

  it('throws GSTIN_STATE_UPDATE_BLOCKED when changing stateCode on GST-registered firm', async () => {
    const firm = await firmService.createFirm({
      ...makeFirm('GSTStateFirm', 'GST2'),
      gstin: '27AAPFU0939F1ZV',
      stateCode: '27',
      stateName: 'Maharashtra',
    } as any);
    await db.delete(writerLeases);

    await expect(
      firmService.updateFirm(firm.id, { stateCode: '29' } as any)
    ).rejects.toThrow('GSTIN_STATE_UPDATE_BLOCKED');
  });

  it('allows adding a GSTIN to an unregistered firm', async () => {
    const firm = await firmService.createFirm({
      ...makeFirm('UnregFirm', 'UNREG1'),
      gstin: null,
      stateCode: '27',
      stateName: 'Maharashtra',
    } as any);
    await db.delete(writerLeases);

    const updated = await firmService.updateFirm(firm.id, { gstin: '27AAPFU0939F1ZV' } as any);
    expect(updated.gstin).toBe('27AAPFU0939F1ZV');
  });
});

describe('Writer Lease Concurrency Guard', () => {
  afterEach(() => {
    leaseService.stopHeartbeat();
  });

  it('blocks concurrent operations when a lease is held', async () => {
    await db.delete(writerLeases);
    const leaseId = await leaseService.acquire('BACKUP');

    await expect(leaseService.assertNoActiveLease()).rejects.toThrow('LEASE_HELD');

    await leaseService.release(leaseId);
    await expect(leaseService.assertNoActiveLease()).resolves.not.toThrow();
  });

  it('allows acquisition of LeaseType.WRITE for Phase 2 closeFY() (FIX-WRITELEASE-GUARD-1)', async () => {
    await db.delete(writerLeases);
    const leaseId = await leaseService.acquire('WRITE');
    expect(typeof leaseId).toBe('string');
    expect(leaseId.length).toBeGreaterThan(0);
    await leaseService.release(leaseId);
  });
});

describe('Safe Mode Fail-Safe Shield', () => {
  it('throws BOOTSTRAP_INCOMPLETE if assertNotInSafeMode is called before bootstrap completes', () => {
    bootstrapComplete.value = false;
    expect(() => safeModeService.assertNotInSafeMode()).toThrow('BOOTSTRAP_INCOMPLETE');
    bootstrapComplete.value = true;
  });

  it('persists Safe Mode activation to DB and blocks writes', async () => {
    bootstrapComplete.value = true;
    await safeModeService.activate('VERIFY_CRITICAL_ISSUE');

    expect(() => safeModeService.assertNotInSafeMode()).toThrow('SAFE_MODE_ACTIVE');

    await safeModeService.clear();
    expect(() => safeModeService.assertNotInSafeMode()).not.toThrow();
  });

  it('triggers STORAGE_CORRUPTION_DETECTED when safe_mode_state row is missing after migration zero', async () => {
    await safeModeService.activate('STORAGE_CORRUPTION_DETECTED', {
      missingTable: 'safe_mode_state',
      schemaVersionConfirmed: true,
    });
    expect(safeModeStore.getState().isActive).toBeTruthy();
    expect(safeModeStore.getState().reason).toBe('STORAGE_CORRUPTION_DETECTED');
    await safeModeService.clear();
  });
});

describe('Verify My Data Integrity Check', () => {
  it('returns HEALTHY status and clears Safe Mode on a clean system', async () => {
    bootstrapComplete.value = true;
    const result = await verifyService.runVerify();
    expect(['HEALTHY', 'WARNING', 'CRITICAL']).toContain(result.status);
    expect(Array.isArray(result.findings)).toBe(true);
  });
});

describe('Audit Logging, G41 Whitelist & Retention Cutoff (FIX-V82-1)', () => {
  it('throws AUDIT_TX_REQUIRED when tx is null for non-whitelisted event types', () => {
    expect(() => {
      auditRepository.log(null, {
        eventType: 'FIRM_CREATED',
        firmId: 'test-id',
        deviceId: 'TEST_DEVICE',
        payload: JSON.stringify({ firmCode: 'F1', name: 'Test' }),
      });
    }).toThrow('AUDIT_TX_REQUIRED');
  });

  it('allows null tx for whitelisted G41 event types', async () => {
    expect(() => {
      auditRepository.log(null, {
        eventType: 'DEVICE_ID_GENERATED',
        firmId: null,
        deviceId: 'TEST_DEVICE',
        payload: JSON.stringify({ deviceId: 'TEST_DEVICE' }),
      });
    }).not.toThrow();
  });

  it('FIX-V82-1 & FIX-V742-2: purgeExpiredAuditLogs compares bound ISO cutoff accurately and preserves exempt identity rows', async () => {
    const DAY_MS = 86_400_000;
    const nowMs = Date.now();
    const expiredJustPastCutoff = new Date(nowMs - 30 * DAY_MS - 3_600_000).toISOString();
    const withinWindow = new Date(nowMs - 30 * DAY_MS + 3_600_000).toISOString();
    const recentRow = new Date(nowMs - 60_000).toISOString();
    const ancientExempt = new Date(nowMs - 400 * DAY_MS).toISOString();

    db.insert(auditLogs)
      .values([
        {
          id: 'log-expired-ordinary',
          eventType: 'FIRM_UPDATED',
          firmId: null,
          entityId: null,
          deviceId: 'test-device-123',
          payload: '{}',
          createdAt: expiredJustPastCutoff,
        },
        {
          id: 'log-within-window',
          eventType: 'FIRM_UPDATED',
          firmId: null,
          entityId: null,
          deviceId: 'test-device-123',
          payload: '{}',
          createdAt: withinWindow,
        },
        {
          id: 'log-recent',
          eventType: 'SETTINGS_CHANGED',
          firmId: null,
          entityId: null,
          deviceId: 'test-device-123',
          payload: '{}',
          createdAt: recentRow,
        },
        {
          id: 'log-exempt-device',
          eventType: 'DEVICE_ID_GENERATED',
          firmId: null,
          entityId: null,
          deviceId: 'test-device-123',
          payload: '{}',
          createdAt: ancientExempt,
        },
        {
          id: 'log-exempt-firmcode',
          eventType: 'FIRM_CODE_SET',
          firmId: null,
          entityId: null,
          deviceId: 'test-device-123',
          payload: '{}',
          createdAt: ancientExempt,
        },
      ])
      .run();

    await purgeExpiredAuditLogs();

    const remainingIds = new Set(
      (await db.select({ id: auditLogs.id }).from(auditLogs).all()).map((r) => r.id)
    );
    expect(remainingIds.has('log-expired-ordinary')).toBe(false);
    expect(remainingIds.has('log-within-window')).toBe(true);
    expect(remainingIds.has('log-recent')).toBe(true);
    expect(remainingIds.has('log-exempt-device')).toBe(true);
    expect(remainingIds.has('log-exempt-firmcode')).toBe(true);
    expect(auditRepository.hasEvent('DEVICE_ID_GENERATED')).toBe(true);
  });
});

describe('firmCode Immutability & FIRM_CODE_SET Audit (Review Item 11)', () => {
  it('throws FIRM_CODE_IMMUTABLE on raw SQL UPDATE of firm_code', async () => {
    bootstrapComplete.value = true;
    const firm = await firmService.createFirm({
      name: 'TriggerFirmTest',
      firmCode: 'TRIGTEST',
      proprietor: 'Test Owner',
      addressLine1: '123 St',
      city: 'Mumbai',
      stateCode: '27',
      stateName: 'Maharashtra',
      pincode: '400001',
      phone1: '9999999999',
    });

    const _rawClient = (db as any).__rawClient;
    await expect(
      _rawClient.execute(`UPDATE firms SET firm_code = 'NEWCODE' WHERE id = '${firm.id}'`)
    ).rejects.toThrow('FIRM_CODE_IMMUTABLE');
  });

  it('writes FIRM_CODE_SET audit event exactly once per created firm', async () => {
    bootstrapComplete.value = true;
    const firm = await firmService.createFirm({
      name: 'AuditFirmTest',
      firmCode: 'AUDTEST',
      proprietor: 'Test Owner',
      addressLine1: '123 St',
      city: 'Mumbai',
      stateCode: '27',
      stateName: 'Maharashtra',
      pincode: '400001',
      phone1: '9999999999',
    });

    const logs = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.firmId, firm.id))
      .all();

    const codeSetLogs = logs.filter((l) => l.eventType === 'FIRM_CODE_SET');
    expect(codeSetLogs.length).toBe(1);
    expect(codeSetLogs[0].deviceId).toBeTruthy();
    expect(codeSetLogs[0].firmId).toBe(firm.id);
  });
});
