// services/phase3/accountingTruthService.ts — Phase 3 Accounting Truth Service (v5.80)
// Single Source of Truth for all financial calculations, GST, line allocations,
// rate-booked pricing, party balance derivation (60s MMKV cache), and CHECK 5 verification.
// Implements: FIX-GST-WHOLEVALUE-1, FIX-DISCOUNT-BEFORE-GST-1, FIX-CN-TIEOUT-1,
// FIX-RATE-PERLINE-1, FIX-P3-RATEBASIS-1, FIX-P3-BOOKPRICE-1, FIX-P3-SYNCTX-2, FIX-V520-2.

import { storage } from '@/utils/storage';
import { ERR } from '@/constants/errorCodes';
import { getGroupsWithTTL } from '@/store/phase3/taxGroupStore';
import { firmRepository } from '@/repositories/phase1/firmRepository';
import { ledgerRepository } from '@/repositories/phase3/ledgerRepository';
import { invoiceRepository } from '@/repositories/phase3/invoiceRepository';
import { taxGroupRepository } from '@/repositories/phase3/taxGroupRepository';
import { taxGroupComponentRepository } from '@/repositories/phase3/taxGroupComponentRepository';
import { taxRateRepository } from '@/repositories/phase3/taxRateRepository';
import {
  BookingRateBasis,
  InvoiceCalculation,
  InvoiceCalculationInput,
  InvoiceCalculationLineInput,
  InvoiceCalculationLineResult,
  InvoiceRateDefaults,
  LedgerPartyType,
  LedgerStatement,
  MetalBooking,
  TaxContext,
} from '@/types/phase3/phase3.types';

export const BALANCE_CACHE_TTL_MS = 60 * 1000; // 60 seconds

function normalizeZero(n: number): number {
  return n === 0 ? 0 : n;
}

/**
 * Exact integer largest-remainder allocator using BigInt to avoid float rounding drift.
 * Ties break deterministically to the earlier line index (STEP 8 Step 10, FIX-CN-TIEOUT-1).
 * Guarantees SUM(output) === total exactly.
 */
function allocateLargestRemainder(total: number, weights: number[]): number[] {
  const count = weights.length;
  if (count === 0) return [];
  if (total === 0) return new Array<number>(count).fill(0);

  const sumWeights = weights.reduce((acc, w) => acc + Math.max(0, w), 0);
  const effectiveWeights = sumWeights > 0 ? weights.map((w) => Math.max(0, w)) : weights.map(() => 1);
  const denom = BigInt(sumWeights > 0 ? sumWeights : count);
  const totalBig = BigInt(total);

  const floors: number[] = new Array<number>(count);
  const remainders: Array<{ index: number; rem: bigint }> = [];
  let allocated = 0;

  for (let i = 0; i < count; i++) {
    const num = totalBig * BigInt(effectiveWeights[i]);
    const floorVal = Number(num / denom);
    const rem = num % denom;
    floors[i] = floorVal;
    allocated += floorVal;
    remainders.push({ index: i, rem });
  }

  let leftover = total - allocated;
  remainders.sort((a, b) => {
    if (a.rem !== b.rem) return a.rem > b.rem ? -1 : 1;
    return a.index - b.index;
  });

  for (let i = 0; i < leftover && i < remainders.length; i++) {
    floors[remainders[i].index] += 1;
  }

  return floors;
}

/**
 * STEP 8 Rule 2 (FIX-RATE-PERLINE-1):
 * GOLD -> gold24BasePerGramPaise; SILVER -> silverCashPerGramPaise; anything else -> null.
 */
export function rateForMetal(defaults: InvoiceRateDefaults, metal: string): number | null {
  if (metal === 'GOLD') {
    return defaults.metalRatePaisePerGram && defaults.metalRatePaisePerGram > 0
      ? defaults.metalRatePaisePerGram
      : null;
  }
  if (metal === 'SILVER') {
    return defaults.silverRatePaisePerGram && defaults.silverRatePaisePerGram > 0
      ? defaults.silverRatePaisePerGram
      : null;
  }
  return null;
}

/**
 * STEP 11E (FIX-P3-RATEBASIS-1 v5.71):
 * Computes ex-GST taxable metal value in integer paise for a booked quantity.
 * - PLUS_GST: agreed rate is before GST -> taxable = v (GST added on top).
 * - CASH (registered firm): agreed rate is final price -> taxable = Math.round(v * 10000 / (10000 + bps)).
 * - CASH (unregistered firm / Bill of Supply): taxable = v, no tax computed.
 */
export function bookedValueExPaise(
  fineWeightMg: number,
  ratePaisePerGram: number,
  rateBasis: BookingRateBasis,
  registered: boolean,
  totalGstBps: number
): number {
  const agreedValuePaise = Math.round((fineWeightMg * ratePaisePerGram) / 1000);
  if (rateBasis === 'PLUS_GST' || !registered || totalGstBps <= 0) {
    return agreedValuePaise;
  }
  return Math.round((agreedValuePaise * 10000) / (10000 + totalGstBps));
}

/**
 * STEP 8 Rule 3 (FIX-RATE-PERLINE-1 + FIX-P3-BOOKPRICE-1):
 * Computes a single line's metal value in integer paise.
 * A fully booked line (fineWeightMg === bookedFineMg) does NOT require a day rate.
 */
export function computeLineMetalValuePaise(
  line: Pick<
    InvoiceCalculationLineInput,
    'metal' | 'fineWeightMg' | 'bookingId' | 'bookedFineMg' | 'bookedMetalValuePaise'
  >,
  defaults: InvoiceRateDefaults,
  booking: Pick<MetalBooking, 'ratePaisePerGram' | 'rateBasis'> | null,
  registered: boolean,
  totalGstBps: number
): { metalValuePaise: number; bookedMetalValuePaise: number; dayRateUsed: number | null } {
  const bookedFineMg = line.bookedFineMg ?? 0;
  const unbookedFineMg = line.fineWeightMg - bookedFineMg;

  let bookedVal = 0;
  if (line.bookingId && bookedFineMg > 0) {
    bookedVal = booking
      ? bookedValueExPaise(
          bookedFineMg,
          booking.ratePaisePerGram,
          booking.rateBasis,
          registered,
          totalGstBps
        )
      : (line.bookedMetalValuePaise ?? 0);
  }

  let unbookedVal = 0;
  let dayRateUsed: number | null = null;
  if (unbookedFineMg > 0) {
    const rate = rateForMetal(defaults, line.metal);
    if (rate === null) {
      throw new Error(ERR.RATE_NOT_CONFIGURED);
    }
    dayRateUsed = rate;
    unbookedVal = Math.round((unbookedFineMg / 1000) * rate);
  }

  return {
    metalValuePaise: bookedVal + unbookedVal,
    bookedMetalValuePaise: bookedVal,
    dayRateUsed,
  };
}

/**
 * STEP 8 Rule 3 (FIX-RATE-PERLINE-1 + FIX-P3-BOOKPRICE-1):
 * THE ONLY function that builds InvoiceCalculationInput.metalValuePaise across
 * previewInvoice(), postInvoice(), generateEstimatePDF(), and convertEstimate().
 */
export function computeMetalValuePaise(
  lines: Array<
    Pick<
      InvoiceCalculationLineInput,
      'metal' | 'fineWeightMg' | 'bookingId' | 'bookedFineMg' | 'bookedMetalValuePaise'
    >
  >,
  defaults: InvoiceRateDefaults,
  bookingsById: ReadonlyMap<string, Pick<MetalBooking, 'ratePaisePerGram' | 'rateBasis'>> = new Map(),
  registered = false,
  totalGstBps = 0
): number {
  let total = 0;
  for (const line of lines) {
    const booking = line.bookingId ? bookingsById.get(line.bookingId) ?? null : null;
    total += computeLineMetalValuePaise(
      line,
      defaults,
      booking,
      registered,
      totalGstBps
    ).metalValuePaise;
  }
  return total;
}

/**
 * STEP 15 Step 33 / STEP 14 / FIX-P3-SYNCTX-2:
 * Synchronous pure GST helper over TaxContext (used by purchase invoices & debit notes).
 */
export function computeGstOnTaxable(
  taxableAmountPaise: number,
  taxContext: TaxContext
): { cgstPaise: number; sgstPaise: number } {
  if (!taxContext.registered) {
    return { cgstPaise: 0, sgstPaise: 0 };
  }
  if (!taxContext.taxGroupId) {
    throw new Error(ERR.RATE_NOT_CONFIGURED);
  }
  if (taxContext.cgstBps !== taxContext.sgstBps) {
    throw new Error(ERR.TAX_GROUP_ASYMMETRIC_RATES);
  }

  return {
    cgstPaise: Math.round((taxableAmountPaise * taxContext.cgstBps) / 10000),
    sgstPaise: Math.round((taxableAmountPaise * taxContext.sgstBps) / 10000),
  };
}

/**
 * STEP 5 + STEP 8 — calculateInvoice() — SYNCHRONOUS & PURE SINGLE SOURCE OF TRUTH
 * (FIX-GST-WHOLEVALUE-1, FIX-DISCOUNT-BEFORE-GST-1, FIX-CN-TIEOUT-1, FIX-P3-SYNCTX-2).
 *
 * LOCKED CALCULATION ORDER:
 * 1. Metal Value (paise)
 * 2. Making Charges (FLAT allocated by netWeightMg / PER_GRAM per line)
 * 3. Stone Amount (taxable)
 * 4. Gross Value = Metal + Making + Stone
 * 5. Discount BEFORE GST (0 <= discount <= gross, else DISCOUNT_EXCEEDS_VALUE) -> Taxable Value
 * 6–7. Single CGST & SGST on Taxable Value (0 for unregistered Bill of Supply)
 * 8. Invoice Total = Taxable Value + CGST + SGST
 * 9. Old Metal Deduction AFTER GST
 * 10. Largest-remainder line allocation (sum of lineDiscount, lineGst, lineTotal match header)
 * 11. Nearest-rupee round-off on (Invoice Total - Old Metal Deduction)
 * 12. Net Payable = Invoice Total - Old Metal Deduction + Round-off;
 *     Ledger Receivable = Invoice Total + Round-off (= Net Payable + Old Metal Deduction).
 */
export function calculateInvoice(
  input: InvoiceCalculationInput,
  taxContext: TaxContext
): InvoiceCalculation {
  const linesInput = input.lines ?? [];
  const oldMetalDeductionPaise = input.oldMetalDeductionPaise ?? 0;
  const discountPaise = input.discountPaise ?? 0;

  // Step 1: Metal Value
  const metalValuePaise = input.metalValuePaise;

  // Step 2: Making Charges (FLAT proportional allocation OR PER_GRAM per line)
  const makingMode = input.makingChargesMode ?? 'FLAT';
  let makingChargesPaise = input.makingChargesPaise;
  let lineMakingAmounts: number[] = [];

  if (linesInput.length > 0) {
    if (makingMode === 'PER_GRAM') {
      const ratePerGram = input.makingRatePerGramPaise ?? 0;
      lineMakingAmounts = linesInput.map((l) =>
        Math.round(((l.netWeightMg ?? 0) / 1000) * ratePerGram)
      );
      makingChargesPaise = lineMakingAmounts.reduce((s, v) => s + v, 0);
    } else {
      lineMakingAmounts = allocateLargestRemainder(
        makingChargesPaise,
        linesInput.map((l) => l.netWeightMg ?? 0)
      );
    }
  }

  // Step 3: Stone Amount (TAXABLE)
  const stoneAmtPaise =
    linesInput.length > 0
      ? linesInput.reduce((s, l) => s + (l.stoneAmountPaise ?? 0), 0)
      : input.stoneAmtPaise;

  // Step 4: Gross Value
  const grossValuePaise = metalValuePaise + makingChargesPaise + stoneAmtPaise;

  // Step 5: Discount BEFORE GST (capped at gross value; 100% discount is valid)
  if (!Number.isInteger(discountPaise) || discountPaise < 0 || discountPaise > grossValuePaise) {
    throw new Error(ERR.DISCOUNT_EXCEEDS_VALUE);
  }
  const taxableValuePaise = grossValuePaise - discountPaise;

  // Steps 6–7: Single-rate CGST + SGST (or Bill of Supply when firm has no GSTIN)
  const invoiceType = taxContext.registered ? 'TAX_INVOICE' : 'BILL_OF_SUPPLY';
  const { cgstPaise, sgstPaise } = computeGstOnTaxable(taxableValuePaise, taxContext);
  const totalGstPaise = cgstPaise + sgstPaise;
  const cgstBps = taxContext.registered ? taxContext.cgstBps : 0;
  const sgstBps = taxContext.registered ? taxContext.sgstBps : 0;

  // Step 8: Invoice Total
  const invoiceTotalPaise = taxableValuePaise + totalGstPaise;

  // Step 10: Line Allocation (largest-remainder, ties to earlier line)
  const calculatedLines: InvoiceCalculationLineResult[] = [];
  if (linesInput.length > 0) {
    const lineMetals = linesInput.map((l, idx) => {
      if (l.metalValuePaise !== undefined) return l.metalValuePaise;
      return linesInput.length === 1 && idx === 0 ? metalValuePaise : 0;
    });
    const lineValues = linesInput.map(
      (l, i) => lineMetals[i] + lineMakingAmounts[i] + (l.stoneAmountPaise ?? 0)
    );
    const lineDiscounts = allocateLargestRemainder(discountPaise, lineValues);
    const lineTaxables = lineValues.map((v, i) => v - lineDiscounts[i]);
    const lineGsts =
      taxableValuePaise === 0
        ? linesInput.map(() => 0)
        : allocateLargestRemainder(totalGstPaise, lineTaxables);

    for (let i = 0; i < linesInput.length; i++) {
      calculatedLines.push({
        ...(linesInput[i].id !== undefined ? { id: linesInput[i].id } : {}),
        metalValuePaise: lineMetals[i],
        makingChargesPaise: lineMakingAmounts[i],
        stoneAmountPaise: linesInput[i].stoneAmountPaise ?? 0,
        lineValuePaise: lineValues[i],
        lineDiscountPaise: lineDiscounts[i],
        lineTaxablePaise: lineTaxables[i],
        lineGstPaise: lineGsts[i],
        lineTotalPaise: lineTaxables[i] + lineGsts[i],
      });
    }
  }

  // Step 9, 11 & 12: Old Metal AFTER GST -> Round-off -> Net Payable & Ledger Receivable
  const unroundedNet = invoiceTotalPaise - oldMetalDeductionPaise;
  const roundedNet = normalizeZero(Math.round(unroundedNet / 100) * 100);
  const roundOffPaise = normalizeZero(roundedNet - unroundedNet);
  const netPayablePaise = normalizeZero(invoiceTotalPaise - oldMetalDeductionPaise + roundOffPaise);
  const ledgerReceivablePaise = normalizeZero(invoiceTotalPaise + roundOffPaise);

  const excessType = netPayablePaise < 0 ? 'OLD_METAL_EXCESS' : 'NONE';
  const excessPaise = netPayablePaise < 0 ? Math.abs(netPayablePaise) : 0;

  return {
    invoiceType,
    taxGroupId: taxContext.registered ? taxContext.taxGroupId : null,
    cgstBps,
    sgstBps,
    metalValuePaise,
    makingChargesPaise,
    stoneAmtPaise,
    grossValuePaise,
    discountPaise,
    taxableValuePaise,
    cgstPaise,
    sgstPaise,
    totalGstPaise,
    invoiceTotalPaise,
    oldMetalDeductionPaise,
    roundOffPaise,
    netPayablePaise,
    ledgerReceivablePaise,
    excessType,
    excessPaise,
    lines: calculatedLines,
  };
}

/**
 * Resolves a historical (possibly deactivated) TaxGroup directly from repositories for
 * CHECK 5 verification and credit/debit note lookups on posted invoices.
 */
function buildHistoricalTaxContext(
  invoiceType: 'TAX_INVOICE' | 'BILL_OF_SUPPLY' | null,
  taxGroupId: string | null,
  firmId: string,
  tx?: any
): TaxContext | null {
  if (invoiceType === 'BILL_OF_SUPPLY' || !taxGroupId) {
    return { registered: false, taxGroupId: null, cgstBps: 0, sgstBps: 0 };
  }

  const group = taxGroupRepository.getById(taxGroupId, tx);
  if (!group || group.firmId !== firmId) return null;

  const comps = taxGroupComponentRepository.getByTaxGroupId(group.id, tx);
  let cgstBps: number | null = null;
  let sgstBps: number | null = null;

  for (const c of comps) {
    const rate = taxRateRepository.getById(c.taxRateId, tx);
    if (!rate) continue;
    if (rate.taxType === 'CGST') cgstBps = rate.rateBps;
    if (rate.taxType === 'SGST') sgstBps = rate.rateBps;
  }

  if (cgstBps === null || sgstBps === null || cgstBps !== sgstBps) {
    return null;
  }

  return { registered: true, taxGroupId: group.id, cgstBps, sgstBps };
}

export const accountingTruthService = {
  calculateInvoice,
  computeGstOnTaxable,
  bookedValueExPaise,
  rateForMetal,
  computeLineMetalValuePaise,
  computeMetalValuePaise,
  buildHistoricalTaxContext,

  /**
   * Async wrapper helper (FIX-P3-SYNCTX-2):
   * Reads firm.gstin and active tax groups via getGroupsWithTTL() BEFORE opening safeTransaction()
   * and returns the synchronous TaxContext passed into calculateInvoice() / computeGstOnTaxable().
   */
  async buildTaxContext(firmId: string, taxGroupId: string | null | undefined): Promise<TaxContext> {
    const firm = firmRepository.findById(firmId);
    const registered = Boolean(firm?.gstin && firm.gstin.trim().length > 0);

    if (!registered) {
      return { registered: false, taxGroupId: null, cgstBps: 0, sgstBps: 0 };
    }

    if (!taxGroupId) {
      throw new Error(ERR.RATE_NOT_CONFIGURED);
    }

    const activeGroups = await getGroupsWithTTL(firmId);
    const group = activeGroups.find((g) => g.id === taxGroupId && g.isActive === 1);
    if (!group) {
      throw new Error(ERR.RATE_NOT_CONFIGURED);
    }

    const cgstBps = group.cgstRate.rateBps;
    const sgstBps = group.sgstRate.rateBps;
    if (cgstBps !== sgstBps) {
      throw new Error(ERR.TAX_GROUP_ASYMMETRIC_RATES);
    }

    return {
      registered: true,
      taxGroupId: group.id,
      cgstBps,
      sgstBps,
    };
  },

  /**
   * Invalidates MMKV party balance cache AFTER a ledger transaction commits (FIX-V520-2 / FIX-P3-SYNCTX-1).
   */
  invalidatePartyBalanceCache(firmId: string, partyId: string): void {
    storage.delete(`balance_${firmId}_${partyId}`);
  },

  invalidateCache(firmId: string, _partyType: LedgerPartyType | string, partyId: string): void {
    this.invalidatePartyBalanceCache(firmId, partyId);
  },

  /**
   * Derives customer balance: SUM(DEBIT) - SUM(CREDIT) across all FYs (60s MMKV cache).
   */
  async deriveCustomerBalance(customerId: string, firmId: string): Promise<number> {
    if (!customerId || !firmId) return 0;

    const cacheKey = `balance_${firmId}_${customerId}`;
    const cached = storage.getString(cacheKey);
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        if (
          parsed &&
          typeof parsed.balance === 'number' &&
          typeof parsed.cachedAt === 'number' &&
          Date.now() - parsed.cachedAt < BALANCE_CACHE_TTL_MS
        ) {
          return parsed.balance;
        }
      } catch {
        // Ignore malformed cache entry
      }
    }

    const balance = ledgerRepository.getBalance(null, firmId, customerId, 'CUSTOMER');
    storage.set(cacheKey, JSON.stringify({ balance, cachedAt: Date.now() }));
    return balance;
  },

  /**
   * Derives supplier balance: SUM(CREDIT) - SUM(DEBIT) across all FYs (60s MMKV cache).
   */
  async deriveSupplierBalance(supplierId: string, firmId: string): Promise<number> {
    if (!supplierId || !firmId) return 0;

    const cacheKey = `balance_${firmId}_${supplierId}`;
    const cached = storage.getString(cacheKey);
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        if (
          parsed &&
          typeof parsed.balance === 'number' &&
          typeof parsed.cachedAt === 'number' &&
          Date.now() - parsed.cachedAt < BALANCE_CACHE_TTL_MS
        ) {
          return parsed.balance;
        }
      } catch {
        // Ignore malformed cache entry
      }
    }

    const balance = ledgerRepository.getBalance(null, firmId, supplierId, 'SUPPLIER');
    storage.set(cacheKey, JSON.stringify({ balance, cachedAt: Date.now() }));
    return balance;
  },

  getPartyStatement(
    firmId: string,
    partyId: string,
    partyType: LedgerPartyType,
    startDate?: string,
    endDate?: string
  ): LedgerStatement {
    return ledgerRepository.getStatement(null, firmId, partyId, partyType, startDate, endDate);
  },

  /**
   * CHECK 5 (STEP 19 / FIX-RATE-PERLINE-1 / FIX-CN-TIEOUT-1 / FIX-V555-MINOR-1):
   * Recomputes a POSTED/VOID invoice strictly from each line's FROZEN metalRatePaisePerGram,
   * bookedMetalValuePaise, and snapshotted taxGroupId. Exact integer match required (0 tolerance).
   */
  async verifyInvoiceIntegrity(invoiceId: string, firmId: string): Promise<boolean> {
    const invoice = invoiceRepository.getById(invoiceId, firmId);
    if (!invoice || invoice.status === 'DRAFT') return true;

    const items = invoiceRepository.getItemsByInvoiceId(invoiceId);
    const taxContext = buildHistoricalTaxContext(
      invoice.invoiceType,
      invoice.taxGroupId,
      firmId
    );
    if (!taxContext) return false;

    const lineInputs: InvoiceCalculationLineInput[] = [];
    let totalMetalValuePaise = 0;

    for (const item of items) {
      const fineWeightMg = item.fineWeightMg ?? 0;
      const bookedFineMg = item.bookedFineMg ?? 0;
      const unbookedFineMg = fineWeightMg - bookedFineMg;
      const unbookedVal =
        unbookedFineMg > 0
          ? Math.round((unbookedFineMg / 1000) * (item.metalRatePaisePerGram ?? 0))
          : 0;
      const expectedLineMetal = (item.bookedMetalValuePaise ?? 0) + unbookedVal;

      if (expectedLineMetal !== item.metalValuePaise) {
        return false;
      }

      totalMetalValuePaise += expectedLineMetal;
      lineInputs.push({
        id: item.id,
        metal: item.metal,
        netWeightMg: item.netWeightMg ?? 0,
        fineWeightMg,
        stoneAmountPaise: item.stoneAmountPaise,
        metalValuePaise: expectedLineMetal,
        bookingId: item.bookingId,
        bookedFineMg,
        bookedMetalValuePaise: item.bookedMetalValuePaise,
      });
    }

    try {
      const calc = calculateInvoice(
        {
          firmId,
          metalValuePaise: totalMetalValuePaise,
          makingChargesPaise: invoice.makingChargesPaise,
          makingChargesMode: invoice.makingChargesMode,
          makingRatePerGramPaise: invoice.makingRatePerGramPaise,
          stoneAmtPaise: invoice.stoneAmtPaise,
          taxGroupId: invoice.taxGroupId,
          discountPaise: invoice.discountPaise,
          oldMetalDeductionPaise: invoice.oldMetalDeductionPaise,
          lines: lineInputs,
        },
        taxContext
      );

      if (
        calc.taxableValuePaise !== invoice.taxableValuePaise ||
        calc.cgstPaise !== invoice.cgstPaise ||
        calc.sgstPaise !== invoice.sgstPaise ||
        calc.roundOffPaise !== invoice.roundOffPaise ||
        calc.netPayablePaise !== invoice.netPayablePaise
      ) {
        return false;
      }

      for (let i = 0; i < items.length; i++) {
        const stored = items[i];
        const expected = calc.lines[i];
        if (
          !expected ||
          stored.makingChargesPaise !== expected.makingChargesPaise ||
          stored.lineDiscountPaise !== expected.lineDiscountPaise ||
          stored.lineGstPaise !== expected.lineGstPaise ||
          stored.lineTotalPaise !== expected.lineTotalPaise
        ) {
          return false;
        }
      }

      return true;
    } catch {
      return false;
    }
  },
};
