// services/phase1/verifyService.ts — Phase 1 v8.0 & Phase 2–4 Canonical Implementation
// Implements G63, FIX-VSEC-2, FIX-V740-7 (rowid continuity check), FIX-V742-1 (Safe Mode clear guard),
// FIX-V743-3 (no duplicate Safe Mode activation), and INFO finding severity (Phase 2 & Phase 3 FIX-P3-REFUNDSAFE-1).

import { db } from '@/db/client';
import { eq, lt, and, isNotNull, notInArray, sql } from 'drizzle-orm';
import {
  firms,
  financialYears,
  writerLeases,
  auditLogs,
  schemaVersion,
  appSettings,
} from '@/db/schema';
import { safeModeService } from '@/services/phase1/safeModeService';
import { safeModeStore } from '@/store/phase1/safeModeStore';
import { verifyStore } from '@/store/phase1/verifyStore';
import { clearVerifyCache, writeVerifyCache } from '@/utils/verifyCache';
import { now } from '@/utils/now';
import { SCHEMA_VERSION } from '@/constants';

export type VerifyStatus = 'HEALTHY' | 'WARNING' | 'CRITICAL';
export type VerifySeverity = 'INFO' | VerifyStatus;

export interface VerifyFinding {
  severity: VerifySeverity;
  check: string;
  detail: string;
  firmId?: string;
}

export interface VerifyResult {
  status: VerifyStatus;
  findings: VerifyFinding[];
}

export type VerifyGlobalCheckHook = () => Promise<VerifyFinding[]>;
export type VerifyFirmCheckHook = (firmId: string) => Promise<VerifyFinding[]>;

const verifyGlobalChecks = new Map<string, VerifyGlobalCheckHook>();
const verifyFirmChecks = new Map<string, VerifyFirmCheckHook>();

export function registerVerifyGlobalCheck(id: string, hook: VerifyGlobalCheckHook): void {
  verifyGlobalChecks.set(id, hook);
}

export function registerVerifyFirmCheck(id: string, hook: VerifyFirmCheckHook): void {
  verifyFirmChecks.set(id, hook);
}

export function getRegisteredVerifyCheckIds(): { global: string[]; firm: string[] } {
  return {
    global: Array.from(verifyGlobalChecks.keys()),
    firm: Array.from(verifyFirmChecks.keys()),
  };
}

export const verifyService = {
  /**
   * Universal verify entry point implementing Phase 1 v8.0 G63 + Phase 2–4 checks.
   * verifyService does NOT call assertNotInSafeMode() or assertNoActiveLease() (read-only; PATH 1 Safe Mode exit).
   */
  async runVerify(firmId?: string): Promise<VerifyResult> {
    const findings: VerifyFinding[] = [];

    const allFirmRows = await db.select({ id: firms.id }).from(firms);
    const allFirmIds = allFirmRows.map((r) => r.id);
    const knownFirmIdSet = new Set(allFirmIds);

    // =========================================================================
    // 1. GLOBAL & CROSS-TABLE CHECKS (Run always; filtered by firmId at the end per G63 / FIX-V743-3)
    // =========================================================================

    // Check 1: Orphan FY check (FIX-V740-7: guarded against empty allFirmIds)
    try {
      const orphanFYs = allFirmIds.length
        ? await db
            .select({ id: financialYears.id, firmId: financialYears.firmId })
            .from(financialYears)
            .where(notInArray(financialYears.firmId, allFirmIds))
        : await db
            .select({ id: financialYears.id, firmId: financialYears.firmId })
            .from(financialYears);

      for (const row of orphanFYs) {
        findings.push({
          severity: 'CRITICAL',
          check: 'ORPHAN_FY',
          detail: `Financial year references non-existent firm ${row.firmId}`,
          firmId: row.firmId ?? undefined,
        });
      }
    } catch {}

    // Check 4: Firm isolation check
    try {
      const fyFirmIds = (
        await db.select({ firmId: financialYears.firmId }).from(financialYears)
      ).map((r) => r.firmId);

      const isolationViolations = fyFirmIds.filter((fid) => fid && !knownFirmIdSet.has(fid));
      if (isolationViolations.length > 0) {
        findings.push({
          severity: 'CRITICAL',
          check: 'FIRM_ISOLATION_VIOLATION',
          detail: `${isolationViolations.length} record(s) reference unknown firmId — firm isolation violated.`,
        });
      }
    } catch {}

    // Check 5: Audit log continuity — rowid insertion order (FIX-V740-7)
    try {
      const auditRows = await db
        .select({ firmId: auditLogs.firmId, createdAt: auditLogs.createdAt })
        .from(auditLogs)
        .where(isNotNull(auditLogs.firmId))
        .orderBy(auditLogs.firmId, sql`rowid`);

      const stats = new Map<string, { inversions: number; maxBackMs: number }>();
      let prevFirm: string | null = null;
      let prevTs = 0;

      for (const r of auditRows) {
        const ts = Date.parse(r.createdAt);
        if (r.firmId === prevFirm && ts < prevTs) {
          const s = stats.get(r.firmId!) ?? { inversions: 0, maxBackMs: 0 };
          s.inversions++;
          s.maxBackMs = Math.max(s.maxBackMs, prevTs - ts);
          stats.set(r.firmId!, s);
        }
        prevFirm = r.firmId;
        prevTs = ts;
      }

      for (const [fid, s] of stats) {
        findings.push({
          severity: 'WARNING',
          check: 'AUDIT_LOG_CONTINUITY',
          firmId: fid,
          detail: `${s.inversions} audit timestamp inversion(s); largest backward jump ${Math.round(
            s.maxBackMs / 60000
          )} min`,
        });
      }
    } catch {}

    // Check 6: Orphan audit logs (WARNING; FIX-V740-7 empty-array guard)
    try {
      const orphanAudit = allFirmIds.length
        ? await db
            .select({ id: auditLogs.id })
            .from(auditLogs)
            .where(and(isNotNull(auditLogs.firmId), notInArray(auditLogs.firmId, allFirmIds)))
        : await db
            .select({ id: auditLogs.id })
            .from(auditLogs)
            .where(isNotNull(auditLogs.firmId));

      if (orphanAudit.length > 0) {
        findings.push({
          severity: 'WARNING',
          check: 'ORPHAN_AUDIT_LOGS',
          detail: `${orphanAudit.length} audit log(s) reference non-existent firms`,
        });
      }
    } catch {}

    // Check 7: Expired writer leases still in DB
    try {
      const expiredLeases = await db
        .select({ id: writerLeases.id })
        .from(writerLeases)
        .where(lt(writerLeases.expiresAt, now()));

      if (expiredLeases.length > 0) {
        findings.push({
          severity: 'WARNING',
          check: 'EXPIRED_LEASES',
          detail: `${expiredLeases.length} expired writer lease(s) still present in DB`,
        });
      }
    } catch {}

    // Check 8: Schema version mismatch (CRITICAL)
    try {
      const svRow = await db.select().from(schemaVersion).limit(1);
      if (!svRow.length || svRow[0].currentVersion !== SCHEMA_VERSION) {
        findings.push({
          severity: 'CRITICAL',
          check: 'SCHEMA_VERSION_MISMATCH',
          detail: `DB version ${svRow[0]?.currentVersion ?? 'missing'} !== app ${SCHEMA_VERSION}`,
        });
      }
    } catch {
      findings.push({
        severity: 'CRITICAL',
        check: 'SCHEMA_VERSION_MISMATCH',
        detail: 'Database schema version table missing or unreadable.',
      });
    }

    // Singleton app_settings (id=1) existence check (run once globally, not per firm)
    try {
      const settingsRow = await db
        .select()
        .from(appSettings)
        .where(eq(appSettings.id, 1))
        .limit(1);
      if (!settingsRow || settingsRow.length === 0) {
        findings.push({
          severity: 'WARNING',
          check: 'MISSING_SETTINGS',
          detail: 'App settings row (id=1) is missing. Default configuration required.',
        });
      }
    } catch {}

    // Registered Phase 2+ global checks
    if (!firmId && allFirmIds.length > 0) {
      for (const hook of verifyGlobalChecks.values()) {
        try {
          const extGlobal = await hook();
          findings.push(...extGlobal);
        } catch {}
      }
    }

    // =========================================================================
    // 2. FIRM-SCOPED CHECKS (Phase 1 Check 2 + Phase 2–4)
    // =========================================================================
    const activeFirmRows = await db
      .select({ id: firms.id })
      .from(firms)
      .where(eq(firms.isArchived, 0));

    for (const { id: fid } of activeFirmRows) {
      // Check 2: Missing FY / Multiple active FY (FIX-V740-7: firmId set on findings)
      try {
        const activeFYs = await db
          .select({ id: financialYears.id })
          .from(financialYears)
          .where(and(eq(financialYears.firmId, fid), eq(financialYears.status, 'ACTIVE')));

        if (activeFYs.length === 0) {
          findings.push({
            severity: 'CRITICAL',
            check: 'MISSING_FY',
            firmId: fid,
            detail: `Firm ${fid} has no active financial year`,
          });
        } else if (activeFYs.length > 1) {
          findings.push({
            severity: 'CRITICAL',
            check: 'MULTIPLE_ACTIVE_FY',
            firmId: fid,
            detail: `Firm ${fid} has ${activeFYs.length} active FYs (max 1)`,
          });
        }
      } catch {}

      // If firmId was passed, only run heavy Phase 2+ checks for the requested firm
      if (firmId && fid !== firmId) continue;

      // Registered Phase 2–4 firm-scoped integrity checks
      for (const hook of verifyFirmChecks.values()) {
        try {
          const extFindings = await hook(fid);
          findings.push(...extFindings);
        } catch {}
      }
    }

    // =========================================================================
    // 3. GLOBAL SAFE MODE RESOLUTION & FIRM FILTERING (FIX-V742-1, FIX-V743-3)
    // =========================================================================
    // Per FIX-V743-3, Safe Mode is global: any CRITICAL finding activates Safe Mode.
    // INFO findings never trigger WARNING or CRITICAL and never activate Safe Mode.
    const globalStatus: VerifyStatus = findings.some((f) => f.severity === 'CRITICAL')
      ? 'CRITICAL'
      : findings.some((f) => f.severity === 'WARNING')
        ? 'WARNING'
        : 'HEALTHY';

    if (globalStatus === 'CRITICAL') {
      if (!safeModeStore.getState().isActive) {
        await safeModeService.activate('VERIFY_CRITICAL_ISSUE');
      }
    } else if (safeModeStore.getState().isActive) {
      await safeModeService.clear();
    }

    // Structural firmId filter (v7.8 FIX-V78-5)
    const filteredFindings = firmId
      ? findings.filter((f) => f.firmId === undefined || f.firmId === firmId)
      : findings;

    const status: VerifyStatus = filteredFindings.some((f) => f.severity === 'CRITICAL')
      ? 'CRITICAL'
      : filteredFindings.some((f) => f.severity === 'WARNING')
        ? 'WARNING'
        : 'HEALTHY';

    if (!firmId) {
      await writeVerifyCache(status).catch(() => {});
    }

    verifyStore.getState().setScanResults(filteredFindings);

    return { status, findings: filteredFindings };
  },

  async runAll(firmId?: string): Promise<VerifyResult> {
    return this.runVerify(firmId);
  },

  async invalidateCache(): Promise<void> {
    try {
      clearVerifyCache();
    } catch (e) {
      console.warn('[Verify] VERIFY-BOOT-CACHE: Cache invalidation failed (non-fatal):', e);
    }
  },
};

export const runVerify = verifyService.runVerify.bind(verifyService);
export const runAll = verifyService.runAll.bind(verifyService);
export default verifyService;
