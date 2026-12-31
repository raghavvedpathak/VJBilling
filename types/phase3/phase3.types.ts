// types/phase3/phase3.types.ts — Phase 3 Money Truth Layer Domain Types
// Aligned with VJ Billing Phase 3 Specification v5.80 (Phase 1 v8.2 + Phase 2 v2.66)

export type MetalType = 'GOLD' | 'SILVER';
export type TaxComponent = 'CGST' | 'SGST';

// =============================================================================
// Tax Master Types (Step 0 / Step 5 — Phase 1 tax_rates / tax_groups tables)
// Column property names (taxName, taxType, groupName) match phase1_core.ts.
// =============================================================================

export interface TaxRate {
  id: string;
  firmId: string;
  taxName: string;
  rateBps: number; // basis points: 150 = 1.50%
  taxType: TaxComponent;
  isActive: number; // 1 = active, 0 = inactive
  createdAt: string;
  updatedAt: string;
}

export interface NewTaxRate {
  id?: string;
  firmId: string;
  taxName: string;
  rateBps: number;
  taxType: TaxComponent;
  isActive?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface CreateTaxRateInput {
  name: string;
  rateBps: number;
  taxComponent: TaxComponent;
}

export interface TaxGroup {
  id: string;
  firmId: string;
  groupName: string;
  isActive: number;
  createdAt: string;
  updatedAt: string;
}

export interface NewTaxGroup {
  id?: string;
  firmId: string;
  groupName: string;
  isActive?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface CreateTaxGroupInput {
  name: string;
  cgstRateId: string;
  sgstRateId: string;
}

export interface TaxGroupComponent {
  id: string;
  taxGroupId: string;
  taxRateId: string;
}

export interface NewTaxGroupComponent {
  id?: string;
  taxGroupId: string;
  taxRateId: string;
}

export interface TaxGroupWithRates {
  id: string;
  firmId: string;
  groupName: string;
  isActive: number;
  cgstRate: TaxRate;
  sgstRate: TaxRate;
  combinedRateBps: number;
  combinedRatePercent: number;
}

// Synchronous Tax Context built by async wrapper before safeTransaction (FIX-P3-SYNCTX-2 v5.73)
export interface TaxContext {
  registered: boolean;
  taxGroupId: string | null;
  cgstBps: number;
  sgstBps: number;
}

// =============================================================================
// Phase 3 Audit Payload Discriminated Union (Step 0 — 56 members, v5.77)
// Keyed strictly on eventType (GAP 1 / FIX-AUDITPAYLOAD-1).
// =============================================================================

export type Phase3AuditPayload =
  | { eventType: 'RATE_UPDATED'; payload: Record<string, unknown> }
  | { eventType: 'CUSTOMER_CREATED'; payload: Record<string, unknown> }
  | { eventType: 'KARIGAR_METAL_SETTLED'; payload: Record<string, unknown> }
  | { eventType: 'KARIGAR_MIXED_PAYMENT_RECORDED'; payload: Record<string, unknown> }
  | { eventType: 'INVOICE_PRINT_SETTINGS_UPDATED'; payload: Record<string, unknown> }
  | { eventType: 'ESTIMATE_CONVERTED'; payload: Record<string, unknown> }
  | { eventType: 'DRAFT_CREATED'; payload: Record<string, unknown> }
  | { eventType: 'DRAFT_ITEM_ADDED'; payload: Record<string, unknown> }
  | { eventType: 'INVOICE_POSTED'; payload: Record<string, unknown> }
  | { eventType: 'PAYMENT_RECORDED'; payload: Record<string, unknown> }
  | { eventType: 'SUPPLIER_METAL_PAYMENT_RECORDED'; payload: Record<string, unknown> }
  | { eventType: 'REFINERY_CASH_RECEIVED'; payload: Record<string, unknown> }
  | { eventType: 'CREDIT_NOTE_CREATED'; payload: Record<string, unknown> }
  | { eventType: 'ITEM_RETURNED'; payload: Record<string, unknown> }
  | { eventType: 'ITEM_RETURN_APPROVED'; payload: Record<string, unknown> }
  | { eventType: 'PURCHASE_INVOICE_POSTED'; payload: Record<string, unknown> }
  | { eventType: 'INVOICE_SHARED'; payload: Record<string, unknown> }
  | { eventType: 'DEBIT_NOTE_CREATED'; payload: Record<string, unknown> }
  | { eventType: 'CUSTOMER_UPDATED'; payload: Record<string, unknown> }
  | { eventType: 'CUSTOMER_DEACTIVATED'; payload: Record<string, unknown> }
  | { eventType: 'CUSTOMER_REACTIVATED'; payload: Record<string, unknown> }
  | { eventType: 'CUSTOMER_DELETED'; payload: Record<string, unknown> }
  | { eventType: 'SUPPLIER_UPDATED'; payload: Record<string, unknown> }
  | { eventType: 'SUPPLIER_DEACTIVATED'; payload: Record<string, unknown> }
  | { eventType: 'SUPPLIER_REACTIVATED'; payload: Record<string, unknown> }
  | { eventType: 'SUPPLIER_DELETED'; payload: Record<string, unknown> }
  | { eventType: 'KARIGAR_UPDATED'; payload: Record<string, unknown> }
  | { eventType: 'KARIGAR_DEACTIVATED'; payload: Record<string, unknown> }
  | { eventType: 'KARIGAR_REACTIVATED'; payload: Record<string, unknown> }
  | { eventType: 'KARIGAR_DELETED'; payload: Record<string, unknown> }
  | { eventType: 'PDF_GENERATED'; payload: Record<string, unknown> }
  | { eventType: 'ESTIMATE_PDF_GENERATED'; payload: Record<string, unknown> }
  | { eventType: 'PHANTOM_RECONCILE_BROKEN'; payload: Record<string, unknown> }
  | { eventType: 'SUPPLIER_CREATED'; payload: Record<string, unknown> }
  | { eventType: 'KARIGAR_CREATED'; payload: Record<string, unknown> }
  | { eventType: 'MONEY_OUT_SETTLED'; payload: Record<string, unknown> }
  | { eventType: 'DRAFT_UPDATED'; payload: Record<string, unknown> }
  | { eventType: 'DRAFT_ITEM_REMOVED'; payload: Record<string, unknown> }
  | { eventType: 'DRAFT_OLD_METAL_ADDED'; payload: Record<string, unknown> }
  | { eventType: 'DRAFT_OLD_METAL_REMOVED'; payload: Record<string, unknown> }
  | { eventType: 'DOC_PREFIX_CHANGED'; payload: Record<string, unknown> }
  | { eventType: 'URD_PURCHASE_MONEY_OUT_RECORDED'; payload: Record<string, unknown> }
  | { eventType: 'PAYMENT_REVERSED'; payload: Record<string, unknown> }
  | { eventType: 'PAYMENT_CORRECTED'; payload: Record<string, unknown> }
  | { eventType: 'URD_PURCHASE_MONEY_OUT_REVERSED'; payload: Record<string, unknown> }
  | { eventType: 'DRAFT_DISCARDED'; payload: Record<string, unknown> }
  | { eventType: 'METAL_BOOKING_CREATED'; payload: Record<string, unknown> }
  | { eventType: 'METAL_BOOKING_CANCELLED'; payload: Record<string, unknown> }
  | { eventType: 'METAL_BOOKING_FULFILLED'; payload: Record<string, unknown> }
  | { eventType: 'BOOKING_REFUND_RECORDED'; payload: Record<string, unknown> }
  | { eventType: 'CUSTOMER_RECEIPT_REVERSED'; payload: Record<string, unknown> }
  | { eventType: 'ESTIMATE_CREATED'; payload: Record<string, unknown> }
  | { eventType: 'ESTIMATE_UPDATED'; payload: Record<string, unknown> }
  | { eventType: 'ESTIMATE_SAVED'; payload: Record<string, unknown> }
  | { eventType: 'KARIGAR_METAL_CREDIT_PAID'; payload: Record<string, unknown> }
  | { eventType: 'KARIGAR_METAL_PAYMENT_REVERSED'; payload: Record<string, unknown> };

export type Phase3AuditEventType = Phase3AuditPayload['eventType'];

// =============================================================================
// Accounting Truth Types (Step 0 / Step 5 / Step 8 — Whole-Value Single GST)
// FIX-GST-WHOLEVALUE-1 + FIX-DISCOUNT-BEFORE-GST-1 + FIX-CN-TIEOUT-1 + FIX-P3-SYNCTX-2
// =============================================================================

// Only OLD_METAL_EXCESS remains (DISCOUNT_EXCESS retired in v5.55)
export type MoneyOutExcessReason = 'OLD_METAL_EXCESS';
export type InvoiceType = 'TAX_INVOICE' | 'BILL_OF_SUPPLY';
export type MakingChargesMode = 'FLAT' | 'PER_GRAM';

export interface InvoiceRateDefaults {
  metalRatePaisePerGram: number | null;
  silverRatePaisePerGram: number | null;
}

export interface InvoiceCalculationLineInput {
  id?: string;
  metal: string;
  netWeightMg: number;
  fineWeightMg: number;
  fineGoldChargedMg?: number | null; // FIX-NULL-CONTRACT-1: fallback fineGoldChargedMg ?? fineWeightMg
  stoneAmountPaise: number;
  metalValuePaise?: number; // precomputed via computeMetalValuePaise() when available
  bookingId?: string | null;
  bookedFineMg?: number;
  bookedMetalValuePaise?: number;
}

export interface InvoiceCalculationInput {
  firmId: string;
  metalValuePaise: number;
  makingChargesPaise: number;
  stoneAmtPaise: number;
  taxGroupId: string | null;
  discountPaise: number;
  oldMetalDeductionPaise?: number;
  makingChargesMode?: MakingChargesMode;
  makingRatePerGramPaise?: number;
  lines?: InvoiceCalculationLineInput[];
}

export interface InvoiceCalculationLineResult {
  id?: string;
  metalValuePaise: number;
  makingChargesPaise: number;
  stoneAmountPaise: number;
  lineValuePaise: number;
  lineDiscountPaise: number;
  lineTaxablePaise: number;
  lineGstPaise: number;
  lineTotalPaise: number;
}

export interface InvoiceCalculation {
  invoiceType: InvoiceType;
  taxGroupId: string | null;
  cgstBps: number;
  sgstBps: number;
  metalValuePaise: number;
  makingChargesPaise: number;
  stoneAmtPaise: number;
  grossValuePaise: number;
  discountPaise: number;
  taxableValuePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  totalGstPaise: number;
  invoiceTotalPaise: number;
  oldMetalDeductionPaise: number;
  roundOffPaise: number;
  netPayablePaise: number;
  ledgerReceivablePaise: number; // invoiceTotalPaise + roundOffPaise = netPayablePaise + oldMetalDeductionPaise
  excessType: 'NONE' | 'OLD_METAL_EXCESS';
  excessPaise: number;
  lines: InvoiceCalculationLineResult[];
}

// =============================================================================
// Rate Engine Types (Step RE — RateEngineOutput is NEVER persisted)
// =============================================================================

export interface RateEngineConfig {
  id: string;
  firmId: string;
  gold24BasePer10gPaise: number;
  gold22BasePer10gPaise: number;
  goldCashPer10gPaise: number;
  silverCashPerKgPaise: number;
  lastUpdatedAt: string;
}

export interface RateEngineInput {
  gold24BasePer10g_rupees: number; // positive integer rupees
  gold22BasePer10g_rupees: number; // positive integer rupees
  goldCashPer10g_rupees: number; // positive integer rupees
  silverCashPerKg_rupees: number; // positive integer rupees, multiple of 10 (FIX-P3-SILVERRATE-1)
}

export interface RateEngineOutput {
  gold24BasePerGramPaise: number;
  gold24GstPerGramPaise: number;
  gold24WithGstPerGramPaise: number;
  gold22BasePerGramPaise: number;
  gold22GstPerGramPaise: number;
  gold22WithGstPerGramPaise: number;
  goldCashPerGramPaise: number;
  silverCashPerGramPaise: number;
  silverCashPer10gPaise: number;
}

// =============================================================================
// Customer Master Types (Step 1 — FIX-CUSTOMER-FYID-1 / FIX-PARTY-INPUT-1)
// =============================================================================

export interface Customer {
  id: string;
  firmId: string;
  fyId: string | null; // best-effort creation metadata only — never a scope filter
  name: string;
  mobile: string | null;
  gstin: string | null;
  address: string | null;
  aadhaarNumber: string | null;
  panNumber: string | null;
  isDeleted: number; // 0 | 1
  createdAt: string;
  updatedAt: string;
}

export interface NewCustomer {
  id?: string;
  firmId: string;
  fyId?: string | null;
  name: string;
  mobile?: string | null;
  gstin?: string | null;
  address?: string | null;
  aadhaarNumber?: string | null;
  panNumber?: string | null;
  isDeleted?: number;
  createdAt?: string;
  updatedAt?: string;
}

// fyId deliberately excluded — resolved best-effort inside createCustomer() (FIX-CUSTOMER-FYID-1)
export interface CreateCustomerInput {
  firmId: string;
  name: string;
  mobile?: string | null;
  gstin?: string | null;
  address?: string | null;
  aadhaarNumber?: string | null;
  panNumber?: string | null;
}

export type UpdateCustomerInput = Partial<
  Pick<Customer, 'name' | 'mobile' | 'gstin' | 'address' | 'aadhaarNumber' | 'panNumber'>
>;

// =============================================================================
// Supplier Master Types (Step 2 — FIX-SUPPLIER-SEARCH-COL-1 / FIX-PARTY-INPUT-1)
// =============================================================================

export type SupplierType = 'SUPPLIER' | 'REFINERY' | 'VENDOR';

export interface Supplier {
  id: string;
  firmId: string;
  name: string;
  mobile: string | null;
  gstin: string | null;
  address: string | null;
  type: SupplierType;
  bankName: string | null;
  bankAccount: string | null;
  ifsc: string | null;
  isArchived: number; // 0 | 1
  createdAt: string;
  updatedAt: string;
}

export interface NewSupplier {
  id?: string;
  firmId: string;
  name: string;
  mobile?: string | null;
  gstin?: string | null;
  address?: string | null;
  type?: SupplierType;
  bankName?: string | null;
  bankAccount?: string | null;
  ifsc?: string | null;
  isArchived?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface CreateSupplierInput {
  firmId: string;
  name: string;
  mobile?: string | null;
  gstin?: string | null;
  address?: string | null;
  type: SupplierType;
  bankName?: string | null;
  bankAccount?: string | null;
  ifsc?: string | null;
}

export type UpdateSupplierInput = Partial<
  Pick<
    Supplier,
    'name' | 'mobile' | 'gstin' | 'address' | 'type' | 'bankName' | 'bankAccount' | 'ifsc'
  >
>;

// =============================================================================
// Karigar Master & Dual Ledger Types (Step 3 / 3A–3D)
// Separate GOLD & SILVER balances (FIX-P3-KMETAL-1 v5.75).
// Phase 4 wastage fields preserved on Karigar row, excluded from Phase 3 inputs (FIX-P3-KEDIT-1).
// =============================================================================

export type KarigarLedgerType =
  | 'METAL_OUT'
  | 'METAL_IN'
  | 'LABOUR_PAYABLE'
  | 'LABOUR_PAID'
  | 'METAL_SETTLED_AS_MONEY'
  | 'LABOUR_IN_METAL'
  | 'METAL_OUT_REVERSAL'
  | 'METAL_CREDIT_PAID_FINE'
  | 'METAL_CREDIT_PAID_CASH';

export interface Karigar {
  id: string;
  firmId: string;
  name: string;
  mobile: string | null;
  address: string | null;
  speciality: string | null;
  bankName: string | null;
  bankAccount: string | null;
  ifsc: string | null;
  allowedWastagePct?: number | null; // Phase 4 owned (0006_phase4_gold_intelligence.sql)
  wastageType?: 'PERCENT' | 'FIXED_MG' | null; // Phase 4 owned
  wastageFixedMg?: number | null; // Phase 4 owned
  isArchived: number; // 0 | 1
  createdAt: string;
  updatedAt: string;
}

export interface NewKarigar {
  id?: string;
  firmId: string;
  name: string;
  mobile?: string | null;
  address?: string | null;
  speciality?: string | null;
  bankName?: string | null;
  bankAccount?: string | null;
  ifsc?: string | null;
  allowedWastagePct?: number | null;
  wastageType?: 'PERCENT' | 'FIXED_MG' | null;
  wastageFixedMg?: number | null;
  isArchived?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface CreateKarigarInput {
  firmId: string;
  name: string;
  mobile?: string | null;
  address?: string | null;
  speciality?: string | null;
  bankName?: string | null;
  bankAccount?: string | null;
  ifsc?: string | null;
}

export type UpdateKarigarInput = Partial<
  Pick<Karigar, 'name' | 'mobile' | 'address' | 'speciality' | 'bankName' | 'bankAccount' | 'ifsc'>
>;

export interface KarigarLedgerEntry {
  id: string;
  firmId: string;
  fyId: string | null;
  karigarId: string;
  type: KarigarLedgerType;
  weightMg: number;
  purityPct: number;
  metal: MetalType | null;
  amountPaise: number;
  moneyMode: PaymentMode | null;
  bankAccountId: string | null;
  paymentDate: string | null;
  ratePaisePerGram: number;
  isManualRate: number;
  linkedEntityId: string | null;
  linkedJobWorkId: string | null;
  notes: string | null;
  createdAt: string;
}

export interface NewKarigarLedgerEntry {
  id?: string;
  firmId: string;
  fyId?: string | null;
  karigarId: string;
  type: KarigarLedgerType;
  weightMg?: number;
  purityPct?: number;
  metal?: MetalType | null;
  amountPaise?: number;
  moneyMode?: PaymentMode | null;
  bankAccountId?: string | null;
  paymentDate?: string | null;
  ratePaisePerGram?: number;
  isManualRate?: number;
  linkedEntityId?: string | null;
  linkedJobWorkId?: string | null;
  notes?: string | null;
  createdAt?: string;
}

export interface KarigarBalanceSummary {
  fineOutstandingMg: {
    GOLD: number; // negative = shop owes karigar (Karigar credit)
    SILVER: number; // negative = shop owes karigar (Karigar credit)
  };
  moneyOutstandingPaise: number; // positive = shop owes karigar; negative = karigar owes shop
}

// Step 3B — settleKarigarMetalAsMoney (FIX-KARIGAR-SETTLEDATE-1: settlementDate replaces fyId)
export interface SettleKarigarMetalInput {
  karigarId: string;
  firmId: string;
  settlementDate: string; // ISO 8601
  fineWeightMg: number;
  ratePaisePerGram: number;
  linkedMetalEntryId: string;
  notes?: string | null;
}

// Step 3C — recordKarigarMixedPayment (FIX-P3-CASHREG-1: moneyMode + bankAccountId)
export interface RecordKarigarMixedPaymentInput {
  karigarId: string;
  firmId: string;
  paymentDate: string; // ISO 8601
  fineWeightMg: number;
  ratePaisePerGram?: number;
  moneyAmountPaise: number;
  moneyMode?: PaymentMode | null;
  bankAccountId?: string | null;
  linkedMetalEntryId?: string;
  linkedJobWorkId?: string | null;
  notes?: string | null;
}

export interface RecordKarigarMixedPaymentResult {
  metalSettlementEntry: KarigarLedgerEntry | null;
  labourPaidEntry: KarigarLedgerEntry | null;
  fyId: string;
}

// Step 3D — payKarigarMetal & reverseKarigarMetalPayment (FIX-P3-KPAY-1 / FIX-P3-KPAYREV-1)
export interface PayKarigarMetalInput {
  karigarId: string;
  firmId: string;
  metal: MetalType;
  paymentDate: string; // ISO 8601
  fineWeightMg: number; // integer >= 0
  cashFineMg: number; // integer >= 0
  ratePaisePerGram?: number;
  moneyMode?: PaymentMode | null;
  bankAccountId?: string | null;
  notes?: string | null;
}

export interface PayKarigarMetalResult {
  paymentId: string;
  entries: KarigarLedgerEntry[];
  fineStockMovementId: string | null;
}

export interface ReverseKarigarMetalPaymentInput {
  paymentId: string;
  firmId: string;
  reversalDate: string; // ISO 8601
  reason: string;
}

// =============================================================================
// Invoice Number Generation & Print Settings (Step 4)
// =============================================================================

export type DocType = 'SALE' | 'PURCHASE' | 'REC' | 'CN' | 'DN' | 'EST' | 'BKG' | 'RFV';

export interface InvoiceNumberConfig {
  id: string;
  firmId: string;
  fyId: string;
  docType: DocType;
  prefix: string;
  lastSequence: number;
  allowManualOverride: number; // 0 | 1
  createdAt: string;
  updatedAt: string;
}

export interface NewInvoiceNumberConfig {
  id?: string;
  firmId: string;
  fyId: string;
  docType: DocType;
  prefix: string;
  lastSequence?: number;
  allowManualOverride?: number;
  createdAt?: string;
  updatedAt?: string;
}

export type PaperSize = 'A4' | 'A5';
export type PageOrientation = 'PORTRAIT' | 'LANDSCAPE';

export interface InvoicePrintSettings {
  id: string;
  firmId: string;
  paperSize: PaperSize;
  orientation: PageOrientation;
  showTermsAndConditions: boolean;
  termsAndConditionsText: string;
  updatedAt: string;
}

export interface NewInvoicePrintSettings {
  id: string;
  firmId: string;
  paperSize: PaperSize;
  orientation: PageOrientation;
  showTermsAndConditions: number; // 0 | 1
  termsAndConditionsText: string;
  updatedAt: string;
}

export interface InvoicePrintSettingsInput {
  paperSize: PaperSize;
  orientation: PageOrientation;
  showTermsAndConditions: boolean;
  termsAndConditionsText?: string;
}

export interface GenerateInvoicePDFOptions {
  isReprint?: boolean;
  templateId?: string;
}

// =============================================================================
// Sale Invoice, Draft Engine & Snapshot Types (Step 6 / Step 7 / Step 9)
// =============================================================================

export type SaleInvoiceStatus = 'DRAFT' | 'POSTED' | 'VOID';
export type InvoiceLineType = 'SERIALIZED_ITEM' | 'LOOSE_LOT';

export interface OldMetalLineJson {
  metal: MetalType;
  description: string;
  grossWeightMg: number;
  purityPct: number;
  fineWeightMg: number;
  purityRoundingDeltaMg: number;
  ratePaisePerGram: number;
  valuePaise: number;
  oldMetalLotId: string | null;
}

export interface InvoiceSnapshotJson {
  customer: {
    name: string;
    mobile: string | null;
    address: string | null;
    gstin: string | null;
  } | null;
  firm: {
    name: string;
    address: string | null;
    ownerName: string | null;
    phones: string | null;
    gstin: string | null;
  };
}

export interface SaleInvoice {
  id: string;
  firmId: string;
  fyId: string;
  customerId: string | null;
  invoiceNumber: string | null;
  invoiceDate: string;
  status: SaleInvoiceStatus;
  metalRatePaisePerGram: number;
  silverRatePaisePerGram: number | null;
  isManualRate: number;
  makingChargesMode: MakingChargesMode;
  makingChargesPaise: number;
  makingRatePerGramPaise: number;
  taxableValuePaise: number;
  taxGroupId: string | null;
  cgstPaise: number;
  sgstPaise: number;
  stoneAmtPaise: number;
  oldMetalDeductionPaise: number;
  discountPaise: number;
  roundOffPaise: number;
  netPayablePaise: number;
  oldMetalLinesJson: string | null;
  snapshotJson: string | null;
  invoiceType: InvoiceType | null;
  notes: string | null;
  createdAt: string;
  postedAt: string | null;
}

export interface NewSaleInvoice {
  id?: string;
  firmId: string;
  fyId: string;
  customerId?: string | null;
  invoiceNumber?: string | null;
  invoiceDate: string;
  status?: SaleInvoiceStatus;
  metalRatePaisePerGram: number;
  silverRatePaisePerGram?: number | null;
  isManualRate?: number;
  makingChargesMode?: MakingChargesMode;
  makingChargesPaise?: number;
  makingRatePerGramPaise?: number;
  taxableValuePaise?: number;
  taxGroupId?: string | null;
  cgstPaise?: number;
  sgstPaise?: number;
  stoneAmtPaise?: number;
  oldMetalDeductionPaise?: number;
  discountPaise?: number;
  roundOffPaise?: number;
  netPayablePaise?: number;
  oldMetalLinesJson?: string | null;
  snapshotJson?: string | null;
  invoiceType?: InvoiceType | null;
  notes?: string | null;
  createdAt?: string;
  postedAt?: string | null;
}

export interface SaleInvoiceItem {
  id: string;
  invoiceId: string;
  stockLotId: string;
  sku: string | null;
  itemName: string;
  metal: string;
  purityPct: number;
  grossWeightMg: number | null;
  stoneWeightMg: number | null;
  netWeightMg: number | null;
  fineWeightMg: number | null;
  hsnCode: string | null;
  huid: string | null;
  stoneAmountPaise: number;
  metalValuePaise: number;
  makingChargesPaise: number;
  lineDiscountPaise: number;
  lineGstPaise: number;
  lineTotalPaise: number;
  taxGroupId: string | null;
  metalRatePaisePerGram: number | null;
  bookingId: string | null;
  bookedFineMg: number;
  bookedMetalValuePaise: number;
  lineType: InvoiceLineType;
  qtySold: number | null;
  weightSoldMg: number | null;
}

export interface NewSaleInvoiceItem {
  id?: string;
  invoiceId: string;
  stockLotId: string;
  sku?: string | null;
  itemName: string;
  metal: string;
  purityPct: number;
  grossWeightMg?: number | null;
  stoneWeightMg?: number | null;
  netWeightMg?: number | null;
  fineWeightMg?: number | null;
  hsnCode?: string | null;
  huid?: string | null;
  stoneAmountPaise?: number;
  metalValuePaise?: number;
  makingChargesPaise?: number;
  lineDiscountPaise?: number;
  lineGstPaise?: number;
  lineTotalPaise?: number;
  taxGroupId?: string | null;
  metalRatePaisePerGram?: number | null;
  bookingId?: string | null;
  bookedFineMg?: number;
  bookedMetalValuePaise?: number;
  lineType?: InvoiceLineType;
  qtySold?: number | null;
  weightSoldMg?: number | null;
}

export interface SaleInvoiceWithItems extends SaleInvoice {
  items: SaleInvoiceItem[];
}

export interface CreateDraftInvoiceInput {
  firmId: string;
  customerId?: string | null;
  invoiceDate: string;
  metalRatePaisePerGram: number;
  silverRatePaisePerGram?: number | null;
  isManualRate?: number;
  makingChargesMode?: MakingChargesMode;
  makingChargesPaise?: number;
  makingRatePerGramPaise?: number;
  discountPaise?: number;
  taxGroupId?: string | null;
  notes?: string | null;
}

export interface UpdateDraftHeaderInput {
  customerId?: string | null;
  invoiceDate?: string;
  metalRatePaisePerGram?: number;
  silverRatePaisePerGram?: number | null;
  isManualRate?: number;
  makingChargesMode?: MakingChargesMode;
  makingChargesPaise?: number;
  makingRatePerGramPaise?: number;
  discountPaise?: number;
  taxGroupId?: string | null;
  notes?: string | null;
}

export interface UpdateDraftLineInput {
  stoneAmountPaise: number;
}

export interface AddOldMetalLineInput {
  metal: MetalType;
  description: string;
  grossWeightMg: number; // integer mg > 0 (FIX-P3-MGINPUT-1)
  purityPct: number; // 0 < purityPct <= 100
  ratePaisePerGram: number; // integer paise > 0
}

export type ExcessSettlementChoice = 'PAY_NOW' | 'PAY_LATER';

export interface ExcessSettlementInput {
  choice: ExcessSettlementChoice;
  mode?: PaymentMode | null;
  bankAccountId?: string | null;
  notes?: string | null;
}

export interface PostInvoiceInput {
  invoiceId: string;
  firmId: string;
  excessSettlement?: ExcessSettlementInput;
}

// =============================================================================
// Estimate Engine Types (Step 7B — FIX-ESTIMATE-COLUMNS-1 / FIX-P3-ESTIMATE-SVC-1)
// =============================================================================

export type EstimateStatus = 'DRAFT' | 'SAVED' | 'CONVERTED' | 'EXPIRED';

export interface EstimateInvoice {
  id: string;
  firmId: string;
  fyId: string;
  customerId: string | null;
  estimateNumber: string | null;
  estimateDate: string;
  status: EstimateStatus;
  metalRatePaisePerGram: number;
  silverRatePaisePerGram: number | null;
  isManualRate: number;
  makingChargesMode: MakingChargesMode;
  makingChargesPaise: number;
  makingRatePerGramPaise: number;
  discountPaise: number;
  taxGroupId: string | null;
  netPayablePaise: number;
  notes: string | null;
  convertedInvoiceId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NewEstimateInvoice {
  id?: string;
  firmId: string;
  fyId: string;
  customerId?: string | null;
  estimateNumber?: string | null;
  estimateDate: string;
  status?: EstimateStatus;
  metalRatePaisePerGram: number;
  silverRatePaisePerGram?: number | null;
  isManualRate?: number;
  makingChargesMode?: MakingChargesMode;
  makingChargesPaise?: number;
  makingRatePerGramPaise?: number;
  discountPaise?: number;
  taxGroupId?: string | null;
  netPayablePaise?: number;
  notes?: string | null;
  convertedInvoiceId?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface EstimateItem {
  id: string;
  estimateId: string;
  stockLotId: string;
  sku: string | null;
  itemName: string;
  metal: string;
  purityPct: number;
  grossWeightMg: number | null;
  netWeightMg: number | null;
  fineWeightMg: number | null;
  hsnCode: string | null;
  stoneAmountPaise: number;
  lineType: InvoiceLineType;
  qtySold: number | null;
  weightSoldMg: number | null;
  metalValuePaise: number;
  makingChargesPaise: number;
  lineTotalPaise: number;
}

export interface NewEstimateItem {
  id?: string;
  estimateId: string;
  stockLotId: string;
  sku?: string | null;
  itemName: string;
  metal: string;
  purityPct: number;
  grossWeightMg?: number | null;
  netWeightMg?: number | null;
  fineWeightMg?: number | null;
  hsnCode?: string | null;
  stoneAmountPaise?: number;
  lineType?: InvoiceLineType;
  qtySold?: number | null;
  weightSoldMg?: number | null;
  metalValuePaise?: number;
  makingChargesPaise?: number;
  lineTotalPaise?: number;
}

export interface EstimateWithItems extends EstimateInvoice {
  items: EstimateItem[];
}

export interface CreateEstimateInput {
  firmId: string;
  estimateDate: string;
  customerId?: string | null;
  notes?: string | null;
}

export interface UpdateEstimateHeaderInput {
  customerId?: string | null;
  metalRatePaisePerGram?: number;
  silverRatePaisePerGram?: number | null;
  isManualRate?: number;
  makingChargesMode?: MakingChargesMode;
  makingChargesPaise?: number;
  makingRatePerGramPaise?: number;
  discountPaise?: number;
  taxGroupId?: string | null;
  notes?: string | null;
}

export interface UpdateEstimateLineInput {
  stoneAmountPaise: number;
}

export interface ConvertEstimateInput {
  estimateId: string;
  firmId: string;
  entryDate: string;
  metalRatePaisePerGram?: number;
  silverRatePaisePerGram?: number;
  isManualRate?: boolean;
}

export interface ConvertEstimateResult {
  draftInvoice: SaleInvoice;
  estimateNumber: string;
}

// =============================================================================
// Ledger Types (Step 10 — Append-Only Financial Truth)
// =============================================================================

export type LedgerEntryType = 'DEBIT' | 'CREDIT';
export type LedgerPartyType = 'CUSTOMER' | 'SUPPLIER';
export type LedgerLinkedEntityType =
  | 'INVOICE'
  | 'PAYMENT'
  | 'CREDIT_NOTE'
  | 'DEBIT_NOTE'
  | 'SUPPLIER_METAL_PAYMENT';

export interface LedgerEntry {
  id: string;
  firmId: string;
  fyId: string;
  partyId: string;
  partyType: LedgerPartyType;
  type: LedgerEntryType;
  amountPaise: number;
  linkedEntityType: LedgerLinkedEntityType;
  linkedEntityId: string;
  description: string | null;
  createdAt: string;
}

export interface NewLedgerEntry {
  id?: string;
  firmId: string;
  fyId: string;
  partyId: string;
  partyType: LedgerPartyType;
  type: LedgerEntryType;
  amountPaise: number;
  linkedEntityType: LedgerLinkedEntityType;
  linkedEntityId: string;
  description?: string | null;
  createdAt?: string;
}

export interface LedgerStatementLine extends LedgerEntry {
  runningBalancePaise: number;
}

export interface LedgerStatement {
  firmId: string;
  partyId: string;
  partyType: LedgerPartyType;
  openingBalancePaise: number;
  closingBalancePaise: number;
  totalDebitPaise: number;
  totalCreditPaise: number;
  entries: LedgerStatementLine[];
}

// =============================================================================
// Payment Engine Types (Step 11 / 11A–11D / 12A–12B)
// =============================================================================

export type PaymentMode = 'CASH' | 'BANK' | 'UPI';
export type PaymentPartyType = 'CUSTOMER' | 'SUPPLIER';
export type PaymentType = 'MONEY_IN' | 'MONEY_OUT';
export type PaymentStatus = 'PAID' | 'PENDING';

export interface Payment {
  id: string;
  firmId: string;
  fyId: string;
  partyId: string;
  partyType: PaymentPartyType;
  type: PaymentType;
  amountPaise: number;
  mode: PaymentMode;
  bankAccountId: string | null;
  status: PaymentStatus;
  reason: string | null;
  linkedInvoiceId: string | null;
  linkedPaymentId: string | null;
  reversesPaymentId: string | null;
  linkedRefineryBatchId: string | null;
  receiptNumber: string | null;
  linkedBookingId: string | null;
  reference: string | null;
  paymentDate: string | null;
  refundVoucherNumber: string | null;
  refundOfPaymentId: string | null;
  notes: string | null;
  createdAt: string;
}

export interface NewPayment {
  id?: string;
  firmId: string;
  fyId: string;
  partyId: string;
  partyType: PaymentPartyType;
  type: PaymentType;
  amountPaise: number;
  mode: PaymentMode;
  bankAccountId?: string | null;
  status?: PaymentStatus;
  reason?: string | null;
  linkedInvoiceId?: string | null;
  linkedPaymentId?: string | null;
  reversesPaymentId?: string | null;
  linkedRefineryBatchId?: string | null;
  receiptNumber?: string | null;
  linkedBookingId?: string | null;
  reference?: string | null;
  paymentDate?: string | null;
  refundVoucherNumber?: string | null;
  refundOfPaymentId?: string | null;
  notes?: string | null;
  createdAt?: string;
}

export type MoneyTransaction = Payment;

export interface RecordPaymentInput {
  firmId: string;
  partyId: string;
  partyType: PaymentPartyType;
  amountPaise: number;
  mode: PaymentMode;
  bankAccountId?: string | null;
  paymentDate: string;
  linkedInvoiceId?: string | null;
  linkedBookingId?: string | null;
  reference?: string | null;
  notes?: string | null;
  reason?: string | null;
  type?: PaymentType;
}

export interface RecordPaymentResult {
  payment: Payment;
  ledgerEntry: LedgerEntry;
}

// Step 11B — settleMoneyOut (FIX-MONEYOUT-SETTLE-1)
export interface SettleMoneyOutInput {
  pendingPaymentId: string;
  firmId: string;
  amountPaise: number;
  mode: PaymentMode;
  bankAccountId?: string | null;
  settlementDate: string;
  notes?: string | null;
}

// Step 11D — recordRefineryCashReceiptTx (FIX-P3-REFCASH-1, NO ledger row)
export interface RecordRefineryCashReceiptInput {
  firmId: string;
  fyId: string;
  supplierId: string;
  refineryBatchId: string;
  amountPaise: number;
  mode: PaymentMode;
  bankAccountId?: string | null;
  paymentDate: string;
  reference?: string | null;
  notes?: string | null;
}

// Step 12A / 12B — URD Purchase Payment & Reversal (NO ledger row)
export interface RecordURDPaymentInput {
  urdPurchaseId: string;
  firmId: string;
}

export interface ReverseURDPurchaseInput {
  urdPurchaseId: string;
  firmId: string;
  reason: string;
  reversalDate: string;
}

export interface InvoicePaymentSummary {
  invoiceId: string;
  invoiceNumber: string | null;
  invoiceTotalPaise: number;
  paidPaise: number;
  remainingPaise: number;
  paymentCount: number;
  payments: Payment[];
}

export interface OutstandingInvoice {
  invoiceId: string;
  invoiceNumber: string;
  invoiceDate: string;
  netPayablePaise: number;
  paidPaise: number;
  remainingPaise: number;
}

// =============================================================================
// Supplier Metal Payment Types (Step 11A / 11C)
// =============================================================================

export interface SupplierMetalPayment {
  id: string;
  firmId: string;
  fyId: string;
  supplierId: string;
  paymentDate: string;
  metalWeightMg: number;
  metalPurityPct: number;
  metalFineWeightMg: number;
  metalRatePaisePerGram: number;
  metalValuePaise: number;
  moneyAmountPaise: number;
  moneyMode: PaymentMode | null;
  bankAccountId: string | null;
  totalValuePaise: number;
  linkedPurchaseInvoiceId: string | null;
  sourceLotId: string | null;
  fromFineStock: number; // 0 | 1
  fineStockMovementId: string | null;
  metal: MetalType | null;
  linkedBookingId: string | null;
  reference: string | null;
  reversesPaymentId: string | null;
  notes: string | null;
  createdAt: string;
}

export interface NewSupplierMetalPayment {
  id?: string;
  firmId: string;
  fyId: string;
  supplierId: string;
  paymentDate: string;
  metalWeightMg?: number;
  metalPurityPct?: number;
  metalFineWeightMg?: number;
  metalRatePaisePerGram?: number;
  metalValuePaise?: number;
  moneyAmountPaise?: number;
  moneyMode?: PaymentMode | null;
  bankAccountId?: string | null;
  totalValuePaise: number;
  linkedPurchaseInvoiceId?: string | null;
  sourceLotId?: string | null;
  fromFineStock?: number;
  fineStockMovementId?: string | null;
  metal?: MetalType | null;
  linkedBookingId?: string | null;
  reference?: string | null;
  reversesPaymentId?: string | null;
  notes?: string | null;
  createdAt?: string;
}

export interface RecordSupplierPaymentInput {
  firmId: string;
  supplierId: string;
  paymentDate: string;
  metalWeightMg?: number;
  metalPurityPct?: number;
  metalRatePaisePerGram?: number;
  moneyAmountPaise?: number;
  moneyMode?: PaymentMode | null;
  bankAccountId?: string | null;
  linkedPurchaseInvoiceId?: string | null;
  sourceLotId?: string | null;
  fromFineStock?: boolean;
  metal?: MetalType | null;
  linkedBookingId?: string | null;
  reference?: string | null;
  notes?: string | null;
}

export interface RecordSupplierPaymentResult {
  payment: SupplierMetalPayment;
  ledgerEntry: LedgerEntry;
}

export type SupplierPaymentKind = 'PAYMENT' | 'SUPPLIER_METAL_PAYMENT';

export interface ReverseSupplierPaymentInput {
  kind: SupplierPaymentKind;
  paymentId: string;
  firmId: string;
  reversalDate: string;
  reason: string;
}

export interface CorrectSupplierPaymentInput {
  kind: SupplierPaymentKind;
  originalPaymentId: string;
  firmId: string;
  reversalDate: string;
  reason: string;
  replacement:
    | { kind: 'PAYMENT'; input: RecordPaymentInput }
    | { kind: 'SUPPLIER_METAL_PAYMENT'; input: RecordSupplierPaymentInput };
}

// =============================================================================
// Metal Rate Booking Types (Step 11E — FEAT-RATEBOOK-1 v5.70 / FIX-P3-RATEBASIS-1 v5.71)
// =============================================================================

export type BookingPartyType = 'CUSTOMER' | 'SUPPLIER';
export type BookingRateBasis = 'CASH' | 'PLUS_GST';
export type BookingEventType = 'FULFILLED' | 'CANCELLED';
export type BookingStatus = 'OPEN' | 'PART' | 'CLOSED';

export interface MetalBooking {
  id: string;
  firmId: string;
  fyId: string;
  bookingNumber: string;
  partyType: BookingPartyType;
  partyId: string;
  metal: MetalType;
  fineWeightMg: number;
  rateBasis: BookingRateBasis;
  ratePaisePerGram: number;
  taxGroupId: string | null;
  bookingDate: string;
  dueDate: string | null;
  linkedBookingId: string | null;
  notes: string | null;
  createdAt: string;
}

export interface NewMetalBooking {
  id?: string;
  firmId: string;
  fyId: string;
  bookingNumber: string;
  partyType: BookingPartyType;
  partyId: string;
  metal: MetalType;
  fineWeightMg: number;
  rateBasis: BookingRateBasis;
  ratePaisePerGram: number;
  taxGroupId?: string | null;
  bookingDate: string;
  dueDate?: string | null;
  linkedBookingId?: string | null;
  notes?: string | null;
  createdAt?: string;
}

export interface MetalBookingEvent {
  id: string;
  firmId: string;
  bookingId: string;
  type: BookingEventType;
  fineWeightMg: number;
  saleInvoiceId: string | null;
  saleInvoiceItemId: string | null;
  purchaseInvoiceId: string | null;
  eventDate: string;
  reason: string | null;
  createdAt: string;
}

export interface NewMetalBookingEvent {
  id?: string;
  firmId: string;
  bookingId: string;
  type: BookingEventType;
  fineWeightMg: number;
  saleInvoiceId?: string | null;
  saleInvoiceItemId?: string | null;
  purchaseInvoiceId?: string | null;
  eventDate: string;
  reason?: string | null;
  createdAt?: string;
}

export interface MetalBookingWithDerived extends MetalBooking {
  fulfilledMg: number;
  cancelledMg: number;
  openMg: number;
  status: BookingStatus;
  paidPaise: number;
  bookingTotalPaise: number;
  balancePaise: number;
}

export interface CreateBookingInput {
  firmId: string;
  partyType: BookingPartyType;
  partyId: string;
  metal: MetalType;
  fineWeightMg: number;
  rateBasis: BookingRateBasis;
  ratePaisePerGram: number;
  taxGroupId?: string | null;
  bookingDate: string;
  dueDate?: string | null;
  linkedBookingId?: string | null;
  notes?: string | null;
}

export interface CancelBookingInput {
  bookingId: string;
  firmId: string;
  fineWeightMg: number;
  reason: string;
  date: string;
}

export interface RecordBookingRefundInput {
  bookingId: string;
  firmId: string;
  amountPaise: number;
  mode: PaymentMode;
  bankAccountId?: string | null;
  date: string;
  receiptPaymentId?: string | null; // required for CUSTOMER refunds
  reason: string;
}

export interface ReverseCustomerReceiptInput {
  paymentId: string;
  firmId: string;
  reason: string;
  date: string;
}

export interface ApplyBookingToDraftLineInput {
  invoiceId: string;
  lineId: string;
  bookingId: string;
  fineMg: number;
  firmId: string;
}

export interface BookingMetalPosition {
  openCustomerMg: number;
  openSupplierMg: number;
  uncoveredMg: number; // openCustomerMg - openSupplierMg
}

export interface BookingPositionSummary {
  GOLD: BookingMetalPosition;
  SILVER: BookingMetalPosition;
}

// =============================================================================
// Credit Note Types (Step 13 — FIX-PARTIALCN-STATUS-1 / FIX-P3-NOTEGST-1 / FIX-P3-CNRETURN-1)
// =============================================================================

export interface CreditNote {
  id: string;
  firmId: string;
  fyId: string;
  originalInvoiceId: string;
  cnNumber: string;
  cnDate: string;
  reason: string;
  returnedItemIds: string; // JSON array of sale_invoice_items.id
  creditAmountPaise: number;
  taxableValuePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  isPartial: number; // 0 | 1
  remainingOldMetalCreditPaise: number;
  status: 'POSTED';
  createdAt: string;
}

export interface NewCreditNote {
  id?: string;
  firmId: string;
  fyId: string;
  originalInvoiceId: string;
  cnNumber: string;
  cnDate: string;
  reason: string;
  returnedItemIds: string;
  creditAmountPaise: number;
  taxableValuePaise?: number;
  cgstPaise?: number;
  sgstPaise?: number;
  isPartial?: number;
  remainingOldMetalCreditPaise?: number;
  status?: 'POSTED';
  createdAt?: string;
}

export interface CreateCreditNoteInput {
  firmId: string;
  originalInvoiceId: string;
  returnedItemIds: string[];
  reason: string;
  cnDate: string; // required (FIX-CN-FYID-1)
  holdForInspection?: boolean; // default false (FIX-P3-CNRETURN-1)
}

export interface CreateCreditNoteResult {
  creditNote: CreditNote;
  unvoidedOldMetalLotIds: string[];
}

export interface ApproveReturnedItemInput {
  stockLotId: string; // items.id (serialized only)
  firmId: string;
}

// =============================================================================
// Debit Note Types (Step 14 — FIX-DN-COLUMNS-1 / FIX-P3-NOTEGST-1)
// =============================================================================

export interface DebitNote {
  id: string;
  firmId: string;
  fyId: string;
  originalInvoiceId: string;
  dnNumber: string;
  entryDate: string;
  reason: string;
  additionalAmountPaise: number; // taxableValuePaise + cgstPaise + sgstPaise
  taxableValuePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  status: 'POSTED';
  createdAt: string;
}

export interface NewDebitNote {
  id?: string;
  firmId: string;
  fyId: string;
  originalInvoiceId: string;
  dnNumber: string;
  entryDate: string;
  reason: string;
  additionalAmountPaise: number;
  taxableValuePaise?: number;
  cgstPaise?: number;
  sgstPaise?: number;
  status?: 'POSTED';
  createdAt?: string;
}

export interface CreateDebitNoteInput {
  firmId: string;
  originalInvoiceId: string;
  reason: string;
  additionalTaxablePaise: number; // entered BEFORE GST (FIX-P3-NOTEGST-1)
  entryDate: string;
}

export interface CreateDebitNoteResult {
  debitNote: DebitNote;
  ledgerEntry: LedgerEntry;
  dnNumber: string;
}

// =============================================================================
// Purchase Invoice Types (Step 15 / 36.5–36.7)
// =============================================================================

export type PurchaseInvoiceStatus = 'POSTED' | 'VOID';

export interface PurchaseInvoice {
  id: string;
  firmId: string;
  fyId: string;
  supplierId: string;
  supplierInvoiceNumber: string | null;
  supplierInvoiceDate: string;
  invoiceNumber: string;
  status: PurchaseInvoiceStatus;
  taxableAmountPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  totalAmountPaise: number;
  taxGroupId: string | null;
  notes: string | null;
  createdAt: string;
  postedAt: string;
}

export type NewPurchaseInvoice = Omit<PurchaseInvoice, 'id' | 'createdAt' | 'postedAt'> & {
  id?: string;
  createdAt?: string;
  postedAt?: string;
};

export interface PurchaseInvoiceItem {
  id: string;
  invoiceId: string;
  itemDescription: string;
  metalType: 'GOLD' | 'SILVER' | 'OTHER' | null;
  grossWeightMg: number;
  purityPct: number;
  fineWeightMg: number;
  ratePerGramPaise: number;
  taxableAmountPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  lineTotalPaise: number;
  hsnCode: string | null;
  createdItemId: string | null;
  bookingId: string | null;
  toFineStock: number; // 0 | 1
  fineStockMovementId: string | null;
}

export type NewPurchaseInvoiceItem = Omit<PurchaseInvoiceItem, 'id'> & {
  id?: string;
};

export interface PurchaseInvoiceItemInput {
  itemDescription: string;
  metalType?: 'GOLD' | 'SILVER' | 'OTHER' | null;
  grossWeightMg?: number;
  purityPct?: number;
  ratePerGramPaise?: number;
  taxableAmountPaise: number;
  hsnCode?: string | null;
  // FEAT-PURCHASE-AUTOSTOCK-1 (v5.26): stock line fields
  designId?: string | null;
  categoryId?: string | null;
  stoneWeightMg?: number;
  beadsWeightMg?: number;
  wastagePercent?: number;
  purityKarat?: number;
  primaryStoneId?: string | null;
  huid?: string | null;
  location?: string | null;
  // FEAT-RATEBOOK-1 (v5.70): booked & fine-stock purchase lines
  bookingId?: string | null;
  toFineStock?: boolean;
}

export interface PostPurchaseInvoiceInput {
  firmId: string;
  supplierId: string;
  supplierInvoiceNumber?: string | null;
  supplierInvoiceDate: string;
  taxGroupId?: string | null;
  notes?: string | null;
  items: PurchaseInvoiceItemInput[];
}

export interface PostPurchaseInvoiceResult {
  invoice: PurchaseInvoice;
  items: PurchaseInvoiceItem[];
  createdStockItemIds: string[];
}

// =============================================================================
// Bank Account Master Types (Step 16)
// =============================================================================

export interface BankAccount {
  id: string;
  firmId: string;
  bankName: string;
  accountHolder: string;
  accountNumber: string;
  ifsc: string;
  branch: string | null;
  upiIds: string | null;
  isDefault: number; // 0 | 1
  isArchived: number; // 0 | 1
  createdAt: string;
}

export type NewBankAccount = Omit<BankAccount, 'id' | 'createdAt'> & {
  id?: string;
  createdAt?: string;
};

export interface CreateBankAccountInput {
  firmId: string;
  bankName: string;
  accountHolder: string;
  accountNumber: string;
  ifsc: string;
  branch?: string | null;
  upiIds?: string[] | string | null;
  isDefault?: number | boolean;
}

export interface UpdateBankAccountInput {
  bankName?: string;
  accountHolder?: string;
  accountNumber?: string;
  ifsc?: string;
  branch?: string | null;
  upiIds?: string[] | string | null;
  isDefault?: number | boolean;
}

// =============================================================================
// Transaction Share Service Types (Step 20)
// =============================================================================

export type ShareMethod = 'WHATSAPP' | 'EMAIL' | 'PRINT';

export interface ShareInvoiceOptions {
  firmId?: string;
  recipientEmail?: string;
  subject?: string;
  body?: string;
  message?: string;
  title?: string;
  isReprint?: boolean;
}

export interface ShareInvoiceResult {
  success: boolean;
  shareMethod: ShareMethod;
  pdfUri: string;
  shareResult?: unknown;
}
