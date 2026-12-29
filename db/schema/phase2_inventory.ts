import {
  sqliteTable,
  text,
  integer,
  real,
  index,
  foreignKey,
  unique,
  primaryKey,
  uniqueIndex,
  check,
} from 'drizzle-orm/sqlite-core';
import { isNotNull, sql } from 'drizzle-orm';
import { firms, financialYears } from './phase1_core';

// =============================================================================
// PHASE 2 — INVENTORY TRUTH LAYER (v2.66 SPECIFICATION)
// Aligned with FIX-P2-FINESTOCK-1 (v2.60), FIX-P2-PURCHFINE-1 (v2.61),
// FIX-P2-KPAY-1 (v2.63), and FIX-P2-KPAYREV-1 (v2.64).
// Preserves Phase 4 item_events enum extensions and legacy oldGoldLots alias.
// =============================================================================

export {
  PURITY_MAP,
  PURITY_PERCENT_EXTENDED,
  PURITY_ROUND_TO_100,
  karatToPercent,
  percentToKarat,
} from '../../utils/purity.constants';

// Categories (Step 2 — ARCH-FLAT-CAT v1.42: Flat structure, no metal column)
export const categories = sqliteTable(
  'categories',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    firmId: text('firm_id').notNull(),
    isActive: integer('is_active').notNull().default(1),
    code: text('code').notNull(), // CAT-DES-DISPLAY-CODE (v1.42): e.g. CAT0001
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => ({
    firmFk: foreignKey({ columns: [table.firmId], foreignColumns: [firms.id] }),
    uqCategoryFirmName: uniqueIndex('uq_category_firm_name').on(table.firmId, sql`lower(${table.name})`),
    idxCategoriesFirmActive: index('idx_categories_firm_active').on(table.firmId, table.isActive),
  })
);

// Designs (Step 3 — FIX-LOOSESTOCK-STOCKTYPE-1 v2.24, uq_design_firm_name v2.41)
export const designs = sqliteTable(
  'designs',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    code: text('code').notNull(), // CAT-DES-DISPLAY-CODE (v1.42): e.g. DES0001
    metal: text('metal', { enum: ['GOLD', 'SILVER'] }).notNull(),
    defaultHsn: text('default_hsn'),
    firmId: text('firm_id').notNull(),
    stockType: text('stock_type', { enum: ['SERIALIZED', 'LOOSE'] }).default('SERIALIZED').notNull(),
    isActive: integer('is_active').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => ({
    firmFk: foreignKey({ columns: [table.firmId], foreignColumns: [firms.id] }),
    uqDesignFirmName: uniqueIndex('uq_design_firm_name').on(
      table.firmId,
      sql`lower(${table.name})`,
      table.metal
    ),
    idxDesignsFirmId: index('idx_designs_firm_id').on(table.firmId),
    idxDesignsFirmActive: index('idx_designs_firm_active').on(table.firmId, table.isActive),
    idxDesignsFirmMetal: index('idx_designs_firm_metal').on(table.firmId, table.metal),
  })
);

// Design Purity Thresholds (Step 3 / Step 9-Lite GAP-3 — FIX-LOWSTOCK-PURITYGRAIN-1 v2.13)
export const designPurityThresholds = sqliteTable(
  'design_purity_thresholds',
  {
    designId: text('design_id').notNull(),
    purityPercent: real('purity_percent').notNull(),
    lowStockThreshold: integer('low_stock_threshold').notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.designId, table.purityPercent] }),
    designFk: foreignKey({ columns: [table.designId], foreignColumns: [designs.id] }),
  })
);

// Items (individual SKUs — Step 6, FIX-SKU-FIRMSCOPE-1 v2.42, FIX-ITEMS-SIZECHECK-1 v2.44)
export const items = sqliteTable(
  'items',
  {
    id: text('id').primaryKey(),
    sku: text('sku').notNull(), // Firm-scoped unique via uq_items_firm_sku (v2.42)
    barcode: text('barcode').notNull(), // = sku; firm-scoped unique via uq_items_firm_barcode (v2.42)
    barcodeReprintRequired: integer('barcode_reprint_required').notNull().default(0),
    huid: text('huid').unique(), // Globally unique across firms by BIS law
    designId: text('design_id').notNull(),
    categoryId: text('category_id').notNull(),
    firmId: text('firm_id').notNull(),
    primaryStoneId: text('primary_stone_id'),
    metal: text('metal', { enum: ['GOLD', 'SILVER'] }).notNull().default('GOLD'),
    purityPercent: real('purity_percent').notNull(),
    purityKarat: real('purity_karat').notNull(),
    grossWeightMg: integer('gross_weight_mg').notNull(),
    stoneWeightMg: integer('stone_weight_mg').notNull().default(0),
    beadsWeightMg: integer('beads_weight_mg').notNull().default(0),
    netWeightMg: integer('net_weight_mg').notNull(),
    fineWeightMg: integer('fine_weight_mg').notNull(),
    purityRoundingDeltaMg: integer('purity_rounding_delta_mg').notNull().default(0),
    wastagePercent: real('wastage_percent').notNull().default(0),
    fineGoldChargedMg: integer('fine_gold_charged_mg'),
    purchaseRatePaise: integer('purchase_rate_paise'),
    makingChargePaise: integer('making_charge_paise'),
    stoneCostPaise: integer('stone_cost_paise'),
    location: text('location'),
    saleInvoiceId: text('sale_invoice_id'), // Plain TEXT (FIX-FKON-NOFORWARD-1 v2.50)
    purchaseInvoiceId: text('purchase_invoice_id'), // Plain TEXT (FIX-FKON-NOFORWARD-1 v2.50)
    phantomStockId: text('phantom_stock_id'),
    hsnCode: text('hsn_code').notNull(),
    sizeValue: real('size_value'),
    sizeUnit: text('size_unit', { enum: ['INCH', 'MM', 'CM', 'RING_SIZE'] }),
    metalSource: text('metal_source', {
      enum: [
        'CUSTOMER',
        'KARIGAR',
        'EXCHANGE',
        'PURCHASE',
        'MELT_OUTPUT',
        'CUSTOMER_OLD_ORNAMENTS',
        'CUSTOMER_OLD_GOLD',
        'SUPPLIER_PURCHASE',
        'REFINERY_OUTPUT',
        'JOB_WORK_RETURN',
        'OPENING_BALANCE',
      ],
    })
      .notNull()
      .default('SUPPLIER_PURCHASE'),
    status: text('status', {
      enum: [
        'DRAFT',
        'AVAILABLE',
        'SOLD',
        'SENT_TO_REFINERY',
        'MELTED',
        'DAMAGED',
        'RETURNED',
        'SENT_TO_MELT',
        'SENT_TO_KARIGAR',
        'PHANTOM_AVAILABLE',
        'PHANTOM_SOLD',
      ],
    })
      .notNull()
      .default('DRAFT'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => ({
    designFk: foreignKey({ columns: [table.designId], foreignColumns: [designs.id] }),
    categoryFk: foreignKey({ columns: [table.categoryId], foreignColumns: [categories.id] }),
    firmFk: foreignKey({ columns: [table.firmId], foreignColumns: [firms.id] }),
    stoneFk: foreignKey({ columns: [table.primaryStoneId], foreignColumns: [stones.id] }),
    uqItemsFirmSku: uniqueIndex('uq_items_firm_sku').on(table.firmId, table.sku),
    uqItemsFirmBarcode: uniqueIndex('uq_items_firm_barcode').on(table.firmId, table.barcode),
    metalCheck: check('chk_items_metal', sql`${table.metal} IN ('GOLD', 'SILVER')`),
    sizePairingCheck: check(
      'chk_items_size_pairing',
      sql`(${table.sizeValue} IS NULL AND ${table.sizeUnit} IS NULL) OR (${table.sizeValue} IS NOT NULL AND ${table.sizeUnit} IS NOT NULL)`
    ),
    idxItemsFirmStatus: index('idx_items_firm_status').on(table.firmId, table.status),
    idxItemsDesignId: index('idx_items_design_id').on(table.designId),
    idxItemsDesignStatus: index('idx_items_design_status').on(table.designId, table.status),
    idxItemsSku: index('idx_items_sku').on(table.sku, table.firmId),
    idxItemsHuid: index('idx_items_huid').on(table.huid).where(isNotNull(table.huid)),
    idxItemsCategory: index('idx_items_category').on(table.categoryId),
    idxItemsCategoryStatus: index('idx_items_category_status').on(
      table.firmId,
      table.categoryId,
      table.status
    ),
    idxItemsSaleInvoice: index('idx_items_sale_invoice')
      .on(table.saleInvoiceId)
      .where(isNotNull(table.saleInvoiceId)),
    idxItemsPurchaseInvoice: index('idx_items_purchase_invoice')
      .on(table.purchaseInvoiceId)
      .where(isNotNull(table.purchaseInvoiceId)),
    idxItemsPhantomAvailable: index('idx_items_phantom_available')
      .on(table.firmId, table.phantomStockId)
      .where(sql`status = 'PHANTOM_AVAILABLE'`),
    idxItemsPhantomSold: index('idx_items_phantom_sold')
      .on(table.firmId, table.phantomStockId)
      .where(sql`status = 'PHANTOM_SOLD'`),
    idxItemsSize: index('idx_items_size')
      .on(table.firmId, table.sizeUnit, table.sizeValue)
      .where(isNotNull(table.sizeValue)),
  })
);

// Item Events (append-only audit trail per item — FIX-KARIGARID-MIGRATION-1 v2.37, FIX-FKON-NOFORWARD-1 v2.50)
export const itemEvents = sqliteTable(
  'item_events',
  {
    id: text('id').primaryKey(),
    itemId: text('item_id').notNull(),
    firmId: text('firm_id').notNull(),
    karigarId: text('karigar_id'), // Plain TEXT — no forward FK to Phase 3 karigar table (FIX-FKON-NOFORWARD-1)
    eventType: text('event_type', {
      enum: [
        'CREATED',
        'ITEM_STATUS_CHANGED',
        'WEIGHT_ADJUSTED',
        'HUID_ADDED',
        'BARCODE_REPRINTED',
        'ITEM_RETURNED',
        'ITEM_SENT_TO_KARIGAR',
        'ITEM_RETURNED_FROM_KARIGAR',
        'ITEM_EDITED',
        'PHANTOM_CREATED',
        'PHANTOM_RECONCILED',
        'SKU_CHANGED',
        'ITEM_ENTRY_DATE_CORRECTED',
        'HUID_CORRECTED',
        'METAL_SOURCE_CORRECTED',
        'ITEM_SOLD',
        // Phase 4 preserved event types
        'REFINERY_BATCH_CREATED',
        'REFINERY_BATCH_SENT',
        'REFINERY_OUTPUT_RECEIVED',
        'REFINERY_LOT_SETTLED',
        'REFINERY_BATCH_CLOSED',
        'MELT_BATCH_CREATED',
        'MELT_BATCH_CLOSED',
        'KARIGAR_GOLD_ISSUED',
        'KARIGAR_RETURN_RECORDED',
        'KARIGAR_LABOUR_GOLD_RECORDED',
        'KARIGAR_ISSUE_REVERSED',
        'KARIGAR_WASTAGE_EXCEEDED',
      ],
    }).notNull(),
    severity: text('severity', { enum: ['INFO', 'WARNING', 'ERROR'] }).notNull(),
    performedBy: text('performed_by').notNull(),
    reason: text('reason'),
    oldValue: text('old_value'),
    newValue: text('new_value'),
    timestamp: text('timestamp').notNull(),
  },
  (table) => ({
    itemFk: foreignKey({ columns: [table.itemId], foreignColumns: [items.id] }).onDelete('restrict'),
    firmFk: foreignKey({ columns: [table.firmId], foreignColumns: [firms.id] }),
    idxItemEventsItem: index('idx_item_events_item').on(table.itemId, table.firmId, table.timestamp),
    idxItemEventsFirmType: index('idx_item_events_firm_type').on(table.firmId, table.eventType),
    idxItemEventsKarigar: index('idx_item_events_karigar')
      .on(table.firmId, table.karigarId)
      .where(isNotNull(table.karigarId)),
  })
);

// Loose Stock Lots (STEP 6.9 — FEAT-LOOSE-STOCK-1 v2.23, FIX-LOOSE-CATEGORY-1 v2.38)
export const looseStockLots = sqliteTable(
  'loose_stock_lots',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id').notNull(),
    designId: text('design_id').notNull(),
    categoryId: text('category_id'), // Nullable FK -> categories.id (FIX-LOOSE-CATEGORY-1 v2.38)
    purityPercent: real('purity_percent').notNull(),
    purityKarat: real('purity_karat').notNull(),
    metal: text('metal', { enum: ['GOLD', 'SILVER'] }).notNull(),
    pieceCount: integer('piece_count').notNull(),
    totalWeightMg: integer('total_weight_mg').notNull(),
    hsnCode: text('hsn_code').notNull(),
    status: text('status', { enum: ['ACTIVE', 'DEPLETED'] }).notNull().default('ACTIVE'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => ({
    firmFk: foreignKey({ columns: [table.firmId], foreignColumns: [firms.id] }),
    designFk: foreignKey({ columns: [table.designId], foreignColumns: [designs.id] }),
    categoryFk: foreignKey({ columns: [table.categoryId], foreignColumns: [categories.id] }),
    uniqueLot: unique().on(table.designId, table.purityPercent, table.firmId),
    idxLooseStockLotsFirmStatus: index('idx_loose_stock_lots_firm_status').on(
      table.firmId,
      table.status
    ),
    idxLooseStockLotsDesign: index('idx_loose_stock_lots_design').on(table.designId),
    idxLooseStockLotsCategory: index('idx_loose_stock_lots_category').on(
      table.firmId,
      table.categoryId
    ),
  })
);

// Loose Stock Events (STEP 6.9 — FIX-LOOSE-RESTORE-1 v2.37)
export const looseStockEvents = sqliteTable(
  'loose_stock_events',
  {
    id: text('id').primaryKey(),
    lotId: text('lot_id').notNull(),
    firmId: text('firm_id').notNull(),
    eventType: text('event_type', {
      enum: ['STOCK_ADDED', 'STOCK_SOLD', 'LOT_DEPLETED', 'STOCK_RESTORED'],
    }).notNull(),
    pieceCountDelta: integer('piece_count_delta').notNull(),
    weightMgDelta: integer('weight_mg_delta').notNull(),
    purchaseRatePaise: integer('purchase_rate_paise'),
    wastagePercent: real('wastage_percent'),
    saleInvoiceId: text('sale_invoice_id'), // Plain TEXT (no forward FK to Phase 3)
    creditNoteId: text('credit_note_id'), // Plain TEXT (FIX-LOOSE-RESTORE-1 v2.37)
    performedBy: text('performed_by').notNull(),
    timestamp: text('timestamp').notNull(),
  },
  (table) => ({
    lotFk: foreignKey({ columns: [table.lotId], foreignColumns: [looseStockLots.id] }).onDelete(
      'restrict'
    ),
    firmFk: foreignKey({ columns: [table.firmId], foreignColumns: [firms.id] }),
    idxLooseStockEventsLot: index('idx_loose_stock_events_lot').on(table.lotId, table.timestamp),
    idxLooseStockEventsFirm: index('idx_loose_stock_events_firm').on(table.firmId, table.eventType),
  })
);

// Fine Stock Movements (STEP 12.16 — FIX-P2-FINESTOCK-1 v2.60 + FIX-P2-PURCHFINE-1 v2.61 + FIX-P2-KPAY-1 v2.63 + FIX-P2-KPAYREV-1 v2.64)
// Append-only perpetual fine-metal stock per firm & metal (counted in fine weight at 100%).
// Consumed by Phase 3 (supplier/karigar metal payments & bullion purchase receipts) and Phase 4 (refinery & karigar).
export const fineStockMovements = sqliteTable(
  'fine_stock_movements',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id').notNull(),
    metal: text('metal', { enum: ['GOLD', 'SILVER'] }).notNull(),
    direction: text('direction', { enum: ['IN', 'OUT'] }).notNull(),
    fineWeightMg: integer('fine_weight_mg').notNull(), // integer > 0
    movementType: text('movement_type', {
      enum: [
        'REFINERY_RECEIPT',
        'SUPPLIER_PAYMENT_REVERSAL',
        'KARIGAR_RETURN',
        'KARIGAR_ISSUE_REVERSAL',
        'OPENING',
        'PURCHASE_RECEIPT',
        'KARIGAR_PAYMENT_REVERSAL',
        'ISSUED_TO_KARIGAR',
        'GIVEN_TO_SUPPLIER',
        'OPENING_REVERSAL',
        'PAID_TO_KARIGAR',
      ],
    }).notNull(),
    movementDate: text('movement_date').notNull(), // ISO date YYYY-MM-DD
    refType: text('ref_type'), // REFINERY_BATCH | KARIGAR_ISSUE | KARIGAR_RETURN | KARIGAR_PAYMENT | SUPPLIER_PAYMENT | FINE_STOCK_MOVEMENT | PURCHASE_INVOICE
    refId: text('ref_id'),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
  },
  (table) => ({
    firmFk: foreignKey({ columns: [table.firmId], foreignColumns: [firms.id] }),
    metalCheck: check('chk_fine_stock_metal', sql`${table.metal} IN ('GOLD', 'SILVER')`),
    directionCheck: check('chk_fine_stock_direction', sql`${table.direction} IN ('IN', 'OUT')`),
    weightCheck: check('chk_fine_stock_weight', sql`${table.fineWeightMg} > 0`),
    movementTypeCheck: check(
      'chk_fine_stock_movement_type',
      sql`${table.movementType} IN ('REFINERY_RECEIPT','SUPPLIER_PAYMENT_REVERSAL','KARIGAR_RETURN','KARIGAR_ISSUE_REVERSAL','OPENING','PURCHASE_RECEIPT','KARIGAR_PAYMENT_REVERSAL','ISSUED_TO_KARIGAR','GIVEN_TO_SUPPLIER','OPENING_REVERSAL','PAID_TO_KARIGAR')`
    ),
    directionMovementCheck: check(
      'chk_fine_stock_dir_movement',
      sql`(${table.direction} = 'IN' AND ${table.movementType} IN ('REFINERY_RECEIPT','SUPPLIER_PAYMENT_REVERSAL','KARIGAR_RETURN','KARIGAR_ISSUE_REVERSAL','OPENING','PURCHASE_RECEIPT','KARIGAR_PAYMENT_REVERSAL')) OR (${table.direction} = 'OUT' AND ${table.movementType} IN ('ISSUED_TO_KARIGAR','GIVEN_TO_SUPPLIER','OPENING_REVERSAL','PAID_TO_KARIGAR'))`
    ),
    idxFineStockFirmMetalDate: index('idx_fine_stock_firm_metal_date').on(
      table.firmId,
      table.metal,
      table.movementDate
    ),
    idxFineStockRef: index('idx_fine_stock_ref')
      .on(table.movementType, table.refId)
      .where(isNotNull(table.refId)),
  })
);

// Sequence Counters (Step 5)
export const sequenceCounters = sqliteTable(
  'sequence_counters',
  {
    id: text('id').primaryKey(), // '{firmId}_{MMYY}' or '{firmId}_{type}_{fyLabel}'
    firmId: text('firm_id').notNull(),
    month: text('month').notNull(),
    year: text('year').notNull(),
    currentSeq: integer('current_seq').notNull().default(0),
    lastUsedAt: text('last_used_at').notNull(),
  },
  (table) => ({
    firmFk: foreignKey({ columns: [table.firmId], foreignColumns: [firms.id] }),
    idxSequenceCountersFirmMonth: index('idx_sequence_counters_firm_month').on(
      table.firmId,
      table.month
    ),
  })
);

// Old Metal Lots (FIX-OLDMETAL-VOID-1 v2.33, FIX-FKON-NOFORWARD-1 v2.50, FIX-OLDMETAL-SUPPLIER-1 v2.55, FIX-P2-STATE-1 v2.60)
export const oldMetalLots = sqliteTable(
  'old_metal_lots',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id').notNull(),
    receivedFrom: text('received_from').notNull(),
    receivedDate: text('received_date').notNull(), // ISO date YYYY-MM-DD
    grossWeightMg: integer('gross_weight_mg').notNull(),
    metal: text('metal', { enum: ['GOLD', 'SILVER'] }).notNull().default('GOLD'),
    purityPercent: real('purity_percent').notNull(),
    metalSource: text('metal_source').notNull().default('CUSTOMER'),
    notes: text('notes'),
    status: text('status', {
      enum: [
        'RECEIVED',
        'PENDING',
        'SENT_TO_REFINERY',
        'SETTLED',
        'SENT_TO_MELT',
        'ISSUED_TO_KARIGAR',
        'VOIDED',
        'GIVEN_TO_SUPPLIER',
      ],
    })
      .notNull()
      .default('RECEIVED'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    customerId: text('customer_id'), // Plain TEXT (FIX-FKON-NOFORWARD-1 v2.50)
    saleInvoiceId: text('sale_invoice_id'), // Plain TEXT (FIX-FKON-NOFORWARD-1 v2.50)
    urdPurchaseId: text('urd_purchase_id'), // Plain TEXT — circular FK cut (FIX-FKON-NOFORWARD-1 v2.50)
    fineWeightMg: integer('fine_weight_mg').notNull().default(0), // FIX-P2-STATE-1 (v2.60): stored as-bought fine weight (read verbatim by Phase 4 & closeFY)
    purityRoundingDeltaMg: integer('purity_rounding_delta_mg').notNull().default(0),
    purchaseRatePaise: integer('purchase_rate_paise'),
    totalAmountPaise: integer('total_amount_paise'),
  },
  (table) => ({
    firmFk: foreignKey({ columns: [table.firmId], foreignColumns: [firms.id] }),
    idxOldMetalLotsFirm: index('idx_old_metal_lots_firm').on(
      table.firmId,
      table.status,
      table.metalSource
    ),
    idxOldMetalLotsCustomer: index('idx_old_metal_lots_customer')
      .on(table.firmId, table.customerId)
      .where(isNotNull(table.customerId)),
    idxOldMetalLotsSaleInvoice: index('idx_old_metal_lots_sale_invoice')
      .on(table.firmId, table.saleInvoiceId)
      .where(isNotNull(table.saleInvoiceId)),
  })
);

// Backward-compatibility alias preserved for Phase 1 / Phase 3 / Phase 4 callers
export const oldGoldLots = oldMetalLots;

// URD Purchases (Step 12.9, FIX-FKON-NOFORWARD-1 v2.50, FIX-URD-CANCEL-1 v2.57)
export const urdPurchases = sqliteTable(
  'urd_purchases',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id').notNull(),
    fyId: text('fy_id').notNull(),
    urdNumber: text('urd_number'), // null until CONFIRMED; never reused if CANCELLED
    purchaseDate: text('purchase_date').notNull(), // ISO date YYYY-MM-DD
    customerId: text('customer_id'), // Plain TEXT (FIX-FKON-NOFORWARD-1 v2.50)
    customerName: text('customer_name').notNull(),
    customerAddress: text('customer_address'),
    customerMobile: text('customer_mobile'),
    customerAadhaar: text('customer_aadhaar'),
    customerPAN: text('customer_pan'),
    metalType: text('metal_type').notNull(), // 'GOLD' | 'SILVER'
    grossWeightMg: integer('gross_weight_mg').notNull(), // FIX-P2-URDNET-1 (v2.60): column name preserved; UI labels as Net Weight (no stone field exists)
    purityPercent: real('purity_percent').notNull(),
    fineWeightMg: integer('fine_weight_mg').notNull(),
    purityRoundingDeltaMg: integer('purity_rounding_delta_mg').notNull().default(0),
    ratePerGramPaise: integer('rate_per_gram_paise').notNull(),
    totalValuePaise: integer('total_value_paise').notNull(),
    paymentMode: text('payment_mode').notNull(), // 'CASH' | 'BANK' | 'UPI'
    bankAccountId: text('bank_account_id'),
    oldMetalLotId: text('old_metal_lot_id').notNull(), // FK -> old_metal_lots.id (lot inserted first)
    status: text('status', {
      enum: ['DRAFT', 'CONFIRMED', 'CANCELLED'],
    })
      .notNull()
      .default('DRAFT'),
    cancelledAt: text('cancelled_at'), // FIX-URD-CANCEL-1 (v2.57)
    cancelReason: text('cancel_reason'), // FIX-URD-CANCEL-1 (v2.57)
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => ({
    firmFk: foreignKey({ columns: [table.firmId], foreignColumns: [firms.id] }),
    fyFk: foreignKey({ columns: [table.fyId], foreignColumns: [financialYears.id] }),
    lotFk: foreignKey({ columns: [table.oldMetalLotId], foreignColumns: [oldMetalLots.id] }),
    idxUrdPurchasesFirm: index('idx_urd_purchases_firm').on(
      table.firmId,
      table.status,
      table.purchaseDate
    ),
    idxUrdPurchasesCustomer: index('idx_urd_purchases_customer')
      .on(table.firmId, table.customerId)
      .where(isNotNull(table.customerId)),
    idxUrdPurchasesFy: index('idx_urd_purchases_fy').on(table.firmId, table.fyId),
  })
);

// Design-Category Map (Step 3.5 — DESIGN-CAT-MAP v1.42)
export const designCategoryMap = sqliteTable(
  'design_category_map',
  {
    id: text('id').primaryKey(),
    designId: text('design_id').notNull(),
    categoryId: text('category_id').notNull(),
    firmId: text('firm_id').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => ({
    designFk: foreignKey({ columns: [table.designId], foreignColumns: [designs.id] }).onDelete('cascade'),
    categoryFk: foreignKey({ columns: [table.categoryId], foreignColumns: [categories.id] }).onDelete(
      'cascade'
    ),
    firmFk: foreignKey({ columns: [table.firmId], foreignColumns: [firms.id] }),
    uniqueDCM: unique().on(table.designId, table.categoryId, table.firmId),
    idxDcmDesign: index('idx_dcm_design').on(table.designId),
    idxDcmCategory: index('idx_dcm_category').on(table.categoryId),
  })
);

// Stones (Step 4 — FIX-MISSING-CREATE-1 v1.95)
export const stones = sqliteTable(
  'stones',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    type: text('type', { enum: ['DIAMOND', 'RUBY', 'EMERALD', 'SAPPHIRE'] }).notNull(),
    firmId: text('firm_id').notNull(),
    isActive: integer('is_active').default(1).notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => ({
    firmFk: foreignKey({ columns: [table.firmId], foreignColumns: [firms.id] }),
  })
);

// Gemstone Lots (Step 4.5 — GEMSTONE-1 v1.21)
export const gemstoneLots = sqliteTable(
  'gemstone_lots',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id').notNull(),
    stoneId: text('stone_id').notNull(),
    name: text('name').notNull(),
    weightCaratX100: integer('weight_carat_x100').notNull(),
    quantity: integer('quantity').notNull().default(1),
    purchaseRatePaisePerCarat: integer('purchase_rate_paise_per_carat'),
    totalPurchaseAmountPaise: integer('total_purchase_amount_paise'),
    supplierName: text('supplier_name'),
    certificationRef: text('certification_ref'),
    status: text('status', { enum: ['AVAILABLE', 'SOLD', 'DAMAGED'] }).notNull().default('AVAILABLE'),
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => ({
    firmFk: foreignKey({ columns: [table.firmId], foreignColumns: [firms.id] }),
    stoneFk: foreignKey({ columns: [table.stoneId], foreignColumns: [stones.id] }),
    idxGemstoneLotsFirmStatus: index('idx_gemstone_lots_firm_status').on(table.firmId, table.status),
    idxGemstoneLotsName: index('idx_gemstone_lots_name').on(table.name),
  })
);

// HSN Code Master (Step 4.75 — FIX-HSN-MASTER-1 v1.46)
export const hsnCodes = sqliteTable(
  'hsn_codes',
  {
    id: text('id').primaryKey(),
    code: text('code').notNull().unique(),
    description: text('description').notNull(),
    chapter: text('chapter').notNull().default('71'),
    isActive: integer('is_active').notNull().default(1),
    createdAt: text('created_at').notNull(),
  },
  (table) => ({
    idxHsnCode: index('idx_hsn_code').on(table.code),
    idxHsnChapter: index('idx_hsn_chapter').on(table.chapter),
  })
);

// =============================================================================
// ENTITY & INSERT TYPES
// =============================================================================
export type Category = typeof categories.$inferSelect;
export type NewCategory = typeof categories.$inferInsert;

export type Design = typeof designs.$inferSelect;
export type NewDesign = typeof designs.$inferInsert;

export type DesignPurityThreshold = typeof designPurityThresholds.$inferSelect;
export type NewDesignPurityThreshold = typeof designPurityThresholds.$inferInsert;

export type Item = typeof items.$inferSelect;
export type NewItem = typeof items.$inferInsert;

export type ItemEvent = typeof itemEvents.$inferSelect;
export type NewItemEvent = typeof itemEvents.$inferInsert;

export type LooseStockLot = typeof looseStockLots.$inferSelect;
export type NewLooseStockLot = typeof looseStockLots.$inferInsert;

export type LooseStockEvent = typeof looseStockEvents.$inferSelect;
export type NewLooseStockEvent = typeof looseStockEvents.$inferInsert;

export type FineStockMovement = typeof fineStockMovements.$inferSelect;
export type NewFineStockMovement = typeof fineStockMovements.$inferInsert;

export type SequenceCounter = typeof sequenceCounters.$inferSelect;
export type NewSequenceCounter = typeof sequenceCounters.$inferInsert;

export type OldMetalLot = typeof oldMetalLots.$inferSelect;
export type NewOldMetalLot = typeof oldMetalLots.$inferInsert;
export type OldGoldLot = OldMetalLot;
export type NewOldGoldLot = NewOldMetalLot;

export type URDPurchase = typeof urdPurchases.$inferSelect;
export type NewURDPurchase = typeof urdPurchases.$inferInsert;

export type DesignCategoryMap = typeof designCategoryMap.$inferSelect;
export type NewDesignCategoryMap = typeof designCategoryMap.$inferInsert;

export type Stone = typeof stones.$inferSelect;
export type NewStone = typeof stones.$inferInsert;

export type GemstoneLot = typeof gemstoneLots.$inferSelect;
export type NewGemstoneLot = typeof gemstoneLots.$inferInsert;

export type HsnCode = typeof hsnCodes.$inferSelect;
export type NewHsnCode = typeof hsnCodes.$inferInsert;
