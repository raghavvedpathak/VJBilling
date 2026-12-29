// services/phase2/fineStockService.ts — Phase 2 v2.66 Canonical Service (STEP 12.16)
// Implements FIX-P2-FINESTOCK-1 (v2.60, seam P2-17), FIX-P2-PURCHFINE-1 (v2.61),
// FIX-P2-KPAY-1 (v2.63), FIX-P2-KPAYREV-1 (v2.64), and FIX-P2-FINELEASE-1 (v2.66).
// Every *Tx method is SYNCHRONOUS and runs inside the caller's safeTransaction().

import * as Crypto from 'expo-crypto';
import { safeTransaction } from '@/db/safeTransaction';
import { ERR } from '@/constants/errorCodes';
import { fineStockRepository } from '@/repositories/phase2/fineStockRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { fyCoreService } from '@/services/phase1/fyService';
import { getDeviceId } from '@/utils/deviceId';
import { now } from '@/utils/now';
import { sanitizeText } from '@/utils/sanitize';
import type {
  DrizzleTransaction,
  FineStockInMovementType,
  FineStockInput,
  FineStockMovementType,
  FineStockMovementWithBalance,
  FineStockOutMovementType,
  Metal,
  RecordOpeningFineStockInput,
} from '@/types/phase2/phase2.types';

export const FINE_STOCK_IN_TYPES: readonly FineStockInMovementType[] = [
  'REFINERY_RECEIPT',
  'SUPPLIER_PAYMENT_REVERSAL',
  'KARIGAR_RETURN',
  'KARIGAR_ISSUE_REVERSAL',
  'OPENING',
  'PURCHASE_RECEIPT',         // FIX-P2-PURCHFINE-1 (v2.61)
  'KARIGAR_PAYMENT_REVERSAL', // FIX-P2-KPAYREV-1 (v2.64)
];

export const FINE_STOCK_OUT_TYPES: readonly FineStockOutMovementType[] = [
  'ISSUED_TO_KARIGAR',
  'GIVEN_TO_SUPPLIER',
  'OPENING_REVERSAL',
  'PAID_TO_KARIGAR',          // FIX-P2-KPAY-1 (v2.63)
];

function todayISODate(): string {
  const t = new Date();
  const y = t.getFullYear();
  const m = String(t.getMonth() + 1).padStart(2, '0');
  const d = String(t.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isInType(t: FineStockMovementType): t is FineStockInMovementType {
  return (FINE_STOCK_IN_TYPES as readonly string[]).includes(t);
}

function isOutType(t: FineStockMovementType): t is FineStockOutMovementType {
  return (FINE_STOCK_OUT_TYPES as readonly string[]).includes(t);
}

export function recordInTx(tx: DrizzleTransaction, input: FineStockInput): string {
  if (!isInType(input.movementType)) {
    throw new Error(ERR.FINE_STOCK_MOVEMENT_INVALID);
  }
  if (input.metal !== 'GOLD' && input.metal !== 'SILVER') {
    throw new Error(ERR.FINE_STOCK_MOVEMENT_INVALID);
  }
  if (!Number.isInteger(input.fineWeightMg) || input.fineWeightMg <= 0) {
    throw new Error(ERR.FINE_STOCK_WEIGHT_INVALID);
  }

  const id = Crypto.randomUUID();
  fineStockRepository.insertTx(tx, {
    id,
    firmId: input.firmId,
    metal: input.metal,
    direction: 'IN',
    fineWeightMg: input.fineWeightMg,
    movementType: input.movementType,
    movementDate: input.movementDate,
    refType: input.refType ?? null,
    refId: input.refId ?? null,
    notes: input.notes ?? null,
    createdAt: now(),
  });
  return id;
}

export function recordOutTx(tx: DrizzleTransaction, input: FineStockInput): string {
  if (!isOutType(input.movementType)) {
    throw new Error(ERR.FINE_STOCK_MOVEMENT_INVALID);
  }
  if (input.metal !== 'GOLD' && input.metal !== 'SILVER') {
    throw new Error(ERR.FINE_STOCK_MOVEMENT_INVALID);
  }
  if (!Number.isInteger(input.fineWeightMg) || input.fineWeightMg <= 0) {
    throw new Error(ERR.FINE_STOCK_WEIGHT_INVALID);
  }

  // Balance read INSIDE this transaction — true race guard
  const currentBalance = getBalanceTx(tx, input.firmId, input.metal);
  if (input.fineWeightMg > currentBalance) {
    throw new Error(ERR.FINE_STOCK_INSUFFICIENT);
  }

  const id = Crypto.randomUUID();
  fineStockRepository.insertTx(tx, {
    id,
    firmId: input.firmId,
    metal: input.metal,
    direction: 'OUT',
    fineWeightMg: input.fineWeightMg,
    movementType: input.movementType,
    movementDate: input.movementDate,
    refType: input.refType ?? null,
    refId: input.refId ?? null,
    notes: input.notes ?? null,
    createdAt: now(),
  });
  return id;
}

export function getBalanceTx(
  tx: DrizzleTransaction,
  firmId: string,
  metal: Metal,
  asOfDate?: string
): number {
  return fineStockRepository.balanceTx(tx, firmId, metal, asOfDate);
}

export async function listMovements(
  firmId: string,
  metal: Metal,
  range?: { from?: string; to?: string }
): Promise<FineStockMovementWithBalance[]> {
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  return fineStockRepository.list(firmId, metal, range);
}

// Owner's opening fine-stock entry (FIX-P4-OPENSTOCK-1, Phase 4 D26; FIX-P2-FINELEASE-1 v2.66)
export async function recordOpeningFineStock(
  input: RecordOpeningFineStockInput,
  firmId: string
): Promise<string> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode(); // GUARD 2
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);

  if (!Number.isInteger(input.fineWeightMg) || input.fineWeightMg <= 0) {
    throw new Error(ERR.FINE_STOCK_WEIGHT_INVALID);
  }
  if (input.entryDate > todayISODate()) {
    throw new Error(ERR.ENTRY_DATE_IN_FUTURE);
  }

  // Async FY date validation runs BEFORE opening synchronous transaction
  await fyCoreService.resolveTransactionFyId(firmId, input.entryDate);

  const sanitizedNotes = input.notes ? sanitizeText(input.notes) : null;
  const deviceId = getDeviceId();

  return safeTransaction((tx) => {
    const id = recordInTx(tx, {
      firmId,
      metal: input.metal,
      fineWeightMg: input.fineWeightMg,
      movementType: 'OPENING',
      movementDate: input.entryDate,
      notes: sanitizedNotes,
    });

    auditRepository.log(tx, {
      eventType: 'FINE_STOCK_OPENING_RECORDED',
      firmId,
      entityId: id,
      deviceId,
      payload: {
        movementId: id,
        metal: input.metal,
        fineWeightMg: input.fineWeightMg,
        entryDate: input.entryDate,
      },
    });

    return id;
  });
}

// Reverses a mistakenly entered OPENING fine-stock row (append-only; refuses if balance insufficient)
export async function reverseOpeningFineStock(
  movementId: string,
  reason: string,
  firmId: string
): Promise<string> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode(); // GUARD 2
  if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);

  const sanitizedReason = sanitizeText(reason ?? '');
  const deviceId = getDeviceId();

  return safeTransaction((tx) => {
    const m = fineStockRepository.getByIdTx(tx, movementId);
    if (
      !m ||
      m.firmId !== firmId ||
      m.movementType !== 'OPENING' ||
      fineStockRepository.isReversedTx(tx, movementId)
    ) {
      throw new Error(ERR.FINE_STOCK_MOVEMENT_INVALID);
    }

    const revId = recordOutTx(tx, {
      firmId,
      metal: m.metal as Metal,
      fineWeightMg: m.fineWeightMg,
      movementType: 'OPENING_REVERSAL',
      movementDate: todayISODate(),
      refType: 'FINE_STOCK_MOVEMENT',
      refId: movementId,
      notes: sanitizedReason,
    });

    auditRepository.log(tx, {
      eventType: 'FINE_STOCK_OPENING_REVERSED',
      firmId,
      entityId: movementId,
      deviceId,
      payload: {
        movementId,
        reversalMovementId: revId,
        metal: m.metal as Metal,
        fineWeightMg: m.fineWeightMg,
        reason: sanitizedReason,
      },
    });

    return revId;
  });
}

export const fineStockService = {
  FINE_STOCK_IN_TYPES,
  FINE_STOCK_OUT_TYPES,
  recordInTx,
  recordOutTx,
  getBalanceTx,
  listMovements,
  recordOpeningFineStock,
  reverseOpeningFineStock,
};
