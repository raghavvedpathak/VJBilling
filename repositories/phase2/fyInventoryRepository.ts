// repositories/phase2/fyInventoryRepository.ts — Phase 2 v2.59 Canonical Repository
// Aligned with STEP 5.5, FIX-CLOSEF-2 (v1.95: read stored fineWeightMg verbatim),
// FIX-P2-FYHOOK-1 (v2.39: RECEIVED + PENDING only, plus silver twin),
// FIX-OLDMETAL-SUPPLIER-1 (v2.55 ADDENDUM 1), FIX-FYCLOSE-DRAFTURD-1 (v2.58).

import db, { db as dbNamed } from '@/db/client';
import { eq, and, inArray, sum, count } from 'drizzle-orm';
import { items, oldMetalLots, urdPurchases } from '@/db/schema';
import { karigarRepository } from '@/repositories/phase2/karigarRepository';
import type { Metal } from '@/types/phase2/phase2.types';

type DbOrTx = any;

function getDb(customTx?: any): DbOrTx {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

export const fyInventoryRepository = {
  getDraftItemCount(txOrDb: any, firmId: string): number {
    const targetTx = getDb(txOrDb);
    const row = targetTx
      .select({ total: count() })
      .from(items)
      .where(and(eq(items.firmId, firmId), eq(items.status, 'DRAFT')))
      .get();
    return Number(row?.total) || 0;
  },

  // FIX-FYCLOSE-DRAFTURD-1 (v2.58): count DRAFT URD purchases in the closing FY
  getDraftUrdCount(txOrDb: any, firmId: string, fyId: string): number {
    const targetTx = getDb(txOrDb);
    const row = targetTx
      .select({ total: count() })
      .from(urdPurchases)
      .where(
        and(
          eq(urdPurchases.firmId, firmId),
          eq(urdPurchases.fyId, fyId),
          eq(urdPurchases.status, 'DRAFT')
        )
      )
      .get();
    return Number(row?.total) || 0;
  },

  // FIX-P2-FYHOOK-1 (v2.39) + v2.55 ADDENDUM 1:
  // Positive selection of RECEIVED and PENDING only — excludes ISSUED_TO_KARIGAR, SENT_TO_REFINERY,
  // SENT_TO_MELT, SETTLED, VOIDED, and GIVEN_TO_SUPPLIER. Reads stored fineWeightMg verbatim (RED-5).
  getOpenLotFineWeightMg(txOrDb: any, firmId: string, metal: Metal): number {
    const targetTx = getDb(txOrDb);
    const result = targetTx
      .select({ total: sum(oldMetalLots.fineWeightMg) })
      .from(oldMetalLots)
      .where(
        and(
          eq(oldMetalLots.firmId, firmId),
          eq(oldMetalLots.metal, metal),
          inArray(oldMetalLots.status, ['RECEIVED', 'PENDING'])
        )
      )
      .get();
    return Number(result?.total) || 0;
  },

  getOpenGoldLotFineWeightMg(txOrDb: any, firmId: string): number {
    return this.getOpenLotFineWeightMg(txOrDb, firmId, 'GOLD');
  },

  getOpenSilverLotFineWeightMg(txOrDb: any, firmId: string): number {
    return this.getOpenLotFineWeightMg(txOrDb, firmId, 'SILVER');
  },

  getKarigarOutstandingFineWeightMg(txOrDb: any, firmId: string): number {
    const targetTx = getDb(txOrDb);
    return karigarRepository?.getOutstandingFineMg
      ? karigarRepository.getOutstandingFineMg(targetTx, firmId)
      : 0;
  },

  // Base year-end balances before Phase 4 hook contributions (gold + silver)
  getYearEndFineBalances(txOrDb: any, firmId: string): {
    karigarOutstandingFineMg: number;
    refineryOutstandingFineMg: number;
    openGoldLotFineMg: number;
    totalOpeningFineMg: number;
    silver: {
      karigarOutstandingFineMg: number;
      refineryOutstandingFineMg: number;
      openLotFineMg: number;
      totalOpeningFineMg: number;
    };
  } {
    const karigarOutstandingFineMg = this.getKarigarOutstandingFineWeightMg(txOrDb, firmId);
    const refineryOutstandingFineMg = 0;
    const openGoldLotFineMg = this.getOpenGoldLotFineWeightMg(txOrDb, firmId);
    const totalOpeningFineMg =
      karigarOutstandingFineMg + refineryOutstandingFineMg + openGoldLotFineMg;

    const openSilverLotFineMg = this.getOpenSilverLotFineWeightMg(txOrDb, firmId);

    return {
      karigarOutstandingFineMg,
      refineryOutstandingFineMg,
      openGoldLotFineMg,
      totalOpeningFineMg,
      silver: {
        karigarOutstandingFineMg: 0,
        refineryOutstandingFineMg: 0,
        openLotFineMg: openSilverLotFineMg,
        totalOpeningFineMg: openSilverLotFineMg,
      },
    };
  },
};

export default fyInventoryRepository;
