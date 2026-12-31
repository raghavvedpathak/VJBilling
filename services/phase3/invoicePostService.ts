// services/phase3/invoicePostService.ts — Phase 3 Invoice Post Service (v5.80)
// STEP 9 (12-step atomic transaction + Step 10A booking fulfilment) & STEP 12 (old-metal excess).
// Implements: FIX-P3-SYNCTX-1, FIX-P3-SYNCTX-2, FIX-P3-SAFETX-1, FIX-P3-T29-1, FIX-P3-ITEMEVENT-1,
// FIX-P3-OLDLOTTX-1, FIX-P3-OLDLOTTX-ARGS-1, FIX-P3-PURITYNAME-1, FIX-P3-CUSTREQ-1,
// FIX-SNAPSHOT-1, FIX-BILLOFSUPPLY-1, FIX-CN-TIEOUT-1, FEAT-RATEBOOK-1.

import * as Crypto from 'expo-crypto';
import { safeTransaction } from '@/db/safeTransaction';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { fyService } from '@/services/phase1/fyService';
import { generateInvoiceNumber } from '@/services/phase3/invoiceNumberService';
import {
  accountingTruthService,
  calculateInvoice,
} from '@/services/phase3/accountingTruthService';
import {
  buildInvoiceCalculationInputTx,
  parseDraftOldMetalLines,
  previewInvoice,
} from '@/services/phase3/invoicePreviewService';
import { invoiceRepository, saleInvoiceRepo } from '@/repositories/phase3/invoiceRepository';
import { customerRepository } from '@/repositories/phase3/customerRepository';
import { ledgerRepository } from '@/repositories/phase3/ledgerRepository';
import { paymentRepository } from '@/repositories/phase3/paymentRepository';
import { metalBookingRepository } from '@/repositories/phase3/metalBookingRepository';
import { itemRepository } from '@/repositories/phase2/itemRepository';
import { itemEventRepository } from '@/repositories/phase2/itemEventRepository';
import { sellFromLooseLot } from '@/services/phase2/itemService';
import { oldMetalLotService } from '@/services/phase2/oldMetalLotService';
import { firmRepository } from '@/repositories/phase1/firmRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { getDeviceId } from '@/utils/deviceId';
import { now } from '@/utils/now';
import { ERR } from '@/constants/errorCodes';
import type {
  InvoiceSnapshotJson,
  MetalBooking,
  OldMetalLineJson,
  PostInvoiceInput,
  SaleInvoice,
  SaleInvoiceWithItems,
  TaxContext,
} from '@/types/phase3/phase3.types';

/**
 * Thin adapter for STEP 9 Step 9 (FIX-P3-OLDLOTTX-1 / FIX-P3-OLDLOTTX-ARGS-1 / FIX-P3-PURITYNAME-1):
 * Delegates entirely to Phase 2 seam P2-14 createOldMetalLotTx(tx, input, firmId) —
 * no direct old_metal_lots insert, no duplicated resolveFineWeightMg(), no duplicated metal guard.
 */
function createOldMetalInSale(
  tx: any,
  invoice: SaleInvoice,
  customerName: string,
  line: OldMetalLineJson,
  fyId: string,
  timestamp: string
): string {
  const lot = oldMetalLotService.createOldMetalLotTx(
    tx,
    {
      metal: line.metal,
      metalSource: 'CUSTOMER',
      receivedFrom: customerName,
      receivedDate: invoice.invoiceDate.slice(0, 10),
      grossWeightMg: line.grossWeightMg,
      purityPercent: line.purityPct, // FIX-P3-PURITYNAME-1 (v5.80)
      purchaseRatePaise: line.ratePaisePerGram,
      customerId: invoice.customerId,
      saleInvoiceId: invoice.id,
      notes: line.description || null,
    },
    invoice.firmId
  );

  // FIX v4.4: One customer CREDIT ledger entry per old-metal exchange line
  ledgerRepository.insert(tx, {
    firmId: invoice.firmId,
    fyId,
    partyId: invoice.customerId!,
    partyType: 'CUSTOMER',
    type: 'CREDIT',
    amountPaise: line.valuePaise,
    linkedEntityType: 'INVOICE',
    linkedEntityId: invoice.id,
    description: `Old metal exchange (${line.metal} ${line.grossWeightMg}mg)`,
    createdAt: timestamp,
  });

  return lot.id;
}

/**
 * SYNCHRONOUS Tx-core: Executes all 12 postInvoice() steps + Step 10A booking fulfilment
 * inside ONE safeTransaction(). No await, no async calls, no cache invalidation inside callback.
 */
export function postInvoiceTx(
  tx: any,
  input: PostInvoiceInput,
  fyId: string,
  taxContext: TaxContext,
  firm: any,
  preReadInvoiceDate: string,
  preReadTaxGroupId: string | null,
  deviceId: string
): SaleInvoiceWithItems {
  // Step 2: Re-read draft inside transaction and enforce race/customer guards
  const invoice = invoiceRepository.getById(input.invoiceId, undefined, tx);
  if (!invoice) throw new Error(ERR.INVOICE_NOT_FOUND);
  if (invoice.firmId !== input.firmId) throw new Error(ERR.FIRM_INVOICE_MISMATCH);
  if (invoice.status !== 'DRAFT') throw new Error(ERR.INVOICE_NOT_DRAFT);

  // FIX-P3-SYNCTX-1 + FIX-P3-SYNCTX-2: Reject if draft date or tax group changed after wrapper pre-read
  if (
    invoice.invoiceDate !== preReadInvoiceDate ||
    (invoice.taxGroupId ?? null) !== preReadTaxGroupId
  ) {
    throw new Error(ERR.DRAFT_CHANGED_DURING_POST);
  }

  // FIX-P3-CUSTREQ-1 (v5.73): Every posted sale requires a named customer
  if (!invoice.customerId) {
    throw new Error(ERR.CUSTOMER_REQUIRED);
  }
  const customer = customerRepository.findById(tx, input.firmId, invoice.customerId);
  if (!customer) throw new Error(ERR.CUSTOMER_NOT_FOUND);

  const items = invoiceRepository.getItemsByInvoiceId(invoice.id, tx);
  if (items.length === 0) {
    throw new Error('INVOICE_HAS_NO_ITEMS');
  }

  // Step 3: Validate SERIALIZED_ITEM lines via Phase 2 P2-8 getByIdWithDesign (skip LOOSE_LOT)
  const freshSerializedLots = new Map<string, any>();
  for (const item of items) {
    if (item.lineType === 'LOOSE_LOT') continue;

    const lot = itemRepository.getByIdWithDesign(tx, item.stockLotId, input.firmId);
    if (!lot) throw new Error(ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM);
    if (lot.status === 'PHANTOM_SOLD') {
      throw new Error(ERR.PHANTOM_ITEM_ALREADY_SOLD);
    }
    if (lot.status !== 'AVAILABLE' && lot.status !== 'PHANTOM_AVAILABLE') {
      throw new Error(ERR.ITEM_ALREADY_SOLD);
    }
    freshSerializedLots.set(item.id, lot);
  }

  // Re-read and validate any linked customer rate bookings inside transaction (Step 10A)
  const bookingsById = new Map<string, MetalBooking>();
  const requestedMgByBooking = new Map<string, number>();

  for (const item of items) {
    if (!item.bookingId || item.bookedFineMg <= 0) continue;

    let booking = bookingsById.get(item.bookingId);
    if (!booking) {
      const fetched = metalBookingRepository.getById(input.firmId, item.bookingId, tx);
      if (!fetched) throw new Error(ERR.BOOKING_NOT_FOUND);
      booking = fetched;
      bookingsById.set(booking.id, booking);
    }

    if (booking.partyType !== 'CUSTOMER' || booking.partyId !== invoice.customerId) {
      throw new Error(ERR.BOOKING_PARTY_MISMATCH);
    }

    const freshLot = freshSerializedLots.get(item.id);
    const lineMetal = freshLot ? freshLot.metal : item.metal;
    if (booking.metal !== lineMetal) {
      throw new Error(ERR.BOOKING_METAL_MISMATCH);
    }

    requestedMgByBooking.set(
      booking.id,
      (requestedMgByBooking.get(booking.id) ?? 0) + item.bookedFineMg
    );
  }

  for (const [bookingId, totalRequestedMg] of requestedMgByBooking.entries()) {
    const openMg = metalBookingRepository.getOpenMg(input.firmId, bookingId, tx);
    if (totalRequestedMg > openMg) {
      throw new Error(ERR.BOOKING_QTY_EXCEEDED);
    }
  }

  // Step 4: Build calculation input from persisted draft & freshly read lot weights
  const refreshedItems = items.map((item) => {
    const lot = freshSerializedLots.get(item.id);
    if (!lot) return item;
    return {
      ...item,
      sku: lot.sku,
      itemName: lot.itemName,
      metal: lot.metal,
      purityPct: lot.purityPercent,
      grossWeightMg: lot.grossWeightMg,
      stoneWeightMg: lot.stoneWeightMg ?? 0,
      netWeightMg: lot.netWeightMg,
      fineWeightMg: lot.fineWeightMg,
      hsnCode: lot.hsnCode,
      huid: lot.huid ?? null,
    };
  });

  const { calcInput, lineMetalMeta } = buildInvoiceCalculationInputTx(
    invoice,
    refreshedItems,
    bookingsById,
    taxContext
  );
  const calculated = calculateInvoice(calcInput, taxContext);

  // Pre-validate excess settlement requirement BEFORE consuming sequence number or writing rows
  if (calculated.netPayablePaise < 0) {
    if (!input.excessSettlement || !input.excessSettlement.choice) {
      throw new Error(ERR.EXCESS_SETTLEMENT_REQUIRED);
    }
    if (input.excessSettlement.choice === 'PAY_NOW') {
      const mode = input.excessSettlement.mode ?? 'CASH';
      if ((mode === 'BANK' || mode === 'UPI') && !input.excessSettlement.bankAccountId) {
        throw new Error(ERR.BANK_ACCOUNT_REQUIRED);
      }
      if (mode === 'CASH' && input.excessSettlement.bankAccountId) {
        throw new Error('BANK_ACCOUNT_MUST_BE_NULL_FOR_CASH');
      }
    }
  }

  // Step 5: Allocate sequential SALE invoice number using wrapper-resolved fyId
  const invoiceNumber = generateInvoiceNumber(tx, input.firmId, fyId, 'SALE');
  const postedAt = now();

  // Step 6: Build immutable customer/firm snapshotJson & persist header + line snapshots
  const firmAddress =
    [firm.addressLine1, firm.addressLine2, firm.city, firm.state, firm.pincode]
      .filter(Boolean)
      .join(', ') || null;
  const firmPhones =
    [firm.phone, firm.phone2].filter(Boolean).join(', ') || null;

  const snapshot: InvoiceSnapshotJson = {
    customer: {
      name: customer.name,
      mobile: customer.mobile,
      address: customer.address,
      gstin: customer.gstin,
    },
    firm: {
      name: firm.name,
      address: firmAddress,
      ownerName: firm.ownerName ?? null,
      phones: firmPhones,
      gstin: firm.gstin ?? null,
    },
  };

  invoiceRepository.markPosted(
    invoice.id,
    {
      invoiceNumber,
      fyId,
      postedAt,
      makingChargesPaise: calculated.makingChargesPaise,
      makingRatePerGramPaise: invoice.makingRatePerGramPaise,
      taxableValuePaise: calculated.taxableValuePaise,
      taxGroupId: calculated.taxGroupId,
      cgstPaise: calculated.cgstPaise,
      sgstPaise: calculated.sgstPaise,
      stoneAmtPaise: calculated.stoneAmtPaise,
      oldMetalDeductionPaise: calculated.oldMetalDeductionPaise,
      discountPaise: calculated.discountPaise,
      roundOffPaise: calculated.roundOffPaise,
      netPayablePaise: calculated.netPayablePaise,
      snapshotJson: JSON.stringify(snapshot),
      invoiceType: calculated.invoiceType,
    },
    tx
  );

  for (let i = 0; i < refreshedItems.length; i++) {
    const itm = refreshedItems[i];
    const lineCalc = calculated.lines[i];
    const meta = lineMetalMeta[i];

    invoiceRepository.updateItemSnapshot(
      itm.id,
      {
        sku: itm.sku,
        itemName: itm.itemName,
        metal: itm.metal,
        purityPct: itm.purityPct,
        grossWeightMg: itm.grossWeightMg,
        stoneWeightMg: itm.stoneWeightMg,
        netWeightMg: itm.netWeightMg,
        fineWeightMg: itm.fineWeightMg,
        hsnCode: itm.hsnCode,
        huid: itm.huid,
        taxGroupId: calculated.taxGroupId,
        metalRatePaisePerGram: meta.dayRateUsed,
        metalValuePaise: lineCalc.metalValuePaise,
        bookedMetalValuePaise: meta.bookedMetalValuePaise,
        makingChargesPaise: lineCalc.makingChargesPaise,
        lineDiscountPaise: lineCalc.lineDiscountPaise,
        lineGstPaise: lineCalc.lineGstPaise,
        lineTotalPaise: lineCalc.lineTotalPaise,
      },
      tx
    );
  }

  // Step 7 & Step 8: Inventory transitions + ITEM_SOLD event logging
  for (const itm of refreshedItems) {
    if (itm.lineType === 'LOOSE_LOT') {
      sellFromLooseLot(
        tx,
        itm.stockLotId,
        input.firmId,
        itm.qtySold!,
        itm.weightSoldMg!,
        invoice.id,
        deviceId
      );
      continue;
    }

    const lot = freshSerializedLots.get(itm.id);
    const nextStatus = lot.status === 'PHANTOM_AVAILABLE' ? 'PHANTOM_SOLD' : 'SOLD';

    // Phase 2 argument order: (tx, firmId, id, status) + P2-11 setSaleInvoiceId
    itemRepository.updateStatus(tx, input.firmId, itm.stockLotId, nextStatus);
    itemRepository.setSaleInvoiceId(tx, input.firmId, itm.stockLotId, invoice.id);

    // Step 8 (FIX-P3-ITEMEVENT-1 v5.80): Complete ITEM_SOLD item_events row
    itemEventRepository.insert(tx, {
      id: Crypto.randomUUID(),
      itemId: itm.stockLotId,
      firmId: input.firmId,
      eventType: 'ITEM_SOLD',
      severity: 'INFO',
      performedBy: deviceId,
      reason: `Sold on invoice ${invoiceNumber}`,
      timestamp: postedAt,
    });
  }

  // Step 9: Create Phase 2 old_metal_lots via createOldMetalLotTx for each persisted old-metal line
  const oldMetalLines = parseDraftOldMetalLines(invoice.oldMetalLinesJson);
  if (oldMetalLines.length > 0) {
    const updatedOldMetalLines: OldMetalLineJson[] = oldMetalLines.map((line) => {
      const lotId = createOldMetalInSale(
        tx,
        invoice,
        customer.name,
        line,
        fyId,
        postedAt
      );
      return { ...line, oldMetalLotId: lotId };
    });

    // Write oldMetalLotId back into sale_invoices.old_metal_lines_json inside the same tx
    saleInvoiceRepo.update(tx, invoice.id, {
      oldMetalLinesJson: JSON.stringify(updatedOldMetalLines),
    });
  }

  // Step 10: Customer ledger DEBIT = invoiceTotalPaise + roundOffPaise (= netPayable + oldMetal)
  ledgerRepository.insert(tx, {
    firmId: input.firmId,
    fyId,
    partyId: invoice.customerId,
    partyType: 'CUSTOMER',
    type: 'DEBIT',
    amountPaise: calculated.ledgerReceivablePaise,
    linkedEntityType: 'INVOICE',
    linkedEntityId: invoice.id,
    description: `Sale Invoice ${invoiceNumber}`,
    createdAt: postedAt,
  });

  // Step 10 (excess old-metal settlement — STEP 12, OLD_METAL_EXCESS only)
  let excessPaymentRecord: any = null;
  if (calculated.netPayablePaise < 0 && input.excessSettlement) {
    const excessAmountPaise = Math.abs(calculated.netPayablePaise);
    const isPayNow = input.excessSettlement.choice === 'PAY_NOW';
    const mode = isPayNow ? (input.excessSettlement.mode ?? 'CASH') : 'CASH';
    const bankAccountId =
      isPayNow && (mode === 'BANK' || mode === 'UPI')
        ? (input.excessSettlement.bankAccountId ?? null)
        : null;

    excessPaymentRecord = paymentRepository.insert(tx, {
      id: Crypto.randomUUID(),
      firmId: input.firmId,
      fyId,
      partyId: invoice.customerId,
      partyType: 'CUSTOMER',
      type: 'MONEY_OUT',
      amountPaise: excessAmountPaise,
      mode,
      bankAccountId,
      status: isPayNow ? 'PAID' : 'PENDING',
      reason: 'OLD_METAL_EXCESS',
      linkedInvoiceId: invoice.id,
      receiptNumber: null,
      paymentDate: invoice.invoiceDate,
      notes:
        input.excessSettlement.notes ??
        `Old metal excess refund for Invoice ${invoiceNumber}`,
      createdAt: postedAt,
    });

    if (isPayNow) {
      ledgerRepository.insert(tx, {
        firmId: input.firmId,
        fyId,
        partyId: invoice.customerId,
        partyType: 'CUSTOMER',
        type: 'DEBIT',
        amountPaise: excessAmountPaise,
        linkedEntityType: 'PAYMENT',
        linkedEntityId: excessPaymentRecord.id,
        description: `Old metal excess payout for Invoice ${invoiceNumber}`,
        createdAt: postedAt,
      });
    }

    auditRepository.log(tx, {
      eventType: 'PAYMENT_RECORDED',
      firmId: input.firmId,
      entityId: excessPaymentRecord.id,
      deviceId,
      payload: {
        paymentId: excessPaymentRecord.id,
        partyId: invoice.customerId,
        partyType: 'CUSTOMER',
        type: 'MONEY_OUT',
        amountPaise: excessAmountPaise,
        mode,
        status: excessPaymentRecord.status,
        reason: 'OLD_METAL_EXCESS',
        linkedInvoiceId: invoice.id,
      },
    });
  }

  // Step 10A (FEAT-RATEBOOK-1 v5.70): Insert one FULFILLED booking event per booked line
  for (const itm of refreshedItems) {
    if (!itm.bookingId || itm.bookedFineMg <= 0) continue;

    const event = metalBookingRepository.insertEvent(tx, {
      firmId: input.firmId,
      bookingId: itm.bookingId,
      type: 'FULFILLED',
      fineWeightMg: itm.bookedFineMg,
      saleInvoiceId: invoice.id,
      saleInvoiceItemId: itm.id,
      eventDate: invoice.invoiceDate,
      createdAt: postedAt,
    });

    auditRepository.log(tx, {
      eventType: 'METAL_BOOKING_FULFILLED',
      firmId: input.firmId,
      entityId: itm.bookingId,
      deviceId,
      payload: {
        eventId: event.id,
        bookingId: itm.bookingId,
        fineWeightMg: itm.bookedFineMg,
        saleInvoiceId: invoice.id,
        saleInvoiceItemId: itm.id,
      },
    });
  }

  // Step 11: Canonical INVOICE_POSTED audit log
  auditRepository.log(tx, {
    eventType: 'INVOICE_POSTED',
    firmId: input.firmId,
    entityId: invoice.id,
    deviceId,
    payload: {
      invoiceId: invoice.id,
      invoiceNumber,
      customerId: invoice.customerId,
      invoiceType: calculated.invoiceType,
      netPayablePaise: calculated.netPayablePaise,
      itemCount: refreshedItems.length,
      postedAt,
      ...(excessPaymentRecord
        ? {
            excessPaymentId: excessPaymentRecord.id,
            excessStatus: excessPaymentRecord.status,
            excessAmountPaise: excessPaymentRecord.amountPaise,
          }
        : {}),
    },
  });

  // Step 12: Return posted invoice with items
  return invoiceRepository.getWithItems(invoice.id, input.firmId, tx)!;
}

export const invoicePostService = {
  postInvoiceTx,
  previewInvoice,

  /**
   * Public wrapper (FIX-P3-SYNCTX-1 / FIX-P3-SYNCTX-2):
   * Dual guard -> non-tx pre-read -> resolveTransactionFyId + buildTaxContext ->
   * ONE synchronous safeTransaction(postInvoiceTx) -> post-commit MMKV cache invalidation.
   */
  async postInvoice(input: PostInvoiceInput): Promise<SaleInvoiceWithItems> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!input.firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!input.invoiceId) throw new Error(ERR.INVOICE_NOT_FOUND);

    const preDraft = invoiceRepository.getById(input.invoiceId);
    if (!preDraft) throw new Error(ERR.INVOICE_NOT_FOUND);
    if (preDraft.firmId !== input.firmId) throw new Error(ERR.FIRM_INVOICE_MISMATCH);
    if (preDraft.status !== 'DRAFT') throw new Error(ERR.INVOICE_NOT_DRAFT);

    const firm = firmRepository.findById(input.firmId);
    if (!firm) throw new Error(ERR.FIRM_NOT_FOUND);

    const fyId = await fyService.resolveTransactionFyId(input.firmId, preDraft.invoiceDate);
    const taxContext = await accountingTruthService.buildTaxContext(
      input.firmId,
      preDraft.taxGroupId
    );
    const deviceId = getDeviceId();

    const posted = safeTransaction((tx) =>
      postInvoiceTx(
        tx,
        input,
        fyId,
        taxContext,
        firm,
        preDraft.invoiceDate,
        preDraft.taxGroupId ?? null,
        deviceId
      )
    );

    // Post-commit MMKV cache invalidation (NEVER inside safeTransaction callback)
    if (posted.customerId) {
      accountingTruthService.invalidateCache(input.firmId, 'CUSTOMER', posted.customerId);
    }

    return posted;
  },
};

export const postInvoice = invoicePostService.postInvoice.bind(invoicePostService);
