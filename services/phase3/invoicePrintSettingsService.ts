// services/phase3/invoicePrintSettingsService.ts — Phase 3 Invoice Print Settings Service (v5.80)
// FIX-INVOICE-PRINT-1 (v5.19), FIX-V521-7 (v5.21), FIX-SANITIZE-1 (v5.25), FIX-P3-SAFETX-1 (v5.63).
// Paper sizes: A4 | A5; Orientations: PORTRAIT | LANDSCAPE (default A5 LANDSCAPE).
// CONSTITUTIONAL RULE: Zero effect on accounting data or Phase 1 app_settings.

import { safeTransaction } from '@/db/safeTransaction';
import { ERR } from '@/constants/errorCodes';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { invoicePrintSettingsRepository } from '@/repositories/phase3/invoicePrintSettingsRepository';
import { getDeviceId } from '@/utils/deviceId';
import { sanitizeText } from '@/utils/sanitize';
import {
  InvoicePrintSettings,
  InvoicePrintSettingsInput,
  PaperSize,
  PageOrientation,
} from '@/types/phase3/phase3.types';

const VALID_SIZES: readonly PaperSize[] = ['A4', 'A5'];
const VALID_ORIENTATIONS: readonly PageOrientation[] = ['PORTRAIT', 'LANDSCAPE'];

export const invoicePrintSettingsService = {
  /**
   * FIX-V521-7: Strictly READ-ONLY — never inserts on first call, no tx, no dual guards, no audit.
   * Returns canonical A5 LANDSCAPE defaults in memory when no row exists.
   */
  async getPrintSettings(firmId: string): Promise<InvoicePrintSettings> {
    if (!firmId) {
      return {
        id: '',
        firmId: '',
        paperSize: 'A5',
        orientation: 'LANDSCAPE',
        showTermsAndConditions: false,
        termsAndConditionsText: '',
        updatedAt: '',
      };
    }

    const row = invoicePrintSettingsRepository.getByFirmId(firmId);
    if (!row) {
      return {
        id: `${firmId}_print_settings`,
        firmId,
        paperSize: 'A5',
        orientation: 'LANDSCAPE',
        showTermsAndConditions: false,
        termsAndConditionsText: '',
        updatedAt: '',
      };
    }

    return row;
  },

  /**
   * WRITE — Dual guard, sanitizeText() on T&C (FIX-SANITIZE-1), synchronous safeTransaction(),
   * and canonical INVOICE_PRINT_SETTINGS_UPDATED audit event.
   */
  async savePrintSettings(
    input: InvoicePrintSettingsInput,
    firmId: string
  ): Promise<InvoicePrintSettings> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);

    if (!VALID_SIZES.includes(input.paperSize)) {
      throw new Error('INVALID_PAPER_SIZE: Must be A4 or A5');
    }
    if (!VALID_ORIENTATIONS.includes(input.orientation)) {
      throw new Error('INVALID_PAGE_ORIENTATION: Must be PORTRAIT or LANDSCAPE');
    }

    // FIX-SANITIZE-1: Sanitize freeform T&C text when provided (throws INVALID_TEXT_CONTENT on rejection)
    let sanitizedText = '';
    if (
      typeof input.termsAndConditionsText === 'string' &&
      input.termsAndConditionsText.trim().length > 0
    ) {
      sanitizedText = sanitizeText(input.termsAndConditionsText, { allowNewlines: true });
    }

    // Toggle guard: cannot save ON when T&C text is empty
    const showTerms = Boolean(input.showTermsAndConditions) && sanitizedText.trim().length > 0;
    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      const saved = invoicePrintSettingsRepository.upsert(
        {
          firmId,
          paperSize: input.paperSize,
          orientation: input.orientation,
          showTermsAndConditions: showTerms,
          termsAndConditionsText: sanitizedText,
        },
        tx
      );

      auditRepository.log(tx, {
        eventType: 'INVOICE_PRINT_SETTINGS_UPDATED',
        firmId,
        entityId: firmId,
        deviceId,
        payload: {
          paperSize: input.paperSize,
          orientation: input.orientation,
          showTermsAndConditions: showTerms,
        },
      });

      return saved;
    });
  },
};
