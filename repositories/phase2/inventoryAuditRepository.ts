// repositories/phase2/inventoryAuditRepository.ts — Phase 2 v2.62 Canonical Audit Repository
// Dedicated query and filtering layer for Phase 2 inventory-domain audit events.
// Aligned with FIX-P2-FINESTOCK-1 (v2.60: includes FINE_STOCK_% audit events).

import { eq, and, desc, inArray, or, like } from 'drizzle-orm';
import db, { db as dbNamed } from '@/db/client';
import { auditLogs } from '@/db/schema';
import { ERR } from '@/constants/errorCodes';

type DbOrTx = any;

function getDb(customTx?: any): DbOrTx {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

export const INVENTORY_AUDIT_EVENT_PREFIXES = [
  'ITEM_%',
  'CATEGORY_%',
  'DESIGN_%',
  'STONE_%',
  'GEMSTONE_%',
  'URD_%',
  'OLD_METAL_%',
  'OLD_GOLD_%',
  'LOOSE_STOCK_%',
  'FINE_STOCK_%', // FIX-P2-FINESTOCK-1 (v2.60): FINE_STOCK_OPENING_RECORDED & FINE_STOCK_OPENING_REVERSED
  'BARCODE_%',
  'WEIGHT_%',
  'HUID_%',
  'SKU_%',
  'PHANTOM_%',
  'DRAFT_ITEM_%',
  'METAL_SOURCE_%',
  'SEQUENCE_COUNTER_%',
  'FY_CLOSED',
  'FY_CLOSE_FINE_BALANCE',
  'FY_ARCHIVE_INDEXED',
] as const;

export const inventoryAuditRepository = {
  getInventoryLogsByFirmId(firmId: string, limit: number = 100, tx?: DbOrTx) {
    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);

    const targetTx = getDb(tx);
    const prefixConditions = INVENTORY_AUDIT_EVENT_PREFIXES.map((prefix) =>
      like(auditLogs.eventType, prefix)
    );

    return targetTx
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.firmId, firmId), or(...prefixConditions)))
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit)
      .all();
  },

  getByEntityId(firmId: string, entityId: string, limit: number = 50, tx?: DbOrTx) {
    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!entityId) throw new Error(ERR.FIRM_ID_AND_ITEM_ID_REQUIRED);

    const targetTx = getDb(tx);
    return targetTx
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.firmId, firmId), eq(auditLogs.entityId, entityId)))
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit)
      .all();
  },

  getByEventTypes(firmId: string, eventTypes: string[], limit: number = 100, tx?: DbOrTx) {
    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!eventTypes || eventTypes.length === 0) return [];

    const targetTx = getDb(tx);
    return targetTx
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.firmId, firmId), inArray(auditLogs.eventType, eventTypes as any)))
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit)
      .all();
  },
};

export default inventoryAuditRepository;
