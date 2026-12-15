import type { URDTemplateParams } from '../urdTemplate.types';

function stripGramSuffix(val: string | null | undefined): string {
  return String(val ?? '0.000').trim().replace(/\s*g$/i, '');
}

/**
 * URD Template 1: Standard A5 Landscape URD Purchase Bill (Phase 2 v2.59 STEP 12.13)
 * Displays Gross Wt (g), Purity (%), Fine Wt (g), Rate/g, Total Value, Amount in Words,
 * bank reference (if BANK/UPI), seller confirmation statement, and computer-generated footer.
 */
export function renderURDTemplate1(params: URDTemplateParams): string {
  const {
    urd,
    firm,
    bisLogoUri,
    firmLogoUri,
    symbol,
    grossGrams,
    fineGrams,
    grossValueRupees,
    adjustmentRupees,
    hasAdjustment,
    adjustmentSign,
    discountRupees,
    hasDiscount,
    totalRupees,
    rateRupees,
    words,
    formattedDate,
    idProofHtml,
    cashAmt,
    bankAmt,
    chequeAmt,
    upiAmt,
  } = params;

  const cleanGross = stripGramSuffix(grossGrams);
  const cleanFine = stripGramSuffix(fineGrams);

  const fullFirmAddress = [
    firm.addressLine1,
    firm.addressLine2,
    firm.city,
    firm.stateName
      ? firm.pincode
        ? `${firm.stateName} - ${firm.pincode}`
        : firm.stateName
      : firm.pincode,
  ]
    .filter((p) => p && String(p).trim().length > 0)
    .join(', ');

  const bankRefRow =
    urd.paymentMode !== 'CASH' && urd.bankAccountId
      ? `<tr><td>A/C / REF</td><td>${urd.bankAccountId}</td></tr>`
      : '';

  return `
<!DOCTYPE html>
<html lang="mr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
<title>URD Purchase Bill - ${urd.urdNumber || 'DRAFT'}</title>
<style>
  @import url('https://fonts.googleapis.com/css2?family=Tiro+Devanagari+Marathi&family=Poppins:wght@400;500;600;700&display=swap');
  @page {
    size: 210mm 148mm;
    size: A5 landscape;
    margin: 4mm;
  }
  body {
    font-family: 'Poppins', 'Tiro Devanagari Marathi', Arial, sans-serif;
    margin: 0;
    padding: 0;
    background: #fff;
    color: #000;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
    color-adjust: exact !important;
  }
  @media print {
    @page {
      size: 210mm 148mm;
      size: A5 landscape;
      margin: 4mm;
    }
    * {
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      color-adjust: exact !important;
    }
    .watermark {
      opacity: 0.25 !important;
      display: block !important;
      visibility: visible !important;
    }
  }
  .bill-container {
    width: 100%;
    max-width: 210mm;
    margin: 0 auto;
    border: 1.5px solid #000;
    box-sizing: border-box;
    position: relative;
    background: #fff;
    overflow: hidden;
  }
  .maroon-banner {
    background-color: #8b2538;
    color: #ffffff;
    padding: 8px 12px;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .banner-left {
    font-size: 8.5px;
    line-height: 1.3;
    width: 28%;
  }
  .banner-center {
    text-align: center;
    width: 44%;
  }
  .banner-center .voucher-title {
    font-size: 10px;
    letter-spacing: 1px;
    font-weight: bold;
    color: #f7d273;
  }
  .banner-center .firm-name-dev {
    font-family: 'Tiro Devanagari Marathi', serif;
    font-size: 24px;
    font-weight: bold;
    margin: 1px 0;
    line-height: 1.1;
  }
  .banner-center .firm-addr {
    font-size: 9px;
  }
  .banner-right {
    font-size: 8.5px;
    text-align: right;
    line-height: 1.3;
    width: 28%;
  }
  .cust-grid {
    display: flex;
    justify-content: space-between;
    padding: 6px 10px;
    border-bottom: 1px solid #000;
    font-size: 10px;
    background: transparent;
  }
  .cust-left, .cust-right {
    width: 48%;
  }
  .cust-row {
    display: flex;
    margin-bottom: 2px;
  }
  .cust-label {
    font-weight: bold;
    width: 85px;
  }
  .cust-val {
    font-weight: 500;
    padding-left: 4px;
  }
  table.items-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 9.5px;
    position: relative;
    z-index: 2;
  }
  table.items-table th {
    background-color: #e5e7eb;
    border-bottom: 1px solid #000;
    border-right: 1px solid #000;
    padding: 4px;
    font-weight: bold;
    color: #000;
    text-align: center;
  }
  table.items-table th:last-child {
    border-right: none;
  }
  table.items-table td {
    border-right: 1px solid #000;
    border-bottom: 1px solid #e5e7eb;
    padding: 4px;
    text-align: center;
    height: 18px;
  }
  table.items-table td:last-child {
    border-right: none;
  }
  .watermark {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    opacity: 0.22;
    text-align: center;
    pointer-events: none;
    z-index: 1;
    width: 100%;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .summary-grid {
    display: flex;
    border-top: 1px solid #000;
    font-size: 9.5px;
    position: relative;
    z-index: 2;
    background: transparent;
  }
  .summary-left {
    width: 55%;
    border-right: 1px solid #000;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .pay-table {
    width: 100%;
    border-collapse: collapse;
  }
  .pay-table td {
    padding: 3px 6px;
    border-bottom: 1px solid #e5e7eb;
  }
  .pay-table td:first-child {
    font-weight: bold;
    width: 40%;
    border-right: 1px solid #000;
  }
  .pay-table td:last-child {
    text-align: right;
  }
  .words-row {
    padding: 5px 8px;
    border-top: 1px solid #000;
    font-size: 9px;
    font-weight: bold;
  }
  .summary-right {
    width: 45%;
  }
  .totals-table {
    width: 100%;
    border-collapse: collapse;
  }
  .totals-table td {
    padding: 3px 6px;
    border-bottom: 1px solid #000;
  }
  .totals-table td:first-child {
    font-weight: bold;
    border-right: 1px solid #000;
    text-align: left;
  }
  .totals-table td:last-child {
    text-align: right;
    font-weight: bold;
  }
  .totals-table tr.highlight-net {
    background-color: #f9fafb;
  }
  .seller-confirm {
    padding: 4px 12px 0 12px;
    font-size: 8.5px;
    font-style: italic;
    color: #222;
    position: relative;
    z-index: 2;
  }
  .footer-row {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    padding: 6px 12px 4px 12px;
    font-size: 9.5px;
    font-weight: bold;
    background: transparent;
    position: relative;
    z-index: 2;
  }
  .legal-footer {
    border-top: 1px solid #e5e7eb;
    padding: 3px 12px;
    font-size: 7.5px;
    color: #444;
    display: flex;
    justify-content: space-between;
    position: relative;
    z-index: 2;
  }
</style>
</head>
<body>
  <div class="bill-container">

    <!-- WATERMARK -->
    <div class="watermark">
      ${
        firmLogoUri
          ? `
        <img src="${firmLogoUri}" alt="Watermark Logo" style="max-width: 260px; max-height: 150px; object-fit: contain; display: block; margin: 0 auto; opacity: 1; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;" />
      `
          : `
        <svg width="180" height="140" viewBox="0 0 200 200" fill="none" xmlns="http://www.w3.org/2000/svg">
          <circle cx="100" cy="100" r="90" stroke="#8b2538" stroke-width="2" stroke-dasharray="4 4" fill="none"/>
          <circle cx="100" cy="100" r="75" stroke="#8b2538" stroke-width="1.5" fill="none"/>
          <circle cx="100" cy="100" r="45" stroke="#8b2538" stroke-width="2" fill="none"/>
          <text x="100" y="118" font-size="52" fill="#8b2538" font-weight="bold" text-anchor="middle">${firm.name.charAt(0)}</text>
        </svg>
      `
      }
    </div>

    <!-- MAROON HEADER BANNER -->
    <div class="maroon-banner">
      <div class="banner-left">
        <div>Subject to ${firm.city || 'Local'} Jurisdiction</div>
        ${firm.gstin ? `<div style="font-weight: bold; margin-top: 1px;">GSTIN ${firm.gstin}</div>` : ''}
        ${bisLogoUri ? `<div style="margin-top: 4px;"><img src="${bisLogoUri}" alt="BIS Logo" style="max-height: 38px; max-width: 60px; object-fit: contain;" /></div>` : ''}
      </div>
      <div class="banner-center">
        <div class="voucher-title">URD PURCHASE BILL</div>
        <div class="firm-name-dev">${firm.name}</div>
        <div class="firm-addr" style="color: #f7d273; font-size: 10px; font-weight: 500; margin-top: 2px;">${fullFirmAddress}</div>
      </div>
      <div class="banner-right">
        <div style="font-weight: bold; font-size: 10.5px; color: #f7d273;">प्रोप्रा. ${firm.proprietor || firm.name}</div>
        <div style="font-weight: 500;">Mo. ${firm.phone1}</div>
        ${firm.phone2 ? `<div style="font-weight: 500;">${firm.phone2}</div>` : ''}
      </div>
    </div>

    <!-- CUSTOMER & BILL DETAILS -->
    <div class="cust-grid">
      <div class="cust-left">
        <div class="cust-row"><span class="cust-label">Name:</span><span class="cust-val">${urd.customerName}</span></div>
        <div class="cust-row"><span class="cust-label">Address:</span><span class="cust-val">${urd.customerAddress || '-'}</span></div>
        <div class="cust-row"><span class="cust-label">Mob:</span><span class="cust-val">${urd.customerMobile || '-'}</span></div>
        ${idProofHtml}
      </div>
      <div class="cust-right" style="text-align: right;">
        <div class="cust-row" style="justify-content: flex-end;"><span class="cust-label" style="text-align: right; width: auto; margin-right: 4px;">Date:</span><span class="cust-val">${formattedDate}</span></div>
        <div class="cust-row" style="justify-content: flex-end;"><span class="cust-label" style="text-align: right; width: auto; margin-right: 4px;">URD No.:</span><span class="cust-val">${urd.urdNumber || 'DRAFT'}</span></div>
      </div>
    </div>

    <!-- TABLE OF ITEMS (STEP 12.13: Description, Gross Wt, Purity, Fine Wt, Rate/g, Total) -->
    <table class="items-table">
      <thead>
        <tr>
          <th style="width: 4%;">#</th>
          <th style="width: 28%;">Description</th>
          <th style="width: 8%;">HSN</th>
          <th style="width: 12%;">Gross Wt (g)</th>
          <th style="width: 10%;">Purity (%)</th>
          <th style="width: 12%;">Fine Wt (g)</th>
          <th style="width: 13%;">Rate (${symbol}/g)</th>
          <th style="width: 13%;">Amount (${symbol})</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>1</td>
          <td style="text-align: left; font-weight: 600;">OLD ${urd.metalType} ORNAMENT (${urd.purityPercent}%)</td>
          <td>7113</td>
          <td>${cleanGross} g</td>
          <td>${urd.purityPercent}%</td>
          <td>${cleanFine} g</td>
          <td>${symbol}${rateRupees}</td>
          <td style="font-weight: bold;">${symbol}${hasAdjustment || hasDiscount ? grossValueRupees : totalRupees}</td>
        </tr>
      </tbody>
    </table>

    <!-- SUMMARY & TOTALS SECTION -->
    <div class="summary-grid">
      <div class="summary-left">
        <table class="pay-table">
          <tr><td>CASH</td><td>${symbol}${cashAmt}</td></tr>
          <tr><td>NEFT / BANK</td><td>${symbol}${bankAmt}</td></tr>
          <tr><td>CHEQUE</td><td>${symbol}${chequeAmt}</td></tr>
          <tr><td>UPI/MOBILE</td><td>${symbol}${upiAmt}</td></tr>
          ${bankRefRow}
        </table>
        <div class="words-row">
          Amt. In Words : <span style="font-weight: normal;">${words}</span>
        </div>
      </div>
      <div class="summary-right">
        <table class="totals-table">
          ${
            hasAdjustment
              ? `
            <tr><td>GROSS TOTAL</td><td>${symbol}${grossValueRupees}</td></tr>
            <tr><td>Round Off</td><td>0.00</td></tr>
            <tr><td>Adjusted Amount</td><td>${adjustmentSign || '+'}${symbol}${adjustmentRupees}</td></tr>
          `
              : hasDiscount
                ? `
            <tr><td>GROSS TOTAL</td><td>${symbol}${grossValueRupees}</td></tr>
            <tr><td>Round Off</td><td>0.00</td></tr>
            <tr><td>Less: Discount</td><td>-${symbol}${discountRupees}</td></tr>
          `
                : `
            <tr><td>GROSS TOTAL</td><td>${symbol}${grossValueRupees}</td></tr>
            <tr><td>Round Off</td><td>0.00</td></tr>
          `
          }
          <tr class="highlight-net"><td>NET AMOUNT</td><td>${symbol}${totalRupees}</td></tr>
          <tr><td>AMT PAID</td><td>${symbol}${totalRupees}</td></tr>
          <tr><td>BALANCE</td><td>${symbol}0.00</td></tr>
        </table>
      </div>
    </div>

    <!-- STEP 12.13 SELLER CONFIRMATION & SIGNATURES -->
    <div class="seller-confirm">
      I confirm that I have sold the above article(s) and received the stated amount.
    </div>
    <div class="footer-row" style="margin-top: 22px; padding-top: 6px;">
      <div style="min-height: 40px; display: flex; flex-direction: column; justify-content: space-between;">
        <div style="border-top: 1px dotted #000; width: 130px; margin-bottom: 3px;"></div>
        <div>Seller Signature (${urd.customerName})</div>
      </div>
      <div style="font-size: 11px; font-weight: bold; align-self: flex-end; margin-bottom: 4px;">! Thank You !</div>
      <div style="min-height: 40px; display: flex; flex-direction: column; justify-content: space-between; text-align: right;">
        <div>तर्फे : ${firm.name}</div>
        <div style="margin-top: 20px;">Authorized Signatory</div>
      </div>
    </div>

    <div class="legal-footer">
      <span>This is a computer-generated URD Purchase Bill.</span>
      <span>${fullFirmAddress}</span>
    </div>

  </div>
</body>
</html>`;
}
