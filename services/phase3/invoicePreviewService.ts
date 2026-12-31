// services/phase3/invoicePreviewService.ts — Phase 3 STEP 17: Invoice Preview Engine (v5.80)
// Pure read + compute, zero DB writes, no dual guard.
// Shares buildInvoiceCalculationInputTx() with postInvoice() so Preview and POST
// always call calculateInvoice() with identical inputs (FIX-DRAFT-ENGINE-1 / FIX-P3-SYNCTX-2).

import {
  accountingTruthService,
  calculateInvoice,
  computeLineMetalValuePaise,
} from '@/services/phase3/accountingTruthService';
import { invoiceRepository } from '@/repositories/phase3/invoiceRepository';
import { metalBookingRepository } from '@/repositories/phase3/metalBookingRepository';
import { ERR } from '@/constants/errorCodes';
import type {
  InvoiceCalculation,
  InvoiceCalculationInput,
  InvoiceCalculationLineInput,
  MetalBooking,
  OldMetalLineJson,
  SaleInvoice,
  SaleInvoiceItem,
  TaxContext,
} from '@/types/phase3/phase3.types';

export interface ComputedLineMetalMeta {
  lineId: string;
  metalValuePaise: number;
  bookedMetalValuePaise: number;
  dayRateUsed: number | null;
}

export function parseDraftOldMetalLines(json: string | null): OldMetalLineJson[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * SYNCHRONOUS shared builder used by BOTH previewInvoice() and postInvoiceTx().
 * Reads all pricing truth strictly from the persisted draft, its lines, its oldMetalLinesJson,
 * and resolved bookings (FIX-RATE-PERLINE-1 / FIX-P3-BOOKPRICE-1 / FIX-DRAFT-ENGINE-1).
 */
export function buildInvoiceCalculationInputTx(
  invoice: SaleInvoice,
  items: SaleInvoiceItem[],
  bookingsById: ReadonlyMap<string, Pick<MetalBooking, 'ratePaisePerGram' | 'rateBasis'>>,
  taxContext: TaxContext
): { calcInput: InvoiceCalculationInput; lineMetalMeta: ComputedLineMetalMeta[] } {
  const defaults = {
    metalRatePaisePerGram: invoice.metalRatePaisePerGram,
    silverRatePaisePerGram: invoice.silverRatePaisePerGram,
  };
  const totalGstBps = taxContext.registered ? taxContext.cgstBps + taxContext.sgstBps : 0;

  const lineMetalMeta: ComputedLineMetalMeta[] = [];
  const calcLines: InvoiceCalculationLineInput[] = [];
  let totalMetalValuePaise = 0;

  for (const item of items) {
    const fineWeightMg = item.fineWeightMg ?? 0;
    const bookedFineMg = item.bookedFineMg ?? 0;
    const booking = item.bookingId ? bookingsById.get(item.bookingId) ?? null : null;

    const metalResult = computeLineMetalValuePaise(
      {
        metal: item.metal,
        fineWeightMg,
        bookingId: item.bookingId,
        bookedFineMg,
        bookedMetalValuePaise: item.bookedMetalValuePaise,
      },
      defaults,
      booking,
      taxContext.registered,
      totalGstBps
    );

    totalMetalValuePaise += metalResult.metalValuePaise;
    lineMetalMeta.push({
      lineId: item.id,
      metalValuePaise: metalResult.metalValuePaise,
      bookedMetalValuePaise: metalResult.bookedMetalValuePaise,
      dayRateUsed: metalResult.dayRateUsed,
    });

    calcLines.push({
      id: item.id,
      metal: item.metal,
      netWeightMg: item.netWeightMg ?? item.weightSoldMg ?? 0,
      fineWeightMg,
      stoneAmountPaise: item.stoneAmountPaise ?? 0,
      metalValuePaise: metalResult.metalValuePaise,
      bookingId: item.bookingId,
      bookedFineMg,
      bookedMetalValuePaise: metalResult.bookedMetalValuePaise,
    });
  }

  const oldMetalLines = parseDraftOldMetalLines(invoice.oldMetalLinesJson);
  const oldMetalDeductionPaise =
    oldMetalLines.length > 0
      ? oldMetalLines.reduce((sum, l) => sum + (l.valuePaise ?? 0), 0)
      : (invoice.oldMetalDeductionPaise ?? 0);

  const stoneAmtPaise = calcLines.reduce((sum, l) => sum + l.stoneAmountPaise, 0);

  return {
    calcInput: {
      firmId: invoice.firmId,
      metalValuePaise: totalMetalValuePaise,
      makingChargesPaise: invoice.makingChargesPaise ?? 0,
      makingChargesMode: invoice.makingChargesMode ?? 'FLAT',
      makingRatePerGramPaise: invoice.makingRatePerGramPaise ?? 0,
      stoneAmtPaise,
      taxGroupId: invoice.taxGroupId,
      discountPaise: invoice.discountPaise ?? 0,
      oldMetalDeductionPaise,
      lines: calcLines,
    },
    lineMetalMeta,
  };
}

/**
 * STEP 17 — previewInvoice()
 * Pure read + compute, zero DB writes:
 * 1. Load persisted draft + lines from DB
 * 2. Build TaxContext from live firm.gstin + taxGroupStore (getGroupsWithTTL — FIX-V520-7)
 * 3. Load any linked bookings for booked lines
 * 4. Call synchronous calculateInvoice() via buildInvoiceCalculationInputTx() (identical to POST)
 * 5. Return InvoiceCalculation
 */
export async function previewInvoice(
  draftInvoiceId: string,
  firmId?: string
): Promise<InvoiceCalculation> {
  if (!draftInvoiceId) {
    throw new Error(ERR.INVOICE_NOT_FOUND);
  }

  const invoice = invoiceRepository.getById(draftInvoiceId, firmId);
  if (!invoice) {
    throw new Error(ERR.INVOICE_NOT_FOUND);
  }
  if (invoice.status !== 'DRAFT') {
    throw new Error(ERR.INVOICE_NOT_DRAFT);
  }

  const items = invoiceRepository.getItemsByInvoiceId(draftInvoiceId);
  const taxContext = await accountingTruthService.buildTaxContext(
    invoice.firmId,
    invoice.taxGroupId
  );

  const bookingsById = new Map<string, MetalBooking>();
  for (const item of items) {
    if (item.bookingId && !bookingsById.has(item.bookingId)) {
      const booking = metalBookingRepository.getById(invoice.firmId, item.bookingId);
      if (!booking) throw new Error(ERR.BOOKING_NOT_FOUND);
      bookingsById.set(booking.id, booking);
    }
  }

  const { calcInput } = buildInvoiceCalculationInputTx(invoice, items, bookingsById, taxContext);
  return calculateInvoice(calcInput, taxContext);
}

export const invoicePreviewService = {
  previewInvoice,
  buildInvoiceCalculationInputTx,
  parseDraftOldMetalLines,
};
