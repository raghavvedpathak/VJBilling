// repositories/phase3/taxRateRepository.ts — Phase 3 Tax Rate Data Access Layer
import { eq, and, sql } from 'drizzle-orm';
import * as Crypto from 'expo-crypto';
import db, { db as dbNamed } from '@/db/client';
import { taxRates, taxGroupComponents, saleInvoiceItems } from '@/db/schema';
import { now } from '@/utils/now';
import { TaxRate, NewTaxRate } from '@/types/phase3/phase3.types';

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

export const taxRateRepository = {
  getById(id: string, customTx?: any): TaxRate | null {
    const conn = getDb(customTx);
    const result = conn
      .select()
      .from(taxRates)
      .where(eq(taxRates.id, id))
      .get();
    return (result as TaxRate) || null;
  },

  getByFirmId(firmId: string, customTx?: any): TaxRate[] {
    const conn = getDb(customTx);
    return conn
      .select()
      .from(taxRates)
      .where(eq(taxRates.firmId, firmId))
      .all() as TaxRate[];
  },

  getActiveByFirmId(firmId: string, customTx?: any): TaxRate[] {
    const conn = getDb(customTx);
    return conn
      .select()
      .from(taxRates)
      .where(and(eq(taxRates.firmId, firmId), eq(taxRates.isActive, 1)))
      .all() as TaxRate[];
  },

  getByName(firmId: string, name: string, customTx?: any): TaxRate | null {
    const conn = getDb(customTx);
    const result = conn
      .select()
      .from(taxRates)
      .where(
        and(
          eq(taxRates.firmId, firmId),
          sql`lower(${taxRates.taxName}) = ${name.trim().toLowerCase()}`
        )
      )
      .get();
    return (result as TaxRate) || null;
  },

  countByFirmId(firmId: string, customTx?: any): number {
    const conn = getDb(customTx);
    const res = conn
      .select({ count: sql<number>`count(*)` })
      .from(taxRates)
      .where(eq(taxRates.firmId, firmId))
      .get();
    return res?.count || 0;
  },

  /**
   * FIX-V555-MINOR-1 (v5.55): One-hop invoice reference check through
   * tax_group_components -> sale_invoice_items.tax_group_id.
   */
  isReferencedByInvoice(taxRateId: string, customTx?: any): boolean {
    const conn = getDb(customTx);
    const res = conn
      .select({ count: sql<number>`count(*)` })
      .from(saleInvoiceItems)
      .innerJoin(
        taxGroupComponents,
        eq(saleInvoiceItems.taxGroupId, taxGroupComponents.taxGroupId)
      )
      .where(eq(taxGroupComponents.taxRateId, taxRateId))
      .get();
    return (res?.count || 0) > 0;
  },

  insert(data: NewTaxRate, customTx?: any): TaxRate {
    const conn = getDb(customTx);
    const id = data.id || Crypto.randomUUID();
    const timestamp = data.createdAt || now();

    const row = {
      id,
      firmId: data.firmId,
      taxName: data.taxName.trim(),
      rateBps: data.rateBps,
      taxType: data.taxType,
      isActive: data.isActive ?? 1,
      createdAt: timestamp,
      updatedAt: data.updatedAt || timestamp,
    };

    conn.insert(taxRates).values(row).run();
    return row as TaxRate;
  },

  update(
    id: string,
    firmId: string,
    patch: { taxName?: string; rateBps?: number },
    customTx?: any
  ): void {
    const conn = getDb(customTx);
    const updateValues: Record<string, unknown> = { updatedAt: now() };
    if (patch.taxName !== undefined) updateValues.taxName = patch.taxName.trim();
    if (patch.rateBps !== undefined) updateValues.rateBps = patch.rateBps;

    conn
      .update(taxRates)
      .set(updateValues)
      .where(and(eq(taxRates.id, id), eq(taxRates.firmId, firmId)))
      .run();
  },

  updateName(id: string, name: string, firmId?: string, customTx?: any): void {
    const conn = getDb(customTx);
    const whereClause = firmId
      ? and(eq(taxRates.id, id), eq(taxRates.firmId, firmId))
      : eq(taxRates.id, id);

    conn
      .update(taxRates)
      .set({
        taxName: name.trim(),
        updatedAt: now(),
      })
      .where(whereClause)
      .run();
  },

  deactivate(id: string, firmId: string, customTx?: any): void {
    const conn = getDb(customTx);
    conn
      .update(taxRates)
      .set({
        isActive: 0,
        updatedAt: now(),
      })
      .where(and(eq(taxRates.id, id), eq(taxRates.firmId, firmId)))
      .run();
  },

  activate(id: string, firmId: string, customTx?: any): void {
    const conn = getDb(customTx);
    conn
      .update(taxRates)
      .set({
        isActive: 1,
        updatedAt: now(),
      })
      .where(and(eq(taxRates.id, id), eq(taxRates.firmId, firmId)))
      .run();
  },
};
