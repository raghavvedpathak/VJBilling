// services/phase3/purchaseInvoiceService.ts — Phase 3 Purchase Invoice Engine (v5.80)
// STEP 15 / 36.5 / 36.6 / 36.7:
// - Whole-value single taxGroupId GST via computeGstOnTaxable() (FIX-PURCHASE-GST-1)
// - Auto-stock via Phase 2 seam P2-9 itemService.createItemTx() with purityPercent
//   (FIX-P3-CREATEITEMTX-1 / FIX-P3-LOOSEGUARD-1 / FIX-P3-PURCHFINE-1 / FIX-P3-PURITYNAME-1)
// - Booked supplier purchase lines & direct toFineStock receipts (STEP 36.7 FEAT-RATEBOOK-1)
// - Wrapper (dual guard + async FY & TaxContext) -> synchronous safeTransaction() -> post-commit cache invalidation.

import { safeTransaction } from '@/db/safeTransaction';
import { ERR } from '@/constants/errorCodes';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { fyService } from '@/services/phase1/fyService';
import { itemService } from '@/services/phase2/itemService';
import { fineStockService } from '@/services/phase2/fineStockService';
import { generateInvoiceNumber } from '@/services/phase3/invoiceNumberService';
import {
  accountingTruthService,
  bookedValueExPaise,
  computeGstOnTaxable,
} from '@/services/phase3/accountingTruthService';
import { getGroupsWithTTL } from '@/store/phase3/taxGroupStore';
import { resolveFineWeightMg } from '@/utils/purity.constants';
import { getDeviceId } from '@/utils/deviceId';
import { now } from '@/utils/now';
import {
  purchaseInvoiceRepository,
  supplierRepository,
  ledgerRepository,
  metalBookingRepository,
  auditRepository,
  designRepository,
  categoryRepository,
  firmRepository,
} from '@/repositories';
import type {
  MetalType,
  PurchaseInvoice,
  PurchaseInvoiceItem,
  PostPurchaseInvoiceInput,
  PostPurchaseInvoiceResult,
} from '@/types/phase3/phase3.types';

/**
 * Matches Phase 2 PURITY_ROUND_TO_100 fine purities (STEP 36.7b).
 */
function isFineStockPurity(metal: MetalType, purityPct: number): boolean {
  if (metal === 'GOLD') {
    return (
      Math.abs(purityPct - 99.5) < 0.001 ||
      Math.abs(purityPct - 99.9) < 0.001 ||
      Math.abs(purityPct - 99.99) < 0.001
    );
  }
  return Math.abs(purityPct - 99.9) < 0.001;
}

/**
 * STEP 15 — postPurchaseInvoice() Atomic Transaction (Steps 30–39 + 36.5, 36.6, 36.7).
 * POSTED-only in Phase 3; header totals derived strictly from line items.
 */
export async function postPurchaseInvoice(
  input: PostPurchaseInvoiceInput
): Promise<PostPurchaseInvoiceResult> {
  // Step 30: Dual guard
  await leaseService.assertNoActiveLease();
  safeModeService.assertNotInSafeMode();

  if (!input.firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('Purchase invoice must contain at least one line item.');
  }

  // Step 32: Validate every line's taxableAmountPaise > 0
  for (const line of input.items) {
    if (!Number.isInteger(line.taxableAmountPaise) || line.taxableAmountPaise <= 0) {
      throw new Error('Purchase invoice line taxable amount must be greater than zero.');
    }
  }

  // Step 33 (wrapper): Build TaxContext from firm.gstin + single taxGroupId (default "GST 3%")
  const firm = firmRepository.findById(input.firmId);
  const isRegistered = Boolean(firm?.gstin && firm.gstin.trim().length > 0);
  let resolvedTaxGroupId = input.taxGroupId ?? null;
  if (isRegistered && !resolvedTaxGroupId) {
    const groups = await getGroupsWithTTL(input.firmId);
    const gst3 = groups.find((g) => g.groupName === 'GST 3%') ?? groups[0] ?? null;
    resolvedTaxGroupId = gst3?.id ?? null;
  }
  const taxContext = await accountingTruthService.buildTaxContext(
    input.firmId,
    resolvedTaxGroupId
  );
  const totalGstBps = taxContext.registered ? taxContext.cgstBps + taxContext.sgstBps : 0;

  // Step 35 (wrapper): Resolve fyId from supplierInvoiceDate BEFORE opening safeTransaction
  const fyId = await fyService.resolveTransactionFyId(input.firmId, input.supplierInvoiceDate);
  const deviceId = getDeviceId();

  const result = safeTransaction((tx) => {
    // Step 31: Validate supplier exists and belongs to firmId
    const supplier = supplierRepository.findById(tx, input.firmId, input.supplierId);
    if (!supplier || supplier.isArchived === 1) {
      throw new Error(ERR.SUPPLIER_NOT_FOUND);
    }

    // Step 33 & 34: Compute per-line GST & derive header totals strictly from lines
    const lineCalcs = input.items.map((line) => {
      const { cgstPaise, sgstPaise } = computeGstOnTaxable(line.taxableAmountPaise, taxContext);
      return {
        taxableAmountPaise: line.taxableAmountPaise,
        cgstPaise,
        sgstPaise,
        lineTotalPaise: line.taxableAmountPaise + cgstPaise + sgstPaise,
      };
    });

    const headerTaxablePaise = lineCalcs.reduce((s, l) => s + l.taxableAmountPaise, 0);
    const headerCgstPaise = lineCalcs.reduce((s, l) => s + l.cgstPaise, 0);
    const headerSgstPaise = lineCalcs.reduce((s, l) => s + l.sgstPaise, 0);
    const headerTotalPaise = headerTaxablePaise + headerCgstPaise + headerSgstPaise;

    // Step 35 (tx): Allocate PUR invoice number
    const invoiceNumber = generateInvoiceNumber(tx, input.firmId, fyId, 'PURCHASE');
    const timestamp = now();

    // Step 36: Insert POSTED purchase_invoices header
    const purchaseInvoice = purchaseInvoiceRepository.insert(tx, {
      firmId: input.firmId,
      fyId,
      supplierId: input.supplierId,
      supplierInvoiceNumber: input.supplierInvoiceNumber ?? null,
      supplierInvoiceDate: input.supplierInvoiceDate,
      invoiceNumber,
      status: 'POSTED',
      taxableAmountPaise: headerTaxablePaise,
      cgstPaise: headerCgstPaise,
      sgstPaise: headerSgstPaise,
      totalAmountPaise: headerTotalPaise,
      taxGroupId: taxContext.taxGroupId,
      notes: input.notes ?? null,
      createdAt: timestamp,
      postedAt: timestamp,
    });

    const insertedLineItems: PurchaseInvoiceItem[] = [];
    const createdStockItemIds: string[] = [];
    const bookingUsedMg = new Map<string, number>();

    for (let i = 0; i < input.items.length; i++) {
      const line = input.items[i];
      const calc = lineCalcs[i];

      const hasDesign = Boolean(line.designId && line.designId.trim().length > 0);
      const hasCategory = Boolean(line.categoryId && line.categoryId.trim().length > 0);
      const isToFineStock = Boolean(line.toFineStock);

      // STEP 36.7(b) pre-guard: fine-stock line cannot carry designId or categoryId
      if (isToFineStock) {
        const grossMg = Math.round(line.grossWeightMg ?? 0);
        const purityPct = Number(line.purityPct ?? 0);
        if (
          hasDesign ||
          hasCategory ||
          (line.metalType !== 'GOLD' && line.metalType !== 'SILVER') ||
          grossMg <= 0 ||
          !isFineStockPurity(line.metalType, purityPct)
        ) {
          throw new Error(ERR.BOOKING_FINE_PURITY_INVALID);
        }
      }

      if ((hasDesign && !hasCategory) || (!hasDesign && hasCategory)) {
        throw new Error(ERR.PURCHASE_STOCK_LINE_INCOMPLETE);
      }

      const grossWeightMg = Math.round(line.grossWeightMg ?? 0);
      const purityPct = Number(line.purityPct ?? 0);
      const ratePerGramPaise = Math.round(line.ratePerGramPaise ?? 0);

      let lineFineWeightMg = 0;
      let lineMetalForBooking: string | null = line.metalType ?? null;
      let validatedDesign: any = null;

      if (hasDesign && hasCategory) {
        // STEP 36.6 (a), (a2), (b), (c), (d) fail-fast pre-checks
        validatedDesign = designRepository.getById(tx, line.designId!, input.firmId);
        if (!validatedDesign || validatedDesign.firmId !== input.firmId) {
          throw new Error(ERR.DESIGN_NOT_FOUND_OR_WRONG_FIRM);
        }
        if (validatedDesign.stockType === 'LOOSE') {
          throw new Error(ERR.ITEM_DESIGN_IS_LOOSE_STOCK);
        }

        const category = categoryRepository.getById(tx, line.categoryId!, input.firmId);
        if (!category || category.firmId !== input.firmId) {
          throw new Error(ERR.CATEGORY_NOT_FOUND_OR_WRONG_FIRM);
        }

        if (grossWeightMg <= 0) throw new Error(ERR.ITEM_GROSS_WEIGHT_INVALID);
        if (purityPct <= 0 || purityPct > 100) throw new Error(ERR.ITEM_PURITY_PERCENT_INVALID);

        const stoneWeightMg = Math.round(line.stoneWeightMg ?? 0);
        const beadsWeightMg = Math.round(line.beadsWeightMg ?? 0);
        const netWeightMg = grossWeightMg - stoneWeightMg - beadsWeightMg;
        if (netWeightMg <= 0) throw new Error(ERR.ITEM_NET_WEIGHT_INVALID);

        // FIX-P3-PURCHFINE-1 (v5.58): Stock line uses net-weight fineWeightMg matching created item
        lineFineWeightMg = resolveFineWeightMg(
          netWeightMg,
          purityPct,
          validatedDesign.metal
        ).fineWeightMg;
        lineMetalForBooking = validatedDesign.metal;
      } else if (isToFineStock) {
        // STEP 36.7(b): Fine metal goes in at 100% fine weight = grossWeightMg
        lineFineWeightMg = grossWeightMg;
      } else {
        // Cost-only line: gross * purity / 100
        lineFineWeightMg =
          grossWeightMg > 0 && purityPct > 0
            ? Math.round((grossWeightMg * purityPct) / 100)
            : 0;
      }

      // STEP 36.7(a): Validate booked purchase line BEFORE inserting item/movement
      if (line.bookingId) {
        const booking = metalBookingRepository.getById(input.firmId, line.bookingId, tx);
        if (!booking) throw new Error(ERR.BOOKING_NOT_FOUND);
        if (booking.partyType !== 'SUPPLIER' || booking.partyId !== input.supplierId) {
          throw new Error(ERR.BOOKING_PARTY_MISMATCH);
        }
        if (lineMetalForBooking !== booking.metal) {
          throw new Error(ERR.BOOKING_METAL_MISMATCH);
        }

        const prevUsed = bookingUsedMg.get(booking.id) ?? 0;
        const openMg = metalBookingRepository.getOpenMg(input.firmId, booking.id, tx);
        if (lineFineWeightMg <= 0 || prevUsed + lineFineWeightMg > openMg) {
          throw new Error(ERR.BOOKING_QTY_EXCEEDED);
        }
        bookingUsedMg.set(booking.id, prevUsed + lineFineWeightMg);

        const expectedTaxable = bookedValueExPaise(
          lineFineWeightMg,
          booking.ratePaisePerGram,
          booking.rateBasis,
          taxContext.registered,
          totalGstBps
        );
        if (line.taxableAmountPaise !== expectedTaxable) {
          throw new Error(ERR.BOOKING_RATE_INVALID);
        }
      }

      // STEP 36.5: Insert purchase_invoice_items row
      const insertedItem = purchaseInvoiceRepository.insertItem(tx, {
        invoiceId: purchaseInvoice.id,
        itemDescription: line.itemDescription,
        metalType: (line.metalType ?? (validatedDesign?.metal ?? null)) as any,
        grossWeightMg,
        purityPct,
        fineWeightMg: lineFineWeightMg,
        ratePerGramPaise,
        taxableAmountPaise: calc.taxableAmountPaise,
        cgstPaise: calc.cgstPaise,
        sgstPaise: calc.sgstPaise,
        lineTotalPaise: calc.lineTotalPaise,
        hsnCode: line.hsnCode ?? null,
        createdItemId: null,
        bookingId: line.bookingId ?? null,
        toFineStock: isToFineStock ? 1 : 0,
        fineStockMovementId: null,
      });

      // STEP 36.6 (e)-(k): Auto-create Phase 2 item via seam P2-9 createItemTx (FIX-P3-CREATEITEMTX-1 / FIX-P3-PURITYNAME-1)
      if (hasDesign && hasCategory) {
        const createdItem = itemService.createItemTx(
          tx,
          {
            designId: line.designId!,
            categoryId: line.categoryId!,
            grossWeightMg,
            purityPercent: purityPct, // FIX-P3-PURITYNAME-1 (v5.80)
            stoneWeightMg: Math.round(line.stoneWeightMg ?? 0),
            beadsWeightMg: Math.round(line.beadsWeightMg ?? 0),
            wastagePercent: line.wastagePercent ?? 0,
            purityKarat:
              line.purityKarat ??
              (purityPct > 0 ? Math.round((purityPct / 100) * 24 * 10) / 10 : 22),
            primaryStoneId: line.primaryStoneId ?? null,
            huid: line.huid ?? null,
            location: line.location ?? null,
            hsnCode: line.hsnCode?.trim() || validatedDesign.defaultHsn || '7113',
            metalSource: 'SUPPLIER_PURCHASE',
            purchaseRatePaise: ratePerGramPaise > 0 ? ratePerGramPaise : null,
            purchaseInvoiceId: purchaseInvoice.id,
          },
          input.firmId,
          input.supplierInvoiceDate.slice(0, 10)
        );

        purchaseInvoiceRepository.updateItemCreatedItemId(tx, insertedItem.id, createdItem.id);
        insertedItem.createdItemId = createdItem.id;
        createdStockItemIds.push(createdItem.id);
      }

      // STEP 36.7(b): Record fine stock IN (PURCHASE_RECEIPT) and back-link movement id
      if (isToFineStock && (line.metalType === 'GOLD' || line.metalType === 'SILVER')) {
        const movementId = fineStockService.recordInTx(tx, {
          firmId: input.firmId,
          metal: line.metalType,
          fineWeightMg: lineFineWeightMg,
          movementType: 'PURCHASE_RECEIPT',
          movementDate: input.supplierInvoiceDate,
          refType: 'PURCHASE_INVOICE',
          refId: purchaseInvoice.id,
        });

        purchaseInvoiceRepository.updateItemFineStockMovementId(tx, insertedItem.id, movementId);
        insertedItem.fineStockMovementId = movementId;
      }

      // STEP 36.7(a): Record FULFILLED booking event & audit
      if (line.bookingId) {
        const event = metalBookingRepository.insertEvent(tx, {
          firmId: input.firmId,
          bookingId: line.bookingId,
          type: 'FULFILLED',
          fineWeightMg: lineFineWeightMg,
          purchaseInvoiceId: purchaseInvoice.id,
          eventDate: input.supplierInvoiceDate,
          createdAt: timestamp,
        });

        auditRepository.log(tx, {
          eventType: 'METAL_BOOKING_FULFILLED',
          firmId: input.firmId,
          entityId: line.bookingId,
          deviceId,
          payload: {
            eventId: event.id,
            bookingId: line.bookingId,
            fineWeightMg: lineFineWeightMg,
            purchaseInvoiceId: purchaseInvoice.id,
          },
        });
      }

      insertedLineItems.push(insertedItem);
    }

    // Step 37: Supplier CREDIT ledger entry (increases supplier payable)
    ledgerRepository.insert(tx, {
      firmId: input.firmId,
      fyId,
      partyId: input.supplierId,
      partyType: 'SUPPLIER',
      type: 'CREDIT',
      amountPaise: headerTotalPaise,
      linkedEntityType: 'INVOICE',
      linkedEntityId: purchaseInvoice.id,
      description: `Purchase Invoice ${invoiceNumber}`,
      createdAt: timestamp,
    });

    // Step 38: Canonical audit event
    auditRepository.log(tx, {
      eventType: 'PURCHASE_INVOICE_POSTED',
      firmId: input.firmId,
      entityId: purchaseInvoice.id,
      deviceId,
      payload: {
        invoiceNumber,
        supplierId: input.supplierId,
        totalAmountPaise: headerTotalPaise,
        itemCount: input.items.length,
        autoCreatedItemCount: createdStockItemIds.length,
      },
    });

    return {
      invoice: purchaseInvoice,
      items: insertedLineItems,
      createdStockItemIds,
    };
  });

  // Post-commit MMKV cache invalidation (NEVER inside safeTransaction callback)
  accountingTruthService.invalidateCache(input.firmId, 'SUPPLIER', input.supplierId);

  // Step 39: Return posted purchase invoice, line items, and created stock item IDs
  return result;
}

export function getPurchaseInvoiceById(
  id: string,
  firmId?: string
): { invoice: PurchaseInvoice; items: PurchaseInvoiceItem[] } | null {
  const invoice = purchaseInvoiceRepository.getById(id, firmId);
  if (!invoice) return null;
  const items = purchaseInvoiceRepository.getItemsByInvoiceId(id);
  return { invoice, items };
}

export function listPurchaseInvoices(
  firmId: string,
  supplierId?: string
): PurchaseInvoice[] {
  if (supplierId) {
    return purchaseInvoiceRepository.listBySupplier(firmId, supplierId);
  }
  return purchaseInvoiceRepository.listByFirm(firmId);
}

export function getPurchaseInvoiceItems(invoiceId: string): PurchaseInvoiceItem[] {
  return purchaseInvoiceRepository.getItemsByInvoiceId(invoiceId);
}

export const purchaseInvoiceService = {
  postPurchaseInvoice,
  getPurchaseInvoiceById,
  listPurchaseInvoices,
  getPurchaseInvoiceItems,
};
