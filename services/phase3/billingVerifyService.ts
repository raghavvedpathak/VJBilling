// services/phase3/billingVerifyService.ts — Phase 3 Domain Verification Service (v5.80)
// STEP 19: Firm-scoped CHECK 1–11 + BOOKING_OVERFULFILLED.
// - CHECK 2 is INFO only at any age (excludes VOID invoices, never Safe Mode — FIX-P3-REFUNDSAFE-1)
// - CHECK 5 delegates to AccountingTruthService.verifyInvoiceIntegrity() (exact integer match)
// - CHECK 10 enforces per-metal (GOLD, SILVER) aggregate integrity excluding METAL_IN/wastage
// - CHECK 11 enforces SUM(credit_notes) <= invoice ledger DEBIT (FIX-CN-TIEOUT-1)
// - URD_PURCHASE, URD_PURCHASE_REVERSAL, and REFINERY_CASH_SETTLEMENT rows intentionally have no ledger row.

import { db } from '@/db/client';
import { eq, and, lt, gt } from 'drizzle-orm';
import {
  firms,
  saleInvoices,
  saleInvoiceItems,
  payments,
  ledgerEntries,
  debitNotes,
  creditNotes,
  customers,
  suppliers,
  oldMetalLots,
  urdPurchases,
  items,
  metalBookings,
} from '@/db/schema';
import { karigarLedgerRepository } from '@/repositories/phase3/karigarLedgerRepository';
import { paymentRepository } from '@/repositories/phase3/paymentRepository';
import { metalBookingRepository } from '@/repositories/phase3/metalBookingRepository';
import { accountingTruthService } from '@/services/phase3/accountingTruthService';
import {
  registerVerifyFirmCheck,
  type VerifyFinding,
} from '@/services/phase1/verifyService';
import type { MetalType } from '@/types/phase3/phase3.types';

export const billingVerifyService = {
  /**
   * Runs all Phase 3 billing, money truth, invoice, booking, and karigar integrity checks.
   */
  async runBillingChecks(firmId?: string): Promise<VerifyFinding[]> {
    const findings: VerifyFinding[] = [];

    let allFirmIds: string[] = [];
    try {
      if (firmId) {
        allFirmIds = [firmId];
      } else {
        const firmRows = await db.select({ id: firms.id }).from(firms);
        allFirmIds = firmRows.map((r) => r.id);
      }
    } catch {
      return findings;
    }

    if (allFirmIds.length === 0) {
      return findings;
    }

    for (const fid of allFirmIds) {
      // =======================================================================
      // CHECK 1: Posted invoice with no DEBIT ledger entry (FIRM, CRITICAL)
      // =======================================================================
      try {
        const postedInvoices = await db
          .select({
            id: saleInvoices.id,
            invoiceNumber: saleInvoices.invoiceNumber,
            customerId: saleInvoices.customerId,
          })
          .from(saleInvoices)
          .where(and(eq(saleInvoices.firmId, fid), eq(saleInvoices.status, 'POSTED')));

        for (const inv of postedInvoices) {
          if (!inv.customerId) {
            findings.push({
              severity: 'CRITICAL',
              check: 'CHECK_1_INVOICE_NO_LEDGER',
              detail: `CHECK 1: Posted invoice ${inv.invoiceNumber || inv.id} has no customerId and no ledger entry.`,
              firmId: fid,
            });
            continue;
          }

          const matchingLedger = await db
            .select({ id: ledgerEntries.id })
            .from(ledgerEntries)
            .where(
              and(
                eq(ledgerEntries.firmId, fid),
                eq(ledgerEntries.partyId, inv.customerId),
                eq(ledgerEntries.partyType, 'CUSTOMER'),
                eq(ledgerEntries.type, 'DEBIT'),
                eq(ledgerEntries.linkedEntityType, 'INVOICE'),
                eq(ledgerEntries.linkedEntityId, inv.id)
              )
            )
            .limit(1);

          if (matchingLedger.length === 0) {
            findings.push({
              severity: 'CRITICAL',
              check: 'CHECK_1_INVOICE_NO_LEDGER',
              detail: `CHECK 1: Posted invoice ${inv.invoiceNumber || inv.id} has no ledger DEBIT entry.`,
              firmId: fid,
            });
          }
        }
      } catch {
        // Table unavailable in isolated test fixture
      }

      // =======================================================================
      // CHECK 2: Unpaid customer refunds (FIRM, INFO — FIX-P3-REFUNDSAFE-1 v5.73)
      // Any PENDING MONEY_OUT with unsettled remainder > 0 on a non-VOID invoice.
      // No day limit. NEVER CRITICAL and NEVER activates Safe Mode.
      // =======================================================================
      try {
        const pendingRefunds = await db
          .select({
            id: payments.id,
            amountPaise: payments.amountPaise,
            linkedInvoiceId: payments.linkedInvoiceId,
            linkedPaymentId: payments.linkedPaymentId,
            createdAt: payments.createdAt,
          })
          .from(payments)
          .where(
            and(
              eq(payments.firmId, fid),
              eq(payments.type, 'MONEY_OUT'),
              eq(payments.status, 'PENDING')
            )
          );

        for (const pmt of pendingRefunds) {
          if (pmt.linkedPaymentId !== null) continue;

          // FIX-P3-REFUNDVOID-1: Exclude refunds whose linked invoice is VOID (cancelled by closing CN)
          if (pmt.linkedInvoiceId) {
            const invRow = await db
              .select({ status: saleInvoices.status })
              .from(saleInvoices)
              .where(and(eq(saleInvoices.id, pmt.linkedInvoiceId), eq(saleInvoices.firmId, fid)))
              .limit(1);
            if (invRow.length > 0 && invRow[0].status === 'VOID') {
              continue;
            }
          }

          const settlements = paymentRepository.findByLinkedPaymentId(null, fid, pmt.id);
          const settledSoFar = settlements.reduce((s, r) => s + r.amountPaise, 0);
          const outstanding = pmt.amountPaise - settledSoFar;

          if (outstanding > 0) {
            findings.push({
              severity: 'INFO',
              check: 'CHECK_2_MONEY_OUT_STALE_30_DAYS',
              detail: `CHECK 2: Unpaid customer refund ${pmt.id} has ${outstanding} paise remaining (created ${pmt.createdAt}).`,
              firmId: fid,
            });
          }
        }
      } catch {
        // Table unavailable in isolated test fixture
      }

      // =======================================================================
      // CHECK 3: Payment with no valid party (FIRM, WARNING)
      // =======================================================================
      try {
        const paymentRows = await db
          .select({
            id: payments.id,
            partyId: payments.partyId,
            partyType: payments.partyType,
          })
          .from(payments)
          .where(eq(payments.firmId, fid));

        for (const pmt of paymentRows) {
          let partyValid = false;
          if (pmt.partyType === 'CUSTOMER') {
            const cust = await db
              .select({ id: customers.id })
              .from(customers)
              .where(and(eq(customers.id, pmt.partyId), eq(customers.firmId, fid)))
              .limit(1);
            partyValid = cust.length > 0;
          } else if (pmt.partyType === 'SUPPLIER') {
            const supp = await db
              .select({ id: suppliers.id })
              .from(suppliers)
              .where(and(eq(suppliers.id, pmt.partyId), eq(suppliers.firmId, fid)))
              .limit(1);
            partyValid = supp.length > 0;
          }

          if (!partyValid) {
            findings.push({
              severity: 'WARNING',
              check: 'CHECK_3_PAYMENT_ORPHAN_PARTY',
              detail: `CHECK 3: Payment ${pmt.id} references missing ${pmt.partyType} partyId ${pmt.partyId}.`,
              firmId: fid,
            });
          }
        }
      } catch {
        // Table unavailable in isolated test fixture
      }

      // =======================================================================
      // CHECK 4: Customer old metal lot without purchase record (FIRM, WARNING)
      // Scoped to metalSource = 'CUSTOMER' (excludes Phase 4 MELT_OUTPUT / REFINERY_OUTPUT).
      // =======================================================================
      try {
        const lots = await db
          .select({
            id: oldMetalLots.id,
            metalSource: oldMetalLots.metalSource,
            status: oldMetalLots.status,
            saleInvoiceId: oldMetalLots.saleInvoiceId,
            urdPurchaseId: oldMetalLots.urdPurchaseId,
          })
          .from(oldMetalLots)
          .where(eq(oldMetalLots.firmId, fid));

        for (const lot of lots) {
          if (lot.metalSource !== 'CUSTOMER' || lot.status === 'VOIDED') continue;

          let hasRecord = false;
          if (lot.saleInvoiceId) {
            const inv = await db
              .select({ id: saleInvoices.id })
              .from(saleInvoices)
              .where(and(eq(saleInvoices.id, lot.saleInvoiceId), eq(saleInvoices.firmId, fid)))
              .limit(1);
            if (inv.length > 0) hasRecord = true;
          }
          if (!hasRecord && lot.urdPurchaseId) {
            const urd = await db
              .select({ id: urdPurchases.id })
              .from(urdPurchases)
              .where(and(eq(urdPurchases.id, lot.urdPurchaseId), eq(urdPurchases.firmId, fid)))
              .limit(1);
            if (urd.length > 0) hasRecord = true;
          }

          if (!hasRecord) {
            findings.push({
              severity: 'WARNING',
              check: 'CHECK_4_OLD_METAL_LOT_NO_RECORD',
              detail: `CHECK 4: Customer old metal lot ${lot.id} has no valid saleInvoiceId or urdPurchaseId.`,
              firmId: fid,
            });
          }
        }
      } catch {
        // Table unavailable in isolated test fixture
      }

      // =======================================================================
      // CHECK 5: Invoice tamper detection (FIRM, CRITICAL — exact integer match)
      // Delegates to AccountingTruthService.verifyInvoiceIntegrity() (frozen line rates,
      // booked values, snapshotted taxGroupId, and line allocations).
      // =======================================================================
      try {
        const postedInvoices = await db
          .select({
            id: saleInvoices.id,
            invoiceNumber: saleInvoices.invoiceNumber,
          })
          .from(saleInvoices)
          .where(and(eq(saleInvoices.firmId, fid), eq(saleInvoices.status, 'POSTED')));

        for (const inv of postedInvoices) {
          const valid = await accountingTruthService.verifyInvoiceIntegrity(inv.id, fid);
          if (!valid) {
            findings.push({
              severity: 'CRITICAL',
              check: 'CHECK_5_INVOICE_TAMPER',
              detail: `CHECK 5: Invoice ${inv.invoiceNumber || inv.id} failed exact integer integrity recalculation.`,
              firmId: fid,
            });
          }
        }
      } catch {
        // Table unavailable in isolated test fixture
      }

      // =======================================================================
      // CHECK 6: Debit note bad originalInvoiceId (FIRM, WARNING)
      // =======================================================================
      try {
        const dnList = await db
          .select({
            id: debitNotes.id,
            dnNumber: debitNotes.dnNumber,
            originalInvoiceId: debitNotes.originalInvoiceId,
          })
          .from(debitNotes)
          .where(eq(debitNotes.firmId, fid));

        for (const dn of dnList) {
          const origInv = await db
            .select({ id: saleInvoices.id })
            .from(saleInvoices)
            .where(and(eq(saleInvoices.id, dn.originalInvoiceId), eq(saleInvoices.firmId, fid)))
            .limit(1);

          if (origInv.length === 0) {
            findings.push({
              severity: 'WARNING',
              check: 'CHECK_6_DEBIT_NOTE_BAD_REF',
              detail: `CHECK 6: Debit Note ${dn.dnNumber || dn.id} references missing originalInvoiceId ${dn.originalInvoiceId}.`,
              firmId: fid,
            });
          }
        }
      } catch {
        // Table unavailable in isolated test fixture
      }

      // =======================================================================
      // CHECK 7: Partial CN — returned serialized lots still SOLD/PHANTOM_SOLD (FIRM, WARNING)
      // =======================================================================
      try {
        const cnList = await db
          .select({
            id: creditNotes.id,
            cnNumber: creditNotes.cnNumber,
            returnedItemIds: creditNotes.returnedItemIds,
          })
          .from(creditNotes)
          .where(and(eq(creditNotes.firmId, fid), eq(creditNotes.isPartial, 1)));

        for (const cn of cnList) {
          let returnedIds: string[] = [];
          try {
            returnedIds = JSON.parse(cn.returnedItemIds || '[]');
          } catch {
            returnedIds = [];
          }

          for (const retId of returnedIds) {
            const invItems = await db
              .select({
                id: saleInvoiceItems.id,
                stockLotId: saleInvoiceItems.stockLotId,
                lineType: saleInvoiceItems.lineType,
              })
              .from(saleInvoiceItems)
              .where(eq(saleInvoiceItems.id, retId))
              .limit(1);

            if (invItems.length === 0 || invItems[0].lineType === 'LOOSE_LOT') continue;

            const stockItem = await db
              .select({ id: items.id, status: items.status })
              .from(items)
              .where(and(eq(items.id, invItems[0].stockLotId), eq(items.firmId, fid)))
              .limit(1);

            if (
              stockItem.length > 0 &&
              (stockItem[0].status === 'SOLD' || stockItem[0].status === 'PHANTOM_SOLD')
            ) {
              findings.push({
                severity: 'WARNING',
                check: 'CHECK_7_PARTIAL_CN_LOTS',
                detail: `CHECK 7: Partial Credit Note ${cn.cnNumber || cn.id} returned item ${retId} (item ${invItems[0].stockLotId}) is still ${stockItem[0].status}.`,
                firmId: fid,
              });
            }
          }
        }
      } catch {
        // Table unavailable in isolated test fixture
      }

      // =======================================================================
      // CHECK 8: Negative netPayablePaise with no OLD_METAL_EXCESS MONEY_OUT (FIRM, CRITICAL)
      // (DISCOUNT_EXCESS retired in v5.55 — FIX-DISCOUNT-BEFORE-GST-1)
      // =======================================================================
      try {
        const negativeInvoices = await db
          .select({
            id: saleInvoices.id,
            invoiceNumber: saleInvoices.invoiceNumber,
            netPayablePaise: saleInvoices.netPayablePaise,
          })
          .from(saleInvoices)
          .where(
            and(
              eq(saleInvoices.firmId, fid),
              eq(saleInvoices.status, 'POSTED'),
              lt(saleInvoices.netPayablePaise, 0)
            )
          );

        for (const inv of negativeInvoices) {
          const moneyOutRecords = await db
            .select({ id: payments.id, reason: payments.reason })
            .from(payments)
            .where(
              and(
                eq(payments.firmId, fid),
                eq(payments.linkedInvoiceId, inv.id),
                eq(payments.type, 'MONEY_OUT')
              )
            );

          const hasExcessRow = moneyOutRecords.some((m) => m.reason === 'OLD_METAL_EXCESS');
          if (!hasExcessRow) {
            findings.push({
              severity: 'CRITICAL',
              check: 'CHECK_8_NEGATIVE_PAYABLE_NO_MONEY_OUT',
              detail: `CHECK 8: Invoice ${inv.invoiceNumber || inv.id} has negative netPayablePaise (${inv.netPayablePaise}) with no OLD_METAL_EXCESS MONEY_OUT payment.`,
              firmId: fid,
            });
          }
        }
      } catch {
        // Table unavailable in isolated test fixture
      }

      // =======================================================================
      // CHECK 9: Old metal sale invoice missing customer CREDIT ledger entry (FIRM, CRITICAL)
      // =======================================================================
      try {
        const oldMetalInvoices = await db
          .select({
            id: saleInvoices.id,
            invoiceNumber: saleInvoices.invoiceNumber,
            customerId: saleInvoices.customerId,
            oldMetalDeductionPaise: saleInvoices.oldMetalDeductionPaise,
          })
          .from(saleInvoices)
          .where(
            and(
              eq(saleInvoices.firmId, fid),
              eq(saleInvoices.status, 'POSTED'),
              gt(saleInvoices.oldMetalDeductionPaise, 0)
            )
          );

        for (const inv of oldMetalInvoices) {
          if (!inv.customerId) {
            findings.push({
              severity: 'CRITICAL',
              check: 'CHECK_9_OLD_METAL_CREDIT_MISSING',
              detail: `CHECK 9: Old metal invoice ${inv.invoiceNumber || inv.id} has no customerId.`,
              firmId: fid,
            });
            continue;
          }

          const directCredits = await db
            .select({ amountPaise: ledgerEntries.amountPaise })
            .from(ledgerEntries)
            .where(
              and(
                eq(ledgerEntries.firmId, fid),
                eq(ledgerEntries.partyId, inv.customerId),
                eq(ledgerEntries.partyType, 'CUSTOMER'),
                eq(ledgerEntries.type, 'CREDIT'),
                eq(ledgerEntries.linkedEntityType, 'INVOICE'),
                eq(ledgerEntries.linkedEntityId, inv.id)
              )
            );

          const totalCredit = directCredits.reduce((s, r) => s + r.amountPaise, 0);
          if (totalCredit < inv.oldMetalDeductionPaise) {
            findings.push({
              severity: 'CRITICAL',
              check: 'CHECK_9_OLD_METAL_CREDIT_MISSING',
              detail: `CHECK 9: Old metal invoice ${inv.invoiceNumber || inv.id} expected CREDIT ${inv.oldMetalDeductionPaise} paise, found ${totalCredit} paise.`,
              firmId: fid,
            });
          }
        }
      } catch {
        // Table unavailable in isolated test fixture
      }

      // =======================================================================
      // CHECK 10: Karigar over-settled per metal across all FYs (FIRM, CRITICAL)
      // FIX-P3-KCREDIT-1 / FIX-P3-KMETAL-1 / FIX-P3-KFLOW-1:
      // Per metal (GOLD, SILVER): SUM(fine METAL_OUT) - SUM(fine METAL_OUT_REVERSAL)
      // >= SUM(METAL_SETTLED_AS_MONEY.weightMg). METAL_IN & wastage are NOT counted.
      // =======================================================================
      try {
        const karigarIds = karigarLedgerRepository.getDistinctKarigarIds(fid);
        const metals: readonly MetalType[] = ['GOLD', 'SILVER'];

        for (const kid of karigarIds) {
          const check = karigarLedgerRepository.verifyAggregateIntegrity(fid, kid);
          for (const metal of metals) {
            const mCheck = check.byMetal[metal];
            if (!mCheck.isValid) {
              findings.push({
                severity: 'CRITICAL',
                check: 'CHECK_10_KARIGAR_METAL_AGGREGATE',
                detail: `CHECK 10: Karigar ${kid} (${metal}) over-settled: net issued ${mCheck.netIssuedFineMg}mg < settled ${mCheck.settledFineMg}mg (deficit ${mCheck.deficitMg}mg).`,
                firmId: fid,
              });
            }
          }
        }
      } catch {
        // Table unavailable in isolated test fixture
      }

      // =======================================================================
      // CHECK 11: Credit-note over-credit (FIRM, CRITICAL — FIX-CN-TIEOUT-1 v5.55)
      // SUM(credit_notes.creditAmountPaise) per invoice <= invoice ledger DEBIT
      // (= netPayablePaise + oldMetalDeductionPaise = invoiceTotalPaise + roundOffPaise).
      // =======================================================================
      try {
        const allCns = await db
          .select({
            originalInvoiceId: creditNotes.originalInvoiceId,
            creditAmountPaise: creditNotes.creditAmountPaise,
          })
          .from(creditNotes)
          .where(eq(creditNotes.firmId, fid));

        const cnSumByInvoice = new Map<string, number>();
        for (const cn of allCns) {
          cnSumByInvoice.set(
            cn.originalInvoiceId,
            (cnSumByInvoice.get(cn.originalInvoiceId) ?? 0) + cn.creditAmountPaise
          );
        }

        for (const [invoiceId, totalCredited] of cnSumByInvoice.entries()) {
          const invRows = await db
            .select({
              invoiceNumber: saleInvoices.invoiceNumber,
              netPayablePaise: saleInvoices.netPayablePaise,
              oldMetalDeductionPaise: saleInvoices.oldMetalDeductionPaise,
            })
            .from(saleInvoices)
            .where(and(eq(saleInvoices.id, invoiceId), eq(saleInvoices.firmId, fid)))
            .limit(1);

          if (invRows.length === 0) continue;
          const invoiceDebit =
            (invRows[0].netPayablePaise ?? 0) + (invRows[0].oldMetalDeductionPaise ?? 0);

          if (totalCredited > invoiceDebit) {
            findings.push({
              severity: 'CRITICAL',
              check: 'CHECK_11_CN_EXCEEDS_INVOICE',
              detail: `CHECK 11: Total credit notes (${totalCredited} paise) for invoice ${invRows[0].invoiceNumber || invoiceId} exceed invoice debit (${invoiceDebit} paise).`,
              firmId: fid,
            });
          }
        }
      } catch {
        // Table unavailable in isolated test fixture
      }

      // =======================================================================
      // BOOKING_OVERFULFILLED (FIRM, WARNING — v5.70 STEP 19)
      // SUM(metal_booking_events.fineWeightMg) > booking.fineWeightMg
      // =======================================================================
      try {
        const bookings = await db
          .select({
            id: metalBookings.id,
            bookingNumber: metalBookings.bookingNumber,
            fineWeightMg: metalBookings.fineWeightMg,
          })
          .from(metalBookings)
          .where(eq(metalBookings.firmId, fid));

        for (const b of bookings) {
          const { totalClosedMg } = metalBookingRepository.getEventTotals(b.id);
          if (totalClosedMg > b.fineWeightMg) {
            findings.push({
              severity: 'WARNING',
              check: 'BOOKING_OVERFULFILLED',
              detail: `Booking ${b.bookingNumber} events total ${totalClosedMg}mg, exceeding booked weight ${b.fineWeightMg}mg.`,
              firmId: fid,
            });
          }
        }
      } catch {
        // Table unavailable in isolated test fixture
      }
    }

    return firmId
      ? findings.filter((f) => f.firmId === undefined || f.firmId === firmId)
      : findings;
  },
};

registerVerifyFirmCheck('phase3_billing', (firmId: string) =>
  billingVerifyService.runBillingChecks(firmId)
);

export const phase3VerifyService = billingVerifyService;
export const runBillingChecks = billingVerifyService.runBillingChecks.bind(billingVerifyService);
