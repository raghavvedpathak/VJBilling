// tests/phase2_compile_checks.test.ts
// Phase 2 v2.59 Compile-Time Type Safety, Immutability Proofs & Split Error Registry Shape
// Verifies STEP 6.5, FIX-IMM-1/2, FIX-FGC-ROUND-1 (v2.41), FIX-LOOSE-CATEGORY-1 (v2.38),
// FIX-P2-GENSKU-ENTRYDATE-1 (v2.40), and FIX-STEPT-ERRSPLIT-1 (v2.59).

import { ERR_PHASE1 } from '@/constants/errorCodes/phase1';
import { ERR_PHASE2 } from '@/constants/errorCodes/phase2';
import { ERR } from '@/constants/errorCodes';
import { itemService } from '@/services/phase2/itemService';
import { computeFineGoldChargedMg } from '@/utils/purity.constants';
import { generateSKU } from '@/services/phase2/skuEngine';
import type {
  AddLooseStockInput,
  Design,
  DrizzleTransaction,
  UpdateableItemFields,
} from '@/types/phase2/phase2.types';

describe('Phase 2 v2.59 Compile-Time Checks & Error Registry Shape', () => {
  it('prevents mutation of immutable and excluded fields on UpdateableItemDraftFields & UpdateableItemFields', () => {
    function compileCheckOnly(tx: DrizzleTransaction, design: Design) {
      // @ts-expect-error: metalSource is excluded from UpdateableItemDraftFields
      itemService.updateItem('item_1', 'FIRM', { metalSource: 'KARIGAR' });

      // @ts-expect-error: metal is WRITE-ONCE (FIX-IMM-2 v1.95)
      itemService.updateItem('item_1', 'FIRM', { metal: 'SILVER' });

      // @ts-expect-error: netWeightMg is excluded from updateItem (RED-5)
      itemService.updateItem('item_1', 'FIRM', { netWeightMg: 1000 });

      // @ts-expect-error: fineWeightMg is excluded from updateItem (RED-5)
      itemService.updateItem('item_1', 'FIRM', { fineWeightMg: 900 });

      // @ts-expect-error: grossWeightMg is excluded from updateItem (RED-5)
      itemService.updateItem('item_1', 'FIRM', { grossWeightMg: 1200 });

      // @ts-expect-error: fineGoldChargedMg is recomputed atomically only
      itemService.updateItem('item_1', 'FIRM', { fineGoldChargedMg: 1000 });

      // @ts-expect-error: wastagePercent is recomputed via adjustWeight only
      itemService.updateItem('item_1', 'FIRM', { wastagePercent: 5 });

      // @ts-expect-error: sku is permanently immutable (RED-1)
      itemService.updateItem('item_1', 'FIRM', { sku: 'GNEW01260001' });

      // @ts-expect-error: barcode is permanently immutable (RED-1)
      itemService.updateItem('item_1', 'FIRM', { barcode: 'GNEW01260001' });

      // @ts-expect-error: id is primary key and immutable
      itemService.updateItem('item_1', 'FIRM', { id: 'item_2' });

      // @ts-expect-error: firmId is immutable (RED-9)
      itemService.updateItem('item_1', 'FIRM', { firmId: 'OTHER_FIRM' });

      // @ts-expect-error: createdAt routes via correctItemEntryDate only
      itemService.updateItem('item_1', 'FIRM', { createdAt: '2026-01-01T00:00:00.000Z' });

      // @ts-expect-error: saleInvoiceId excluded from user-facing updateItem
      itemService.updateItem('item_1', 'FIRM', { saleInvoiceId: 'INV-001' });

      // @ts-expect-error: purchaseInvoiceId excluded from user-facing updateItem
      itemService.updateItem('item_1', 'FIRM', { purchaseInvoiceId: 'PINV-001' });

      // FIX-FGC-ROUND-1 (v2.41): metal is required 4th arg on computeFineGoldChargedMg
      // @ts-expect-error: missing required 4th argument metal
      computeFineGoldChargedMg(10000, 99.5, 1);

      // FIX-P2-GENSKU-ENTRYDATE-1 (v2.40): entryDate is required 4th arg on generateSKU
      // @ts-expect-error: missing required 4th argument entryDate
      generateSKU(tx, design, 'FIRM');

      // FIX-LOOSE-CATEGORY-1 (v2.38): categoryId is required on AddLooseStockInput
      // @ts-expect-error: missing required categoryId
      const _badLoose: AddLooseStockInput = {
        designId: 'd1',
        purityPercent: 91.6,
        purityKarat: 22,
        pieceCount: 5,
        totalWeightMg: 10000,
      };
      void _badLoose;

      // FIX-UPDATEABLE-NOTE-1 (v2.41): repo-layer UpdateableItemFields permits phantomStockId & saleInvoiceId
      const _validRepoPatch: UpdateableItemFields = {
        phantomStockId: null,
        saleInvoiceId: 'INV-1',
      };
      void _validRepoPatch;

      // @ts-expect-error: repo-layer UpdateableItemFields still forbids metal
      const _badRepoPatch: UpdateableItemFields = { metal: 'SILVER' };
      void _badRepoPatch;
    }

    void compileCheckOnly;
    expect(true).toBe(true);
  });

  // FIX-STEPT-ERRSPLIT-1 (v2.59) + v2.62 (91 Phase 2 keys): Split error registry shape & zero-overlap invariant
  it('enforces exact 50 Phase 1 keys, 91 Phase 2 keys, key === value, and zero overlap', () => {
    const p1Entries = Object.entries(ERR_PHASE1);
    const p2Entries = Object.entries(ERR_PHASE2);

    expect(p1Entries.length).toBe(50);
    expect(p2Entries.length).toBe(91);

    for (const [k, v] of p1Entries) {
      expect(v).toBe(k);
    }
    for (const [k, v] of p2Entries) {
      expect(v).toBe(k);
    }

    const p1Keys = new Set(Object.keys(ERR_PHASE1));
    const p2Keys = new Set(Object.keys(ERR_PHASE2));
    const overlap = [...p2Keys].filter((k) => p1Keys.has(k));
    expect(overlap).toEqual([]);
    expect(p1Keys.size + p2Keys.size).toBe(141);

    // Merged ERR exposes every Phase 1 and Phase 2 key
    expect(ERR.FIRM_NOT_FOUND).toBe('FIRM_NOT_FOUND');
    expect(ERR.FY_CLOSE_BLOCKED_DRAFT_URDS).toBe('FY_CLOSE_BLOCKED_DRAFT_URDS');
    expect(ERR.URD_ALREADY_CANCELLED).toBe('URD_ALREADY_CANCELLED');
    expect(ERR.FINE_STOCK_INSUFFICIENT).toBe('FINE_STOCK_INSUFFICIENT');
    expect(ERR.OLD_METAL_COST_CONFLICT).toBe('OLD_METAL_COST_CONFLICT');
  });
});
