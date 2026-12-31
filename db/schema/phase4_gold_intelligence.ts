import { sql } from 'drizzle-orm';
import {
  sqliteTable,
  text,
  integer,
  real,
  index,
  uniqueIndex,
  foreignKey,
} from 'drizzle-orm/sqlite-core';
import { firms } from './phase1_core';
import { oldMetalLots } from './phase2_inventory';
import { karigar } from './phase3_money_truth';

// =============================================================================
// PHASE 4 — METAL INTELLIGENCE LAYER v1.38: REFINERY BATCH SCHEMA (Step 4)
// =============================================================================

// TABLE 1: refinery_batches
export const refineryBatches = sqliteTable(
  'refinery_batches',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id').notNull(),
    supplierId: text('supplier_id').notNull(), // Refinery supplier (type=REFINERY)
    metal: text('metal', { enum: ['GOLD', 'SILVER'] }).notNull(), // FIX-P4-REFPATH-1: one batch = one metal, no default
    status: text('status', {
      enum: ['CREATED', 'SENT', 'RECEIVED', 'SETTLED', 'CLOSED', 'CANCELLED'],
    })
      .notNull()
      .default('CREATED'),
    sentDate: text('sent_date'), // ISO date when sent
    receivedDate: text('received_date'), // ISO date when received back
    // Input (FIX-P4-NETWT-1 / FIX-P4-PROFIT-1)
    totalInputNetWeightMg: integer('total_input_net_weight_mg'), // SUM(refinery_batch_lots.input_net_weight_mg) at SENT
    totalInputFineMg: integer('total_input_fine_mg'), // SUM(input_fine_mg) at SENT
    totalInputCostPaise: integer('total_input_cost_paise'), // SUM(input_cost_paise) at SENT; NULL if any input cost is NULL
    // Output (FIX-P4-REFSETTLE-1 / D21)
    settlementMode: text('settlement_mode', { enum: ['CASH', 'METAL', 'BOTH'] }),
    outputNetWeightMg: integer('output_net_weight_mg'), // net weight of whole output reported by refinery
    testedPurityPct: real('tested_purity_pct'), // tested purity of whole output
    totalOutputFineMg: integer('total_output_fine_mg'), // F = resolveFineWeightMg(outputNetWeightMg, testedPurityPct, metal)
    refineryLossNetMg: integer('refinery_loss_net_mg'), // totalInputNetWeightMg - outputNetWeightMg (signed; D22)
    metalFineMg: integer('metal_fine_mg'), // fine taken as metal (= fine stock IN); 0 for CASH
    cashFineMg: integer('cash_fine_mg'), // fine taken as cash; 0 for METAL
    ratePerGramPaise: integer('rate_per_gram_paise'), // required when cashFineMg > 0; optional otherwise
    totalValuePaise: integer('total_value_paise'), // round((F / 1000) * ratePerGramPaise)
    cashValuePaise: integer('cash_value_paise'), // round((cashFineMg / 1000) * ratePerGramPaise)
    cashPaymentId: text('cash_payment_id'), // FK -> payments.id (Phase 3 recordRefineryCashReceiptTx)
    fineStockMovementId: text('fine_stock_movement_id'), // FK -> fine_stock_movements (METAL / BOTH)
    gainLossMg: integer('gain_loss_mg'), // computed at CLOSE: totalOutputFineMg - totalInputFineMg (signed)
    profitPaise: integer('profit_paise'), // computed at CLOSE: totalValuePaise - totalInputCostPaise when both known
    notes: text('notes'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => ({
    firmFk: foreignKey({ columns: [t.firmId], foreignColumns: [firms.id] }),
    idxRefineryBatchesFirm: index('idx_refinery_batches_firm').on(t.firmId),
    idxRefineryBatchesFirmStatus: index('idx_refinery_batches_firm_status').on(t.firmId, t.status),
  })
);

// TABLE 2: refinery_batch_lots
export const refineryBatchLots = sqliteTable(
  'refinery_batch_lots',
  {
    id: text('id').primaryKey(),
    batchId: text('batch_id').notNull(), // FK -> refinery_batches
    lotId: text('lot_id').notNull(), // FK -> old_metal_lots (raw URD/old metal or MELT_OUTPUT)
    inputNetWeightMg: integer('input_net_weight_mg').notNull(), // = lot.grossWeightMg (FIX-P4-NETWT-1)
    inputFineMg: integer('input_fine_mg').notNull(), // = lot.fineWeightMg (STORED, RED-5)
    inputCostPaise: integer('input_cost_paise'), // = lot.totalAmountPaise (nullable; FIX-P4-PROFIT-1)
    outputFineMg: integer('output_fine_mg'), // auto-allocated at RECEIVE; confirmed/adjusted at SETTLE
    shareRatio: real('share_ratio'), // lot share of total input (0-1); computed once at CREATE
    settled: integer('settled').default(0), // 0 or 1
    createdAt: text('created_at').notNull(),
  },
  (t) => ({
    idxRefineryBatchLotsBatch: index('idx_refinery_batch_lots_batch').on(t.batchId),
    idxRefineryBatchLotsLot: index('idx_refinery_batch_lots_lot').on(t.lotId),
    idxRefineryBatchLotsSettled: index('idx_refinery_batch_lots_settled').on(t.batchId, t.settled),
  })
);

// TABLE 3: refinery_output_lots (v1.31: receipt record of METAL part; no firm_id column)
export const refineryOutputLots = sqliteTable(
  'refinery_output_lots',
  {
    id: text('id').primaryKey(),
    batchId: text('batch_id').notNull(), // FK -> refinery_batches
    fineWeightMg: integer('fine_weight_mg').notNull(), // metalFineMg (= IN movement)
    purityPercent: real('purity_percent').notNull(), // purity of metal actually taken
    grossWeightMg: integer('gross_weight_mg').notNull(), // net weight of metal actually taken
    fineStockMovementId: text('fine_stock_movement_id').notNull(), // FK -> fine_stock_movements (IN row)
    receivedDate: text('received_date').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => ({
    idxRefineryOutputLotsBatch: index('idx_refinery_output_lots_batch').on(t.batchId),
    idxRefineryOutputLotsBatchReceived: index('idx_refinery_output_lots_batch_received').on(
      t.batchId,
      t.receivedDate
    ),
  })
);

// =============================================================================
// MELT BATCH SCHEMA (Step 6)
// =============================================================================

// TABLE 4: melt_batches
export const meltBatches = sqliteTable(
  'melt_batches',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id').notNull(),
    status: text('status', { enum: ['CREATED', 'CLOSED', 'CANCELLED'] })
      .notNull()
      .default('CREATED'),
    metal: text('metal', { enum: ['GOLD', 'SILVER'] }).notNull(), // FIX-P4-METALCOL-1: no default
    meltDate: text('melt_date').notNull(), // FY scoping of Melt Input term (FIX-P4-FINEBAL-2)
    totalInputNetWeightMg: integer('total_input_net_weight_mg').notNull(), // SUM(input_net_weight_mg) at CREATE
    totalInputFineMg: integer('total_input_fine_mg').notNull(), // SUM(input_fine_mg) as-bought at CREATE
    totalInputCostPaise: integer('total_input_cost_paise'), // pooled cost; NULL if any input cost is NULL
    outputGrossWeightMg: integer('output_gross_weight_mg'), // user-entered NET weight at CLOSE
    outputPurityPct: real('output_purity_pct'), // COMPUTED weighted as-bought purity (4 dp, D20)
    outputFineWeightMg: integer('output_fine_weight_mg'), // STORED fine of created MELT_OUTPUT lot (RED-5)
    meltLossNetMg: integer('melt_loss_net_mg'), // totalInputNetWeightMg - outputGrossWeightMg (signed)
    meltLossFineMg: integer('melt_loss_fine_mg'), // totalInputFineMg - outputFineWeightMg (signed)
    outputLotId: text('output_lot_id'), // FK -> old_metal_lots (MELT_OUTPUT)
    closedAt: text('closed_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => ({
    firmFk: foreignKey({ columns: [t.firmId], foreignColumns: [firms.id] }),
    idxMeltBatchesFirm: index('idx_melt_batches_firm').on(t.firmId),
    idxMeltBatchesFirmStatus: index('idx_melt_batches_firm_status').on(t.firmId, t.status),
  })
);

// TABLE 5: melt_batch_inputs
export const meltBatchInputs = sqliteTable(
  'melt_batch_inputs',
  {
    id: text('id').primaryKey(),
    batchId: text('batch_id').notNull(),
    lotId: text('lot_id').notNull(), // FK -> old_metal_lots
    inputNetWeightMg: integer('input_net_weight_mg').notNull(), // = lot.grossWeightMg
    inputFineMg: integer('input_fine_mg').notNull(), // = lot.fineWeightMg (STORED)
    inputCostPaise: integer('input_cost_paise'), // = lot.totalAmountPaise (nullable)
    createdAt: text('created_at').notNull(),
  },
  (t) => ({
    idxMeltBatchInputsBatch: index('idx_melt_batch_inputs_batch').on(t.batchId),
    idxMeltBatchInputsLot: index('idx_melt_batch_inputs_lot').on(t.lotId),
  })
);

// =============================================================================
// KARIGAR FLOW SCHEMA (Step 7)
// =============================================================================

// TABLE 6: karigar_issues (REVIEW-4: REVERSED status; v1.31: fine-stock draw, source_lot_id nullable)
export const karigarIssues = sqliteTable(
  'karigar_issues',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id').notNull(),
    karigarId: text('karigar_id').notNull(),
    metal: text('metal', { enum: ['GOLD', 'SILVER'] }).notNull(), // FIX-P4-METALCOL-1: no default
    sourceLotId: text('source_lot_id'), // NULLABLE in v1.31 (legacy rows only; new issues draw from fine stock)
    issuedGrossWeightMg: integer('issued_gross_weight_mg').notNull(),
    issuedPurityPct: real('issued_purity_pct').notNull(),
    issuedFineWeightMg: integer('issued_fine_weight_mg').notNull(),
    fineStockMovementId: text('fine_stock_movement_id'), // FK -> fine_stock_movements (OUT row)
    status: text('status', {
      enum: ['ISSUED', 'PARTIAL_RETURN', 'CLOSED', 'REVERSED'],
    })
      .notNull()
      .default('ISSUED'),
    issueDate: text('issue_date').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => ({
    firmFk: foreignKey({ columns: [t.firmId], foreignColumns: [firms.id] }),
    karigarFk: foreignKey({ columns: [t.karigarId], foreignColumns: [karigar.id] }),
    lotFk: foreignKey({ columns: [t.sourceLotId], foreignColumns: [oldMetalLots.id] }),
    idxKarigarIssuesFirm: index('idx_karigar_issues_firm').on(t.firmId),
    idxKarigarIssuesKarigar: index('idx_karigar_issues_karigar').on(t.karigarId),
    idxKarigarIssuesStatusDate: index('idx_karigar_issues_status_date').on(
      t.firmId,
      t.status,
      t.issueDate
    ),
    idxKarigarIssuesSourceLot: index('idx_karigar_issues_source_lot').on(t.sourceLotId, t.firmId),
  })
);

// TABLE 7: karigar_returns (v1.31 item-linked / loose-fine + v1.35 wastage & charges; no firm_id column)
export const karigarReturns = sqliteTable(
  'karigar_returns',
  {
    id: text('id').primaryKey(),
    issueId: text('issue_id').notNull(), // FK -> karigar_issues
    itemId: text('item_id'), // FK -> items (NULL only for loose-fine return; D25)
    grossWeightMg: integer('gross_weight_mg').notNull(), // item.netWeightMg or loose fine weight
    purityPct: real('purity_pct').notNull(), // item.purityPercent or 100 for loose fine
    fineWeightMg: integer('fine_weight_mg').notNull(), // item.fineWeightMg (STORED) or loose fine weight
    fineStockMovementId: text('fine_stock_movement_id'), // loose-fine return only: FK -> fine_stock_movements (IN)
    wastagePct: real('wastage_pct').notNull().default(0), // FIX-P4-WASTAGE-2 (v1.35)
    wastageMg: integer('wastage_mg').notNull().default(0), // fine mg = round(item.netWeightMg * wastagePct / 100)
    makingChargesPaise: integer('making_charges_paise').notNull().default(0),
    castingChargesPaise: integer('casting_charges_paise').notNull().default(0),
    stoneChargesPaise: integer('stone_charges_paise').notNull().default(0),
    returnDate: text('return_date').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => ({
    issueFk: foreignKey({ columns: [t.issueId], foreignColumns: [karigarIssues.id] }),
    uqKarigarReturnsItem: uniqueIndex('uq_karigar_returns_item')
      .on(t.itemId)
      .where(sql`${t.itemId} IS NOT NULL`),
    idxKarigarReturnsIssue: index('idx_karigar_returns_issue').on(t.issueId),
    idxKarigarReturnsIssueCreated: index('idx_karigar_returns_issue_created').on(
      t.issueId,
      t.createdAt
    ),
  })
);

// =============================================================================
// METAL FY BALANCES SCHEMA (Step 11B — FIX-P4-OPENBAL-1 / FIX-P4-ITEMCARRY-1)
// =============================================================================

// TABLE 8: metal_fy_balances (APPEND-ONLY; written exclusively by Phase 4 FY-close hook)
export const metalFyBalances = sqliteTable(
  'metal_fy_balances',
  {
    id: text('id').primaryKey(),
    firmId: text('firm_id').notNull(),
    fyId: text('fy_id').notNull(), // the FY that was CLOSED
    metal: text('metal', { enum: ['GOLD', 'SILVER'] }).notNull(),
    karigarOutstandingFineMg: integer('karigar_outstanding_fine_mg').notNull(),
    refineryOutstandingFineMg: integer('refinery_outstanding_fine_mg').notNull(),
    openLotFineMg: integer('open_lot_fine_mg').notNull(), // RECEIVED/PENDING lots + fine stock balance at close
    openItemFineMg: integer('open_item_fine_mg').notNull().default(0), // AVAILABLE/DAMAGED items in stock at close
    totalOpeningFineMg: integer('total_opening_fine_mg').notNull(), // karigar + refinery + openLot (Phase 2/7 WAC ref)
    closedAt: text('closed_at').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => ({
    firmFk: foreignKey({ columns: [t.firmId], foreignColumns: [firms.id] }),
    uqMetalFyBalancesFirmFyMetal: uniqueIndex('uq_metal_fy_balances_firm_fy_metal').on(
      t.firmId,
      t.fyId,
      t.metal
    ),
  })
);
