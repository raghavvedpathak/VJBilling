// services/phase3/invoicePdfService.ts — Phase 3 STEP 18 & 18A PDF Generation Engine (v5.80)
// Snapshot-only reads (FIX-SNAPSHOT-1 / FIX-BILLOFSUPPLY-1), amountToWords runtime guard
// (FIX-V520-8), A4/A5 print settings (FIX-INVOICE-PRINT-1), synchronous safeTransaction audit
// (FIX-P3-SAFETX-1), plus Credit/Debit Note PDFs (FIX-P3-NOTEPDF-1) and STEP 11E Vouchers.

import * as Print from 'expo-print';
import { safeTransaction } from '@/db/safeTransaction';
import { ERR } from '@/constants/errorCodes';
import { invoiceRepository } from '@/repositories/phase3/invoiceRepository';
import { creditNoteRepository } from '@/repositories/phase3/creditNoteRepository';
import { debitNoteRepository } from '@/repositories/phase3/debitNoteRepository';
import { metalBookingRepository } from '@/repositories/phase3/metalBookingRepository';
import { firmRepository } from '@/repositories/phase1/firmRepository';
import { customerRepository } from '@/repositories/phase3/customerRepository';
import { supplierRepository } from '@/repositories/phase3/supplierRepository';
import { bankAccountRepository } from '@/repositories/phase3/bankAccountRepository';
import { paymentRepository } from '@/repositories/phase3/paymentRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { invoicePrintSettingsService } from '@/services/phase3/invoicePrintSettingsService';
import { accountingTruthService } from '@/services/phase3/accountingTruthService';
import { parseDraftOldMetalLines } from '@/services/phase3/invoicePreviewService';
import { amountToWords, getCurrencySymbol } from '@/utils/currency';
import { formatDate } from '@/utils/formatDate';
import { getDeviceId } from '@/utils/deviceId';
import { renderVedpathakInvoiceTemplate } from '@/templates/invoice';
import type { InvoiceTemplateParams } from '@/templates/invoice';
import type {
  GenerateInvoicePDFOptions,
  InvoiceSnapshotJson,
} from '@/types/phase3/phase3.types';

function escapeHtml(value: string | null | undefined): string {
  if (!value) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatPaise(paise: number): string {
  return (paise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function requireAmountWords(amountPaise: number): string {
  const isNegative = amountPaise < 0;
  const raw = amountToWords(Math.abs(amountPaise));
  if (!raw || !raw.trim()) {
    throw new Error(ERR.AMOUNT_WORDS_EMPTY);
  }
  return isNegative ? `Refundable: ${raw}` : raw;
}

function parseSnapshot(raw: string | null): InvoiceSnapshotJson | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as InvoiceSnapshotJson;
  } catch {
    return null;
  }
}

export function buildInvoiceHTML(params: InvoiceTemplateParams): string {
  return renderVedpathakInvoiceTemplate(params);
}

/**
 * STEP 18: generateInvoicePDF() — Read-only (no dual guard), fresh cacheDirectory PDF.
 * Reads firm/customer/invoiceType/oldMetalLines strictly from POST snapshots (FIX-SNAPSHOT-1).
 */
export async function generateInvoicePDF(
  invoiceId: string,
  firmIdOrOptions?: string | GenerateInvoicePDFOptions,
  maybeOptions?: GenerateInvoicePDFOptions
): Promise<string> {
  const firmId = typeof firmIdOrOptions === 'string' ? firmIdOrOptions : undefined;
  const options = typeof firmIdOrOptions === 'string' ? maybeOptions : firmIdOrOptions;

  if (!invoiceId) throw new Error(ERR.INVOICE_NOT_FOUND);

  // Step 1: Verify invoice.status === POSTED & load print settings before HTML construction
  const invoice = invoiceRepository.getById(invoiceId);
  if (!invoice) throw new Error(ERR.INVOICE_NOT_FOUND);
  if (firmId && invoice.firmId !== firmId) throw new Error(ERR.FIRM_INVOICE_MISMATCH);
  if (invoice.status !== 'POSTED') throw new Error(ERR.INVOICE_NOT_POSTED);

  const printSettings = await invoicePrintSettingsService.getPrintSettings(invoice.firmId);

  // Step 2: Load snapshotted line items (never re-read Phase 2 items)
  const items = invoiceRepository.getItemsByInvoiceId(invoice.id);

  // Step 3: Read immutable snapshotJson (fallback to live rows ONLY for legacy pre-snapshot fixtures)
  const snapshot = parseSnapshot(invoice.snapshotJson);
  const firm = snapshot ? null : firmRepository.findById(invoice.firmId);
  if (!snapshot && !firm) throw new Error(ERR.FIRM_NOT_FOUND);
  const customer =
    !snapshot && invoice.customerId
      ? customerRepository.findById(invoice.firmId, invoice.customerId)
      : null;

  const defaultBank = bankAccountRepository.getDefault(invoice.firmId);
  const payments = paymentRepository
    .getByLinkedInvoice(null, invoice.firmId, invoice.id)
    .filter((p) => p.partyType === 'CUSTOMER' && p.status === 'PAID');
  const netPaidPaise = paymentRepository.getNetPaidForInvoice(
    null,
    invoice.firmId,
    invoice.id,
    'CUSTOMER'
  );
  const oldMetalLines = parseDraftOldMetalLines(invoice.oldMetalLinesJson);

  const taxContext = accountingTruthService.buildHistoricalTaxContext(
    invoice.invoiceType,
    invoice.taxGroupId,
    invoice.firmId
  );

  // Step 4b: Mandatory amountToWords runtime guard (FIX-V520-8)
  const amountWords = requireAmountWords(invoice.netPayablePaise);

  // Step 4: Build HTML strictly from snapshotted data
  const html = buildInvoiceHTML({
    invoice,
    items,
    snapshot,
    firm,
    customer,
    amountWords,
    cgstBps: taxContext?.cgstBps,
    sgstBps: taxContext?.sgstBps,
    payments,
    netPaidPaise,
    oldMetalLines,
    options,
    printSettings,
    defaultBank,
  });

  // Step 5: Render to cacheDirectory (never persisted permanently)
  let pdfResult: { uri: string };
  try {
    pdfResult = await Print.printToFileAsync({ html });
  } catch {
    throw new Error('Unable to generate PDF. Please try again.');
  }

  // Canonical PDF_GENERATED audit inside synchronous safeTransaction (FIX-P3-SAFETX-1)
  const deviceId = getDeviceId();
  safeTransaction((tx) => {
    auditRepository.log(tx, {
      firmId: invoice.firmId,
      eventType: 'PDF_GENERATED',
      entityId: invoice.id,
      deviceId,
      payload: {
        invoiceNumber: invoice.invoiceNumber,
        isReprint: Boolean(options?.isReprint),
        netPayablePaise: invoice.netPayablePaise,
      },
    });
  });

  return pdfResult.uri;
}

/**
 * FIX-P3-NOTEPDF-1 (v5.73): Generates Credit Note PDF (reads original invoice snapshotJson).
 */
export async function generateCreditNotePDF(
  creditNoteId: string,
  firmId: string
): Promise<string> {
  const cn = creditNoteRepository.getById(creditNoteId, firmId);
  if (!cn) throw new Error(ERR.CREDIT_NOTE_NOT_VALID);

  const invoice = invoiceRepository.getById(cn.originalInvoiceId, firmId);
  if (!invoice) throw new Error(ERR.INVOICE_NOT_FOUND);

  const snapshot = parseSnapshot(invoice.snapshotJson);
  const firm = snapshot ? null : firmRepository.findById(firmId);
  const customer =
    !snapshot && invoice.customerId ? customerRepository.findById(firmId, invoice.customerId) : null;

  const isTaxInvoice = invoice.invoiceType === 'TAX_INVOICE';
  const words = requireAmountWords(cn.creditAmountPaise);
  const sym = getCurrencySymbol();

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    @page { size: A5 landscape; margin: 6mm; }
    body { font-family: sans-serif; font-size: 10px; color: #1e293b; margin: 0; }
    .head { border-bottom: 2px solid #C0392B; padding-bottom: 6px; margin-bottom: 8px; display: flex; justify-content: space-between; }
    table { width: 100%; border-collapse: collapse; margin: 8px 0; }
    th, td { border: 1px solid #cbd5e1; padding: 5px; text-align: left; }
    th { background: #f1f5f9; }
    .r { text-align: right; }
  </style></head><body>
    <div class="head">
      <div><strong>${escapeHtml(snapshot?.firm.name || firm?.name || '')}</strong><br/>${isTaxInvoice && (snapshot?.firm.gstin || firm?.gstin) ? `GSTIN: ${escapeHtml(snapshot?.firm.gstin || firm?.gstin)}` : ''}</div>
      <div class="r"><strong>CREDIT NOTE</strong><br/>No: ${escapeHtml(cn.cnNumber)} | Date: ${escapeHtml(formatDate(cn.cnDate))}</div>
    </div>
    <div><strong>Customer:</strong> ${escapeHtml(snapshot?.customer?.name || customer?.name || '')} | <strong>Original Invoice:</strong> ${escapeHtml(invoice.invoiceNumber || '')} (${escapeHtml(formatDate(invoice.invoiceDate))})</div>
    <div><strong>Reason:</strong> ${escapeHtml(cn.reason)}</div>
    <table>
      <thead><tr><th>Description</th><th class="r">Taxable</th>${isTaxInvoice ? '<th class="r">CGST</th><th class="r">SGST</th>' : ''}<th class="r">Credit Total</th></tr></thead>
      <tbody><tr>
        <td>${cn.isPartial === 1 ? 'Partial' : 'Full'} Credit Note</td>
        <td class="r">${sym}${formatPaise(cn.taxableValuePaise)}</td>
        ${isTaxInvoice ? `<td class="r">${sym}${formatPaise(cn.cgstPaise)}</td><td class="r">${sym}${formatPaise(cn.sgstPaise)}</td>` : ''}
        <td class="r"><strong>${sym}${formatPaise(cn.creditAmountPaise)}</strong></td>
      </tr></tbody>
    </table>
    <div><strong>Amount in Words:</strong> ${escapeHtml(words)}</div>
  </body></html>`;

  const res = await Print.printToFileAsync({ html });
  return res.uri;
}

/**
 * FIX-P3-NOTEPDF-1 (v5.73): Generates Debit Note PDF (reads original invoice snapshotJson).
 */
export async function generateDebitNotePDF(
  debitNoteId: string,
  firmId: string
): Promise<string> {
  const dn = debitNoteRepository.getById(debitNoteId, firmId);
  if (!dn) throw new Error(ERR.INVOICE_NOT_FOUND);

  const invoice = invoiceRepository.getById(dn.originalInvoiceId, firmId);
  if (!invoice) throw new Error(ERR.INVOICE_NOT_FOUND);

  const snapshot = parseSnapshot(invoice.snapshotJson);
  const firm = snapshot ? null : firmRepository.findById(firmId);
  const customer =
    !snapshot && invoice.customerId ? customerRepository.findById(firmId, invoice.customerId) : null;

  const isTaxInvoice = invoice.invoiceType === 'TAX_INVOICE';
  const words = requireAmountWords(dn.additionalAmountPaise);
  const sym = getCurrencySymbol();

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    @page { size: A5 landscape; margin: 6mm; }
    body { font-family: sans-serif; font-size: 10px; color: #1e293b; margin: 0; }
    .head { border-bottom: 2px solid #C0392B; padding-bottom: 6px; margin-bottom: 8px; display: flex; justify-content: space-between; }
    table { width: 100%; border-collapse: collapse; margin: 8px 0; }
    th, td { border: 1px solid #cbd5e1; padding: 5px; text-align: left; }
    th { background: #f1f5f9; }
    .r { text-align: right; }
  </style></head><body>
    <div class="head">
      <div><strong>${escapeHtml(snapshot?.firm.name || firm?.name || '')}</strong><br/>${isTaxInvoice && (snapshot?.firm.gstin || firm?.gstin) ? `GSTIN: ${escapeHtml(snapshot?.firm.gstin || firm?.gstin)}` : ''}</div>
      <div class="r"><strong>DEBIT NOTE</strong><br/>No: ${escapeHtml(dn.dnNumber)} | Date: ${escapeHtml(formatDate(dn.entryDate))}</div>
    </div>
    <div><strong>Customer:</strong> ${escapeHtml(snapshot?.customer?.name || customer?.name || '')} | <strong>Original Invoice:</strong> ${escapeHtml(invoice.invoiceNumber || '')} (${escapeHtml(formatDate(invoice.invoiceDate))})</div>
    <div><strong>Reason:</strong> ${escapeHtml(dn.reason)}</div>
    <table>
      <thead><tr><th>Description</th><th class="r">Taxable</th>${isTaxInvoice ? '<th class="r">CGST</th><th class="r">SGST</th>' : ''}<th class="r">Total Debit</th></tr></thead>
      <tbody><tr>
        <td>Underbilling Adjustment</td>
        <td class="r">${sym}${formatPaise(dn.taxableValuePaise)}</td>
        ${isTaxInvoice ? `<td class="r">${sym}${formatPaise(dn.cgstPaise)}</td><td class="r">${sym}${formatPaise(dn.sgstPaise)}</td>` : ''}
        <td class="r"><strong>${sym}${formatPaise(dn.additionalAmountPaise)}</strong></td>
      </tr></tbody>
    </table>
    <div><strong>Amount in Words:</strong> ${escapeHtml(words)}</div>
  </body></html>`;

  const res = await Print.printToFileAsync({ html });
  return res.uri;
}

/**
 * STEP 11E Vouchers (CGST Rule 50 Receipt Voucher / Plain Receipt & Rule 51 Refund Voucher / Plain Refund Slip).
 */
export async function generatePaymentVoucherPDF(
  paymentId: string,
  firmId: string
): Promise<string> {
  const payment = paymentRepository.findById(null, firmId, paymentId);
  if (!payment) throw new Error(ERR.PAYMENT_NOT_REVERSIBLE);

  const firm = firmRepository.findById(firmId);
  if (!firm) throw new Error(ERR.FIRM_NOT_FOUND);
  const isRegistered = Boolean(firm.gstin && firm.gstin.trim().length > 0);
  const party =
    payment.partyType === 'CUSTOMER'
      ? customerRepository.findById(firmId, payment.partyId)
      : supplierRepository.findById(firmId, payment.partyId);

  const isRefund = payment.reason === 'BOOKING_REFUND' && Boolean(payment.refundVoucherNumber);
  const origReceipt =
    isRefund && payment.refundOfPaymentId
      ? paymentRepository.findById(null, firmId, payment.refundOfPaymentId)
      : null;

  const title = isRefund
    ? isRegistered
      ? 'REFUND VOUCHER'
      : 'REFUND SLIP'
    : payment.partyType === 'SUPPLIER'
      ? 'PAYMENT SLIP'
      : isRegistered
        ? 'RECEIPT VOUCHER'
        : 'RECEIPT';

  const serial = payment.refundVoucherNumber || payment.receiptNumber || payment.id;
  const dateStr = formatDate(payment.paymentDate || payment.createdAt);
  const words = requireAmountWords(payment.amountPaise);
  const sym = getCurrencySymbol();

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    @page { size: A5 landscape; margin: 6mm; }
    body { font-family: sans-serif; font-size: 10px; color: #1e293b; margin: 0; }
    .head { border-bottom: 2px solid #C0392B; padding-bottom: 6px; margin-bottom: 8px; display: flex; justify-content: space-between; }
    .box { border: 1px solid #cbd5e1; padding: 8px; margin: 8px 0; }
  </style></head><body>
    <div class="head">
      <div><strong>${escapeHtml(firm.name)}</strong>${isRegistered ? `<br/>GSTIN: ${escapeHtml(firm.gstin)}` : ''}</div>
      <div style="text-align:right;"><strong>${title}</strong><br/>No: ${escapeHtml(serial)} | Date: ${escapeHtml(dateStr)}</div>
    </div>
    <div class="box">
      <div><strong>Party:</strong> ${escapeHtml(party?.name || '')}${party?.mobile ? ` (${escapeHtml(party.mobile)})` : ''}</div>
      ${isRegistered && party?.gstin ? `<div><strong>Recipient GSTIN:</strong> ${escapeHtml(party.gstin)}</div>` : ''}
      ${origReceipt ? `<div><strong>Original Receipt:</strong> ${escapeHtml(origReceipt.receiptNumber || '')} dated ${escapeHtml(formatDate(origReceipt.paymentDate || origReceipt.createdAt))}</div>` : ''}
      <div><strong>Mode:</strong> ${escapeHtml(payment.mode)}${payment.reference ? ` | Ref: ${escapeHtml(payment.reference)}` : ''}</div>
      <div><strong>Amount:</strong> ${sym}${formatPaise(payment.amountPaise)} (${escapeHtml(words)})</div>
      ${isRegistered && payment.partyType === 'CUSTOMER' && !isRefund ? '<div><strong>Tax on Advance for Goods:</strong> Nil | <strong>Reverse Charge:</strong> No</div>' : ''}
      ${payment.notes ? `<div><strong>Notes:</strong> ${escapeHtml(payment.notes)}</div>` : ''}
    </div>
    <div style="text-align:right;margin-top:24px;">For <strong>${escapeHtml(firm.name)}</strong><br/><br/>Authorised Signatory</div>
  </body></html>`;

  const res = await Print.printToFileAsync({ html });
  return res.uri;
}

/**
 * STEP 11E Booking Confirmation Slip (grams, rate, rateBasis, dueDate).
 */
export async function generateBookingConfirmationPDF(
  bookingId: string,
  firmId: string
): Promise<string> {
  const booking = metalBookingRepository.getById(firmId, bookingId);
  if (!booking) throw new Error(ERR.BOOKING_NOT_FOUND);

  const firm = firmRepository.findById(firmId);
  if (!firm) throw new Error(ERR.FIRM_NOT_FOUND);
  const party =
    booking.partyType === 'CUSTOMER'
      ? customerRepository.findById(firmId, booking.partyId)
      : supplierRepository.findById(firmId, booking.partyId);

  const sym = getCurrencySymbol();
  const grams = (booking.fineWeightMg / 1000).toFixed(3);
  const rateBasisLabel = booking.rateBasis === 'PLUS_GST' ? 'Rate + GST' : 'Final Rate (Cash)';

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    @page { size: A5 landscape; margin: 6mm; }
    body { font-family: sans-serif; font-size: 10px; color: #1e293b; margin: 0; }
    .head { border-bottom: 2px solid #C0392B; padding-bottom: 6px; margin-bottom: 8px; display: flex; justify-content: space-between; }
    .box { border: 1px solid #cbd5e1; padding: 8px; margin: 8px 0; }
  </style></head><body>
    <div class="head">
      <div><strong>${escapeHtml(firm.name)}</strong></div>
      <div style="text-align:right;"><strong>METAL RATE BOOKING CONFIRMATION</strong><br/>No: ${escapeHtml(booking.bookingNumber)} | Date: ${escapeHtml(formatDate(booking.bookingDate))}</div>
    </div>
    <div class="box">
      <div><strong>Party:</strong> ${escapeHtml(party?.name || '')} (${escapeHtml(booking.partyType)})</div>
      <div><strong>Metal:</strong> ${escapeHtml(booking.metal)} | <strong>Fine Weight:</strong> ${grams} g</div>
      <div><strong>Booked Rate:</strong> ${sym}${formatPaise(booking.ratePaisePerGram)}/g (${rateBasisLabel})</div>
      ${booking.dueDate ? `<div><strong>Due Date:</strong> ${escapeHtml(formatDate(booking.dueDate))}</div>` : ''}
      ${booking.notes ? `<div><strong>Notes:</strong> ${escapeHtml(booking.notes)}</div>` : ''}
    </div>
  </body></html>`;

  const res = await Print.printToFileAsync({ html });
  return res.uri;
}

export const invoicePdfService = {
  generateInvoicePDF,
  generateCreditNotePDF,
  generateDebitNotePDF,
  generatePaymentVoucherPDF,
  generateBookingConfirmationPDF,
  buildInvoiceHTML,
};
