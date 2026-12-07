// repositories/phase2/barcodeLabelRepository.ts — Phase 2 v2.59 Canonical Repository
// Aligned with STEP 5.1 (FEAT-BARCODE-LABEL-1 v1.66) + FIX-FIRMREAD-1 (v2.51).

import { eq, and, or } from 'drizzle-orm';
import { db } from '@/db/client';
import { items, designs, firms } from '@/db/schema';
import type { DrizzleTransaction, Item } from '@/types/phase2/phase2.types';

export interface BarcodeLabelRepository {
  getItemWithDesignName(
    itemIdOrFirmId: string,
    firmIdOrItemId: string
  ): Promise<(Item & { designName: string }) | null>;
  getItemWithDesignName(
    tx: DrizzleTransaction,
    itemIdOrFirmId: string,
    firmIdOrItemId: string
  ): (Item & { designName: string }) | null;

  // FIX-FIRMREAD-1 (v2.51): Phase 2 read-only firmCode lookup replacing non-existent firmRepository.getById()
  getFirmForLabel(firmId: string): Promise<{ firmCode: string } | null>;
}

export const barcodeLabelRepository: BarcodeLabelRepository = {
  getItemWithDesignName(
    first: DrizzleTransaction | string,
    second: string,
    third?: string
  ): any {
    if (typeof first === 'string') {
      return db
        .select({
          item: items,
          designName: designs.name,
        })
        .from(items)
        .innerJoin(designs, and(eq(designs.id, items.designId), eq(designs.firmId, items.firmId)))
        .where(
          or(
            and(eq(items.id, first), eq(items.firmId, second)),
            and(eq(items.id, second), eq(items.firmId, first))
          )
        )
        .limit(1)
        .then((rows) => {
          const row = rows[0];
          if (!row) return null;
          return { ...row.item, designName: row.designName };
        });
    }

    const tx = first as DrizzleTransaction;
    const row = tx
      .select({
        item: items,
        designName: designs.name,
      })
      .from(items)
      .innerJoin(designs, and(eq(designs.id, items.designId), eq(designs.firmId, items.firmId)))
      .where(
        or(
          and(eq(items.id, second), eq(items.firmId, third!)),
          and(eq(items.id, third!), eq(items.firmId, second))
        )
      )
      .limit(1)
      .get();

    if (!row) return null;
    return { ...row.item, designName: row.designName };
  },

  async getFirmForLabel(firmId: string): Promise<{ firmCode: string } | null> {
    const rows = await db
      .select({ firmCode: firms.firmCode })
      .from(firms)
      .where(eq(firms.id, firmId))
      .limit(1);
    return rows[0] ?? null;
  },
};
