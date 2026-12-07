// services/phase2/barcodeLabelService.ts — Phase 2 v2.59 Canonical Service
// STEP 5.1 (FEAT-BARCODE-LABEL-1 v1.66) + FIX-BARCODE-REPRINT-GUARD-1 (v1.79) + FIX-FIRMREAD-1 (v2.51)

import { safeTransaction } from '@/db/safeTransaction';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { barcodeLabelRepository } from '@/repositories/phase2/barcodeLabelRepository';
import { itemRepository } from '@/repositories/phase2/itemRepository';
import { itemEventRepository } from '@/repositories/phase2/itemEventRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { getDeviceId } from '@/utils/deviceId';
import { getDisplayPurity, formatWeightMg } from '@/utils/purity.constants';
import { formatSKUDisplay } from '@/utils/skuDisplay';
import { now } from '@/utils/now';
import * as Crypto from 'expo-crypto';
import type { BarcodeLabel } from '@/types/phase2/phase2.types';
import { ERR } from '@/constants/errorCodes';

// Read-only — no transaction, no lease, no audit write, no state change.
export async function generateBarcodeLabel(itemId: string, firmId: string): Promise<BarcodeLabel> {
  const row = await barcodeLabelRepository.getItemWithDesignName(itemId, firmId);
  if (!row) throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);

  // FIX-FIRMREAD-1 (v2.51): read-only Phase 2 query replacing non-existent firmRepository.getById()
  const firm = await barcodeLabelRepository.getFirmForLabel(firmId);
  if (!firm) throw new Error(ERR.FIRM_NOT_FOUND);

  return {
    frontSide: {
      designName: row.designName,
      purityDisplay: getDisplayPurity(row.purityPercent, row.purityKarat, row.metal),
      grossWeightDisplay: formatWeightMg(row.grossWeightMg),
      netWeightDisplay: formatWeightMg(row.netWeightMg),
    },
    backSide: {
      firmCode: firm.firmCode,
      barcodeValue: row.barcode, // raw 4-digit-padded SKU for barcode encoding
      skuDisplay: formatSKUDisplay(row.sku), // human-readable smart display below barcode
    },
  };
}

// Dual Guard + synchronous safeTransaction() (STEP 5.1 / FIX-BARCODE-REPRINT-GUARD-1 v1.79)
export async function logBarcodeReprint(itemId: string, firmId: string): Promise<void> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();     // GUARD 2

  const deviceId = getDeviceId();

  safeTransaction((tx) => {
    const item = itemRepository.getById(tx, firmId, itemId);
    if (!item || item.firmId !== firmId) throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);

    itemRepository.updateBarcodeReprintFlag(tx, firmId, itemId, false);

    itemEventRepository.insert(tx, {
      id: Crypto.randomUUID(),
      itemId,
      firmId,
      karigarId: null,
      eventType: 'BARCODE_REPRINTED',
      severity: 'INFO',
      performedBy: deviceId,
      reason: null,
      oldValue: null,
      newValue: null,
      timestamp: now(),
    });

    auditRepository.log(tx, {
      eventType: 'BARCODE_REPRINTED',
      firmId,
      entityId: itemId,
      deviceId,
      payload: { itemId, sku: item.sku },
    });
  });
}

export const barcodeLabelService = {
  generateBarcodeLabel,
  logBarcodeReprint,
};
