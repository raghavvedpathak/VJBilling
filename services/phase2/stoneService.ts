// services/phase2/stoneService.ts — Phase 2 v2.59 Canonical Service
// STEP 4 (BLOCK-3 v1.15, FIX-MISSING-CREATE-1 v1.95, GAP-P1ALIGN-4/5)

import { safeTransaction } from '@/db/safeTransaction';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { stoneRepository } from '@/repositories/phase2/stoneRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { getDeviceId } from '@/utils/deviceId';
import { now } from '@/utils/now';
import { sanitizeText } from '@/utils/sanitize';
import * as Crypto from 'expo-crypto';
import type { CreateStoneInput, Stone, StoneType } from '@/types/phase2/phase2.types';
import { ERR } from '@/constants/errorCodes';
import { useMastersSyncStore } from '@/store/phase2/mastersSyncStore';

const VALID_STONE_TYPES: StoneType[] = ['DIAMOND', 'RUBY', 'EMERALD', 'SAPPHIRE'];

// --- createStone (Step 4 / FIX-MISSING-CREATE-1 v1.95) ---
export async function createStone(input: CreateStoneInput, firmId: string): Promise<Stone> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();    // GUARD 2

  if (!VALID_STONE_TYPES.includes(input.type)) {
    throw new Error(`${ERR.INVALID_TEXT_CONTENT}: invalid stone type ${input.type}`);
  }

  const sanitizedName = sanitizeText(input.name); // GAP-P1ALIGN-4 (v1.74)
  const deviceId = await getDeviceId();

  const stone = safeTransaction((tx) => {
    const inserted = stoneRepository.insert(tx, {
      id: Crypto.randomUUID(),
      name: sanitizedName,
      type: input.type,
      firmId,
      isActive: 1,
      createdAt: now(),
      updatedAt: now(),
    });

    auditRepository.log(tx, {
      eventType: 'STONE_CREATED',
      firmId,
      entityId: inserted.id,
      deviceId,
      payload: { name: inserted.name, type: inserted.type },
    });

    return inserted;
  });

  useMastersSyncStore.getState().notifyStoneChanged();
  return stone;
}

// --- updateStone (UI Master Screen extension) ---
export async function updateStone(
  stoneId: string,
  input: Partial<CreateStoneInput>,
  firmId: string
): Promise<Stone> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();    // GUARD 2

  const deviceId = await getDeviceId();

  const updated = safeTransaction((tx) => {
    const existing = stoneRepository.getById(tx, stoneId, firmId);
    if (!existing || existing.firmId !== firmId) {
      throw new Error(ERR.STONE_NOT_FOUND_OR_WRONG_FIRM);
    }

    const updateData: Partial<CreateStoneInput> = {};
    if (input.name !== undefined) {
      updateData.name = sanitizeText(input.name);
    }
    if (input.type !== undefined) {
      if (!VALID_STONE_TYPES.includes(input.type)) {
        throw new Error(`${ERR.INVALID_TEXT_CONTENT}: invalid stone type ${input.type}`);
      }
      updateData.type = input.type;
    }

    const row = stoneRepository.update(tx, stoneId, firmId, updateData);

    auditRepository.log(tx, {
      eventType: 'STONE_UPDATED' as any,
      firmId,
      entityId: stoneId,
      deviceId,
      payload: {
        stoneId,
        oldName: existing.name,
        newName: row.name,
        oldType: existing.type,
        newType: row.type,
      },
    });

    return row;
  });

  useMastersSyncStore.getState().notifyStoneChanged();
  return updated;
}

// --- softDeleteStone (UI Master Screen extension) ---
export async function softDeleteStone(stoneId: string, firmId: string): Promise<void> {
  await leaseService.assertNoActiveLease(); // GUARD 1
  safeModeService.assertNotInSafeMode();    // GUARD 2

  const deviceId = await getDeviceId();

  safeTransaction((tx) => {
    const stone = stoneRepository.getById(tx, stoneId, firmId);
    if (!stone || stone.firmId !== firmId) {
      throw new Error(ERR.STONE_NOT_FOUND_OR_WRONG_FIRM);
    }

    const isUsed = stoneRepository.isStoneUsedInItems(tx, stoneId, firmId);
    if (isUsed) {
      throw new Error(
        `${ERR.INVALID_TRANSITION}: Cannot delete stone assigned to stock items in inventory.`
      );
    }

    stoneRepository.softDelete(tx, stoneId, firmId);

    auditRepository.log(tx, {
      eventType: 'STONE_DELETED' as any,
      firmId,
      entityId: stoneId,
      deviceId,
      payload: { stoneId, name: stone.name },
    });
  });

  useMastersSyncStore.getState().notifyStoneChanged();
}

// --- Read Queries ---
export async function getStoneById(firmId: string, stoneId: string): Promise<Stone | null> {
  return stoneRepository.getById(stoneId, firmId);
}

export async function getStonesByFirm(firmId: string): Promise<Stone[]> {
  return stoneRepository.findByFirmId(firmId);
}

export const stoneService = {
  createStone,
  updateStone,
  softDeleteStone,
  getById: getStoneById,
  findByFirmId: getStonesByFirm,
};