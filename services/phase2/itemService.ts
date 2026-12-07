// services/phase2/itemService.ts — Phase 2 v2.59 Canonical Service
// Aligned with STEP 5.2, STEP 5.7, STEP 6, STEP 6.5–6.7, STEP 10,
// P2-9 createItemTx (v2.39), FIX-P2-BULK-CREATEITEMTX-1 (v2.40),
// FIX-LOOSE-GUARD-1 + FIX-UPDATEITEM-PURITY-1 + FIX-FGC-ROUND-1 (v2.41),
// FIX-DELETEITEM-AUDIT-ITEMID-1 (v2.44).

import * as Crypto from 'expo-crypto';
import { format, parseISO } from 'date-fns';
import { safeTransaction } from '@/db/safeTransaction';
import { itemRepository } from '@/repositories/phase2/itemRepository';
import { designRepository } from '@/repositories/phase2/designRepository';
import { categoryRepository } from '@/repositories/phase2/categoryRepository';
import { hsnMasterRepository } from '@/repositories/phase2/hsnMasterRepository';
import { itemEventRepository } from '@/repositories/phase2/itemEventRepository';
import { designCategoryMapRepository } from '@/repositories/phase2/designCategoryMapRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { fyService } from '@/services/phase1/fyService';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import * as skuEngine from '@/services/phase2/skuEngine';
import {
  addLooseStock,
  sellFromLooseLot,
  restoreToLooseLot,
} from '@/services/phase2/looseStockService';
import { getDeviceId } from '@/utils/deviceId';
import { now } from '@/utils/now';
import {
  resolveFineWeightMg,
  computeFineGoldChargedMg,
  percentToKarat,
} from '@/utils/purity.constants';
import { ERR } from '@/constants/errorCodes';
import type {
  BulkItemInput,
  CreateItemInput,
  CreatePhantomItemInput,
  DrizzleTransaction,
  Item,
  MetalSource,
  StockStatus,
  UpdateableItemDraftFields,
} from '@/types/phase2/phase2.types';
import { ALLOWED_TRANSITIONS, TERMINAL_ITEM_STATUSES } from '@/types/phase2/phase2.types';

// Device-local calendar date YYYY-MM-DD (STEP P2-BACKDATE-SIZE T1 — never UTC)
function todayISODate(): string {
  return format(new Date(), 'yyyy-MM-dd');
}

// --- createItemTx (Seam P2-9 — FIX-P2-CREATEITEMTX-1 v2.39 / v2.40 / v2.41) ---
// Synchronous transaction-scoped core. Caller MUST already hold Dual Guard, safeTransaction(),
// and have validated entryDate (not future + resolveTransactionFyId) BEFORE opening tx.
export function createItemTx(
  tx: DrizzleTransaction,
  input: CreateItemInput,
  firmId: string,
  entryDate: string,
  opts?: { bulkInsert?: boolean }
): Item {
  const design = designRepository.getById(tx, input.designId, firmId);
  if (!design || design.firmId !== firmId) throw new Error(ERR.DESIGN_NOT_FOUND_OR_WRONG_FIRM);

  // FIX-LOOSE-GUARD-1 (v2.41): LOOSE designs must route to addLooseStock()
  if (design.stockType === 'LOOSE') throw new Error(ERR.ITEM_DESIGN_IS_LOOSE_STOCK);

  const category = categoryRepository.getById(tx, input.categoryId, firmId);
  if (!category || category.firmId !== firmId) {
    throw new Error(ERR.CATEGORY_NOT_FOUND_OR_WRONG_FIRM);
  }

  if (!input.hsnCode || input.hsnCode.trim().length === 0) throw new Error(ERR.ITEM_HSN_MISSING);
  const hsnCode = input.hsnCode.trim();
  hsnMasterRepository.findByCode(tx, firmId, hsnCode); // sync, throws ITEM_HSN_MISSING

  if (input.grossWeightMg <= 0) throw new Error(ERR.ITEM_GROSS_WEIGHT_INVALID);
  if (input.purityPercent <= 0 || input.purityPercent > 100) {
    throw new Error(ERR.ITEM_PURITY_PERCENT_INVALID);
  }

  const netWeightMg =
    input.grossWeightMg - (input.stoneWeightMg ?? 0) - (input.beadsWeightMg ?? 0);
  if (netWeightMg <= 0) throw new Error(ERR.ITEM_NET_WEIGHT_INVALID);

  if ((input.sizeValue == null) !== (input.sizeUnit == null)) {
    throw new Error(ERR.ITEM_SIZE_PAIRING_INVALID);
  }

  const cleanHuid =
    input.huid != null && input.huid.trim().length > 0 ? input.huid.trim().toUpperCase() : null;
  if (cleanHuid != null) {
    if (!/^[A-Z0-9]{6}$/.test(cleanHuid)) throw new Error(ERR.HUID_INVALID);
    if (itemRepository.findByHUID(tx, cleanHuid)) throw new Error(ERR.HUID_ALREADY_EXISTS);
  }

  // All validations passed — safe to consume SKU sequence
  const sku = skuEngine.generateSKU(tx, design, firmId, entryDate);
  const { fineWeightMg, purityRoundingDeltaMg } = resolveFineWeightMg(
    netWeightMg,
    input.purityPercent,
    design.metal
  );

  const wastagePercent = input.wastagePercent ?? 0;
  const fineGoldChargedMg = computeFineGoldChargedMg(
    netWeightMg,
    input.purityPercent,
    wastagePercent,
    design.metal
  );

  const timestamp = now();
  const deviceId = getDeviceId();

  const item = itemRepository.insert(tx, {
    id: Crypto.randomUUID(),
    sku,
    barcode: sku,
    designId: input.designId,
    firmId,
    categoryId: input.categoryId,
    primaryStoneId: input.primaryStoneId ?? null,
    grossWeightMg: input.grossWeightMg,
    stoneWeightMg: input.stoneWeightMg ?? 0,
    beadsWeightMg: input.beadsWeightMg ?? 0,
    netWeightMg,
    fineWeightMg,
    purityRoundingDeltaMg,
    purityPercent: input.purityPercent,
    purityKarat: input.purityKarat,
    metal: design.metal, // Always derived from design (FEAT-ITEM-METAL-DENORM-1)
    wastagePercent,
    fineGoldChargedMg,
    purchaseRatePaise: input.purchaseRatePaise ?? null,
    makingChargePaise: input.makingChargePaise ?? null,
    stoneCostPaise: input.stoneCostPaise ?? null,
    location: input.location ?? null,
    sizeValue: input.sizeValue ?? null,
    sizeUnit: input.sizeUnit ?? null,
    saleInvoiceId: null, // DORMANT — sole writer is Phase 3 via setSaleInvoiceId (P2-11)
    purchaseInvoiceId: input.purchaseInvoiceId ?? null, // Phase 3 STEP 36.6 via P2-9
    phantomStockId: null,
    hsnCode,
    huid: cleanHuid,
    metalSource: input.metalSource ?? 'SUPPLIER_PURCHASE',
    barcodeReprintRequired: 0,
    status: 'DRAFT', // FIX-PURCHASE-DRAFT-1 (v2.41): purchase auto-stock also lands as DRAFT
    createdAt: `${entryDate}T${timestamp.split('T')[1]}`,
    updatedAt: timestamp,
  });

  itemEventRepository.insert(tx, {
    id: Crypto.randomUUID(),
    itemId: item.id,
    firmId,
    eventType: 'CREATED',
    severity: 'INFO',
    performedBy: deviceId,
    reason: null,
    oldValue: null,
    newValue: null,
    timestamp,
  });

  auditRepository.log(tx, {
    eventType: 'ITEM_CREATED',
    firmId,
    entityId: item.id,
    deviceId,
    payload: {
      sku,
      designId: item.designId,
      categoryId: item.categoryId,
      netWeightMg,
      fineWeightMg,
      wastagePercent,
      fineGoldChargedMg,
      purchaseRatePaise: item.purchaseRatePaise,
      purityPercent: item.purityPercent,
      purityRoundingDeltaMg: item.purityRoundingDeltaMg,
      makingChargePaise: item.makingChargePaise,
      stoneCostPaise: item.stoneCostPaise,
      location: item.location,
      metal: item.metal,
      metalSource: item.metalSource,
      hsnCode: item.hsnCode,
      huid: item.huid,
      purchaseInvoiceId: item.purchaseInvoiceId,
      entryDate,
      ...(opts?.bulkInsert ? { bulkInsert: true } : {}),
    },
  });

  designCategoryMapRepository.insert(tx, {
    id: Crypto.randomUUID(),
    designId: item.designId,
    categoryId: item.categoryId,
    firmId,
    createdAt: timestamp,
  });

  return item;
}

// --- createItem (Step 6 Guarded Wrapper — v2.39) ---
export async function createItem(input: CreateItemInput, firmId: string): Promise<Item> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  const today = todayISODate();
  const entryDate = input.entryDate ?? today;
  if (entryDate > today) throw new Error(ERR.ENTRY_DATE_IN_FUTURE);
  await fyService.resolveTransactionFyId(firmId, entryDate); // Throws ENTRY_DATE_IN_CLOSED_FY

  return safeTransaction((tx) => createItemTx(tx, input, firmId, entryDate));
}

// --- createItemsBulk (Step 6.6 — FIX-P2-BULK-CREATEITEMTX-1 v2.40) ---
// Single transaction looping over createItemTx() with zero duplicated creation logic.
export async function createItemsBulk(
  inputs: BulkItemInput[],
  firmId: string
): Promise<Item[]> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  const BULK_ITEM_MAX = 50;
  if (inputs.length === 0) return [];
  if (inputs.length > BULK_ITEM_MAX) throw new Error(ERR.BULK_ITEM_MAX_EXCEEDED);

  const today = todayISODate();
  const uniqueDates = Array.from(new Set(inputs.map((i) => i.entryDate ?? today)));

  // Async entryDate / FY validation runs BEFORE opening safeTransaction()
  for (const date of uniqueDates) {
    if (date > today) throw new Error(ERR.ENTRY_DATE_IN_FUTURE);
    await fyService.resolveTransactionFyId(firmId, date);
  }

  return safeTransaction((tx) => {
    const results: Item[] = [];
    for (const input of inputs) {
      const entryDate = input.entryDate ?? today;
      const item = createItemTx(
        tx,
        { ...input, huid: null }, // BulkItemInput excludes HUID by design (v1.87)
        firmId,
        entryDate,
        { bulkInsert: true }
      );
      results.push(item);
    }
    return results;
  });
}

// --- createPhantomItem (FEAT-PHANTOM-INVENTORY-1 v1.67 / FIX-PHANTOM-PURITY-1 v1.95 / v2.40) ---
export async function createPhantomItem(
  input: CreatePhantomItemInput,
  firmId: string
): Promise<Item> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  const deviceId = getDeviceId();
  const today = todayISODate();

  return safeTransaction((tx) => {
    const design = designRepository.getById(tx, input.designId, firmId);
    if (!design || design.firmId !== firmId) throw new Error(ERR.DESIGN_NOT_FOUND_OR_WRONG_FIRM);
    if (design.stockType === 'LOOSE') throw new Error(ERR.ITEM_DESIGN_IS_LOOSE_STOCK);

    const category = categoryRepository.getById(tx, input.categoryId, firmId);
    if (!category || category.firmId !== firmId) {
      throw new Error(ERR.CATEGORY_NOT_FOUND_OR_WRONG_FIRM);
    }

    if (!input.hsnCode || input.hsnCode.trim().length === 0) throw new Error(ERR.ITEM_HSN_MISSING);
    hsnMasterRepository.findByCode(tx, firmId, input.hsnCode.trim());

    if (input.grossWeightMg <= 0) throw new Error(ERR.ITEM_GROSS_WEIGHT_INVALID);
    if (input.purityPercent <= 0 || input.purityPercent > 100) {
      throw new Error(ERR.ITEM_PURITY_PERCENT_INVALID);
    }

    const netWeightMg =
      input.grossWeightMg - (input.stoneWeightMg ?? 0) - (input.beadsWeightMg ?? 0);
    if (netWeightMg <= 0) throw new Error(ERR.ITEM_NET_WEIGHT_INVALID);

    const sku = skuEngine.generateSKU(tx, design, firmId, today);
    const { fineWeightMg, purityRoundingDeltaMg } = resolveFineWeightMg(
      netWeightMg,
      input.purityPercent,
      design.metal
    );

    // PURITY-INTAKE-1 + FIX-SILVER-PURITY-1: silver always 0; gold resolves via percentToKarat() ?? 0
    const resolvedKarat =
      design.metal === 'SILVER'
        ? 0
        : (input.purityKarat ?? percentToKarat(input.purityPercent) ?? 0);

    const timestamp = now();
    const item = itemRepository.insert(tx, {
      id: Crypto.randomUUID(),
      sku,
      barcode: sku,
      designId: input.designId,
      firmId,
      categoryId: input.categoryId,
      primaryStoneId: input.primaryStoneId ?? null,
      grossWeightMg: input.grossWeightMg,
      stoneWeightMg: input.stoneWeightMg ?? 0,
      beadsWeightMg: input.beadsWeightMg ?? 0,
      netWeightMg,
      fineWeightMg,
      purityPercent: input.purityPercent,
      purityKarat: resolvedKarat,
      purityRoundingDeltaMg,
      wastagePercent: 0,
      fineGoldChargedMg: null,
      metal: design.metal,
      purchaseRatePaise: null,
      makingChargePaise: null,
      stoneCostPaise: null,
      location: input.location ?? null,
      saleInvoiceId: null,
      purchaseInvoiceId: null,
      phantomStockId: null,
      hsnCode: input.hsnCode.trim(),
      metalSource: 'SUPPLIER_PURCHASE',
      barcodeReprintRequired: 0,
      status: 'PHANTOM_AVAILABLE',
      huid: null,
      sizeValue: null,
      sizeUnit: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    itemEventRepository.insert(tx, {
      id: Crypto.randomUUID(),
      itemId: item.id,
      firmId,
      eventType: 'PHANTOM_CREATED',
      severity: 'WARNING',
      performedBy: deviceId,
      reason: 'Billed without prior stock entry',
      oldValue: null,
      newValue: null,
      timestamp,
    });

    auditRepository.log(tx, {
      eventType: 'PHANTOM_ITEM_CREATED',
      firmId,
      entityId: item.id,
      deviceId,
      payload: {
        sku,
        designId: item.designId,
        categoryId: item.categoryId,
        netWeightMg,
        fineWeightMg,
        purityPercent: item.purityPercent,
        hsnCode: item.hsnCode,
        purityRoundingDeltaMg: item.purityRoundingDeltaMg,
        reason: 'Stock not yet entered — billed in advance',
      },
    });

    designCategoryMapRepository.insert(tx, {
      id: Crypto.randomUUID(),
      designId: item.designId,
      categoryId: item.categoryId,
      firmId,
      createdAt: timestamp,
    });

    return item;
  });
}

// --- reconcilePhantomItem (FEAT-PHANTOM-INVENTORY-1 v1.67 / v2.17) ---
export async function reconcilePhantomItem(
  phantomItemId: string,
  realItemId: string,
  firmId: string
): Promise<void> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  const deviceId = getDeviceId();

  safeTransaction((tx) => {
    const phantom = itemRepository.getById(tx, firmId, phantomItemId);
    if (!phantom || phantom.firmId !== firmId) throw new Error(ERR.PHANTOM_ITEM_NOT_FOUND);
    if (phantom.status !== 'PHANTOM_SOLD') throw new Error(ERR.PHANTOM_NOT_YET_SOLD);
    if (phantom.phantomStockId !== null) throw new Error(ERR.PHANTOM_ALREADY_RECONCILED);

    const real = itemRepository.getById(tx, firmId, realItemId);
    if (!real || real.firmId !== firmId) throw new Error(ERR.REAL_ITEM_NOT_FOUND);
    if (real.status !== 'AVAILABLE') throw new Error(ERR.REAL_ITEM_NOT_AVAILABLE_FOR_RECONCILE);
    if (real.phantomStockId !== null) throw new Error(ERR.REAL_ITEM_ALREADY_USED_FOR_RECONCILE);

    if (phantom.designId !== real.designId) throw new Error(ERR.RECONCILE_DESIGN_MISMATCH);
    if (phantom.netWeightMg !== real.netWeightMg) throw new Error(ERR.RECONCILE_WEIGHT_MISMATCH);
    if (Math.abs(phantom.purityPercent - real.purityPercent) > 0.01) {
      throw new Error(ERR.RECONCILE_PURITY_MISMATCH);
    }

    const timestamp = now();
    itemRepository.update(tx, firmId, phantomItemId, {
      phantomStockId: realItemId,
      updatedAt: timestamp,
    });
    itemRepository.updateStatus(tx, firmId, realItemId, 'SOLD');
    itemRepository.update(tx, firmId, realItemId, {
      saleInvoiceId: phantom.saleInvoiceId,
      phantomStockId: phantomItemId,
      updatedAt: timestamp,
    });

    itemEventRepository.insert(tx, {
      id: Crypto.randomUUID(),
      itemId: phantomItemId,
      firmId,
      eventType: 'PHANTOM_RECONCILED',
      severity: 'INFO',
      performedBy: deviceId,
      reason: 'Backdated real stock entry matched',
      oldValue: JSON.stringify({ phantomStockId: null }),
      newValue: JSON.stringify({ phantomStockId: realItemId }),
      timestamp,
    });

    itemEventRepository.insert(tx, {
      id: Crypto.randomUUID(),
      itemId: realItemId,
      firmId,
      eventType: 'PHANTOM_RECONCILED',
      severity: 'INFO',
      performedBy: deviceId,
      reason: 'This stock entry reconciles a phantom bill',
      oldValue: JSON.stringify({ status: 'AVAILABLE' }),
      newValue: JSON.stringify({ status: 'SOLD', phantomStockId: phantomItemId }),
      timestamp,
    });

    auditRepository.log(tx, {
      eventType: 'PHANTOM_RECONCILED',
      firmId,
      entityId: phantomItemId,
      deviceId,
      payload: {
        phantomItemId,
        phantomSku: phantom.sku,
        realItemId,
        realItemSku: real.sku,
        netWeightMg: phantom.netWeightMg,
        fineWeightMg: phantom.fineWeightMg,
        saleInvoiceId: phantom.saleInvoiceId,
        reconciledAt: timestamp,
      },
    });
  });
}

// --- adjustWeight (Step 6 / FIX-WA-1 v1.24 / v1.77 / v1.88 / FIX-FGC-ROUND-1 v2.41) ---
export async function adjustWeight(
  itemId: string,
  firmId: string,
  newGrossWeightMg: number,
  newStoneWeightMg: number,
  newBeadsWeightMg: number,
  reason: string,
  newWastagePercent?: number
): Promise<void> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  if (!reason || reason.trim().length === 0) throw new Error(ERR.ITEM_ACTION_REASON_REQUIRED);
  if (newGrossWeightMg <= 0) throw new Error(ERR.ITEM_GROSS_WEIGHT_INVALID);
  const newNetWeightMg = newGrossWeightMg - newStoneWeightMg - newBeadsWeightMg;
  if (newNetWeightMg <= 0) throw new Error(ERR.ITEM_NET_WEIGHT_INVALID);

  const deviceId = getDeviceId();

  safeTransaction((tx) => {
    const item = itemRepository.getById(tx, firmId, itemId);
    if (!item || item.firmId !== firmId) throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);
    if (TERMINAL_ITEM_STATUSES.includes(item.status)) {
      throw new Error(ERR.ITEM_EDIT_LOCKED_TERMINAL_STATUS);
    }

    const oldGrossWeightMg = item.grossWeightMg;
    const {
      fineWeightMg: newFineWeightMg,
      purityRoundingDeltaMg: newPurityRoundingDeltaMg,
    } = resolveFineWeightMg(newNetWeightMg, item.purityPercent, item.metal);

    const effectiveWastagePercent = newWastagePercent ?? item.wastagePercent ?? 0;
    const newFineGoldChargedMg = computeFineGoldChargedMg(
      newNetWeightMg,
      item.purityPercent,
      effectiveWastagePercent,
      item.metal
    );

    const timestamp = now();
    itemRepository.update(tx, firmId, itemId, {
      grossWeightMg: newGrossWeightMg,
      stoneWeightMg: newStoneWeightMg,
      beadsWeightMg: newBeadsWeightMg,
      netWeightMg: newNetWeightMg,
      fineWeightMg: newFineWeightMg,
      purityRoundingDeltaMg: newPurityRoundingDeltaMg,
      wastagePercent: effectiveWastagePercent,
      fineGoldChargedMg: newFineGoldChargedMg,
      updatedAt: timestamp,
    });

    itemEventRepository.insert(tx, {
      id: Crypto.randomUUID(),
      itemId,
      firmId,
      eventType: 'WEIGHT_ADJUSTED',
      severity: 'WARNING',
      performedBy: deviceId,
      reason,
      oldValue: String(oldGrossWeightMg),
      newValue: String(newGrossWeightMg),
      timestamp,
    });

    auditRepository.log(tx, {
      eventType: 'WEIGHT_ADJUSTED',
      firmId,
      entityId: itemId,
      deviceId,
      payload: {
        itemId,
        sku: item.sku,
        oldGrossWeightMg,
        newGrossWeightMg,
        newNetWeightMg,
        newFineWeightMg,
        newPurityRoundingDeltaMg,
        newFineGoldChargedMg,
        reason,
      },
    });
  });
}

// --- updateItem (Step 6.5 / v1.77 / GAP-P2-SIZE-EDIT-1 v1.78 / FIX-UPDATEITEM-PURITY-1 v2.41) ---
export async function updateItem(
  itemId: string,
  firmId: string,
  input: UpdateableItemDraftFields,
  reason?: string
): Promise<void> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  const EDITABLE: (keyof UpdateableItemDraftFields)[] = [
    'purityPercent',
    'purityKarat',
    'primaryStoneId',
    'location',
    'makingChargePaise',
    'stoneCostPaise',
    'purchaseRatePaise',
    'sizeValue',
    'sizeUnit',
  ];

  const presentFields = EDITABLE.filter((k) => k in input);
  if (presentFields.length === 0) return;

  const deviceId = getDeviceId();

  safeTransaction((tx) => {
    const item = itemRepository.getById(tx, firmId, itemId);
    if (!item || item.firmId !== firmId) throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);
    if (TERMINAL_ITEM_STATUSES.includes(item.status)) {
      throw new Error(ERR.ITEM_EDIT_LOCKED_TERMINAL_STATUS);
    }

    if (input.purityPercent !== undefined) {
      if (input.purityPercent <= 0 || input.purityPercent > 100) {
        throw new Error(ERR.ITEM_PURITY_PERCENT_INVALID);
      }
    }

    if ('sizeValue' in input || 'sizeUnit' in input) {
      const effSizeValue = 'sizeValue' in input ? input.sizeValue : item.sizeValue;
      const effSizeUnit = 'sizeUnit' in input ? input.sizeUnit : item.sizeUnit;
      if ((effSizeValue == null) !== (effSizeUnit == null)) {
        throw new Error(ERR.ITEM_SIZE_PAIRING_INVALID);
      }
    }

    const changes: Record<string, { old: unknown; new: unknown }> = {};
    const updateData: Record<string, unknown> = { updatedAt: now() };

    for (const key of presentFields) {
      const oldVal = (item as Record<string, unknown>)[key];
      const newVal = (input as Record<string, unknown>)[key];
      if (oldVal !== newVal) {
        changes[key] = { old: oldVal, new: newVal };
        updateData[key] = newVal;
      }
    }

    if (Object.keys(changes).length === 0) return;

    // FIX-UPDATEITEM-PURITY-1 (v2.41): recompute purity-derived fields when purityPercent changes
    if ('purityPercent' in changes && typeof input.purityPercent === 'number') {
      const { fineWeightMg, purityRoundingDeltaMg } = resolveFineWeightMg(
        item.netWeightMg,
        input.purityPercent,
        item.metal
      );
      const fineGoldChargedMg = computeFineGoldChargedMg(
        item.netWeightMg,
        input.purityPercent,
        item.wastagePercent ?? 0,
        item.metal
      );
      updateData.fineWeightMg = fineWeightMg;
      updateData.purityRoundingDeltaMg = purityRoundingDeltaMg;
      updateData.fineGoldChargedMg = fineGoldChargedMg;
    }

    itemRepository.update(tx, firmId, itemId, updateData);

    itemEventRepository.insert(tx, {
      id: Crypto.randomUUID(),
      itemId,
      firmId,
      eventType: 'ITEM_EDITED',
      severity: 'INFO',
      performedBy: deviceId,
      reason: reason ?? null,
      oldValue: JSON.stringify(
        Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.old]))
      ),
      newValue: JSON.stringify(
        Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.new]))
      ),
      timestamp: now(),
    });

    auditRepository.log(tx, {
      eventType: 'ITEM_EDITED',
      firmId,
      entityId: itemId,
      deviceId,
      payload: {
        itemId,
        sku: item.sku,
        changes,
        reason: reason ?? null,
      },
    });
  });
}

// --- deleteItem (Step 6.7.1 / v1.88 / FIX-DELETEITEM-AUDIT-ITEMID-1 v2.44) ---
export async function deleteItem(itemId: string, firmId: string, reason: string): Promise<void> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  if (!reason || reason.trim().length === 0) throw new Error(ERR.ITEM_ACTION_REASON_REQUIRED);
  const deviceId = getDeviceId();

  safeTransaction((tx) => {
    const item = itemRepository.getById(tx, firmId, itemId);
    if (!item || item.firmId !== firmId) throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);
    if (TERMINAL_ITEM_STATUSES.includes(item.status)) {
      throw new Error(ERR.ITEM_DELETE_LOCKED_TERMINAL_STATUS);
    }

    // FK-safe order: item_events first, then items; audit_logs survives permanently
    itemEventRepository.deleteByItemId(tx, firmId, itemId);
    itemRepository.delete(tx, firmId, itemId);

    auditRepository.log(tx, {
      eventType: 'ITEM_DELETED',
      firmId,
      entityId: itemId,
      deviceId,
      payload: {
        itemId,
        sku: item.sku,
        designId: item.designId,
        priorStatus: item.status,
        reason,
      },
    });
  });
}

// --- updateItemStatus (Step 10.6) ---
export async function updateItemStatus(
  itemId: string,
  firmId: string,
  newStatus: StockStatus,
  reason?: string
): Promise<void> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  const deviceId = getDeviceId();

  safeTransaction((tx) => {
    const item = itemRepository.getById(tx, firmId, itemId);
    if (!item || item.firmId !== firmId) throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);

    if (item.status.startsWith('PHANTOM_') || newStatus.startsWith('PHANTOM_')) {
      throw new Error(ERR.INVALID_TRANSITION);
    }

    const allowed = ALLOWED_TRANSITIONS[item.status as StockStatus];
    if (!allowed || !allowed.includes(newStatus)) {
      throw new Error(`${ERR.INVALID_TRANSITION}: ${item.status} -> ${newStatus}`);
    }

    const oldStatus = item.status;
    itemRepository.updateStatus(tx, firmId, itemId, newStatus);

    itemEventRepository.insert(tx, {
      id: Crypto.randomUUID(),
      itemId,
      firmId,
      eventType: 'ITEM_STATUS_CHANGED',
      severity: 'INFO',
      performedBy: deviceId,
      reason: reason ?? null,
      oldValue: oldStatus,
      newValue: newStatus,
      timestamp: now(),
    });

    auditRepository.log(tx, {
      eventType: 'ITEM_STATUS_CHANGED',
      firmId,
      entityId: itemId,
      deviceId,
      payload: { itemId, oldStatus, newStatus, sku: item.sku },
    });
  });
}

// --- sendToKarigar (Step 10.7 / FIX-DMG-1 v1.32 / FIX-LOOP-1 v1.33 / FIX-KARIGAR-FWDCOMPAT-1) ---
export async function sendToKarigar(
  itemId: string,
  firmId: string,
  karigarName: string,
  reason: string,
  karigarId?: string
): Promise<void> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  const deviceId = getDeviceId();

  safeTransaction((tx) => {
    const item = itemRepository.getById(tx, firmId, itemId);
    if (!item || item.firmId !== firmId) throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);

    if (item.status !== 'DAMAGED') {
      throw new Error(`${ERR.INVALID_TRANSITION}: ${item.status} -> SENT_TO_KARIGAR`);
    }

    const priorCount = itemEventRepository.countByItemIdAndEventType(
      tx,
      firmId,
      itemId,
      'ITEM_SENT_TO_KARIGAR'
    );
    if (priorCount >= 3) throw new Error(ERR.KARIGAR_LOOP_LIMIT_EXCEEDED);

    itemRepository.updateStatus(tx, firmId, itemId, 'SENT_TO_KARIGAR');

    itemEventRepository.insert(tx, {
      id: Crypto.randomUUID(),
      itemId,
      firmId,
      eventType: 'ITEM_SENT_TO_KARIGAR',
      severity: 'WARNING',
      performedBy: deviceId,
      reason,
      oldValue: 'DAMAGED',
      newValue: 'SENT_TO_KARIGAR',
      karigarId: karigarId ?? null,
      timestamp: now(),
    });

    auditRepository.log(tx, {
      eventType: 'ITEM_SENT_TO_KARIGAR',
      firmId,
      entityId: itemId,
      deviceId,
      payload: {
        itemId,
        sku: item.sku,
        karigarName,
        karigarId: karigarId ?? null,
        reason,
        priorKarigarCount: priorCount,
      },
    });
  });
}

// --- returnFromKarigar (Step 10.7 / STEP R) ---
export async function returnFromKarigar(
  itemId: string,
  firmId: string,
  outcome: 'REPAIRED' | 'UNREPAIRABLE' | 'PARTIALLY_REPAIRED' | 'DEFECTIVE',
  karigarName: string,
  reason?: string
): Promise<void> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  const deviceId = getDeviceId();

  const nextStatusMap: Record<string, StockStatus> = {
    REPAIRED: 'AVAILABLE',
    UNREPAIRABLE: 'SENT_TO_REFINERY',
    PARTIALLY_REPAIRED: 'DAMAGED',
    DEFECTIVE: 'DAMAGED',
  };

  const nextStatus = nextStatusMap[outcome];
  if (!nextStatus) throw new Error(`${ERR.INVALID_TRANSITION}: Unknown karigar outcome ${outcome}`);

  safeTransaction((tx) => {
    const item = itemRepository.getById(tx, firmId, itemId);
    if (!item || item.firmId !== firmId) throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);

    if (item.status !== 'SENT_TO_KARIGAR') {
      throw new Error(`${ERR.INVALID_TRANSITION}: ${item.status} -> ${nextStatus}`);
    }

    itemRepository.updateStatus(tx, firmId, itemId, nextStatus);

    itemEventRepository.insert(tx, {
      id: Crypto.randomUUID(),
      itemId,
      firmId,
      eventType: 'ITEM_RETURNED_FROM_KARIGAR',
      severity: 'INFO',
      performedBy: deviceId,
      reason: reason ?? null,
      oldValue: 'SENT_TO_KARIGAR',
      newValue: nextStatus,
      timestamp: now(),
    });

    auditRepository.log(tx, {
      eventType: 'ITEM_RETURNED_FROM_KARIGAR',
      firmId,
      entityId: itemId,
      deviceId,
      payload: {
        itemId,
        sku: item.sku,
        outcome,
        nextStatus,
        karigarName,
        reason: reason ?? null,
      },
    });
  });
}

// --- addHUID (Step 5.2 / FEAT-HUID-ASSIGN-1 v1.85 / FIX-HUID-DEDUP-SYNC-1 v1.86) ---
export async function addHUID(itemId: string, firmId: string, huid: string): Promise<Item> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  const deviceId = getDeviceId();

  return safeTransaction((tx) => {
    const item = itemRepository.getById(tx, firmId, itemId);
    if (!item || item.firmId !== firmId) throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);
    if (TERMINAL_ITEM_STATUSES.includes(item.status)) {
      throw new Error(ERR.ITEM_EDIT_LOCKED_TERMINAL_STATUS);
    }
    if (item.huid !== null) throw new Error(ERR.HUID_ALREADY_SET);

    const cleanHuid = huid.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(cleanHuid)) throw new Error(ERR.HUID_INVALID);
    if (itemRepository.findByHUID(tx, cleanHuid)) throw new Error(ERR.HUID_ALREADY_EXISTS);

    const timestamp = now();
    itemRepository.update(tx, firmId, itemId, {
      huid: cleanHuid,
      barcodeReprintRequired: 1,
      updatedAt: timestamp,
    });

    itemEventRepository.insert(tx, {
      id: Crypto.randomUUID(),
      itemId,
      firmId,
      eventType: 'HUID_ADDED',
      severity: 'INFO',
      performedBy: deviceId,
      reason: null,
      oldValue: null,
      newValue: cleanHuid,
      timestamp,
    });

    auditRepository.log(tx, {
      firmId,
      entityId: itemId,
      eventType: 'HUID_ADDED',
      deviceId,
      payload: { itemId, sku: item.sku, huid: cleanHuid },
    });

    return { ...item, huid: cleanHuid, barcodeReprintRequired: 1, updatedAt: timestamp };
  });
}

// --- correctMetalSource (Step 6.7.2 / FIX-METALSOURCE-POSTPUBLISH-1 v2.11) ---
export async function correctMetalSource(
  itemId: string,
  firmId: string,
  metalSource: MetalSource,
  reason: string
): Promise<void> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  if (!reason || reason.trim().length === 0) throw new Error(ERR.ITEM_ACTION_REASON_REQUIRED);
  const deviceId = getDeviceId();

  safeTransaction((tx) => {
    const item = itemRepository.getById(tx, firmId, itemId);
    if (!item || item.firmId !== firmId) throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);
    if (TERMINAL_ITEM_STATUSES.includes(item.status)) {
      throw new Error(ERR.ITEM_EDIT_LOCKED_TERMINAL_STATUS);
    }

    const oldMetalSource = item.metalSource;
    const timestamp = now();
    itemRepository.update(tx, firmId, itemId, { metalSource, updatedAt: timestamp });

    itemEventRepository.insert(tx, {
      id: Crypto.randomUUID(),
      itemId,
      firmId,
      eventType: 'METAL_SOURCE_CORRECTED',
      severity: 'INFO',
      performedBy: deviceId,
      timestamp,
      reason,
      oldValue: oldMetalSource,
      newValue: metalSource,
    });

    auditRepository.log(tx, {
      eventType: 'METAL_SOURCE_CORRECTED',
      firmId,
      entityId: itemId,
      deviceId,
      payload: { itemId, sku: item.sku, oldMetalSource, newMetalSource: metalSource, reason },
    });
  });
}

// --- correctHUID (Step 6.7.3 / FEAT-ITEM-CORRECTION-1 v1.88) ---
export async function correctHUID(
  itemId: string,
  firmId: string,
  huid: string,
  reason: string
): Promise<void> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  if (!reason || reason.trim().length === 0) throw new Error(ERR.ITEM_ACTION_REASON_REQUIRED);
  const deviceId = getDeviceId();

  safeTransaction((tx) => {
    const item = itemRepository.getById(tx, firmId, itemId);
    if (!item || item.firmId !== firmId) throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);
    if (TERMINAL_ITEM_STATUSES.includes(item.status)) {
      throw new Error(ERR.ITEM_EDIT_LOCKED_TERMINAL_STATUS);
    }
    if (item.huid === null) throw new Error(ERR.HUID_NOT_SET);

    const cleanHuid = huid.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(cleanHuid)) throw new Error(ERR.HUID_INVALID);

    const dup = itemRepository.findByHUID(tx, cleanHuid);
    if (dup && dup.id !== itemId) throw new Error(ERR.HUID_ALREADY_EXISTS);

    const oldHuid = item.huid;
    const timestamp = now();
    itemRepository.update(tx, firmId, itemId, {
      huid: cleanHuid,
      barcodeReprintRequired: 1,
      updatedAt: timestamp,
    });

    itemEventRepository.insert(tx, {
      id: Crypto.randomUUID(),
      itemId,
      firmId,
      eventType: 'HUID_CORRECTED',
      severity: 'INFO',
      performedBy: deviceId,
      reason,
      oldValue: oldHuid,
      newValue: cleanHuid,
      timestamp,
    });

    auditRepository.log(tx, {
      eventType: 'HUID_CORRECTED',
      firmId,
      entityId: itemId,
      deviceId,
      payload: { itemId, sku: item.sku, oldHuid, newHuid: cleanHuid, reason },
    });
  });
}

// --- correctItemEntryDate (Step 6.7.8 / GAP-P2-DATE-SKU-EDIT-1 v1.79 / FIX-SYNC-DATE-1 v2.41) ---
export async function correctItemEntryDate(
  itemId: string,
  newEntryDate: string,
  firmId: string
): Promise<Item> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  const today = todayISODate();
  const dateOnly = newEntryDate.includes('T')
    ? newEntryDate.split('T')[0]
    : newEntryDate.slice(0, 10);
  if (dateOnly > today) throw new Error(ERR.ENTRY_DATE_IN_FUTURE);

  // Async FY gate MUST run before safeTransaction() (FIX-SYNC-DATE-1 v2.41)
  await fyService.resolveTransactionFyId(firmId, dateOnly);

  const deviceId = getDeviceId();

  return safeTransaction((tx) => {
    const item = itemRepository.getById(tx, firmId, itemId);
    if (!item || item.firmId !== firmId) throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);
    if (TERMINAL_ITEM_STATUSES.includes(item.status)) {
      throw new Error(ERR.ITEM_EDIT_LOCKED_TERMINAL_STATUS);
    }

    const oldDate = item.createdAt.slice(0, 10);
    const timeOfDay = item.createdAt.includes('T')
      ? item.createdAt.split('T')[1]
      : '00:00:00.000Z';
    const newCreatedAt = `${dateOnly}T${timeOfDay}`;
    const oldMmyy = format(parseISO(oldDate), 'MMyy');
    const newMmyy = format(parseISO(dateOnly), 'MMyy');
    const timestamp = now();

    if (oldMmyy === newMmyy) {
      itemRepository.updateCreatedAt(tx, itemId, newCreatedAt);

      itemEventRepository.insert(tx, {
        id: Crypto.randomUUID(),
        itemId,
        firmId,
        eventType: 'ITEM_ENTRY_DATE_CORRECTED',
        severity: 'INFO',
        performedBy: deviceId,
        oldValue: item.createdAt,
        newValue: newCreatedAt,
        reason: 'ENTRY_DATE_CORRECTION',
        timestamp,
      });

      auditRepository.log(tx, {
        eventType: 'ITEM_ENTRY_DATE_CORRECTED',
        firmId,
        entityId: item.id,
        deviceId,
        payload: { oldCreatedAt: item.createdAt, newCreatedAt, skuChanged: false },
      });

      return { ...item, createdAt: newCreatedAt, updatedAt: timestamp };
    }

    const design = designRepository.getById(tx, item.designId, firmId);
    if (!design) throw new Error(ERR.DESIGN_NOT_FOUND_OR_WRONG_FIRM);

    const newSku = skuEngine.generateSKU(tx, design, firmId, dateOnly);
    const oldSku = item.sku;
    const reprintNowRequired = item.status !== 'DRAFT';

    itemRepository.updateSkuAndDate(tx, itemId, {
      sku: newSku,
      barcode: newSku,
      createdAt: newCreatedAt,
      barcodeReprintRequired: reprintNowRequired,
    });

    itemEventRepository.insert(tx, {
      id: Crypto.randomUUID(),
      itemId,
      firmId,
      eventType: 'SKU_CHANGED',
      severity: 'INFO',
      performedBy: deviceId,
      oldValue: oldSku,
      newValue: newSku,
      reason: 'ENTRY_DATE_CORRECTION',
      timestamp,
    });

    auditRepository.log(tx, {
      eventType: 'SKU_CHANGED',
      firmId,
      entityId: item.id,
      deviceId,
      payload: {
        oldSku,
        newSku,
        oldCreatedAt: item.createdAt,
        newCreatedAt,
        reason: 'ENTRY_DATE_CORRECTION',
      },
    });

    return {
      ...item,
      sku: newSku,
      barcode: newSku,
      createdAt: newCreatedAt,
      barcodeReprintRequired: reprintNowRequired ? 1 : 0,
      updatedAt: timestamp,
    };
  });
}

// Temporary compatibility shim until app/inventory/drafts.tsx and app/inventory/edit-draft.tsx are updated to deleteItem()
export async function discardDraftItem(itemId: string, firmId: string): Promise<void> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2
  const deviceId = getDeviceId();

  safeTransaction((tx) => {
    const item = itemRepository.getById(tx, firmId, itemId);
    if (!item || item.firmId !== firmId) throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);
    if (item.status !== 'DRAFT') throw new Error(ERR.ITEM_NOT_DRAFT);

    itemEventRepository.deleteByItemId(tx, firmId, itemId);
    itemRepository.delete(tx, firmId, itemId);

    auditRepository.log(tx, {
      eventType: 'DRAFT_ITEM_DISCARDED',
      firmId,
      entityId: itemId,
      deviceId,
      payload: { sku: item.sku, designId: item.designId },
    });
  });
}

export async function getItemById(firmId: string, itemId: string): Promise<Item | null> {
  return itemRepository.getById(firmId, itemId);
}

// Re-export loose stock functions for callers importing via itemService (canonical home: looseStockService.ts)
export { addLooseStock, sellFromLooseLot, restoreToLooseLot };

export const itemService = {
  createItemTx,
  createItem,
  createItemsBulk,
  createPhantomItem,
  reconcilePhantomItem,
  adjustWeight,
  updateItem,
  deleteItem,
  discardDraftItem,
  updateItemStatus,
  sendToKarigar,
  returnFromKarigar,
  addHUID,
  correctMetalSource,
  correctHUID,
  correctItemEntryDate,
  addLooseStock,
  sellFromLooseLot,
  restoreToLooseLot,
  getItemBySku: (firmId: string, sku: string) => itemRepository.findBySku(firmId, sku),
  getItemById,
};
