// types/phase2/phase2.types.ts
// Phase 2 canonical type definitions — strictly aligned with VJ BILLING Phase 2 v2.66
// Preserves Phase 3/4 cross-phase seams (P2-1 through P2-19) and Phase 4 ItemEventType extensions.

import {
  items,
  categories,
  designs,
  designPurityThresholds,
  oldMetalLots,
  sequenceCounters,
  itemEvents,
  stones,
  gemstoneLots,
  hsnCodes,
  urdPurchases,
  looseStockLots,
  looseStockEvents,
  fineStockMovements,
  designCategoryMap,
} from '@/db/schema';

// FIX-SAFETX-1 (v2.50): Re-exported from Phase 1 safeTransaction, never redefined
export type { DrizzleTransaction } from '@/db/safeTransaction';

// P4-FIX-1 (v1.9) + FEAT-PHANTOM-INVENTORY-1 (v1.67)
export type StockStatus =
  | 'DRAFT'
  | 'AVAILABLE'
  | 'SOLD'
  | 'SENT_TO_KARIGAR'
  | 'SENT_TO_REFINERY'
  | 'MELTED'
  | 'DAMAGED'
  | 'RETURNED'
  | 'SENT_TO_MELT'
  | 'PHANTOM_AVAILABLE'
  | 'PHANTOM_SOLD';

// ALLOWED STATE TRANSITIONS — enforced in updateItemStatus()
// CONTRA-2 (v1.15) + FIX-RETURNED-WRITERS-1 (v2.47): RETURNED -> AVAILABLE is an ordinary permitted transition
export const ALLOWED_TRANSITIONS: Record<StockStatus, StockStatus[]> = {
  DRAFT:             ['AVAILABLE', 'DAMAGED'],
  AVAILABLE:         ['SOLD', 'SENT_TO_REFINERY', 'DAMAGED'], // FIX-AVAILABLE-KARIGAR-1: SENT_TO_KARIGAR unreachable from AVAILABLE
  SOLD:              [], // Terminal in Phase 2 (Exceptions 2 & 3 only)
  SENT_TO_REFINERY:  ['MELTED', 'SENT_TO_MELT'],
  SENT_TO_MELT:      ['MELTED'],
  MELTED:            [], // Terminal
  DAMAGED:           ['SENT_TO_KARIGAR', 'RETURNED'],
  RETURNED:          ['AVAILABLE'], // CONTRA-2 + FIX-RETURNED-WRITERS-1 (v2.47)
  SENT_TO_KARIGAR:   ['AVAILABLE', 'SENT_TO_REFINERY', 'DAMAGED'],
  PHANTOM_AVAILABLE: [], // Managed by createPhantomItem() / reconcilePhantomItem() only
  PHANTOM_SOLD:      [], // Managed by reconcilePhantomItem() / Exception 2 only
};

// Edit/delete lock statuses (v1.77 / v1.88)
export const TERMINAL_ITEM_STATUSES: StockStatus[] = ['SOLD', 'MELTED', 'RETURNED', 'PHANTOM_SOLD'];

export type GemstoneStatus = 'AVAILABLE' | 'SOLD' | 'DAMAGED'; // GEMSTONE-1 (v1.21)

export const GEMSTONE_LOT_TRANSITIONS: Record<GemstoneStatus, GemstoneStatus[]> = {
  AVAILABLE: ['SOLD', 'DAMAGED'],
  SOLD:      [], // Terminal in Phase 2
  DAMAGED:   [], // Terminal
};

// FIX-OLDMETAL-VOID-1 (v2.33) + FIX-OLDMETAL-SUPPLIER-1 (v2.55)
export type OldMetalLotStatus =
  | 'RECEIVED'
  | 'PENDING'
  | 'SENT_TO_REFINERY'
  | 'SETTLED'
  | 'SENT_TO_MELT'
  | 'ISSUED_TO_KARIGAR'
  | 'VOIDED'
  | 'GIVEN_TO_SUPPLIER';

// FIX-OLDMETAL-STAGES-1 (v2.55): Computed from metalSource (REFINERY_OUTPUT = FINE, MELT_OUTPUT = MELTED, else OLD)
export type OldMetalStage = 'OLD' | 'MELTED' | 'FINE';

// FIX-OLDMETAL-VOID-1 (v2.33) + FIX-OLDMETAL-SUPPLIER-1 (v2.55) + FIX-OLDMETAL-SUPPLIER-REV-1 (v2.56)
// + FIX-P2-BATCHCANCEL-1 (v2.63: SENT_TO_MELT -> RECEIVED and SENT_TO_REFINERY -> RECEIVED on unfinished batch cancel)
export const VALID_LOT_TRANSITIONS: Record<OldMetalLotStatus, OldMetalLotStatus[]> = {
  RECEIVED:          ['PENDING', 'SENT_TO_MELT', 'ISSUED_TO_KARIGAR', 'VOIDED', 'GIVEN_TO_SUPPLIER'],
  PENDING:           ['SENT_TO_REFINERY', 'RECEIVED', 'VOIDED'],
  SENT_TO_REFINERY:  ['SETTLED', 'RECEIVED'], // FIX-P2-BATCHCANCEL-1 (v2.63)
  SENT_TO_MELT:      ['RECEIVED'],            // FIX-P2-BATCHCANCEL-1 (v2.63)
  ISSUED_TO_KARIGAR: ['RECEIVED'],
  SETTLED:           [],
  VOIDED:            [],
  GIVEN_TO_SUPPLIER: ['RECEIVED'], // FIX-OLDMETAL-SUPPLIER-REV-1 (v2.56): Phase 3 reverseSupplierPayment() via P2-7
};

// Backward-compatibility aliases preserved for Phase 3/4 callers
export type OldGoldLotStatus = OldMetalLotStatus;
export type OldGoldStatus = OldMetalLotStatus;

export type Metal = 'GOLD' | 'SILVER';
export type URDPurchaseStatus = 'DRAFT' | 'CONFIRMED' | 'CANCELLED'; // FIX-URD-CANCEL-1 (v2.57)
export type URDMetalType = 'GOLD' | 'SILVER';

// Fine Stock Types — STEP 12.16 (v2.60 FIX-P2-FINESTOCK-1, v2.61 FIX-P2-PURCHFINE-1, v2.63 FIX-P2-KPAY-1, v2.64 FIX-P2-KPAYREV-1)
export type FineStockDirection = 'IN' | 'OUT';

export type FineStockInMovementType =
  | 'REFINERY_RECEIPT'
  | 'SUPPLIER_PAYMENT_REVERSAL'
  | 'KARIGAR_RETURN'
  | 'KARIGAR_ISSUE_REVERSAL'
  | 'OPENING'
  | 'PURCHASE_RECEIPT'
  | 'KARIGAR_PAYMENT_REVERSAL';

export type FineStockOutMovementType =
  | 'ISSUED_TO_KARIGAR'
  | 'GIVEN_TO_SUPPLIER'
  | 'OPENING_REVERSAL'
  | 'PAID_TO_KARIGAR';

export type FineStockMovementType = FineStockInMovementType | FineStockOutMovementType;

export type FineStockRefType =
  | 'REFINERY_BATCH'
  | 'KARIGAR_ISSUE'
  | 'KARIGAR_RETURN'
  | 'KARIGAR_PAYMENT'
  | 'SUPPLIER_PAYMENT'
  | 'FINE_STOCK_MOVEMENT'
  | 'PURCHASE_INVOICE';

export interface FineStockInput {
  firmId: string;
  metal: Metal;
  fineWeightMg: number;
  movementType: FineStockMovementType;
  movementDate: string; // ISO date YYYY-MM-DD
  refType?: FineStockRefType | string | null;
  refId?: string | null;
  notes?: string | null;
}

export interface RecordOpeningFineStockInput {
  metal: Metal;
  fineWeightMg: number;
  entryDate: string; // ISO date YYYY-MM-DD
  notes?: string;
}

// P4-FIX-2 (v1.9) + ALIGN-FIX-1 (v1.11) + FIX-MS-1 (v1.19) + FIX-OLDMETAL-VOID-1 (v2.33)
export type MetalSource =
  | 'CUSTOMER'
  | 'KARIGAR'
  | 'EXCHANGE'
  | 'PURCHASE'
  | 'MELT_OUTPUT'
  | 'CUSTOMER_OLD_ORNAMENTS'
  | 'CUSTOMER_OLD_GOLD' // Legacy DB row compatibility
  | 'SUPPLIER_PURCHASE'
  | 'REFINERY_OUTPUT'
  | 'JOB_WORK_RETURN'
  | 'OPENING_BALANCE';

// Phase 2 canonical 16 members (incl. ITEM_SOLD — FIX-P2-ITEMSOLD-1 v2.39) + preserved Phase 4 event types
export type ItemEventType =
  | 'CREATED'
  | 'ITEM_STATUS_CHANGED'
  | 'WEIGHT_ADJUSTED'
  | 'HUID_ADDED'
  | 'BARCODE_REPRINTED'
  | 'ITEM_RETURNED'
  | 'ITEM_SENT_TO_KARIGAR'
  | 'ITEM_RETURNED_FROM_KARIGAR'
  | 'ITEM_EDITED'
  | 'PHANTOM_CREATED'
  | 'PHANTOM_RECONCILED'
  | 'SKU_CHANGED'
  | 'ITEM_ENTRY_DATE_CORRECTED'
  | 'HUID_CORRECTED'
  | 'METAL_SOURCE_CORRECTED'
  | 'ITEM_SOLD' // FIX-P2-ITEMSOLD-1 (v2.39): written only by Phase 3 postInvoice()
  // Phase 4 preserved event types
  | 'KARIGAR_ISSUE_REVERSED'
  | 'REFINERY_BATCH_CREATED'
  | 'REFINERY_BATCH_SENT'
  | 'REFINERY_OUTPUT_RECEIVED'
  | 'REFINERY_LOT_SETTLED'
  | 'REFINERY_BATCH_CLOSED'
  | 'MELT_BATCH_CREATED'
  | 'MELT_BATCH_CLOSED'
  | 'KARIGAR_GOLD_ISSUED'
  | 'KARIGAR_RETURN_RECORDED'
  | 'KARIGAR_LABOUR_GOLD_RECORDED'
  | 'KARIGAR_WASTAGE_EXCEEDED';

// FIX-IMM-1 (v1.23) + FIX-IMM-2 (v1.95) + FIX-UPDATEABLE-NOTE-1 (v2.41)
// Repository-layer type: omits only WRITE-ONCE/identity fields; saleInvoiceId/purchaseInvoiceId/phantomStockId
// remain writable for reconcilePhantomItem() and Exception 3. User-facing edits use UpdateableItemDraftFields.
export type UpdateableItemFields = Omit<
  Partial<Item>,
  'metalSource' | 'metal' | 'sku' | 'barcode' | 'id' | 'firmId' | 'createdAt'
>;

export type SizeUnit = 'INCH' | 'MM' | 'CM' | 'RING_SIZE';

export interface CreateItemInput {
  designId: string;
  categoryId: string;
  grossWeightMg: number;
  stoneWeightMg?: number;
  beadsWeightMg?: number;
  purityPercent: number;
  purityKarat: number;
  wastagePercent?: number;
  purchaseRatePaise?: number | null;
  primaryStoneId?: string | null;
  metalSource?: MetalSource;
  hsnCode: string;
  makingChargePaise?: number | null;
  stoneCostPaise?: number | null;
  location?: string | null;
  sizeValue?: number | null;
  sizeUnit?: SizeUnit | null;
  entryDate?: string;
  purchaseInvoiceId?: string; // FIX-CREATEINPUT-FIELDS-1 (v2.41): Phase 3 STEP 36.6 via createItemTx (P2-9)
  huid?: string | null;
}

export interface BulkItemInput extends Omit<CreateItemInput, 'huid'> {
  clientRef?: string;
}

export interface CreateOldMetalLotInput {
  receivedFrom: string;
  receivedDate: string; // ISO date YYYY-MM-DD
  grossWeightMg: number;
  metal: Metal; // REQUIRED, no default (FIX-OLDGOLD-METAL-1 v2.26)
  purityPercent: number;
  metalSource?: MetalSource;
  customerId?: string | null;
  saleInvoiceId?: string | null; // Mutually exclusive with urdPurchaseId (OLD_METAL_LINK_CONFLICT)
  urdPurchaseId?: string | null; // Mutually exclusive with saleInvoiceId
  purchaseRatePaise?: number | null; // Mutually exclusive with totalAmountPaise (OLD_METAL_COST_CONFLICT)
  totalAmountPaise?: number | null; // FIX-P2-LOTCOST-1 (v2.60, seam P2-16): pooled cost basis (>= 0 integer paise)
  notes?: string | null;
}

export type CreateOldGoldLotInput = CreateOldMetalLotInput;

export interface CreateGemstoneLotInput {
  stoneId: string;
  name: string;
  weightCaratX100: number;
  quantity?: number;
  purchaseRatePaisePerCarat?: number | null;
  totalPurchaseAmountPaise?: number | null;
  supplierName?: string | null;
  certificationRef?: string | null;
  notes?: string | null;
}

export interface CreateCategoryInput {
  name: string;
}

export type StoneType = 'DIAMOND' | 'RUBY' | 'EMERALD' | 'SAPPHIRE';

export interface CreateStoneInput {
  name: string;
  type: StoneType;
}

export interface CreateDesignInput {
  name: string; // 1 or 2 words only — validateDesignName()
  metal: Metal;
  defaultHsn?: string | null;
  stockType?: 'SERIALIZED' | 'LOOSE'; // Write-once, default 'SERIALIZED'
}

// Loose Stock Types — FEAT-LOOSE-STOCK-1 (v2.23) + FIX-LOOSE-RESTORE-1 (v2.37) + FIX-LOOSE-CATEGORY-1 (v2.38) + FIX-LOOSEEVENTTYPE-1 (v2.56)
export type LooseStockLotStatus = 'ACTIVE' | 'DEPLETED';
export type LooseStockEventType = 'STOCK_ADDED' | 'STOCK_SOLD' | 'LOT_DEPLETED' | 'STOCK_RESTORED';

export type AddLooseStockInput = {
  designId: string;
  categoryId: string;
  purityPercent: number;
  purityKarat: number; // Caller-resolved via percentToKarat(); 0 = non-standard/manual
  pieceCount: number;
  totalWeightMg: number;
  hsnCode?: string;
  purchaseRatePaise?: number;
  wastagePercent?: number;
};

export interface VerifyIssue {
  code: string;
  severity: 'CRITICAL' | 'WARNING' | 'INFO'; // FIX-VERIFYSEV-1 (v2.41)
  message: string;
}

// Entity types (inferred from Drizzle schemas)
export type Item = typeof items.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type Design = typeof designs.$inferSelect;
export type DesignPurityThreshold = typeof designPurityThresholds.$inferSelect;
export type Stone = typeof stones.$inferSelect;
export type OldMetalLot = typeof oldMetalLots.$inferSelect;
export type OldGoldLot = OldMetalLot;
export type URDPurchase = typeof urdPurchases.$inferSelect;
export type LooseStockLot = typeof looseStockLots.$inferSelect;
export type LooseStockEvent = typeof looseStockEvents.$inferSelect;
export type FineStockMovement = typeof fineStockMovements.$inferSelect;
export type DesignCategoryMap = typeof designCategoryMap.$inferSelect;
export type SequenceCounter = typeof sequenceCounters.$inferSelect;
export type ItemEvent = typeof itemEvents.$inferSelect;
export type GemstoneLot = typeof gemstoneLots.$inferSelect;
export type HsnCode = typeof hsnCodes.$inferSelect;

export type NewItem = typeof items.$inferInsert;
export type NewCategory = typeof categories.$inferInsert;
export type NewDesign = typeof designs.$inferInsert;
export type NewDesignPurityThreshold = typeof designPurityThresholds.$inferInsert;
export type NewStone = typeof stones.$inferInsert;
export type NewGemstoneLot = typeof gemstoneLots.$inferInsert;
export type NewItemEvent = typeof itemEvents.$inferInsert;
export type NewOldMetalLot = typeof oldMetalLots.$inferInsert;
export type NewOldGoldLot = NewOldMetalLot;
export type NewURDPurchase = typeof urdPurchases.$inferInsert;
export type NewLooseStockLot = typeof looseStockLots.$inferInsert;
export type NewLooseStockEvent = typeof looseStockEvents.$inferInsert;
export type NewFineStockMovement = typeof fineStockMovements.$inferInsert;
export type NewDesignCategoryMap = typeof designCategoryMap.$inferInsert;

export type FineStockMovementWithBalance = FineStockMovement & {
  runningBalanceMg: number;
};

// Cross-phase read models — Seams P2-5 (v2.37), P2-8 (v2.37), P2-13 (v2.39)
export type ItemWithDesign = Item & {
  itemName: string; // Joined designs.name
};

export type LooseStockLotWithDesign = LooseStockLot & {
  itemName: string; // Joined designs.name
};

export interface FYCloseHookResult {
  karigarOutstandingFineMg: number;
  refineryOutstandingFineMg: number;
  silver?: {
    karigarOutstandingFineMg: number;
    refineryOutstandingFineMg: number;
  };
}

export type SequenceCounterType = 'URD'; // GAP-I1 (v1.73): Phase 2 owns 'URD' only

export interface CreateURDPurchaseInput {
  purchaseDate: string; // ISO date YYYY-MM-DD
  customerId?: string | null;
  customerName: string;
  customerAddress?: string | null;
  customerMobile?: string | null;
  customerAadhaar?: string | null;
  customerPAN?: string | null;
  metalType: URDMetalType;
  grossWeightMg: number;
  purityPercent: number;
  ratePerGramPaise: number;
  adjustmentPaise?: number;
  totalValuePaise?: number;
  paymentMode: 'CASH' | 'BANK' | 'UPI';
  bankAccountId?: string | null;
  notes?: string | null;
}

// Search read models (SEARCH-1 v1.13 + FIX-GAP-P2-SIZE-1 v1.76)
export type ItemSearchResult = {
  itemId: string;
  sku: string;
  designName: string;
  categoryName: string;
  metal: Metal;
  grossWeightMg: number;
  purityPercent: number;
  huid: string | null;
  status: 'AVAILABLE' | 'PHANTOM_AVAILABLE' | 'DRAFT';
  barcode: string;
  netWeightMg: number;
  purityKarat: number;
  location: string | null;
  sizeValue: number | null;
  sizeUnit: SizeUnit | null;
};

export type DesignStockResult = {
  designId: string;
  designName: string;
  categoryName: string;
  metal: Metal;
  purityPercent: number;
  totalGrossWeightMg: number;
  availableCount: number;
  sizeValue: number | null;
  sizeUnit: SizeUnit | null;
};

// Drill-down read models (Screens A–F)
export type ItemDetail = {
  id: string;
  sku: string;
  barcode: string;
  huid: string | null;
  designId: string;
  designName: string;
  categoryId: string;
  categoryName: string;
  metal: Metal;
  purityPercent: number;
  purityKarat: number;
  grossWeightMg: number;
  stoneWeightMg: number;
  beadsWeightMg: number;
  netWeightMg: number;
  fineWeightMg: number;
  purityRoundingDeltaMg: number;
  wastagePercent: number;
  fineGoldChargedMg: number | null;
  sizeValue: number | null;
  sizeUnit: SizeUnit | null;
  status: StockStatus;
  location: string | null;
  metalSource: MetalSource;
  hsnCode: string;
  barcodeReprintRequired: boolean | number;
  phantomStockId: string | null;
  purchaseRatePaise: number | null;
  makingChargePaise: number | null;
  stoneCostPaise: number | null;
  saleInvoiceId: string | null;
  purchaseInvoiceId: string | null;
  createdAt: string;
  updatedAt: string;
  timeline: ItemTimelineEvent[];
};

export type ItemTimelineEvent = {
  id: string;
  eventType: ItemEventType;
  severity: 'INFO' | 'WARNING' | 'ERROR';
  timestamp: string;
  oldValue: string | null;
  newValue: string | null;
  reason: string | null;
  performedBy: string;
  karigarName?: string;
  karigarId?: string | null;
  outcome?: string;
  changes?: Record<string, { old: unknown; new: unknown }>;
};

export type DesignCategoryStockResult = {
  designId: string;
  designName: string;
  metal: Metal;
  purityPercent: number;
  purityKarat: number;
  availableCount: number;
  totalNetWeightMg: number;
};

export type CreatePhantomItemInput = {
  designId: string;
  categoryId: string;
  hsnCode: string;
  grossWeightMg: number;
  stoneWeightMg?: number;
  beadsWeightMg?: number;
  purityPercent: number;
  purityKarat?: number;
  primaryStoneId?: string | null;
  location?: string | null;
};

export type KarigarIssuedItem = {
  id: string;
  sku: string;
  barcode: string;
  designName: string;
  metal: Metal;
  purityPercent: number;
  purityKarat: number;
  grossWeightMg: number;
  netWeightMg: number;
  karigarName: string | null;
  karigarId?: string | null;
  updatedAt: string;
};

export interface StockWeightSummary {
  goldNetWeightMg: number;
  goldPhantomDebtMg: number;
  goldBalanceMg: number;
  silverNetWeightMg: number;
  silverPhantomDebtMg: number;
  silverBalanceMg: number;
}

export type MetalSourceStockResult = {
  metalSource: string;
  metal: Metal;
  totalNetWeightMg: number;
  itemCount: number;
};

export type BarcodeLabel = {
  frontSide: {
    designName: string;
    purityDisplay: string;
    grossWeightDisplay: string;
    netWeightDisplay: string;
  };
  backSide: {
    firmCode: string;
    barcodeValue: string;
    skuDisplay: string;
  };
};

// UpdateableItemDraftFields — applies to any non-terminal item, historical name preserved per v1.77
export type UpdateableItemDraftFields = Partial<{
  purityPercent: number;
  purityKarat: number;
  primaryStoneId: string | null;
  location: string | null;
  makingChargePaise: number | null;
  stoneCostPaise: number | null;
  purchaseRatePaise: number | null;
  sizeValue: number | null;
  sizeUnit: SizeUnit | null;
}>;

export interface LowStockDesignPurityVariant {
  designId: string;
  designName: string;
  purityPercent: number;
  availableCount: number;
  lowStockThreshold: number;
}

export type LowStockDesign = LowStockDesignPurityVariant;

// Canonical Phase 2 Audit Payload union (aligned with Phase 2 v2.66 STEP R — 39 canonical members + legacy compat)
export type Phase2AuditPayload =
  | { eventType: 'CATEGORY_CREATED'; payload: { categoryId: string; name: string; code: string; restored?: boolean } }
  | { eventType: 'CATEGORY_UPDATED'; payload: { categoryId: string; oldName: string; newName: string } }
  | { eventType: 'CATEGORY_SOFT_DELETED'; payload: { categoryId: string; name: string } }
  | { eventType: 'DESIGN_CREATED'; payload: { designId: string; name: string; code: string; metal: Metal; restored?: boolean } }
  | { eventType: 'DESIGN_UPDATED'; payload: { designId: string; changes?: Record<string, unknown>; purityPercent?: number; oldThreshold?: number | null; newThreshold?: number | null } }
  | { eventType: 'DESIGN_SOFT_DELETED'; payload: { designId: string; name: string } }
  | { eventType: 'STONE_CREATED'; payload: { name: string; type: string } }
  | { eventType: 'GEMSTONE_LOT_CREATED'; payload: { lotId: string; stoneId: string; name: string; weightCaratX100: number; quantity: number; purchaseRatePaisePerCarat: number | null; totalPurchaseAmountPaise: number | null } }
  | { eventType: 'GEMSTONE_LOT_STATUS_CHANGED'; payload: { lotId: string; oldStatus: string; newStatus: string; reason: string | null } }
  | { eventType: 'ITEM_CREATED'; payload: { sku: string; designId: string; categoryId: string; hsnCode: string; netWeightMg: number; fineWeightMg: number; purityRoundingDeltaMg: number; purityPercent: number; wastagePercent: number; fineGoldChargedMg: number | null; purchaseRatePaise: number | null; makingChargePaise: number | null; stoneCostPaise: number | null; location: string | null; metalSource: string; metal?: Metal; purchaseInvoiceId?: string | null; entryDate?: string; huid?: string | null; bulkInsert?: boolean } }
  | { eventType: 'HUID_ADDED'; payload: { itemId: string; sku: string; huid: string } }
  | { eventType: 'ITEM_STATUS_CHANGED'; payload: { itemId: string; sku: string; oldStatus: string; newStatus: string } }
  | { eventType: 'WEIGHT_ADJUSTED'; payload: { itemId: string; sku: string; oldGrossWeightMg: number; newGrossWeightMg: number; newNetWeightMg: number; newFineWeightMg: number; newPurityRoundingDeltaMg: number; newFineGoldChargedMg: number | null; reason: string } }
  | { eventType: 'BARCODE_REPRINTED'; payload: { itemId: string; sku: string } }
  | { eventType: 'OLD_METAL_LOT_CREATED'; payload: { lotId: string; grossWeightMg: number; purityPercent: number; metal: Metal; metalSource: string; receivedFrom: string; receivedDate: string; fineWeightMg: number; purityRoundingDeltaMg: number; purchaseRatePaise: number | null; totalAmountPaise: number | null; customerId?: string | null; saleInvoiceId?: string | null; urdPurchaseId?: string | null } }
  | { eventType: 'OLD_GOLD_LOT_CREATED'; payload: { lotId: string; metal: Metal; grossWeightMg: number; purityPercent: number; metalSource: string; receivedFrom: string; receivedDate: string; fineWeightMg: number; purityRoundingDeltaMg: number; purchaseRatePaise: number | null; totalAmountPaise: number | null; customerId?: string | null; saleInvoiceId?: string | null; urdPurchaseId?: string | null } }
  | { eventType: 'OLD_METAL_LOT_STATUS_CHANGED'; payload: { lotId: string; oldStatus: string; newStatus: string; reason: string | null } }
  | { eventType: 'OLD_GOLD_LOT_STATUS_CHANGED'; payload: { lotId: string; oldStatus: string; newStatus: string; reason: string | null } }
  | { eventType: 'FY_CLOSED'; payload: { fyId: string; closedAt: string } }
  | {
      eventType: 'FY_CLOSE_FINE_BALANCE';
      payload: {
        fyId: string;
        closedAt: string;
        fineBalanceComponents: {
          karigarOutstandingFineMg: number;
          refineryOutstandingFineMg: number;
          openGoldLotFineMg: number;
          totalOpeningFineMg: number;
          silver?: {
            karigarOutstandingFineMg: number;
            refineryOutstandingFineMg: number;
            openLotFineMg: number;
            totalOpeningFineMg: number;
          };
        };
      };
    }
  | { eventType: 'FY_ARCHIVE_INDEXED'; payload: { fyId: string; fyLabel: string; rowCount: number } }
  | { eventType: 'DRAFT_ITEM_DISCARDED'; payload: { sku: string; designId: string } } // RETIRED v1.88 — retained for historical audit rows
  | { eventType: 'ITEM_DELETED'; payload: { itemId: string; sku: string; designId: string; priorStatus: string; reason: string } }
  | { eventType: 'SEQUENCE_COUNTER_REPAIRED'; payload: { counterId: string; oldSeq: number; newSeq: number } }
  | { eventType: 'METAL_SOURCE_CORRECTED'; payload: { itemId: string; sku: string; oldMetalSource: string; newMetalSource: string; reason: string } }
  | { eventType: 'HUID_CORRECTED'; payload: { itemId: string; sku: string; oldHuid: string | null; newHuid: string; reason: string } }
  | { eventType: 'LOOSE_STOCK_ADDED'; payload: { lotId: string; designId: string; categoryId: string; pieceCount: number; totalWeightMg: number } }
  | { eventType: 'LOOSE_STOCK_SOLD'; payload: { lotId: string; qtySold: number; weightSoldMg: number; saleInvoiceId: string } }
  | { eventType: 'LOOSE_STOCK_RESTORED'; payload: { lotId: string; qtyReturned: number; weightReturnedMg: number; creditNoteId: string } }
  | { eventType: 'FINE_STOCK_OPENING_RECORDED'; payload: { movementId: string; metal: Metal; fineWeightMg: number; entryDate: string } } // v2.60 FIX-P2-FINESTOCK-1
  | { eventType: 'FINE_STOCK_OPENING_REVERSED'; payload: { movementId: string; reversalMovementId: string; metal: Metal; fineWeightMg: number; reason: string } } // v2.60 FIX-P2-FINESTOCK-1
  | { eventType: 'ITEM_EDITED'; payload: { itemId: string; sku: string; changes: Record<string, { old: unknown; new: unknown }>; reason: string | null } }
  | { eventType: 'ITEM_SENT_TO_KARIGAR'; payload: { itemId: string; sku: string; karigarName: string; karigarId?: string | null; reason: string; priorKarigarCount: number } }
  | { eventType: 'ITEM_RETURNED_FROM_KARIGAR'; payload: { itemId: string; sku: string; outcome: string; nextStatus: string; karigarName: string; reason: string | null } }
  | { eventType: 'PHANTOM_ITEM_CREATED'; payload: { sku: string; designId: string; categoryId: string; netWeightMg: number; fineWeightMg: number; purityRoundingDeltaMg: number; purityPercent: number; hsnCode: string; reason: string } }
  | { eventType: 'PHANTOM_RECONCILED'; payload: { phantomItemId: string; phantomSku: string; realItemId: string; realItemSku: string; netWeightMg: number; fineWeightMg: number; saleInvoiceId?: string | null; reconciledAt?: string } }
  | { eventType: 'URD_PURCHASE_CREATED'; payload: { urdId: string; lotId: string; metalType?: URDMetalType; customerName: string; customerId: string | null; grossWeightMg: number; purityPercent: number; fineWeightMg: number; purityRoundingDeltaMg: number; totalValuePaise: number } }
  | { eventType: 'URD_PURCHASE_CONFIRMED'; payload: { urdId: string; urdNumber: string; totalValuePaise: number } }
  | { eventType: 'URD_PURCHASE_CANCELLED'; payload: { urdId: string; urdNumber: string | null; lotId: string; previousStatus: URDPurchaseStatus; totalValuePaise: number; reason: string } }
  | { eventType: 'ITEM_ENTRY_DATE_CORRECTED'; payload: { oldCreatedAt: string; newCreatedAt: string; skuChanged: boolean } }
  | { eventType: 'SKU_CHANGED'; payload: { oldSku: string; newSku: string; oldCreatedAt: string; newCreatedAt: string; reason: string } };
