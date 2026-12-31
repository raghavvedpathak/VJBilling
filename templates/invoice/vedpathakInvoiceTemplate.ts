// templates/invoice/vedpathakInvoiceTemplate.ts — Phase 3 STEP 18A Invoice HTML Template (v5.80)
// Implements: FIX-INVOICE-PDF-TEMPLATE-1, FIX-INVOICE-PRINT-1 (4 @page sizes + conditional Section 12),
// FIX-BILLOFSUPPLY-1 (reads invoice.invoiceType; omits GSTIN bar & tax summary for Bill of Supply),
// FIX-SNAPSHOT-1 (reads snapshotJson & oldMetalLinesJson — never live firm/customer rows),
// FIX-GST-WHOLEVALUE-1 (single whole-value GST, zero IGST), FIX-V520-8 (AMOUNT_WORDS_EMPTY).

import type { InvoiceTemplateParams } from './invoiceTemplate.types';
import { formatDate } from '@/utils/formatDate';
import { getCurrencySymbol, amountToWords } from '@/utils/currency';
import { ERR } from '@/constants/errorCodes';
import type {
  InvoiceSnapshotJson,
  OldMetalLineJson,
  PaperSize,
  PageOrientation,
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

function formatPaise(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return '0.00';
  return (paise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatWeightGrams(mg: number | null | undefined): string {
  if (mg === null || mg === undefined) return '0.000';
  return (mg / 1000).toFixed(3);
}

function formatBpsPercent(bps: number): string {
  const pct = bps / 100;
  return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(2).replace(/0+$/, '')}%`;
}

function getPageCssConfig(paperSize: PaperSize, orientation: PageOrientation): {
  sizeCss: string;
  marginCss: string;
  compact: boolean;
} {
  if (paperSize === 'A5' && orientation === 'LANDSCAPE') {
    return { sizeCss: '210mm 148mm landscape', marginCss: '6mm', compact: true };
  }
  if (paperSize === 'A5' && orientation === 'PORTRAIT') {
    return { sizeCss: '148mm 210mm portrait', marginCss: '6mm', compact: true };
  }
  if (paperSize === 'A4' && orientation === 'LANDSCAPE') {
    return { sizeCss: '297mm 210mm landscape', marginCss: '8mm', compact: false };
  }
  return { sizeCss: '210mm 297mm portrait', marginCss: '8mm', compact: false };
}

function parseSnapshot(raw: string | null | undefined): InvoiceSnapshotJson | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as InvoiceSnapshotJson;
  } catch {
    return null;
  }
}

function parseOldMetalLines(raw: string | null | undefined): OldMetalLineJson[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function renderVedpathakInvoiceTemplate(params: InvoiceTemplateParams): string {
  const {
    invoice,
    items,
    firm,
    customer,
    payments = [],
    netPaidPaise,
    defaultBank,
    printSettings,
    options,
  } = params;

  // SECTION 10 RUNTIME GUARD (G67-AMOUNTTOWORDS + FIX-V520-8)
  const resolvedAmountWords =
    params.amountWords !== undefined && params.amountWords !== ''
      ? params.amountWords
      : invoice.netPayablePaise < 0
        ? `Refundable: ${amountToWords(Math.abs(invoice.netPayablePaise))}`
        : amountToWords(invoice.netPayablePaise);

  if (!resolvedAmountWords || !resolvedAmountWords.trim()) {
    throw new Error(ERR.AMOUNT_WORDS_EMPTY);
  }

  // FIX-SNAPSHOT-1: Prefer immutable invoice.snapshotJson over live firm/customer rows
  const snapshot = params.snapshot ?? parseSnapshot(invoice.snapshotJson);
  const firmName = snapshot?.firm.name || firm?.name || '';
  const firmAddress =
    snapshot?.firm.address ||
    [firm?.addressLine1, firm?.addressLine2, firm?.city, firm?.state, firm?.pincode]
      .filter(Boolean)
      .join(', ');
  const firmOwner = snapshot?.firm.ownerName || firm?.ownerName || '';
  const firmPhones =
    snapshot?.firm.phones || [firm?.phone, firm?.phone2].filter(Boolean).join(', ');
  const firmGstin = snapshot?.firm.gstin ?? firm?.gstin ?? null;

  const customerName = snapshot?.customer?.name || customer?.name || '';
  const customerAddress = snapshot?.customer?.address || customer?.address || '-';
  const customerMobile = snapshot?.customer?.mobile || customer?.mobile || '-';
  const customerGstin = snapshot?.customer?.gstin || customer?.gstin || 'Unregistered';

  // FIX-BILLOFSUPPLY-1: Read snapshotted invoice.invoiceType (never live firm.gstin)
  const isTaxInvoice =
    invoice.invoiceType !== null && invoice.invoiceType !== undefined
      ? invoice.invoiceType === 'TAX_INVOICE'
      : Boolean(firmGstin && String(firmGstin).trim().length > 0);
  const docTitle = isTaxInvoice ? 'TAX INVOICE' : 'BILL OF SUPPLY';

  const currencySymbol = getCurrencySymbol();
  const isReprint = Boolean(options?.isReprint);
  const formattedInvoiceDate = formatDate(invoice.invoiceDate);

  // Page dimensions from invoice_print_settings (default A5 LANDSCAPE per FIX-INVOICE-PRINT-1)
  const paperSize: PaperSize = printSettings?.paperSize ?? 'A5';
  const orientation: PageOrientation = printSettings?.orientation ?? 'LANDSCAPE';
  const pageConfig = getPageCssConfig(paperSize, orientation);

  // SECTION 5: Items Table (auto-height rows, min 5 rows padding, frozen per-line rate, HUID/SKU)
  const renderedItemRows = items.map((item, idx) => {
    const grossGrams = formatWeightGrams(item.grossWeightMg ?? item.weightSoldMg);
    const netGrams = formatWeightGrams(item.netWeightMg ?? item.weightSoldMg);
    const lineRatePaise =
      item.metalRatePaisePerGram !== null && item.metalRatePaisePerGram !== undefined
        ? item.metalRatePaisePerGram
        : item.bookedFineMg > 0 && item.fineWeightMg === item.bookedFineMg
          ? null
          : invoice.metalRatePaisePerGram;
    const rateCell =
      lineRatePaise !== null ? `${currencySymbol}${formatPaise(lineRatePaise)}/g` : 'Booked';
    const lineTaxablePaise = (item.lineTotalPaise ?? 0) - (item.lineGstPaise ?? 0);
    const huidOrSku = item.huid?.trim() || item.sku?.trim() || '-';

    return `
      <tr class="item-row">
        <td class="col-center">${idx + 1}</td>
        <td class="col-left">
          <div class="item-title">${escapeHtml(item.itemName)}</div>
          ${item.sku && huidOrSku !== item.sku ? `<div class="item-sub">SKU: ${escapeHtml(item.sku)}</div>` : ''}
          ${item.fineWeightMg ? `<div class="item-sub">${escapeHtml(item.metal)} ${item.purityPct}% | Fine: ${formatWeightGrams(item.fineWeightMg)}g</div>` : ''}
          ${item.makingChargesPaise > 0 || item.stoneAmountPaise > 0 ? `<div class="item-sub">Making: ${currencySymbol}${formatPaise(item.makingChargesPaise)}${item.stoneAmountPaise > 0 ? ` | Stone: ${currencySymbol}${formatPaise(item.stoneAmountPaise)}` : ''}</div>` : ''}
        </td>
        <td class="col-center">${escapeHtml(huidOrSku)}</td>
        <td class="col-center">${escapeHtml(item.hsnCode || '7113')}</td>
        <td class="col-right">${grossGrams}g</td>
        <td class="col-right">${netGrams}g</td>
        <td class="col-right">${rateCell}</td>
        <td class="col-right">${currencySymbol}${formatPaise(lineTaxablePaise)}</td>
      </tr>
    `;
  });

  const paddingRowsNeeded = Math.max(0, 5 - items.length);
  for (let i = 0; i < paddingRowsNeeded; i++) {
    renderedItemRows.push(`
      <tr class="item-row blank-row">
        <td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td>
        <td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td>
      </tr>
    `);
  }

  // Whole-value totals from snapshotted columns (NO inline tax math, NO IGST)
  const totalMetalPaise = items.reduce((s, it) => s + (it.metalValuePaise ?? 0), 0);
  const makingChargesPaise = invoice.makingChargesPaise ?? 0;
  const stoneAmtPaise = invoice.stoneAmtPaise ?? 0;
  const grossValuePaise = totalMetalPaise + makingChargesPaise + stoneAmtPaise;
  const discountPaise = invoice.discountPaise ?? 0;
  const taxableValuePaise = invoice.taxableValuePaise ?? Math.max(0, grossValuePaise - discountPaise);
  const cgstPaise = isTaxInvoice ? (invoice.cgstPaise ?? 0) : 0;
  const sgstPaise = isTaxInvoice ? (invoice.sgstPaise ?? 0) : 0;
  const totalTaxPaise = cgstPaise + sgstPaise;
  const oldMetalDeductionPaise = invoice.oldMetalDeductionPaise ?? 0;
  const roundOffPaise = invoice.roundOffPaise ?? 0;
  const netPayablePaise = invoice.netPayablePaise ?? 0;

  // Derive display CGST/SGST rate labels from snapshotted bps (never hardcoded)
  const cgstBps =
    params.cgstBps ??
    (taxableValuePaise > 0 ? Math.round((cgstPaise * 10000) / taxableValuePaise) : 0);
  const sgstBps =
    params.sgstBps ??
    (taxableValuePaise > 0 ? Math.round((sgstPaise * 10000) / taxableValuePaise) : 0);

  // SECTION 6: Tax Summary (OMITTED for BILL OF SUPPLY per FIX-BILLOFSUPPLY-1)
  const taxSummaryHtml = isTaxInvoice
    ? `
      <div class="section-label">Tax Summary</div>
      <table class="data-table sub-table">
        <thead>
          <tr>
            <th>Tax Type</th>
            <th class="col-right">Taxable Value</th>
            <th class="col-center">Rate</th>
            <th class="col-right">Tax Amount</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>CGST</td>
            <td class="col-right">${currencySymbol}${formatPaise(taxableValuePaise)}</td>
            <td class="col-center">${formatBpsPercent(cgstBps)}</td>
            <td class="col-right">${currencySymbol}${formatPaise(cgstPaise)}</td>
          </tr>
          <tr>
            <td>SGST</td>
            <td class="col-right">${currencySymbol}${formatPaise(taxableValuePaise)}</td>
            <td class="col-center">${formatBpsPercent(sgstBps)}</td>
            <td class="col-right">${currencySymbol}${formatPaise(sgstPaise)}</td>
          </tr>
        </tbody>
        <tfoot>
          <tr class="total-foot">
            <td colspan="3">Total GST</td>
            <td class="col-right">${currencySymbol}${formatPaise(totalTaxPaise)}</td>
          </tr>
        </tfoot>
      </table>
    `
    : '';

  // SECTION 7: Old Ornaments Table (conditional — reads frozen invoice.oldMetalLinesJson)
  const oldMetalLines = params.oldMetalLines ?? parseOldMetalLines(invoice.oldMetalLinesJson);
  let oldOrnamentsHtml = '';
  if (oldMetalDeductionPaise > 0 || oldMetalLines.length > 0) {
    const oldRows =
      oldMetalLines.length > 0
        ? oldMetalLines
            .map(
              (line) => `
          <tr>
            <td>${escapeHtml(line.description || `Old ${line.metal} Ornaments`)}</td>
            <td class="col-right">${formatWeightGrams(line.grossWeightMg)}g</td>
            <td class="col-center">${line.purityPct}%</td>
            <td class="col-right">${formatWeightGrams(line.fineWeightMg)}g</td>
            <td class="col-right">${currencySymbol}${formatPaise(line.ratePaisePerGram)}/g</td>
            <td class="col-right" style="font-weight:600;">${currencySymbol}${formatPaise(line.valuePaise)}</td>
          </tr>
        `
            )
            .join('')
        : `
          <tr>
            <td>Old Metal Exchange</td>
            <td class="col-right">-</td>
            <td class="col-center">-</td>
            <td class="col-right">-</td>
            <td class="col-right">-</td>
            <td class="col-right" style="font-weight:600;">${currencySymbol}${formatPaise(oldMetalDeductionPaise)}</td>
          </tr>
        `;

    oldOrnamentsHtml = `
      <div class="old-ornaments-container">
        <div class="section-label">Old Ornaments Details / जुने दागिने तपशील</div>
        <table class="data-table">
          <thead>
            <tr>
              <th>Description</th>
              <th class="col-right">Gross Wt</th>
              <th class="col-center">Purity</th>
              <th class="col-right">Fine Wt</th>
              <th class="col-right">Rate</th>
              <th class="col-right">Value</th>
            </tr>
          </thead>
          <tbody>${oldRows}</tbody>
        </table>
      </div>
    `;
  }

  // SECTION 8 & 9: Payments & Summary
  const totalReceivedPaise =
    netPaidPaise !== undefined
      ? netPaidPaise
      : payments.reduce((sum, p) => sum + (p.amountPaise || 0), 0);
  const balanceDuePaise = Math.max(0, netPayablePaise - totalReceivedPaise);

  const paymentRowsHtml =
    payments.length > 0
      ? payments
          .map(
            (p) => `
          <tr>
            <td style="font-weight:600;">${escapeHtml(p.mode || p.paymentMode || 'CASH')}</td>
            <td>${escapeHtml(p.reference || p.notes || '-')}</td>
            <td class="col-right" style="font-weight:600;">${currencySymbol}${formatPaise(p.amountPaise)}</td>
          </tr>
        `
          )
          .join('')
      : `
          <tr>
            <td colspan="3" class="col-center" style="color:#64748b;">No payments recorded against this bill</td>
          </tr>
        `;

  // SECTION 12 (CONDITIONAL — AFTER SIGNATURE ROW, FIX-INVOICE-PRINT-1):
  // Completely absent from HTML when showTermsAndConditions is false or text is empty.
  const hasTerms =
    Boolean(printSettings?.showTermsAndConditions) &&
    Boolean(printSettings?.termsAndConditionsText?.trim());
  const section12TermsHtml = hasTerms
    ? `
    <div class="terms-section-12">
      <div class="terms-heading">Terms &amp; Conditions</div>
      <div class="terms-body">${escapeHtml(printSettings!.termsAndConditionsText)}</div>
    </div>
    `
    : '';

  const baseFont = pageConfig.compact ? '9.5px' : '11px';

  return `<!DOCTYPE html>
<html lang="mr">
<head>
  <meta charset="utf-8">
  <title>${docTitle} - ${escapeHtml(invoice.invoiceNumber || 'DRAFT')}</title>
  <style>
    @page {
      size: ${pageConfig.sizeCss};
      margin: ${pageConfig.marginCss};
    }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body {
      font-family: 'Segoe UI', -apple-system, sans-serif;
      margin: 0;
      padding: 0;
      font-size: ${baseFont};
      color: #1e293b;
      background-color: #ffffff;
      line-height: 1.3;
    }
    .container { width: 100%; position: relative; }
    ${
      isReprint
        ? `.watermark {
      position: fixed;
      top: 35%;
      left: 12%;
      font-size: 64pt;
      font-weight: 900;
      color: rgba(192, 57, 43, 0.12);
      transform: rotate(-32deg);
      z-index: 9999;
      pointer-events: none;
      letter-spacing: 10px;
      text-transform: uppercase;
    }`
        : ''
    }
    .blessing-row {
      background-color: #C0392B;
      color: #ffffff;
      font-weight: 700;
      font-size: 9.5pt;
      padding: 3px 12px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      width: 100%;
    }
    .gstin-bar {
      font-size: 8.5pt;
      font-weight: 700;
      color: #1e293b;
      padding: 3px 2px 1px 2px;
    }
    .shop-title-block {
      text-align: center;
      padding: 4px 0 5px 0;
      border-bottom: 1.5px solid #C0392B;
      margin-bottom: 6px;
    }
    .doc-type-title {
      font-size: 10.5pt;
      font-weight: 800;
      color: #C0392B;
      letter-spacing: 1px;
      text-transform: uppercase;
    }
    .firm-main-name {
      font-size: ${pageConfig.compact ? '15pt' : '18pt'};
      font-weight: 800;
      color: #1A1A1A;
      line-height: 1.15;
    }
    .firm-address-line { font-size: 8pt; font-style: italic; color: #475569; }
    .shop-meta-row {
      display: flex;
      justify-content: space-between;
      font-size: 8pt;
      color: #334155;
      font-weight: 600;
      padding-top: 2px;
    }
    .details-table {
      width: 100%;
      border-collapse: collapse;
      border: 1px solid #D0D0D0;
      margin-bottom: 6px;
      background-color: #fafaf9;
    }
    .details-table td { padding: 4px 8px; vertical-align: top; width: 50%; }
    .details-table td:first-child { border-right: 1px solid #D0D0D0; }
    .section-label {
      font-size: 9px;
      font-weight: 700;
      text-transform: uppercase;
      color: #C0392B;
      margin-bottom: 3px;
    }
    .detail-row { margin-bottom: 1.5px; }
    .items-table, .data-table { width: 100%; border-collapse: collapse; margin-bottom: 6px; }
    .items-table th, .data-table th {
      background-color: #C0392B;
      color: #ffffff;
      font-weight: 700;
      font-size: 8pt;
      text-transform: uppercase;
      padding: 4px 5px;
      border: 0.5px solid #991b1b;
    }
    .items-table td, .data-table td {
      padding: 4px 5px;
      border: 0.5px solid #E0E0E0;
      height: auto;
    }
    .items-table tr:nth-child(even):not(.blank-row) { background-color: #FDF8F7; }
    .item-row.blank-row td { height: ${pageConfig.compact ? '16px' : '20px'}; }
    .sub-table th { background-color: #e2e8f0; color: #334155; border: 1px solid #cbd5e1; }
    .sub-table td { border: 1px solid #cbd5e1; }
    .total-foot { font-weight: 700; background-color: #f1f5f9; }
    .col-center { text-align: center; }
    .col-left { text-align: left; }
    .col-right { text-align: right; }
    .item-title { font-weight: 600; color: #0f172a; }
    .item-sub { font-size: 8.5px; color: #64748b; }
    .two-col-layout { width: 100%; border-collapse: collapse; margin-bottom: 6px; }
    .two-col-layout > tbody > tr > td { vertical-align: top; padding: 0; }
    .left-col { width: 52%; padding-right: 10px !important; }
    .right-col { width: 48%; }
    .payment-summary-table {
      width: 100%;
      border-collapse: collapse;
      border: 1px solid #D0D0D0;
      background-color: #fafaf9;
    }
    .payment-summary-table td { padding: 3px 7px; border-bottom: 1px solid #e2e8f0; }
    .net-amount-row {
      font-weight: 800;
      font-size: 11pt;
      background-color: #fff1f2;
      border-top: 1.5px solid #C0392B;
      border-bottom: 1.5px solid #C0392B;
    }
    .net-amount-row td { color: #C0392B; padding: 5px 7px; }
    .old-ornaments-container { margin: 6px 0; }
    .amount-in-words {
      width: 100%;
      margin: 6px 0 8px 0;
      padding: 5px 8px;
      background-color: #f8fafc;
      border: 1px solid #cbd5e1;
      border-left: 4px solid #C0392B;
      font-size: 9pt;
      font-weight: 700;
      color: #0f172a;
    }
    .bank-box { margin-bottom: 8px; font-size: 8.5pt; color: #475569; }
    .signature-row {
      width: 100%;
      border-top: 1px solid #cbd5e1;
      padding-top: 18px;
      margin-top: 10px;
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      font-size: 9pt;
      font-weight: 600;
    }
    .sign-col-left { text-align: left; width: 32%; }
    .sign-col-center { text-align: center; width: 36%; font-style: italic; color: #64748b; font-size: 8.5pt; }
    .sign-col-right { text-align: right; width: 32%; }
    .terms-section-12 {
      width: 100%;
      border-top: 1px solid #cbd5e1;
      margin-top: 8px;
      padding-top: 5px;
    }
    .terms-heading { font-size: 9pt; font-weight: 700; color: #1e293b; margin-bottom: 2px; }
    .terms-body { font-size: 8pt; color: #475569; white-space: pre-wrap; line-height: 1.35; }
  </style>
</head>
<body>
  ${isReprint ? '<div class="watermark">DUPLICATE</div>' : ''}

  <div class="container">
    <!-- SECTION 1: BLESSING HEADER ROW -->
    <div class="blessing-row">
      <span>|| श्री भगवतंप्रसन्न ||</span>
      <span>|| श्री गणेश प्रसन्न ||</span>
    </div>

    <!-- SECTION 2: GSTIN BAR (OMITTED FOR BILL OF SUPPLY — FIX-BILLOFSUPPLY-1) -->
    ${isTaxInvoice && firmGstin ? `<div class="gstin-bar">GSTIN: <strong>${escapeHtml(firmGstin)}</strong></div>` : ''}

    <!-- SECTION 3: SHOP TITLE BLOCK -->
    <div class="shop-title-block">
      <div class="doc-type-title">${docTitle}</div>
      <div class="firm-main-name">${escapeHtml(firmName)}</div>
      ${firmAddress ? `<div class="firm-address-line">${escapeHtml(firmAddress)}</div>` : ''}
      <div class="shop-meta-row">
        <div>${firmOwner ? `प्रोप्रा. ${escapeHtml(firmOwner)}` : ''}</div>
        <div>${firmPhones ? `Phone: ${escapeHtml(firmPhones)}` : ''}</div>
      </div>
    </div>

    <!-- SECTION 4: CUSTOMER + INVOICE DETAILS -->
    <table class="details-table">
      <tr>
        <td>
          <div class="section-label">Customer Details</div>
          <div class="detail-row"><strong>M/s / Shri:</strong> ${escapeHtml(customerName)}</div>
          <div class="detail-row"><strong>Address:</strong> ${escapeHtml(customerAddress)}</div>
          <div class="detail-row"><strong>Mobile:</strong> ${escapeHtml(customerMobile)}</div>
          ${isTaxInvoice ? `<div class="detail-row"><strong>GSTIN:</strong> ${escapeHtml(customerGstin)}</div>` : ''}
        </td>
        <td>
          <div class="section-label">Invoice Details</div>
          <div class="detail-row"><strong>Invoice No:</strong> ${escapeHtml(invoice.invoiceNumber || 'DRAFT')}</div>
          <div class="detail-row"><strong>Invoice Date:</strong> ${escapeHtml(formattedInvoiceDate)}</div>
          <div class="detail-row"><strong>Type:</strong> ${docTitle}</div>
        </td>
      </tr>
    </table>

    <!-- SECTION 5: ITEMS TABLE (AUTO-HEIGHT, MIN 5 ROWS) -->
    <table class="items-table">
      <thead>
        <tr>
          <th style="width:26px;">#</th>
          <th>Item Name / Description</th>
          <th style="width:76px;">HUID / SKU</th>
          <th style="width:48px;">HSN</th>
          <th class="col-right" style="width:64px;">Gross Wt</th>
          <th class="col-right" style="width:64px;">Net Wt</th>
          <th class="col-right" style="width:82px;">Rate</th>
          <th class="col-right" style="width:88px;">Taxable Amt</th>
        </tr>
      </thead>
      <tbody>${renderedItemRows.join('')}</tbody>
    </table>

    <!-- SECTION 6, 8, 9: TAX SUMMARY (TAX INVOICE ONLY), PAYMENTS & SUMMARY -->
    <table class="two-col-layout">
      <tbody>
        <tr>
          <td class="left-col">
            ${taxSummaryHtml}
            <div class="section-label">Payment Details</div>
            <table class="data-table sub-table">
              <thead>
                <tr>
                  <th style="width:25%;">Mode</th>
                  <th style="width:50%;">Reference / Notes</th>
                  <th class="col-right" style="width:25%;">Amount</th>
                </tr>
              </thead>
              <tbody>${paymentRowsHtml}</tbody>
            </table>
          </td>
          <td class="right-col">
            <table class="payment-summary-table">
              <tr>
                <td>Metal Value:</td>
                <td class="col-right">${currencySymbol}${formatPaise(totalMetalPaise)}</td>
              </tr>
              ${makingChargesPaise > 0 ? `<tr><td>Making Charges:</td><td class="col-right">${currencySymbol}${formatPaise(makingChargesPaise)}</td></tr>` : ''}
              ${stoneAmtPaise > 0 ? `<tr><td>Stone Charges:</td><td class="col-right">${currencySymbol}${formatPaise(stoneAmtPaise)}</td></tr>` : ''}
              ${discountPaise > 0 ? `<tr style="color:#15803d;"><td>Discount:</td><td class="col-right">-${currencySymbol}${formatPaise(discountPaise)}</td></tr>` : ''}
              <tr>
                <td><strong>Taxable Value:</strong></td>
                <td class="col-right"><strong>${currencySymbol}${formatPaise(taxableValuePaise)}</strong></td>
              </tr>
              ${isTaxInvoice ? `<tr><td>CGST (${formatBpsPercent(cgstBps)}):</td><td class="col-right">${currencySymbol}${formatPaise(cgstPaise)}</td></tr><tr><td>SGST (${formatBpsPercent(sgstBps)}):</td><td class="col-right">${currencySymbol}${formatPaise(sgstPaise)}</td></tr>` : ''}
              ${oldMetalDeductionPaise > 0 ? `<tr style="color:#15803d;"><td>Old Metal Exchange:</td><td class="col-right">-${currencySymbol}${formatPaise(oldMetalDeductionPaise)}</td></tr>` : ''}
              ${roundOffPaise !== 0 ? `<tr><td>Round Off:</td><td class="col-right">${roundOffPaise > 0 ? '+' : ''}${currencySymbol}${formatPaise(roundOffPaise)}</td></tr>` : ''}
              <tr class="net-amount-row">
                <td>Net Payable:</td>
                <td class="col-right">${currencySymbol}${formatPaise(netPayablePaise)}</td>
              </tr>
              <tr>
                <td>Amount Received:</td>
                <td class="col-right" style="font-weight:600;color:#15803d;">${currencySymbol}${formatPaise(totalReceivedPaise)}</td>
              </tr>
              <tr style="font-weight:700;color:${balanceDuePaise > 0 ? '#b91c1c' : '#15803d'};">
                <td>Balance Due:</td>
                <td class="col-right">${currencySymbol}${formatPaise(balanceDuePaise)}</td>
              </tr>
            </table>
          </td>
        </tr>
      </tbody>
    </table>

    <!-- SECTION 7: OLD ORNAMENTS TABLE (CONDITIONAL) -->
    ${oldOrnamentsHtml}

    <!-- SECTION 10: AMOUNT IN WORDS -->
    <div class="amount-in-words">
      <strong>Amount in Words:</strong> ${escapeHtml(resolvedAmountWords)}
    </div>

    ${
      defaultBank
        ? `<div class="bank-box"><strong>Bank Details:</strong> ${escapeHtml(defaultBank.bankName)} | A/C: ${escapeHtml(defaultBank.accountNumber)} | IFSC: ${escapeHtml(defaultBank.ifsc)}${defaultBank.branch ? ` | Branch: ${escapeHtml(defaultBank.branch)}` : ''}</div>`
        : ''
    }

    <!-- SECTION 11: SIGNATURE ROW -->
    <div class="signature-row">
      <div class="sign-col-left">
        <div>_______________________</div>
        <div style="margin-top:3px;">Customer's Signature</div>
      </div>
      <div class="sign-col-center">Visit Again, Thank You!</div>
      <div class="sign-col-right">
        <div>For <strong>${escapeHtml(firmName)}</strong></div>
        <div style="margin-top:20px;">Authorised Signatory</div>
      </div>
    </div>

    <!-- SECTION 12: CONDITIONAL TERMS & CONDITIONS (AFTER SIGNATURE ROW — FIX-INVOICE-PRINT-1) -->
    ${section12TermsHtml}
  </div>
</body>
</html>`.trim();
}
