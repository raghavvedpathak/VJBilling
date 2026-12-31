// services/phase3/metalBookingService.ts — Phase 3 STEP 11E Metal Rate Booking Engine (v5.80)
// FEAT-RATEBOOK-1 (v5.70) + FIX-P3-RATEBASIS-1 (v5.71) + FIX-P3-RECEIPTREV-1 (v5.70).
// Bookings write NO invoice, ledger, stock, or GST until money is paid or grams are fulfilled.

import * as Crypto from 'expo-crypto';
import { safeTransaction } from '@/db/safeTransaction';
import { ERR } from '@/constants/errorCodes';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { fyService } from '@/services/phase1/fyService';
import { generateInvoiceNumber } from '@/services/phase3/invoiceNumberService';
import {
  accountingTruthService,
  bookedValueExPaise,
  computeGstOnTaxable,
} from '@/services/phase3/accountingTruthService';
import { metalBookingRepository } from '@/repositories/phase3/metalBookingRepository';
import { customerRepository } from '@/repositories/phase3/customerRepository';
import { supplierRepository } from '@/repositories/phase3/supplierRepository';
import { paymentRepository } from '@/repositories/phase3/paymentRepository';
import { supplierMetalPaymentRepository } from '@/repositories/phase3/supplierMetalPaymentRepository';
import { ledgerRepository } from '@/repositories/phase3/ledgerRepository';
import { invoiceRepository } from '@/repositories/phase3/invoiceRepository';
import { firmRepository } from '@/repositories/phase1/firmRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { sanitizeText } from '@/utils/sanitize';
import { getDeviceId } from '@/utils/deviceId';
import type {
  ApplyBookingToDraftLineInput,
  BookingPositionSummary,
  BookingRateBasis,
  BookingStatus,
  CancelBookingInput,
  CreateBookingInput,
  LedgerEntry,
  MetalBooking,
  MetalBookingEvent,
  MetalBookingWithDerived,
  MetalType,
  Payment,
  PaymentMode,
  RecordBookingRefundInput,
  ReverseCustomerReceiptInput,
  TaxContext,
} from '@/types/phase3/phase3.types';

function validateRefundModeAndBank(
  mode: PaymentMode,
  bankAccountId: string | null | undefined
): string | null {
  if (mode !== 'CASH' && mode !== 'BANK' && mode !== 'UPI') {
    throw new Error('INVALID_PAYMENT_MODE');
  }
  if (mode === 'BANK' || mode === 'UPI') {
    if (!bankAccountId || !bankAccountId.trim()) {
      throw new Error(ERR.BANK_ACCOUNT_REQUIRED);
    }
    return bankAccountId.trim();
  }
  if (bankAccountId !== null && bankAccountId !== undefined && bankAccountId !== '') {
    throw new Error('BANK_ACCOUNT_MUST_BE_NULL_FOR_CASH');
  }
  return null;
}

/**
 * Computes gross (payable) value of fineWeightMg under a booking's rateBasis & taxContext.
 */
function computeBookingGrossValuePaise(
  fineWeightMg: number,
  ratePaisePerGram: number,
  rateBasis: BookingRateBasis,
  taxContext: TaxContext
): number {
  const agreed = Math.round((fineWeightMg * ratePaisePerGram) / 1000);
  if (rateBasis === 'CASH' || !taxContext.registered) {
    return agreed;
  }
  const { cgstPaise, sgstPaise } = computeGstOnTaxable(agreed, taxContext);
  return agreed + cgstPaise + sgstPaise;
}

/**
 * STEP 11E Pre-GST Profit Helper (FIX-P3-RATEBASIS-1 v5.71):
 * Profit = matchedMg * (customer ex-GST rate - supplier ex-GST rate).
 * Negative return value = loss (UI warns before saving).
 */
export function calculateBookingProfitPaise(params: {
  matchedMg: number;
  customerRatePaisePerGram: number;
  customerBasis: BookingRateBasis;
  supplierRatePaisePerGram: number;
  supplierBasis: BookingRateBasis;
  registered: boolean;
  customerGstBps: number;
  supplierGstBps: number;
}): number {
  const custEx = bookedValueExPaise(
    params.matchedMg,
    params.customerRatePaisePerGram,
    params.customerBasis,
    params.registered,
    params.customerGstBps
  );
  const suppEx = bookedValueExPaise(
    params.matchedMg,
    params.supplierRatePaisePerGram,
    params.supplierBasis,
    params.registered,
    params.supplierGstBps
  );
  return custEx - suppEx;
}

function hydrateBooking(booking: MetalBooking, taxContext: TaxContext): MetalBookingWithDerived {
  const { fulfilledMg, cancelledMg, totalClosedMg } = metalBookingRepository.getEventTotals(
    booking.id
  );
  const openMg = Math.max(0, booking.fineWeightMg - totalClosedMg);
  const status: BookingStatus =
    totalClosedMg === 0 ? 'OPEN' : openMg > 0 ? 'PART' : 'CLOSED';

  const moneyPaid = paymentRepository.getBookingNetMoneyPaid(
    null,
    booking.firmId,
    booking.id,
    booking.partyType
  );
  const metalPaid =
    booking.partyType === 'SUPPLIER'
      ? supplierMetalPaymentRepository.getNetBookingMetalPaid(null, booking.firmId, booking.id)
      : 0;
  const paidPaise = moneyPaid + metalPaid;

  const bookingTotalPaise = computeBookingGrossValuePaise(
    booking.fineWeightMg,
    booking.ratePaisePerGram,
    booking.rateBasis,
    taxContext
  );

  return {
    ...booking,
    fulfilledMg,
    cancelledMg,
    openMg,
    status,
    paidPaise,
    bookingTotalPaise,
    balancePaise: bookingTotalPaise - paidPaise,
  };
}

export const metalBookingService = {
  calculateBookingProfitPaise,

  /**
   * STEP 11E — createBooking(): Locks fine grams & rate for a CUSTOMER or SUPPLIER/REFINERY.
   * Registration rule (FIX-P3-RATEBASIS-1): firm without GSTIN refuses PLUS_GST (BOOKING_RATE_INVALID)
   * and stores taxGroupId = NULL.
   */
  async createBooking(input: CreateBookingInput): Promise<MetalBooking> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!input.firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (input.metal !== 'GOLD' && input.metal !== 'SILVER') {
      throw new Error(ERR.BOOKING_METAL_MISMATCH);
    }
    if (!Number.isInteger(input.fineWeightMg) || input.fineWeightMg <= 0) {
      throw new Error(ERR.BOOKING_WEIGHT_INVALID);
    }
    if (
      !Number.isInteger(input.ratePaisePerGram) ||
      input.ratePaisePerGram <= 0 ||
      (input.rateBasis !== 'CASH' && input.rateBasis !== 'PLUS_GST')
    ) {
      throw new Error(ERR.BOOKING_RATE_INVALID);
    }

    const sanitizedNotes = input.notes?.trim() ? sanitizeText(input.notes.trim()) : null;

    const firm = firmRepository.findById(input.firmId);
    if (!firm) throw new Error(ERR.FIRM_NOT_FOUND);
    const isRegistered = Boolean(firm.gstin && firm.gstin.trim().length > 0);

    if (!isRegistered && input.rateBasis === 'PLUS_GST') {
      throw new Error(ERR.BOOKING_RATE_INVALID);
    }

    const resolvedTaxGroupId = isRegistered ? (input.taxGroupId ?? null) : null;
    if (isRegistered && resolvedTaxGroupId) {
      await accountingTruthService.buildTaxContext(input.firmId, resolvedTaxGroupId);
    }

    const fyId = await fyService.resolveTransactionFyId(input.firmId, input.bookingDate);
    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      if (input.partyType === 'CUSTOMER') {
        const customer = customerRepository.findById(tx, input.firmId, input.partyId);
        if (!customer || customer.isDeleted === 1) {
          throw new Error(ERR.BOOKING_PARTY_MISMATCH);
        }
        if (input.linkedBookingId) {
          throw new Error(ERR.BOOKING_PARTY_MISMATCH);
        }
      } else {
        const supplier = supplierRepository.findById(tx, input.firmId, input.partyId);
        if (!supplier || supplier.isArchived === 1) {
          throw new Error(ERR.BOOKING_PARTY_MISMATCH);
        }
        if (input.linkedBookingId) {
          const linked = metalBookingRepository.getById(input.firmId, input.linkedBookingId, tx);
          if (!linked) throw new Error(ERR.BOOKING_NOT_FOUND);
          if (linked.partyType !== 'CUSTOMER') {
            throw new Error(ERR.BOOKING_PARTY_MISMATCH);
          }
          if (linked.metal !== input.metal) {
            throw new Error(ERR.BOOKING_METAL_MISMATCH);
          }
        }
      }

      const bookingNumber = generateInvoiceNumber(tx, input.firmId, fyId, 'BKG');
      const booking = metalBookingRepository.insertBooking(tx, {
        id: Crypto.randomUUID(),
        firmId: input.firmId,
        fyId,
        bookingNumber,
        partyType: input.partyType,
        partyId: input.partyId,
        metal: input.metal,
        fineWeightMg: input.fineWeightMg,
        rateBasis: input.rateBasis,
        ratePaisePerGram: input.ratePaisePerGram,
        taxGroupId: resolvedTaxGroupId,
        bookingDate: input.bookingDate,
        dueDate: input.dueDate ?? null,
        linkedBookingId: input.partyType === 'SUPPLIER' ? (input.linkedBookingId ?? null) : null,
        notes: sanitizedNotes,
      });

      auditRepository.log(tx, {
        eventType: 'METAL_BOOKING_CREATED',
        firmId: input.firmId,
        entityId: booking.id,
        deviceId,
        payload: {
          bookingNumber,
          partyType: booking.partyType,
          partyId: booking.partyId,
          metal: booking.metal,
          fineWeightMg: booking.fineWeightMg,
          rateBasis: booking.rateBasis,
          ratePaisePerGram: booking.ratePaisePerGram,
          linkedBookingId: booking.linkedBookingId,
        },
      });

      return booking;
    });
  },

  /**
   * STEP 11E — cancelBooking(): Cancels up to openMg grams (appends CANCELLED event; moves no money).
   */
  async cancelBooking(input: CancelBookingInput): Promise<MetalBookingEvent> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!Number.isInteger(input.fineWeightMg) || input.fineWeightMg <= 0) {
      throw new Error(ERR.BOOKING_WEIGHT_INVALID);
    }
    const sanitizedReason = sanitizeText(input.reason);
    if (!sanitizedReason || !sanitizedReason.trim()) {
      throw new Error(ERR.INVALID_TEXT_CONTENT);
    }

    await fyService.resolveTransactionFyId(input.firmId, input.date);
    const deviceId = getDeviceId();

    return safeTransaction((tx) => {
      const booking = metalBookingRepository.getById(input.firmId, input.bookingId, tx);
      if (!booking) throw new Error(ERR.BOOKING_NOT_FOUND);

      const openMg = metalBookingRepository.getOpenMg(input.firmId, booking.id, tx);
      if (input.fineWeightMg > openMg) {
        throw new Error(ERR.BOOKING_CANCEL_EXCEEDS_OPEN);
      }

      const event = metalBookingRepository.insertEvent(tx, {
        firmId: input.firmId,
        bookingId: booking.id,
        type: 'CANCELLED',
        fineWeightMg: input.fineWeightMg,
        eventDate: input.date,
        reason: sanitizedReason.trim(),
      });

      auditRepository.log(tx, {
        eventType: 'METAL_BOOKING_CANCELLED',
        firmId: input.firmId,
        entityId: booking.id,
        deviceId,
        payload: {
          eventId: event.id,
          bookingId: booking.id,
          fineWeightMg: input.fineWeightMg,
          reason: sanitizedReason.trim(),
          eventDate: input.date,
        },
      });

      return event;
    });
  },

  /**
   * STEP 11E — recordBookingRefund():
   * Customer: MONEY_OUT (reason BOOKING_REFUND) + ledger DEBIT + RFV voucher, capped by
   *   min(paidPaise - fulfilledValuePaise, unrefunded part of receiptPaymentId).
   * Supplier: MONEY_IN (reason BOOKING_REFUND) + ledger CREDIT, capped by paidPaise - fulfilledValuePaise.
   */
  async recordBookingRefund(
    input: RecordBookingRefundInput
  ): Promise<{ payment: Payment; ledgerEntry: LedgerEntry }> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
      throw new Error(ERR.BOOKING_REFUND_EXCEEDS_PAID);
    }
    const sanitizedReason = sanitizeText(input.reason);
    if (!sanitizedReason || !sanitizedReason.trim()) {
      throw new Error(ERR.INVALID_TEXT_CONTENT);
    }
    const bankAccountId = validateRefundModeAndBank(input.mode, input.bankAccountId);

    const preBooking = metalBookingRepository.getById(input.firmId, input.bookingId);
    if (!preBooking) throw new Error(ERR.BOOKING_NOT_FOUND);

    const fyId = await fyService.resolveTransactionFyId(input.firmId, input.date);
    const taxContext = preBooking.taxGroupId
      ? await accountingTruthService.buildTaxContext(input.firmId, preBooking.taxGroupId)
      : { registered: false, taxGroupId: null, cgstBps: 0, sgstBps: 0 };
    const deviceId = getDeviceId();

    const res = safeTransaction((tx) => {
      const booking = metalBookingRepository.getById(input.firmId, input.bookingId, tx);
      if (!booking) throw new Error(ERR.BOOKING_NOT_FOUND);

      const { fulfilledMg } = metalBookingRepository.getEventTotals(booking.id, tx);
      const fulfilledValuePaise = computeBookingGrossValuePaise(
        fulfilledMg,
        booking.ratePaisePerGram,
        booking.rateBasis,
        taxContext
      );

      const moneyPaid = paymentRepository.getBookingNetMoneyPaid(
        tx,
        input.firmId,
        booking.id,
        booking.partyType
      );
      const metalPaid =
        booking.partyType === 'SUPPLIER'
          ? supplierMetalPaymentRepository.getNetBookingMetalPaid(tx, input.firmId, booking.id)
          : 0;
      const paidPaise = moneyPaid + metalPaid;
      const maxRefundablePaise = Math.max(0, paidPaise - fulfilledValuePaise);

      if (input.amountPaise > maxRefundablePaise) {
        throw new Error(ERR.BOOKING_REFUND_EXCEEDS_PAID);
      }

      let receiptPaymentId: string | null = null;
      let refundVoucherNumber: string | null = null;

      if (booking.partyType === 'CUSTOMER') {
        if (!input.receiptPaymentId) {
          throw new Error(ERR.BOOKING_REFUND_EXCEEDS_PAID);
        }
        const receipt = paymentRepository.findById(tx, input.firmId, input.receiptPaymentId);
        if (
          !receipt ||
          receipt.partyType !== 'CUSTOMER' ||
          receipt.partyId !== booking.partyId ||
          receipt.type !== 'MONEY_IN' ||
          receipt.receiptNumber === null ||
          receipt.linkedBookingId !== booking.id ||
          paymentRepository.findReversalOf(tx, input.firmId, receipt.id) !== null
        ) {
          throw new Error(ERR.BOOKING_REFUND_EXCEEDS_PAID);
        }

        const priorRefunds = paymentRepository.findRefundsOfPayment(tx, input.firmId, receipt.id);
        const alreadyRefunded = priorRefunds.reduce((sum, p) => sum + p.amountPaise, 0);
        if (input.amountPaise > receipt.amountPaise - alreadyRefunded) {
          throw new Error(ERR.BOOKING_REFUND_EXCEEDS_PAID);
        }

        receiptPaymentId = receipt.id;
        refundVoucherNumber = generateInvoiceNumber(tx, input.firmId, fyId, 'RFV');
      }

      const payment = paymentRepository.insert(tx, {
        id: Crypto.randomUUID(),
        firmId: input.firmId,
        fyId,
        partyId: booking.partyId,
        partyType: booking.partyType,
        type: booking.partyType === 'CUSTOMER' ? 'MONEY_OUT' : 'MONEY_IN',
        amountPaise: input.amountPaise,
        mode: input.mode,
        bankAccountId,
        status: 'PAID',
        reason: 'BOOKING_REFUND',
        linkedBookingId: booking.id,
        receiptNumber: null,
        refundVoucherNumber,
        refundOfPaymentId: receiptPaymentId,
        paymentDate: input.date,
        notes: sanitizedReason.trim(),
      });

      const ledgerEntry = ledgerRepository.insert(tx, {
        firmId: input.firmId,
        fyId,
        partyId: booking.partyId,
        partyType: booking.partyType,
        type: booking.partyType === 'CUSTOMER' ? 'DEBIT' : 'CREDIT',
        amountPaise: input.amountPaise,
        linkedEntityType: 'PAYMENT',
        linkedEntityId: payment.id,
        description: `Booking refund (${booking.bookingNumber}): ${sanitizedReason.trim()}`,
      });

      auditRepository.log(tx, {
        eventType: 'BOOKING_REFUND_RECORDED',
        firmId: input.firmId,
        entityId: payment.id,
        deviceId,
        payload: {
          bookingId: booking.id,
          partyType: booking.partyType,
          partyId: booking.partyId,
          amountPaise: input.amountPaise,
          mode: input.mode,
          refundVoucherNumber,
          receiptPaymentId,
          reason: sanitizedReason.trim(),
        },
      });

      return { payment, ledgerEntry, partyType: booking.partyType, partyId: booking.partyId };
    });

    accountingTruthService.invalidateCache(input.firmId, res.partyType, res.partyId);
    return { payment: res.payment, ledgerEntry: res.ledgerEntry };
  },

  /**
   * STEP 11E — reverseCustomerReceipt() (FIX-P3-RECEIPTREV-1 v5.70):
   * Reverses a CUSTOMER MONEY_IN receipt (with receiptNumber) that has not yet been reversed
   * or refunded. Writes MONEY_OUT PAYMENT_REVERSAL + customer ledger DEBIT.
   */
  async reverseCustomerReceipt(
    input: ReverseCustomerReceiptInput
  ): Promise<{ reversal: Payment; ledgerEntry: LedgerEntry }> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    const sanitizedReason = sanitizeText(input.reason);
    if (!sanitizedReason || !sanitizedReason.trim()) {
      throw new Error(ERR.INVALID_TEXT_CONTENT);
    }

    const fyId = await fyService.resolveTransactionFyId(input.firmId, input.date);
    const deviceId = getDeviceId();

    const res = safeTransaction((tx) => {
      const original = paymentRepository.findById(tx, input.firmId, input.paymentId);
      if (
        !original ||
        original.partyType !== 'CUSTOMER' ||
        original.type !== 'MONEY_IN' ||
        original.receiptNumber === null ||
        original.reversesPaymentId !== null
      ) {
        throw new Error(ERR.RECEIPT_REVERSAL_NOT_ALLOWED);
      }

      if (paymentRepository.findReversalOf(tx, input.firmId, original.id)) {
        throw new Error(ERR.RECEIPT_REVERSAL_NOT_ALLOWED);
      }

      if (paymentRepository.findRefundsOfPayment(tx, input.firmId, original.id).length > 0) {
        throw new Error(ERR.RECEIPT_REVERSAL_NOT_ALLOWED);
      }

      const reversal = paymentRepository.insert(tx, {
        id: Crypto.randomUUID(),
        firmId: input.firmId,
        fyId,
        partyId: original.partyId,
        partyType: 'CUSTOMER',
        type: 'MONEY_OUT',
        amountPaise: original.amountPaise,
        mode: original.mode,
        bankAccountId: original.bankAccountId,
        status: 'PAID',
        reason: 'PAYMENT_REVERSAL',
        linkedInvoiceId: original.linkedInvoiceId,
        linkedBookingId: original.linkedBookingId,
        reversesPaymentId: original.id,
        receiptNumber: null,
        paymentDate: input.date,
        notes: `Reversal of ${original.receiptNumber}: ${sanitizedReason.trim()}`,
      });

      const ledgerEntry = ledgerRepository.insert(tx, {
        firmId: input.firmId,
        fyId,
        partyId: original.partyId,
        partyType: 'CUSTOMER',
        type: 'DEBIT',
        amountPaise: original.amountPaise,
        linkedEntityType: 'PAYMENT',
        linkedEntityId: reversal.id,
        description: `Receipt reversal (${original.receiptNumber}): ${sanitizedReason.trim()}`,
      });

      auditRepository.log(tx, {
        eventType: 'CUSTOMER_RECEIPT_REVERSED',
        firmId: input.firmId,
        entityId: reversal.id,
        deviceId,
        payload: {
          originalPaymentId: original.id,
          receiptNumber: original.receiptNumber,
          customerId: original.partyId,
          amountPaise: original.amountPaise,
          linkedBookingId: original.linkedBookingId,
          reason: sanitizedReason.trim(),
          reversalDate: input.date,
        },
      });

      return { reversal, ledgerEntry, customerId: original.partyId };
    });

    accountingTruthService.invalidateCache(input.firmId, 'CUSTOMER', res.customerId);
    return { reversal: res.reversal, ledgerEntry: res.ledgerEntry };
  },

  /**
   * STEP 11E — applyBookingToDraftLine(): Links a CUSTOMER booking and fineMg (<= line fine & openMg)
   * onto a DRAFT sale_invoice_items row. Re-checked authoritatively at postInvoice() Step 10A.
   */
  async applyBookingToDraftLine(input: ApplyBookingToDraftLineInput): Promise<void> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!Number.isInteger(input.fineMg) || input.fineMg <= 0) {
      throw new Error(ERR.BOOKING_WEIGHT_INVALID);
    }

    const deviceId = getDeviceId();

    safeTransaction((tx) => {
      const invoice = invoiceRepository.getById(input.invoiceId, input.firmId, tx);
      if (!invoice) throw new Error(ERR.INVOICE_NOT_FOUND);
      if (invoice.status !== 'DRAFT') throw new Error(ERR.INVOICE_NOT_DRAFT);

      const line = invoiceRepository.getItemByIdAndInvoice(input.invoiceId, input.lineId, tx);
      if (!line) throw new Error(ERR.DRAFT_LINE_NOT_FOUND);

      const booking = metalBookingRepository.getById(input.firmId, input.bookingId, tx);
      if (!booking) throw new Error(ERR.BOOKING_NOT_FOUND);

      if (booking.partyType !== 'CUSTOMER' || invoice.customerId !== booking.partyId) {
        throw new Error(ERR.BOOKING_PARTY_MISMATCH);
      }
      if (line.metal !== booking.metal) {
        throw new Error(ERR.BOOKING_METAL_MISMATCH);
      }

      const lineFineMg = line.fineWeightMg ?? 0;
      const openMg = metalBookingRepository.getOpenMg(input.firmId, booking.id, tx);
      if (input.fineMg > lineFineMg || input.fineMg > openMg) {
        throw new Error(ERR.BOOKING_QTY_EXCEEDED);
      }

      invoiceRepository.updateItemSnapshot(
        line.id,
        { bookingId: booking.id, bookedFineMg: input.fineMg },
        tx
      );

      auditRepository.log(tx, {
        eventType: 'DRAFT_UPDATED',
        firmId: input.firmId,
        entityId: invoice.id,
        deviceId,
        payload: {
          lineId: line.id,
          bookingId: booking.id,
          bookedFineMg: input.fineMg,
          changedFields: ['bookingId', 'bookedFineMg'],
        },
      });
    });
  },

  async getBooking(firmId: string, bookingId: string): Promise<MetalBookingWithDerived | null> {
    const booking = metalBookingRepository.getById(firmId, bookingId);
    if (!booking) return null;
    const taxContext = booking.taxGroupId
      ? await accountingTruthService.buildTaxContext(firmId, booking.taxGroupId)
      : { registered: false, taxGroupId: null, cgstBps: 0, sgstBps: 0 };
    return hydrateBooking(booking, taxContext);
  },

  async listBookings(
    firmId: string,
    filters?: { partyType?: 'CUSTOMER' | 'SUPPLIER'; partyId?: string; metal?: MetalType }
  ): Promise<MetalBookingWithDerived[]> {
    const bookings = metalBookingRepository.listByFirm(firmId, filters);
    const results: MetalBookingWithDerived[] = [];
    for (const b of bookings) {
      const taxContext = b.taxGroupId
        ? await accountingTruthService.buildTaxContext(firmId, b.taxGroupId)
        : { registered: false, taxGroupId: null, cgstBps: 0, sgstBps: 0 };
      results.push(hydrateBooking(b, taxContext));
    }
    return results;
  },

  getPosition(firmId: string): BookingPositionSummary {
    return metalBookingRepository.getPositionSummary(firmId);
  },
};
