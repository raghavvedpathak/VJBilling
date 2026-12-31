// db/schema/phase3_money_truth.ts — Phase 3 Money Truth Layer Schema
// Aligned with VJ Billing Phase 3 Specification v5.80 (Phase 1 v8.2 + Phase 2 v2.66)

import {
  sqliteTable,
  text,
  integer,
  real,
  index,
  uniqueIndex,
  check,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
import { firms, financialYears } from './phase1_core';
import { items } from './phase2_inventory';

// =============================================================================
// TABLE: rate_engine_config (Step RE)
// ID format: '{firmId}_rate_config' — one row per firm (INSERT OR REPLACE).
// All rates stored in INTEGER PAISE. No floats, no rupees.
// =============================================================================

export const rateEngineConfig = sqliteTable(
  'rate_engine_config',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id')
      .notNull()
      .references(() => firms.id),
    gold24BasePer10gPaise: integer('gold_24_base_per_10g_paise').notNull(),
    gold22BasePer10gPaise: integer('gold_22_base_per_10g_paise').notNull(),
    goldCashPer10gPaise: integer('gold_cash_per_10g_paise').notNull(),
    silverCashPerKgPaise: integer('silver_cash_per_kg_paise').notNull(),
    lastUpdatedAt: text('last_updated_at').notNull(),
  },
  (table) => ({
    idxRateEngineConfigFirm: uniqueIndex('idx_rate_engine_config_firm').on(table.firmId),
  })
);

// =============================================================================
// TABLE: customers (Step 1 — Customer Master)
// fyId is nullable best-effort metadata (FIX-CUSTOMER-FYID-1 v5.53).
// Soft delete via isDeleted; hard delete permitted only when countTransactions() = 0.
// =============================================================================

export const customers = sqliteTable(
  'customers',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id')
      .notNull()
      .references(() => firms.id),
    fyId: text('fy_id').references(() => financialYears.id),
    name: text('name').notNull(),
    mobile: text('mobile'),
    gstin: text('gstin'),
    address: text('address'),
    aadhaarNumber: text('aadhaar_number'),
    panNumber: text('pan_number'),
    isDeleted: integer('is_deleted').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => ({
    idxCustomersFirmName: index('idx_customers_firm_name')
      .on(table.firmId, table.name)
      .where(sql`is_deleted = 0`),
    idxCustomersFirmMobile: index('idx_customers_firm_mobile')
      .on(table.firmId, table.mobile)
      .where(sql`is_deleted = 0`),
  })
);

// =============================================================================
// TABLE: suppliers (Step 2 — Supplier Master)
// Types locked to SUPPLIER | REFINERY | VENDOR (KARIGAR is separate).
// Soft deactivation via isArchived (FIX-SUPPLIER-SEARCH-COL-1 v5.52).
// =============================================================================

export const suppliers = sqliteTable(
  'suppliers',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id')
      .notNull()
      .references(() => firms.id),
    name: text('name').notNull(),
    mobile: text('mobile'),
    gstin: text('gstin'),
    address: text('address'),
    type: text('type', { enum: ['SUPPLIER', 'REFINERY', 'VENDOR'] })
      .notNull()
      .default('SUPPLIER'),
    bankName: text('bank_name'),
    bankAccount: text('bank_account'),
    ifsc: text('ifsc'),
    isArchived: integer('is_archived').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => ({
    idxSuppliersFirmName: index('idx_suppliers_firm_name')
      .on(table.firmId, table.name)
      .where(sql`is_archived = 0`),
  })
);

// =============================================================================
// TABLE: karigar (Step 3 — Karigar Master)
// Independent party entity with cross-FY dual ledger (GOLD & SILVER separate).
// NOTE: allowedWastagePct / wastageType / wastageFixedMg are added at SQL level
// by Phase 4 migration 0006_phase4_gold_intelligence.sql (P4-M5) and preserved
// here for Phase 4 TypeScript compatibility; excluded from KARIGAR_EDITABLE.
// =============================================================================

export const karigar = sqliteTable(
  'karigar',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id')
      .notNull()
      .references(() => firms.id),
    name: text('name').notNull(),
    mobile: text('mobile'),
    address: text('address'),
    speciality: text('speciality'),
    bankName: text('bank_name'),
    bankAccount: text('bank_account'),
    ifsc: text('ifsc'),
    allowedWastagePct: real('allowed_wastage_pct').notNull().default(0.0),
    wastageType: text('wastage_type', { enum: ['PERCENT', 'FIXED_MG'] })
      .notNull()
      .default('PERCENT'),
    wastageFixedMg: integer('wastage_fixed_mg'),
    isArchived: integer('is_archived').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => ({
    idxKarigarFirmArchived: index('idx_karigar_firm_archived').on(table.firmId, table.isArchived),
  })
);

// =============================================================================
// TABLE: karigar_ledger (Step 3 / 3A–3D — Append-Only Dual Ledger)
// Phase 3 writes: LABOUR_PAID, METAL_SETTLED_AS_MONEY,
//                 METAL_CREDIT_PAID_FINE, METAL_CREDIT_PAID_CASH.
// Phase 4 writes: METAL_OUT, METAL_IN, METAL_OUT_REVERSAL,
//                 LABOUR_IN_METAL, LABOUR_PAYABLE.
// FIX-P3-KMETAL-1 (v5.75): metal required on all metal rows; NULL on money rows.
// =============================================================================

export const karigarLedger = sqliteTable(
  'karigar_ledger',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id')
      .notNull()
      .references(() => firms.id),
    fyId: text('fy_id').references(() => financialYears.id),
    karigarId: text('karigar_id')
      .notNull()
      .references(() => karigar.id),
    type: text('type', {
      enum: [
        'METAL_OUT',
        'METAL_IN',
        'LABOUR_PAYABLE',
        'LABOUR_PAID',
        'METAL_SETTLED_AS_MONEY',
        'LABOUR_IN_METAL',
        'METAL_OUT_REVERSAL',
        'METAL_CREDIT_PAID_FINE',
        'METAL_CREDIT_PAID_CASH',
      ],
    }).notNull(),
    weightMg: integer('weight_mg').notNull().default(0),
    purityPct: real('purity_pct').notNull().default(0),
    metal: text('metal', { enum: ['GOLD', 'SILVER'] }),
    amountPaise: integer('amount_paise').notNull().default(0),
    moneyMode: text('money_mode', { enum: ['CASH', 'BANK', 'UPI'] }),
    bankAccountId: text('bank_account_id'),
    paymentDate: text('payment_date'),
    ratePaisePerGram: integer('rate_paise_per_gram').notNull().default(0),
    isManualRate: integer('is_manual_rate').notNull().default(0),
    linkedEntityId: text('linked_entity_id'),
    linkedJobWorkId: text('linked_job_work_id'),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
  },
  (table) => ({
    chkKarigarLedgerMetal: check(
      'chk_karigar_ledger_metal',
      sql`type IN ('LABOUR_PAYABLE','LABOUR_PAID') OR (metal IS NOT NULL AND metal IN ('GOLD','SILVER'))`
    ),
    idxKarigarLedgerFirmKarigar: index('idx_karigar_ledger_firm_karigar').on(
      table.firmId,
      table.karigarId,
      table.type
    ),
    idxKarigarLedgerFirmType: index('idx_karigar_ledger_firm_type').on(
      table.firmId,
      table.type,
      table.karigarId
    ),
    idxKarigarLedgerJobWork: index('idx_karigar_ledger_job_work')
      .on(table.linkedJobWorkId)
      .where(sql`linked_job_work_id IS NOT NULL`),
  })
);

// =============================================================================
// TABLE: invoice_number_config (Step 4 — Sole Phase 3 Sequence Store)
// One row per (firmId, fyId, docType). Independent per FY and docType.
// =============================================================================

export const invoiceNumberConfig = sqliteTable(
  'invoice_number_config',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id')
      .notNull()
      .references(() => firms.id),
    fyId: text('fy_id')
      .notNull()
      .references(() => financialYears.id),
    docType: text('doc_type', {
      enum: ['SALE', 'PURCHASE', 'REC', 'CN', 'DN', 'EST', 'BKG', 'RFV'],
    }).notNull(),
    prefix: text('prefix').notNull(),
    lastSequence: integer('last_sequence').notNull().default(0),
    allowManualOverride: integer('allow_manual_override').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => ({
    idxInvoiceNumberConfigKey: uniqueIndex('idx_invoice_number_config_key').on(
      table.firmId,
      table.fyId,
      table.docType
    ),
  })
);

// =============================================================================
// TABLE: invoice_print_settings (Step 4 — Print Preferences Only)
// ID format: '{firmId}_print_settings'. Zero impact on accounting truth.
// =============================================================================

export const invoicePrintSettings = sqliteTable(
  'invoice_print_settings',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id')
      .notNull()
      .references(() => firms.id),
    paperSize: text('paper_size', { enum: ['A4', 'A5'] })
      .notNull()
      .default('A5'),
    orientation: text('orientation', { enum: ['PORTRAIT', 'LANDSCAPE'] })
      .notNull()
      .default('LANDSCAPE'),
    showTermsAndConditions: integer('show_terms_and_conditions').notNull().default(0),
    termsAndConditionsText: text('terms_and_conditions_text').notNull().default(''),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => ({
    idxInvoicePrintSettingsFirm: index('idx_invoice_print_settings_firm').on(table.firmId),
  })
);

// =============================================================================
// TABLE: metal_bookings (Step 11E — Metal Rate Booking, FEAT-RATEBOOK-1 v5.70)
// Append-only booking headers. Open quantity & status are derived from events.
// =============================================================================

export const metalBookings = sqliteTable(
  'metal_bookings',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id')
      .notNull()
      .references(() => firms.id),
    fyId: text('fy_id')
      .notNull()
      .references(() => financialYears.id),
    bookingNumber: text('booking_number').notNull(),
    partyType: text('party_type', { enum: ['CUSTOMER', 'SUPPLIER'] }).notNull(),
    partyId: text('party_id').notNull(),
    metal: text('metal', { enum: ['GOLD', 'SILVER'] }).notNull(),
    fineWeightMg: integer('fine_weight_mg').notNull(),
    rateBasis: text('rate_basis', { enum: ['CASH', 'PLUS_GST'] }).notNull(),
    ratePaisePerGram: integer('rate_paise_per_gram').notNull(),
    taxGroupId: text('tax_group_id'),
    bookingDate: text('booking_date').notNull(),
    dueDate: text('due_date'),
    linkedBookingId: text('linked_booking_id').references(
      (): AnySQLiteColumn => metalBookings.id
    ),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
  },
  (table) => ({
    idxBookingFirmNumber: uniqueIndex('idx_booking_firm_number').on(
      table.firmId,
      table.bookingNumber
    ),
    idxBookingParty: index('idx_booking_party').on(
      table.firmId,
      table.partyType,
      table.partyId
    ),
  })
);

// =============================================================================
// TABLE: metal_booking_events (Step 11E — Append-Only Booking Fulfil/Cancel)
// =============================================================================

export const metalBookingEvents = sqliteTable(
  'metal_booking_events',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id')
      .notNull()
      .references(() => firms.id),
    bookingId: text('booking_id')
      .notNull()
      .references(() => metalBookings.id),
    type: text('type', { enum: ['FULFILLED', 'CANCELLED'] }).notNull(),
    fineWeightMg: integer('fine_weight_mg').notNull(),
    saleInvoiceId: text('sale_invoice_id'),
    saleInvoiceItemId: text('sale_invoice_item_id'),
    purchaseInvoiceId: text('purchase_invoice_id'),
    eventDate: text('event_date').notNull(),
    reason: text('reason'),
    createdAt: text('created_at').notNull(),
  },
  (table) => ({
    idxBookingEvents: index('idx_booking_events').on(table.bookingId),
  })
);

// =============================================================================
// TABLE: sale_invoices (Step 6 — Sale Invoice Domain Model)
// State machine: DRAFT -> POSTED -> VOID (VOID only when all lines credited).
// customerId nullable on DRAFT; CUSTOMER_REQUIRED enforced at POST (v5.73).
// Whole-value single taxGroupId + taxableValuePaise (FIX-GST-WHOLEVALUE-1 v5.55).
// =============================================================================

export const saleInvoices = sqliteTable(
  'sale_invoices',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id')
      .notNull()
      .references(() => firms.id),
    fyId: text('fy_id')
      .notNull()
      .references(() => financialYears.id),
    customerId: text('customer_id').references(() => customers.id),
    invoiceNumber: text('invoice_number'),
    invoiceDate: text('invoice_date').notNull(),
    status: text('status', { enum: ['DRAFT', 'POSTED', 'VOID'] })
      .notNull()
      .default('DRAFT'),
    metalRatePaisePerGram: integer('metal_rate_paise_per_gram').notNull(),
    silverRatePaisePerGram: integer('silver_rate_paise_per_gram'),
    isManualRate: integer('is_manual_rate').notNull().default(0),
    makingChargesMode: text('making_charges_mode', { enum: ['FLAT', 'PER_GRAM'] })
      .notNull()
      .default('FLAT'),
    makingChargesPaise: integer('making_charges_paise').notNull().default(0),
    makingRatePerGramPaise: integer('making_rate_per_gram_paise').notNull().default(0),
    taxableValuePaise: integer('taxable_value_paise').notNull().default(0),
    taxGroupId: text('tax_group_id'),
    cgstPaise: integer('cgst_paise').notNull().default(0),
    sgstPaise: integer('sgst_paise').notNull().default(0),
    stoneAmtPaise: integer('stone_amt_paise').notNull().default(0),
    oldMetalDeductionPaise: integer('old_metal_deduction_paise').notNull().default(0),
    discountPaise: integer('discount_paise').notNull().default(0),
    roundOffPaise: integer('round_off_paise').notNull().default(0),
    netPayablePaise: integer('net_payable_paise').notNull().default(0),
    oldMetalLinesJson: text('old_metal_lines_json'),
    snapshotJson: text('snapshot_json'),
    invoiceType: text('invoice_type', { enum: ['TAX_INVOICE', 'BILL_OF_SUPPLY'] }),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
    postedAt: text('posted_at'),
  },
  (table) => ({
    idxSaleInvoicesFirmStatus: index('idx_sale_invoices_firm_status').on(
      table.firmId,
      table.status
    ),
    idxSaleInvoicesFirmCustomer: index('idx_sale_invoices_firm_customer').on(
      table.firmId,
      table.customerId
    ),
    idxSaleInvoicesFirmFyDate: index('idx_sale_invoices_firm_fy_date').on(
      table.firmId,
      table.fyId,
      table.invoiceDate
    ),
    idxSaleInvoicesFirmNumber: uniqueIndex('idx_sale_invoices_firm_number')
      .on(table.firmId, table.invoiceNumber)
      .where(sql`invoice_number IS NOT NULL`),
  })
);

// =============================================================================
// TABLE: sale_invoice_items (Step 6 — Immutable Post-Time Line Snapshots)
// Supports SERIALIZED_ITEM and LOOSE_LOT lines + optional rate booking linkage.
// =============================================================================

export const saleInvoiceItems = sqliteTable(
  'sale_invoice_items',
  {
    id: text('id').primaryKey(),
    invoiceId: text('invoice_id')
      .notNull()
      .references(() => saleInvoices.id, { onDelete: 'cascade' }),
    stockLotId: text('stock_lot_id').notNull(),
    sku: text('sku'),
    itemName: text('item_name').notNull(),
    metal: text('metal').notNull(),
    purityPct: real('purity_pct').notNull(),
    grossWeightMg: integer('gross_weight_mg'),
    stoneWeightMg: integer('stone_weight_mg').default(0),
    netWeightMg: integer('net_weight_mg'),
    fineWeightMg: integer('fine_weight_mg'),
    hsnCode: text('hsn_code'),
    huid: text('huid'),
    stoneAmountPaise: integer('stone_amount_paise').notNull().default(0),
    metalValuePaise: integer('metal_value_paise').notNull().default(0),
    makingChargesPaise: integer('making_charges_paise').notNull().default(0),
    lineDiscountPaise: integer('line_discount_paise').notNull().default(0),
    lineGstPaise: integer('line_gst_paise').notNull().default(0),
    lineTotalPaise: integer('line_total_paise').notNull().default(0),
    taxGroupId: text('tax_group_id'),
    metalRatePaisePerGram: integer('metal_rate_paise_per_gram'),
    bookingId: text('booking_id').references(() => metalBookings.id),
    bookedFineMg: integer('booked_fine_mg').notNull().default(0),
    bookedMetalValuePaise: integer('booked_metal_value_paise').notNull().default(0),
    lineType: text('line_type', { enum: ['SERIALIZED_ITEM', 'LOOSE_LOT'] })
      .notNull()
      .default('SERIALIZED_ITEM'),
    qtySold: integer('qty_sold'),
    weightSoldMg: integer('weight_sold_mg'),
  },
  (table) => ({
    idxSiiInvoice: index('idx_sii_invoice').on(table.invoiceId),
    idxSiiStockLot: index('idx_sii_stock_lot').on(table.stockLotId),
    idxSiiTaxGroup: index('idx_sii_tax_group')
      .on(table.taxGroupId)
      .where(sql`tax_group_id IS NOT NULL`),
  })
);

// =============================================================================
// TABLE: estimate_invoices (Step 7B — Non-Binding Quotations)
// =============================================================================

export const estimateInvoices = sqliteTable(
  'estimate_invoices',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id')
      .notNull()
      .references(() => firms.id),
    fyId: text('fy_id')
      .notNull()
      .references(() => financialYears.id),
    customerId: text('customer_id').references(() => customers.id),
    estimateNumber: text('estimate_number'),
    estimateDate: text('estimate_date').notNull(),
    status: text('status', { enum: ['DRAFT', 'SAVED', 'CONVERTED', 'EXPIRED'] })
      .notNull()
      .default('DRAFT'),
    metalRatePaisePerGram: integer('metal_rate_paise_per_gram').notNull(),
    silverRatePaisePerGram: integer('silver_rate_paise_per_gram'),
    isManualRate: integer('is_manual_rate').notNull().default(0),
    makingChargesMode: text('making_charges_mode', { enum: ['FLAT', 'PER_GRAM'] })
      .notNull()
      .default('FLAT'),
    makingChargesPaise: integer('making_charges_paise').notNull().default(0),
    makingRatePerGramPaise: integer('making_rate_per_gram_paise').notNull().default(0),
    discountPaise: integer('discount_paise').notNull().default(0),
    taxGroupId: text('tax_group_id'),
    netPayablePaise: integer('net_payable_paise').notNull().default(0),
    notes: text('notes'),
    convertedInvoiceId: text('converted_invoice_id').references(() => saleInvoices.id),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => ({
    idxEstimateInvoicesFirmStatus: index('idx_estimate_invoices_firm_status').on(
      table.firmId,
      table.status
    ),
  })
);

// =============================================================================
// TABLE: estimate_items (Step 7B — Estimate Line Items)
// =============================================================================

export const estimateItems = sqliteTable(
  'estimate_items',
  {
    id: text('id').primaryKey(),
    estimateId: text('estimate_id')
      .notNull()
      .references(() => estimateInvoices.id, { onDelete: 'cascade' }),
    stockLotId: text('stock_lot_id').notNull(),
    sku: text('sku'),
    itemName: text('item_name').notNull(),
    metal: text('metal').notNull(),
    purityPct: real('purity_pct').notNull(),
    grossWeightMg: integer('gross_weight_mg'),
    netWeightMg: integer('net_weight_mg'),
    fineWeightMg: integer('fine_weight_mg'),
    hsnCode: text('hsn_code'),
    stoneAmountPaise: integer('stone_amount_paise').notNull().default(0),
    lineType: text('line_type', { enum: ['SERIALIZED_ITEM', 'LOOSE_LOT'] })
      .notNull()
      .default('SERIALIZED_ITEM'),
    qtySold: integer('qty_sold'),
    weightSoldMg: integer('weight_sold_mg'),
    metalValuePaise: integer('metal_value_paise').notNull().default(0),
    makingChargesPaise: integer('making_charges_paise').notNull().default(0),
    lineTotalPaise: integer('line_total_paise').notNull().default(0),
  },
  (table) => ({
    idxEstimateItemsEstimate: index('idx_estimate_items_estimate').on(table.estimateId),
  })
);

// =============================================================================
// TABLE: ledger_entries (Step 10 — Append-Only Financial Truth Ledger)
// Balances are NEVER stored; always derived via AccountingTruthService.
// =============================================================================

export const ledgerEntries = sqliteTable(
  'ledger_entries',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id')
      .notNull()
      .references(() => firms.id),
    fyId: text('fy_id')
      .notNull()
      .references(() => financialYears.id),
    partyId: text('party_id').notNull(),
    partyType: text('party_type', { enum: ['CUSTOMER', 'SUPPLIER'] }).notNull(),
    type: text('type', { enum: ['DEBIT', 'CREDIT'] }).notNull(),
    amountPaise: integer('amount_paise').notNull(),
    linkedEntityType: text('linked_entity_type', {
      enum: ['INVOICE', 'PAYMENT', 'CREDIT_NOTE', 'DEBIT_NOTE', 'SUPPLIER_METAL_PAYMENT'],
    }).notNull(),
    linkedEntityId: text('linked_entity_id').notNull(),
    description: text('description'),
    createdAt: text('created_at').notNull(),
  },
  (table) => ({
    idxLedgerEntriesFirmParty: index('idx_ledger_entries_firm_party').on(
      table.firmId,
      table.partyId
    ),
    idxLedgerEntriesLinked: index('idx_ledger_entries_linked').on(
      table.linkedEntityType,
      table.linkedEntityId
    ),
  })
);

// =============================================================================
// TABLE: payments (Step 11 / 11B–11E / 12A–12B — Append-Only Money Movements)
// linkedRefineryBatchId is plain TEXT (no DB FK to Phase 4 refinery_batches).
// =============================================================================

export const payments = sqliteTable(
  'payments',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id')
      .notNull()
      .references(() => firms.id),
    fyId: text('fy_id')
      .notNull()
      .references(() => financialYears.id),
    partyId: text('party_id').notNull(),
    partyType: text('party_type', { enum: ['CUSTOMER', 'SUPPLIER'] }).notNull(),
    type: text('type', { enum: ['MONEY_IN', 'MONEY_OUT'] }).notNull(),
    amountPaise: integer('amount_paise').notNull(),
    mode: text('mode', { enum: ['CASH', 'BANK', 'UPI'] }).notNull(),
    bankAccountId: text('bank_account_id'),
    status: text('status', { enum: ['PAID', 'PENDING'] })
      .notNull()
      .default('PAID'),
    reason: text('reason'),
    linkedInvoiceId: text('linked_invoice_id'),
    linkedPaymentId: text('linked_payment_id').references((): AnySQLiteColumn => payments.id),
    reversesPaymentId: text('reverses_payment_id').references((): AnySQLiteColumn => payments.id),
    linkedRefineryBatchId: text('linked_refinery_batch_id'),
    receiptNumber: text('receipt_number'),
    linkedBookingId: text('linked_booking_id').references(() => metalBookings.id),
    reference: text('reference'),
    paymentDate: text('payment_date'),
    refundVoucherNumber: text('refund_voucher_number'),
    refundOfPaymentId: text('refund_of_payment_id').references((): AnySQLiteColumn => payments.id),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
  },
  (table) => ({
    idxPaymentsFirmParty: index('idx_payments_firm_party').on(
      table.firmId,
      table.partyId,
      table.partyType
    ),
    idxPaymentsLinkedInvoice: index('idx_payments_linked_invoice')
      .on(table.linkedInvoiceId)
      .where(sql`linked_invoice_id IS NOT NULL`),
    idxPaymentsFirmTypeStatus: index('idx_payments_firm_type_status').on(
      table.firmId,
      table.type,
      table.status
    ),
    idxPaymentsLinkedPayment: index('idx_payments_linked_payment')
      .on(table.linkedPaymentId)
      .where(sql`linked_payment_id IS NOT NULL`),
    idxPaymentsFirmReceipt: uniqueIndex('idx_payments_firm_receipt')
      .on(table.firmId, table.receiptNumber)
      .where(sql`receipt_number IS NOT NULL`),
    idxPaymentsBooking: index('idx_payments_booking')
      .on(table.linkedBookingId)
      .where(sql`linked_booking_id IS NOT NULL`),
  })
);

// =============================================================================
// TABLE: supplier_metal_payments (Step 11A / 11C — Append-Only Supplier Payments)
// Supports money-only, metal-only, mixed, fromFineStock (v5.69), legacy sourceLotId,
// linkedBookingId (v5.70), and append-only reversals (reversesPaymentId, v5.66).
// =============================================================================

export const supplierMetalPayments = sqliteTable(
  'supplier_metal_payments',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id')
      .notNull()
      .references(() => firms.id),
    fyId: text('fy_id')
      .notNull()
      .references(() => financialYears.id),
    supplierId: text('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    paymentDate: text('payment_date').notNull(),
    metalWeightMg: integer('metal_weight_mg').notNull().default(0),
    metalPurityPct: real('metal_purity_pct').notNull().default(0),
    metalFineWeightMg: integer('metal_fine_weight_mg').notNull().default(0),
    metalRatePaisePerGram: integer('metal_rate_paise_per_gram').notNull().default(0),
    metalValuePaise: integer('metal_value_paise').notNull().default(0),
    moneyAmountPaise: integer('money_amount_paise').notNull().default(0),
    moneyMode: text('money_mode', { enum: ['CASH', 'BANK', 'UPI'] }),
    bankAccountId: text('bank_account_id'),
    totalValuePaise: integer('total_value_paise').notNull(),
    linkedPurchaseInvoiceId: text('linked_purchase_invoice_id'),
    sourceLotId: text('source_lot_id'),
    fromFineStock: integer('from_fine_stock').notNull().default(0),
    fineStockMovementId: text('fine_stock_movement_id'),
    metal: text('metal', { enum: ['GOLD', 'SILVER'] }),
    linkedBookingId: text('linked_booking_id').references(() => metalBookings.id),
    reference: text('reference'),
    reversesPaymentId: text('reverses_payment_id').references(
      (): AnySQLiteColumn => supplierMetalPayments.id
    ),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
  },
  (table) => ({
    idxSmpFirmSupplier: index('idx_smp_firm_supplier').on(table.firmId, table.supplierId),
    idxSmpInvoice: index('idx_smp_invoice')
      .on(table.linkedPurchaseInvoiceId)
      .where(sql`linked_purchase_invoice_id IS NOT NULL`),
  })
);

// =============================================================================
// TABLE: credit_notes (Step 13 — Full & Cumulative Partial Credit Notes)
// =============================================================================

export const creditNotes = sqliteTable(
  'credit_notes',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id')
      .notNull()
      .references(() => firms.id),
    fyId: text('fy_id')
      .notNull()
      .references(() => financialYears.id),
    originalInvoiceId: text('original_invoice_id')
      .notNull()
      .references(() => saleInvoices.id),
    cnNumber: text('cn_number').notNull(),
    cnDate: text('cn_date').notNull(),
    reason: text('reason').notNull(),
    returnedItemIds: text('returned_item_ids').notNull(),
    creditAmountPaise: integer('credit_amount_paise').notNull(),
    taxableValuePaise: integer('taxable_value_paise').notNull().default(0),
    cgstPaise: integer('cgst_paise').notNull().default(0),
    sgstPaise: integer('sgst_paise').notNull().default(0),
    isPartial: integer('is_partial').notNull().default(0),
    remainingOldMetalCreditPaise: integer('remaining_old_metal_credit_paise').notNull().default(0),
    status: text('status', { enum: ['POSTED'] })
      .notNull()
      .default('POSTED'),
    createdAt: text('created_at').notNull(),
  },
  (table) => ({
    idxCreditNotesInvoice: index('idx_credit_notes_invoice').on(table.originalInvoiceId),
    idxCreditNotesFirmFy: index('idx_credit_notes_firm_fy').on(table.firmId, table.fyId),
  })
);

// =============================================================================
// TABLE: debit_notes (Step 14 — Underbilling Correction, POSTED-Only)
// FIX-DN-COLUMNS-1 (v5.52): No customerId column (reached via originalInvoiceId).
// FIX-P3-NOTEGST-1 (v5.73): taxableValuePaise, cgstPaise, sgstPaise added.
// =============================================================================

export const debitNotes = sqliteTable(
  'debit_notes',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id')
      .notNull()
      .references(() => firms.id),
    fyId: text('fy_id')
      .notNull()
      .references(() => financialYears.id),
    originalInvoiceId: text('original_invoice_id')
      .notNull()
      .references(() => saleInvoices.id),
    dnNumber: text('dn_number').notNull(),
    entryDate: text('entry_date').notNull(),
    reason: text('reason').notNull(),
    additionalAmountPaise: integer('additional_amount_paise').notNull(),
    taxableValuePaise: integer('taxable_value_paise').notNull().default(0),
    cgstPaise: integer('cgst_paise').notNull().default(0),
    sgstPaise: integer('sgst_paise').notNull().default(0),
    status: text('status', { enum: ['POSTED'] })
      .notNull()
      .default('POSTED'),
    createdAt: text('created_at').notNull(),
  },
  (table) => ({
    idxDebitNotesFirmStatus: index('idx_debit_notes_firm_status').on(table.firmId, table.status),
  })
);

// =============================================================================
// TABLE: purchase_invoices (Step 15 — POSTED-Only in Phase 3)
// =============================================================================

export const purchaseInvoices = sqliteTable(
  'purchase_invoices',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id')
      .notNull()
      .references(() => firms.id),
    fyId: text('fy_id')
      .notNull()
      .references(() => financialYears.id),
    supplierId: text('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    supplierInvoiceNumber: text('supplier_invoice_number'),
    supplierInvoiceDate: text('supplier_invoice_date').notNull(),
    invoiceNumber: text('invoice_number').notNull(),
    status: text('status', { enum: ['POSTED', 'VOID'] })
      .notNull()
      .default('POSTED'),
    taxableAmountPaise: integer('taxable_amount_paise').notNull(),
    cgstPaise: integer('cgst_paise').notNull().default(0),
    sgstPaise: integer('sgst_paise').notNull().default(0),
    totalAmountPaise: integer('total_amount_paise').notNull(),
    taxGroupId: text('tax_group_id'),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
    postedAt: text('posted_at').notNull(),
  },
  (table) => ({
    idxPurchaseInvoicesFirmStatus: index('idx_purchase_invoices_firm_status').on(
      table.firmId,
      table.status
    ),
    idxPurchaseInvoicesFirmSupplier: index('idx_purchase_invoices_firm_supplier').on(
      table.firmId,
      table.supplierId
    ),
    idxPurchaseInvoicesFirmNumber: uniqueIndex('idx_purchase_invoices_firm_number')
      .on(table.firmId, table.invoiceNumber)
      .where(sql`invoice_number IS NOT NULL`),
  })
);

// =============================================================================
// TABLE: purchase_invoice_items (Step 15 / 36.5–36.7 — Append-Only)
// Supports cost-only lines, auto-stocked items (createdItemId), booked lines
// (bookingId), and direct fine-stock receipts (toFineStock / fineStockMovementId).
// =============================================================================

export const purchaseInvoiceItems = sqliteTable(
  'purchase_invoice_items',
  {
    id: text('id').primaryKey(),
    invoiceId: text('invoice_id')
      .notNull()
      .references(() => purchaseInvoices.id),
    itemDescription: text('item_description').notNull(),
    metalType: text('metal_type', { enum: ['GOLD', 'SILVER', 'OTHER'] }),
    grossWeightMg: integer('gross_weight_mg').notNull().default(0),
    purityPct: real('purity_pct').notNull().default(0),
    fineWeightMg: integer('fine_weight_mg').notNull().default(0),
    ratePerGramPaise: integer('rate_per_gram_paise').notNull().default(0),
    taxableAmountPaise: integer('taxable_amount_paise').notNull(),
    cgstPaise: integer('cgst_paise').notNull().default(0),
    sgstPaise: integer('sgst_paise').notNull().default(0),
    lineTotalPaise: integer('line_total_paise').notNull(),
    hsnCode: text('hsn_code'),
    createdItemId: text('created_item_id').references(() => items.id),
    bookingId: text('booking_id').references(() => metalBookings.id),
    toFineStock: integer('to_fine_stock').notNull().default(0),
    fineStockMovementId: text('fine_stock_movement_id'),
  },
  (table) => ({
    idxPiiInvoice: index('idx_pii_invoice').on(table.invoiceId),
  })
);

// =============================================================================
// TABLE: bank_accounts (Step 16 — Firm Bank Account Master)
// =============================================================================

export const bankAccounts = sqliteTable(
  'bank_accounts',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id')
      .notNull()
      .references(() => firms.id),
    bankName: text('bank_name').notNull(),
    accountHolder: text('account_holder').notNull(),
    accountNumber: text('account_number').notNull(),
    ifsc: text('ifsc').notNull(),
    branch: text('branch'),
    upiIds: text('upi_ids'),
    isDefault: integer('is_default').notNull().default(0),
    isArchived: integer('is_archived').notNull().default(0),
    createdAt: text('created_at').notNull(),
  },
  (table) => ({
    idxBankAccountsFirm: index('idx_bank_accounts_firm').on(table.firmId, table.isArchived),
  })
);

export type BankAccount = typeof bankAccounts.$inferSelect;
export type NewBankAccount = typeof bankAccounts.$inferInsert;

// =============================================================================
// TABLE: migration_log (Step M — Idempotent Migration Guard Table)
// =============================================================================

export const migrationLog = sqliteTable('migration_log', {
  id: text('id').primaryKey(),
  stepKey: text('step_key').notNull().unique(),
  description: text('description'),
  appliedAt: text('applied_at').notNull(),
});

export type MigrationLog = typeof migrationLog.$inferSelect;
export type NewMigrationLog = typeof migrationLog.$inferInsert;
