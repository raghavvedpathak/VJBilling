// services/phase3/rateEngineService.ts — Phase 3 Rate Engine Service (STEP RE, v5.80)
// Enforces FIX-RATE-WRITE-GUARD-1 (v5.52), FIX-P3-SAFETX-1 (v5.63),
// and FIX-P3-SILVERRATE-1 (v5.73: silver rate per kg must be a multiple of ₹10).

import { safeTransaction } from '@/db/safeTransaction';
import { ERR } from '@/constants/errorCodes';
import { rateEngineRepository } from '@/repositories/phase3/rateEngineRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { getDeviceId } from '@/utils/deviceId';
import { now } from '@/utils/now';
import { RateEngineInput, RateEngineOutput, RateEngineConfig } from '@/types/phase3/phase3.types';

export const rateEngineService = {
  /**
   * WRITE: Saves daily metal rates for a firm (INSERT OR REPLACE).
   * Dual Guard -> Validate positive integer rupees (silver multiple of ₹10) ->
   * Convert to paise (× 100) -> safeTransaction(upsert + RATE_UPDATED audit).
   */
  async saveRates(firmId: string, input: RateEngineInput): Promise<void> {
    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);

    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    const {
      gold24BasePer10g_rupees,
      gold22BasePer10g_rupees,
      goldCashPer10g_rupees,
      silverCashPerKg_rupees,
    } = input;

    if (
      !Number.isInteger(gold24BasePer10g_rupees) ||
      !Number.isInteger(gold22BasePer10g_rupees) ||
      !Number.isInteger(goldCashPer10g_rupees) ||
      !Number.isInteger(silverCashPerKg_rupees) ||
      gold24BasePer10g_rupees <= 0 ||
      gold22BasePer10g_rupees <= 0 ||
      goldCashPer10g_rupees <= 0 ||
      silverCashPerKg_rupees <= 0 ||
      silverCashPerKg_rupees % 10 !== 0
    ) {
      throw new Error(ERR.RATE_ENGINE_INVALID_INPUT);
    }

    const gold24BasePer10gPaise = gold24BasePer10g_rupees * 100;
    const gold22BasePer10gPaise = gold22BasePer10g_rupees * 100;
    const goldCashPer10gPaise = goldCashPer10g_rupees * 100;
    const silverCashPerKgPaise = silverCashPerKg_rupees * 100;
    const lastUpdatedAt = now();

    const configRow: RateEngineConfig = {
      id: `${firmId}_rate_config`,
      firmId,
      gold24BasePer10gPaise,
      gold22BasePer10gPaise,
      goldCashPer10gPaise,
      silverCashPerKgPaise,
      lastUpdatedAt,
    };

    const deviceId = getDeviceId();

    safeTransaction((tx) => {
      rateEngineRepository.upsert(configRow, tx);
      auditRepository.log(tx, {
        firmId,
        eventType: 'RATE_UPDATED',
        entityId: firmId,
        deviceId,
        payload: {
          gold24BasePer10gPaise,
          gold22BasePer10gPaise,
          goldCashPer10gPaise,
          silverCashPerKgPaise,
          updatedAt: lastUpdatedAt,
        },
      });
    });
  },

  /**
   * READ-ONLY: Retrieves current rates and derives per-gram & GST preview values.
   * No transaction, no dual guards, no audit write. Returns null when unconfigured.
   * RateEngineOutput is derived in-memory and NEVER persisted (FIX-V520-14).
   */
  async getCurrentRates(firmId: string): Promise<RateEngineOutput | null> {
    if (!firmId) return null;

    const row = rateEngineRepository.getByFirmId(firmId);
    if (!row) return null;

    const gold24BasePerGramPaise = Math.round(row.gold24BasePer10gPaise / 10);
    const gold24GstPerGramPaise = Math.round((gold24BasePerGramPaise * 3) / 100);
    const gold24WithGstPerGramPaise = gold24BasePerGramPaise + gold24GstPerGramPaise;

    const gold22BasePerGramPaise = Math.round(row.gold22BasePer10gPaise / 10);
    const gold22GstPerGramPaise = Math.round((gold22BasePerGramPaise * 3) / 100);
    const gold22WithGstPerGramPaise = gold22BasePerGramPaise + gold22GstPerGramPaise;

    const goldCashPerGramPaise = Math.round(row.goldCashPer10gPaise / 10);

    const silverCashPerGramPaise = Math.round(row.silverCashPerKgPaise / 1000);
    const silverCashPer10gPaise = Math.round(row.silverCashPerKgPaise / 100);

    return {
      gold24BasePerGramPaise,
      gold24GstPerGramPaise,
      gold24WithGstPerGramPaise,
      gold22BasePerGramPaise,
      gold22GstPerGramPaise,
      gold22WithGstPerGramPaise,
      goldCashPerGramPaise,
      silverCashPerGramPaise,
      silverCashPer10gPaise,
    };
  },

  /**
   * READ-ONLY: Retrieves current rates or throws RATE_NOT_CONFIGURED.
   */
  async getOrThrowCurrentRates(firmId: string): Promise<RateEngineOutput> {
    const rates = await this.getCurrentRates(firmId);
    if (!rates) {
      throw new Error(ERR.RATE_NOT_CONFIGURED);
    }
    return rates;
  },
};
