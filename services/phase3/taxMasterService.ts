// services/phase3/taxMasterService.ts — Phase 3 Tax Master Service (v5.80)
// Strictly adheres to STEP 0 / STEP 5 (FIX-TAXMASTER-IMPL-1, FIX-V520-3,
// FIX-GST-WHOLEVALUE-1, FIX-V555-MINOR-1, FIX-P3-SAFETX-1).

import { safeTransaction } from '@/db/safeTransaction';
import { ERR } from '@/constants/errorCodes';
import {
  taxRateRepository,
  taxGroupRepository,
  taxGroupComponentRepository,
} from '@/repositories';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import {
  TaxRate,
  TaxGroup,
  TaxGroupWithRates,
  CreateTaxRateInput,
  CreateTaxGroupInput,
} from '@/types/phase3/phase3.types';
import { taxGroupStore, getGroupsWithTTL } from '@/store/phase3/taxGroupStore';
import { sanitizeText } from '@/utils/sanitize';

function invalidateTaxGroupCache(): void {
  taxGroupStore.setState({ groups: null, loadedAt: null, firmId: null });
}

function hydrateGroupsWithRates(groups: TaxGroup[]): TaxGroupWithRates[] {
  const results: TaxGroupWithRates[] = [];

  for (const group of groups) {
    const components = taxGroupComponentRepository.getByTaxGroupId(group.id);
    let cgstRate: TaxRate | null = null;
    let sgstRate: TaxRate | null = null;

    for (const comp of components) {
      const rate = taxRateRepository.getById(comp.taxRateId);
      if (rate) {
        if (rate.taxType === 'CGST') cgstRate = rate;
        if (rate.taxType === 'SGST') sgstRate = rate;
      }
    }

    if (cgstRate && sgstRate) {
      const combinedRateBps = cgstRate.rateBps + sgstRate.rateBps;
      results.push({
        id: group.id,
        firmId: group.firmId,
        groupName: group.groupName,
        isActive: group.isActive,
        cgstRate,
        sgstRate,
        combinedRateBps,
        combinedRatePercent: combinedRateBps / 100,
      });
    }
  }

  return results;
}

export const taxMasterService = {
  /**
   * Idempotently seeds default tax rates and groups for a firm (STEP 0 RULE 5).
   * - CGST 1.5% + SGST 1.5% -> "GST 3%" (whole-value retail jewellery default)
   * - CGST 2.5% + SGST 2.5% -> "GST 5%" (optional, e.g. standalone job-work bill)
   * Called from firmService.createFirm() and bootstrapDatabase() Step 9.
   */
  async seedDefaults(firmId: string): Promise<void> {
    if (!firmId) return;

    if (taxRateRepository.countByFirmId(firmId) > 0) {
      return;
    }

    safeTransaction((tx) => {
      if (taxRateRepository.countByFirmId(firmId, tx) > 0) {
        return;
      }

      const cgst15 = taxRateRepository.insert(
        { firmId, taxName: 'CGST 1.5%', rateBps: 150, taxType: 'CGST', isActive: 1 },
        tx
      );
      const sgst15 = taxRateRepository.insert(
        { firmId, taxName: 'SGST 1.5%', rateBps: 150, taxType: 'SGST', isActive: 1 },
        tx
      );
      const group3 = taxGroupRepository.insert(
        { firmId, groupName: 'GST 3%', isActive: 1 },
        tx
      );
      taxGroupComponentRepository.insert({ taxGroupId: group3.id, taxRateId: cgst15.id }, tx);
      taxGroupComponentRepository.insert({ taxGroupId: group3.id, taxRateId: sgst15.id }, tx);

      const cgst25 = taxRateRepository.insert(
        { firmId, taxName: 'CGST 2.5%', rateBps: 250, taxType: 'CGST', isActive: 1 },
        tx
      );
      const sgst25 = taxRateRepository.insert(
        { firmId, taxName: 'SGST 2.5%', rateBps: 250, taxType: 'SGST', isActive: 1 },
        tx
      );
      const group5 = taxGroupRepository.insert(
        { firmId, groupName: 'GST 5%', isActive: 1 },
        tx
      );
      taxGroupComponentRepository.insert({ taxGroupId: group5.id, taxRateId: cgst25.id }, tx);
      taxGroupComponentRepository.insert({ taxGroupId: group5.id, taxRateId: sgst25.id }, tx);
    });

    invalidateTaxGroupCache();
  },

  /**
   * Creates a new tax rate for the specified firm.
   * Throws DUPLICATE_TAX_RATE_NAME if a rate with the same name already exists.
   */
  async createTaxRate(input: CreateTaxRateInput, firmId: string): Promise<TaxRate> {
    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    const sanitizedName = sanitizeText(input.name);
    if (!sanitizedName) throw new Error(ERR.INVALID_TEXT_CONTENT);

    if (!Number.isInteger(input.rateBps) || input.rateBps <= 0) {
      throw new Error(ERR.TAX_GROUP_INVALID_COMPONENTS);
    }

    if (input.taxComponent !== 'CGST' && input.taxComponent !== 'SGST') {
      throw new Error(ERR.TAX_GROUP_INVALID_COMPONENTS);
    }

    return safeTransaction((tx) => {
      const existing = taxRateRepository.getByName(firmId, sanitizedName, tx);
      if (existing) {
        throw new Error(ERR.DUPLICATE_TAX_RATE_NAME);
      }

      return taxRateRepository.insert(
        {
          firmId,
          taxName: sanitizedName,
          rateBps: input.rateBps,
          taxType: input.taxComponent,
          isActive: 1,
        },
        tx
      );
    });
  },

  /**
   * Updates a tax rate's name and/or rateBps (FIX-V555-MINOR-1).
   * rateBps is immutable once any posted invoice references a group containing this rate
   * (throws RATE_BPS_IMMUTABLE).
   */
  async updateTaxRate(
    taxRateId: string,
    input: { name?: string; rateBps?: number },
    firmId: string
  ): Promise<void> {
    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    const sanitizedName = input.name !== undefined ? sanitizeText(input.name) : undefined;
    if (input.name !== undefined && !sanitizedName) {
      throw new Error(ERR.INVALID_TEXT_CONTENT);
    }
    if (input.rateBps !== undefined && (!Number.isInteger(input.rateBps) || input.rateBps <= 0)) {
      throw new Error(ERR.TAX_GROUP_INVALID_COMPONENTS);
    }

    safeTransaction((tx) => {
      const rate = taxRateRepository.getById(taxRateId, tx);
      if (!rate || rate.firmId !== firmId) {
        throw new Error(ERR.RATE_NOT_CONFIGURED);
      }

      if (input.rateBps !== undefined && input.rateBps !== rate.rateBps) {
        if (taxRateRepository.isReferencedByInvoice(taxRateId, tx)) {
          throw new Error(ERR.RATE_BPS_IMMUTABLE);
        }
      }

      if (sanitizedName !== undefined) {
        const existing = taxRateRepository.getByName(firmId, sanitizedName, tx);
        if (existing && existing.id !== taxRateId) {
          throw new Error(ERR.DUPLICATE_TAX_RATE_NAME);
        }
      }

      taxRateRepository.update(
        taxRateId,
        firmId,
        {
          ...(sanitizedName !== undefined ? { taxName: sanitizedName } : {}),
          ...(input.rateBps !== undefined ? { rateBps: input.rateBps } : {}),
        },
        tx
      );
    });

    invalidateTaxGroupCache();
  },

  /**
   * Backward-compatible helper for name-only tax rate updates.
   */
  async updateTaxRateName(taxRateId: string, newName: string, firmId: string): Promise<void> {
    return this.updateTaxRate(taxRateId, { name: newName }, firmId);
  },

  /**
   * Deactivates a tax rate (STEP 0 RULE 3).
   * Throws TAX_RATE_IN_USE if referenced by any tax_group_components row.
   */
  async deactivateTaxRate(taxRateId: string, firmId: string): Promise<void> {
    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    safeTransaction((tx) => {
      const rate = taxRateRepository.getById(taxRateId, tx);
      if (!rate || rate.firmId !== firmId) {
        throw new Error(ERR.RATE_NOT_CONFIGURED);
      }

      const components = taxGroupComponentRepository.getByTaxRateId(taxRateId, tx);
      if (components.length > 0) {
        throw new Error(ERR.TAX_RATE_IN_USE);
      }

      taxRateRepository.deactivate(taxRateId, firmId, tx);
    });

    invalidateTaxGroupCache();
  },

  /**
   * Reactivates a deactivated tax rate.
   */
  async activateTaxRate(taxRateId: string, firmId: string): Promise<void> {
    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    safeTransaction((tx) => {
      const rate = taxRateRepository.getById(taxRateId, tx);
      if (!rate || rate.firmId !== firmId) {
        throw new Error(ERR.RATE_NOT_CONFIGURED);
      }
      taxRateRepository.activate(taxRateId, firmId, tx);
    });

    invalidateTaxGroupCache();
  },

  /**
   * Creates a new tax group atomically (STEP 0 RULE 1 & RULE 2).
   * Invalidates taxGroupStore cache after commit (FIX-V520-3).
   */
  async createTaxGroup(input: CreateTaxGroupInput, firmId: string): Promise<TaxGroup> {
    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    const sanitizedName = sanitizeText(input.name);
    if (!sanitizedName) throw new Error(ERR.INVALID_TEXT_CONTENT);

    const createdGroup = safeTransaction((tx) => {
      const existing = taxGroupRepository.getByName(firmId, sanitizedName, tx);
      if (existing) {
        throw new Error(ERR.DUPLICATE_TAX_RATE_NAME);
      }

      const cgst = taxRateRepository.getById(input.cgstRateId, tx);
      const sgst = taxRateRepository.getById(input.sgstRateId, tx);

      if (
        !cgst ||
        !sgst ||
        cgst.firmId !== firmId ||
        sgst.firmId !== firmId ||
        cgst.id === sgst.id ||
        cgst.isActive !== 1 ||
        sgst.isActive !== 1 ||
        cgst.taxType !== 'CGST' ||
        sgst.taxType !== 'SGST'
      ) {
        throw new Error(ERR.TAX_GROUP_INVALID_COMPONENTS);
      }

      if (cgst.rateBps !== sgst.rateBps) {
        throw new Error(ERR.TAX_GROUP_ASYMMETRIC_RATES);
      }

      const group = taxGroupRepository.insert(
        { firmId, groupName: sanitizedName, isActive: 1 },
        tx
      );
      taxGroupComponentRepository.insert({ taxGroupId: group.id, taxRateId: cgst.id }, tx);
      taxGroupComponentRepository.insert({ taxGroupId: group.id, taxRateId: sgst.id }, tx);
      return group;
    });

    invalidateTaxGroupCache();
    return createdGroup;
  },

  /**
   * Deactivates a tax group (FIX-GST-WHOLEVALUE-1 / FIX-V520-3).
   * Checks sale_invoice_items.tax_group_id; throws TAX_GROUP_IN_USE if referenced.
   * Invalidates taxGroupStore cache after commit.
   */
  async deactivateTaxGroup(taxGroupId: string, firmId: string): Promise<void> {
    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    safeTransaction((tx) => {
      const group = taxGroupRepository.getById(taxGroupId, tx);
      if (!group || group.firmId !== firmId) {
        throw new Error(ERR.RATE_NOT_CONFIGURED);
      }

      if (taxGroupRepository.isReferencedByInvoice(taxGroupId, tx)) {
        throw new Error(ERR.TAX_GROUP_IN_USE);
      }

      taxGroupRepository.deactivate(taxGroupId, firmId, tx);
    });

    invalidateTaxGroupCache();
  },

  /**
   * Reactivates a previously deactivated tax group.
   */
  async activateTaxGroup(taxGroupId: string, firmId: string): Promise<void> {
    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    safeTransaction((tx) => {
      const group = taxGroupRepository.getById(taxGroupId, tx);
      if (!group || group.firmId !== firmId) {
        throw new Error(ERR.RATE_NOT_CONFIGURED);
      }
      taxGroupRepository.activate(taxGroupId, firmId, tx);
    });

    invalidateTaxGroupCache();
  },

  /**
   * READ-ONLY: Returns active tax groups joined with their CGST and SGST rate rows.
   */
  async getActiveTaxGroups(firmId: string): Promise<TaxGroupWithRates[]> {
    if (!firmId) return [];

    if (taxGroupStore.getState().isFresh(firmId)) {
      return taxGroupStore.getState().groups!;
    }

    const activeGroups = taxGroupRepository.getActiveByFirmId(firmId);
    const results = hydrateGroupsWithRates(activeGroups);
    taxGroupStore.getState().setGroups(firmId, results);
    return results;
  },

  /**
   * READ-ONLY: Resolves a specific active tax group using the 5-minute TTL cache.
   */
  async getTaxGroupWithRates(taxGroupId: string, firmId: string): Promise<TaxGroupWithRates | null> {
    if (!taxGroupId || !firmId) return null;
    const groups = await getGroupsWithTTL(firmId);
    return groups.find((g) => g.id === taxGroupId && g.isActive === 1) ?? null;
  },

  /**
   * READ-ONLY: Returns all tax rates for a firm.
   */
  async getAllTaxRates(firmId: string): Promise<TaxRate[]> {
    if (!firmId) return [];
    return taxRateRepository.getByFirmId(firmId);
  },

  /**
   * READ-ONLY: Returns all tax groups (active + inactive) joined with their rates.
   */
  async getAllTaxGroups(firmId: string): Promise<TaxGroupWithRates[]> {
    if (!firmId) return [];
    const groups = taxGroupRepository.getByFirmId(firmId);
    return hydrateGroupsWithRates(groups);
  },
};
