// services/phase2/inventoryAuditService.ts — Phase 2 v2.59 Canonical Inventory Audit,
// STEP 7 (validateDesignLinkage — FIX-STEP7-SPEC-1), and STEP 11 (auditSequenceCounters +
// repairSequenceCounter — FIX-STEP11-SPEC-1).

import { eq, and, isNotNull } from 'drizzle-orm';
import { db } from '@/db/client';
import { safeTransaction } from '@/db/safeTransaction';
import {
  designs,
  items,
  looseStockLots,
  sequenceCounters,
  urdPurchases,
} from '@/db/schema';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { inventoryAuditRepository } from '@/repositories/phase2/inventoryAuditRepository';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { getDeviceId } from '@/utils/deviceId';
import { now } from '@/utils/now';
import { ERR } from '@/constants/errorCodes';
import type {
  DrizzleTransaction,
  Phase2AuditPayload,
  VerifyIssue,
} from '@/types/phase2/phase2.types';
import { TERMINAL_ITEM_STATUSES } from '@/types/phase2/phase2.types';

export type Phase2AuditEventType =
  | Phase2AuditPayload['eventType']
  | 'OLD_GOLD_LOT_CREATED'
  | 'OLD_GOLD_LOT_STATUS_CHANGED';

// STEP 11A canonical shape (+ additive maxIssuedSeq/gapCount aliases for existing callers)
export interface SequenceCounterAuditRow {
  counterId: string;
  scope: 'SKU' | 'DOCUMENT';
  docType: 'URD' | null;
  period: string; // MMYY for SKU, fyLabel for DOCUMENT
  currentSeq: number;
  maxUsedSeq: number;
  maxIssuedSeq: number; // Alias of maxUsedSeq
  status: 'OK' | 'AHEAD' | 'BEHIND';
  missingSeqs: number[]; // Ascending, capped at 50
  gapCount: number;
}

const MAX_MISSING_SEQS = 50;

function getSafeDeviceId(): string {
  try {
    return getDeviceId();
  } catch {
    return 'DEV-DEVICE-ID';
  }
}

function parseSkuSeq(sku: string): { mmyy: string; seq: number } | null {
  if (!sku || sku.length < 8) return null;
  const tail = sku.slice(-8);
  if (!/^\d{8}$/.test(tail)) return null;
  return { mmyy: tail.slice(0, 4), seq: parseInt(tail.slice(4), 10) };
}

function buildMissingSeqs(maxUsedSeq: number, usedSet: Set<number>): number[] {
  const missing: number[] = [];
  for (let n = 1; n <= maxUsedSeq && missing.length < MAX_MISSING_SEQS; n++) {
    if (!usedSet.has(n)) missing.push(n);
  }
  return missing;
}

interface CounterScanResult {
  scope: 'SKU' | 'DOCUMENT';
  docType: 'URD' | null;
  period: string;
  maxUsedSeq: number;
  usedSet: Set<number>;
  unknownDocumentType: boolean;
}

function scanCounterUsage(
  txOrDb: any,
  firmId: string,
  counterId: string,
  month: string
): CounterScanResult {
  // Strip firmId prefix first so firmIds with underscores in tests still parse cleanly
  const suffix = counterId.startsWith(`${firmId}_`)
    ? counterId.slice(firmId.length + 1)
    : counterId;

  const firstSep = suffix.indexOf('_');

  // 3-part key: {firmId}_{type}_{fyLabel} -> DOCUMENT scope (STEP 11A)
  if (firstSep !== -1) {
    const rawType = suffix.slice(0, firstSep);
    const fyLabel = suffix.slice(firstSep + 1);

    if (rawType !== 'URD') {
      // STEP 11A: any other document type returns scope 'DOCUMENT', maxUsedSeq 0, status 'OK'
      return {
        scope: 'DOCUMENT',
        docType: null,
        period: fyLabel,
        maxUsedSeq: 0,
        usedSet: new Set<number>(),
        unknownDocumentType: true,
      };
    }

    const prefix = `URD/${fyLabel}/`;
    const urdRows = txOrDb
      .select({ urdNumber: urdPurchases.urdNumber })
      .from(urdPurchases)
      .where(and(eq(urdPurchases.firmId, firmId), isNotNull(urdPurchases.urdNumber)))
      .all();

    let maxUsedSeq = 0;
    const usedSet = new Set<number>();
    for (const row of urdRows) {
      if (!row.urdNumber || !row.urdNumber.startsWith(prefix)) continue;
      const seqStr = row.urdNumber.slice(prefix.length);
      if (!/^\d+$/.test(seqStr)) continue;
      const seq = parseInt(seqStr, 10);
      usedSet.add(seq);
      if (seq > maxUsedSeq) maxUsedSeq = seq;
    }

    return {
      scope: 'DOCUMENT',
      docType: 'URD',
      period: fyLabel,
      maxUsedSeq,
      usedSet,
      unknownDocumentType: false,
    };
  }

  // 2-part key: {firmId}_{MMYY} -> SKU scope (STEP 11A)
  const period = suffix || month;
  const itemRows = txOrDb
    .select({ sku: items.sku })
    .from(items)
    .where(eq(items.firmId, firmId))
    .all();

  let maxUsedSeq = 0;
  const usedSet = new Set<number>();
  for (const row of itemRows) {
    const parsed = parseSkuSeq(row.sku);
    if (parsed && parsed.mmyy === period) {
      usedSet.add(parsed.seq);
      if (parsed.seq > maxUsedSeq) maxUsedSeq = parsed.seq;
    }
  }

  return {
    scope: 'SKU',
    docType: null,
    period,
    maxUsedSeq,
    usedSet,
    unknownDocumentType: false,
  };
}

/**
 * STEP 7 (FIX-STEP7-SPEC-1, v2.36 ADDENDUM 4) — Read-only Design-Item Linkage Validation.
 * Emits 4 WARNING-level checks (existence & cross-firm stay with verifyService Check 1).
 */
export async function validateDesignLinkage(firmId: string): Promise<VerifyIssue[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);

  const issues: VerifyIssue[] = [];
  const firmDesigns = await db.select().from(designs).where(eq(designs.firmId, firmId));
  const designMap = new Map(firmDesigns.map((d) => [d.id, d]));

  const firmItems = await db.select().from(items).where(eq(items.firmId, firmId));
  let metalMismatchCount = 0;
  let nonTerminalOnDeletedCount = 0;
  let serializedOnLooseCount = 0;

  for (const item of firmItems) {
    const design = designMap.get(item.designId);
    if (!design) continue; // Missing design handled by verifyService Check 1

    if (item.metal !== design.metal) {
      metalMismatchCount += 1;
    }
    if (design.isActive === 0 && !TERMINAL_ITEM_STATUSES.includes(item.status as any)) {
      nonTerminalOnDeletedCount += 1;
    }
    if (design.stockType === 'LOOSE') {
      serializedOnLooseCount += 1;
    }
  }

  const firmLooseLots = await db
    .select()
    .from(looseStockLots)
    .where(eq(looseStockLots.firmId, firmId));

  let looseOnSerializedCount = 0;
  for (const lot of firmLooseLots) {
    const design = designMap.get(lot.designId);
    if (design && design.stockType === 'SERIALIZED') {
      looseOnSerializedCount += 1;
    }
  }

  if (metalMismatchCount > 0) {
    issues.push({
      code: 'DESIGN_ITEM_METAL_MISMATCH',
      severity: 'WARNING',
      message: `${metalMismatchCount} item(s) have metal differing from their parent design`,
    });
  }
  if (nonTerminalOnDeletedCount > 0) {
    issues.push({
      code: 'NON_TERMINAL_ITEM_ON_DELETED_DESIGN',
      severity: 'WARNING',
      message: `${nonTerminalOnDeletedCount} non-terminal item(s) point to a soft-deleted design`,
    });
  }
  if (serializedOnLooseCount > 0) {
    issues.push({
      code: 'SERIALIZED_ITEM_ON_LOOSE_DESIGN',
      severity: 'WARNING',
      message: `${serializedOnLooseCount} serialized item(s) belong to a LOOSE design`,
    });
  }
  if (looseOnSerializedCount > 0) {
    issues.push({
      code: 'LOOSE_LOT_ON_SERIALIZED_DESIGN',
      severity: 'WARNING',
      message: `${looseOnSerializedCount} loose stock lot(s) belong to a SERIALIZED design`,
    });
  }

  return issues;
}

/**
 * STEP 11A (FIX-STEP11-SPEC-1, v2.36 ADDENDUM 4) — Read-only Sequence Counter Audit.
 * Audits both SKU ({firmId}_{MMYY}) and DOCUMENT/URD ({firmId}_URD_{fyLabel}) counters.
 * Also consumed by inventoryVerifyService Check 8 (FIX-VERIFY-COUNTER-1, v2.53).
 */
export async function auditSequenceCounters(firmId: string): Promise<SequenceCounterAuditRow[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);

  const counters = await db
    .select()
    .from(sequenceCounters)
    .where(eq(sequenceCounters.firmId, firmId));

  const results: SequenceCounterAuditRow[] = [];

  for (const counter of counters) {
    const scan = scanCounterUsage(db, firmId, counter.id, counter.month);

    const status: 'OK' | 'AHEAD' | 'BEHIND' = scan.unknownDocumentType
      ? 'OK'
      : counter.currentSeq < scan.maxUsedSeq
        ? 'BEHIND'
        : counter.currentSeq > scan.maxUsedSeq
          ? 'AHEAD'
          : 'OK';

    const missingSeqs = scan.unknownDocumentType
      ? []
      : buildMissingSeqs(scan.maxUsedSeq, scan.usedSet);
    const gapCount = scan.unknownDocumentType
      ? 0
      : Math.max(0, scan.maxUsedSeq - scan.usedSet.size);

    results.push({
      counterId: counter.id,
      scope: scan.scope,
      docType: scan.docType,
      period: scan.period,
      currentSeq: counter.currentSeq,
      maxUsedSeq: scan.maxUsedSeq,
      maxIssuedSeq: scan.maxUsedSeq,
      status,
      missingSeqs,
      gapCount,
    });
  }

  return results;
}

/**
 * STEP 11B (FIX-STEP11-SPEC-1, v2.36 ADDENDUM 4) — Raise-only Sequence Counter Repair.
 * Dual Guard + synchronous safeTransaction(). Never lowers a counter (prevents duplicate numbers).
 */
export async function repairSequenceCounter(
  counterId: string,
  firmId: string
): Promise<{ counterId: string; oldSeq: number; newSeq: number }> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  const deviceId = getSafeDeviceId();

  return safeTransaction((tx) => {
    const counter = tx
      .select()
      .from(sequenceCounters)
      .where(and(eq(sequenceCounters.id, counterId), eq(sequenceCounters.firmId, firmId)))
      .get();

    if (!counter) {
      throw new Error(ERR.SEQUENCE_COUNTER_NOT_FOUND_OR_WRONG_FIRM);
    }

    const scan = scanCounterUsage(tx, firmId, counter.id, counter.month);
    if (scan.unknownDocumentType || counter.currentSeq >= scan.maxUsedSeq) {
      throw new Error(ERR.SEQUENCE_COUNTER_NO_REPAIR_NEEDED);
    }

    const oldSeq = counter.currentSeq;
    const newSeq = scan.maxUsedSeq;

    tx.update(sequenceCounters)
      .set({ currentSeq: newSeq, lastUsedAt: now() })
      .where(and(eq(sequenceCounters.id, counterId), eq(sequenceCounters.firmId, firmId)))
      .run();

    auditRepository.log(tx, {
      eventType: 'SEQUENCE_COUNTER_REPAIRED',
      firmId,
      entityId: counterId,
      deviceId,
      payload: { counterId, oldSeq, newSeq },
    });

    return { counterId, oldSeq, newSeq };
  });
}

export const inventoryAuditService = {
  log(
    tx: DrizzleTransaction,
    firmId: string,
    eventType: Phase2AuditEventType,
    payload: object,
    entityId?: string,
    deviceIdOverride?: string
  ): void {
    const deviceId = deviceIdOverride || getSafeDeviceId();
    const payloadStr = typeof payload === 'string' ? payload : JSON.stringify(payload);

    auditRepository.log(tx, {
      firmId,
      entityId: entityId ?? null,
      eventType,
      payload: payloadStr,
      deviceId,
    });
  },

  async getInventoryEvents(firmId: string, limit: number = 100) {
    return inventoryAuditRepository.getInventoryLogsByFirmId(firmId, limit);
  },

  async getEntityTimeline(firmId: string, entityId: string, limit: number = 50) {
    return inventoryAuditRepository.getByEntityId(firmId, entityId, limit);
  },

  async getEventsByType(firmId: string, eventTypes: Phase2AuditEventType[], limit: number = 100) {
    return inventoryAuditRepository.getByEventTypes(firmId, eventTypes, limit);
  },

  validateDesignLinkage,
  auditSequenceCounters,
  repairSequenceCounter,
};

export default inventoryAuditService;
