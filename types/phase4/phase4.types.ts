// types/phase4/phase4.types.ts
// Phase 4: Metal Intelligence Layer Domain Types (v1.38)
// FYCloseHook / FYCloseHookResult are owned by Phase 2 (STEP 11A, FIX-P4-FYHOOK-1) — never redeclared here.

import {
  refineryBatches,
  refineryBatchLots,
  refineryOutputLots,
  meltBatches,
  meltBatchInputs,
  karigarIssues,
  karigarReturns,
  metalFyBalances,
} from '@/db/schema/phase4_gold_intelligence';
import type { CreateItemInput } from '@/types/phase2/phase2.types';

export type Phase4Metal = 'GOLD' | 'SILVER';

// =============================================================================
// REFINERY BATCH TYPES (Step 4, Step 5 & Step 10)
// =============================================================================

export type RefineryBatchStatus =
  | 'CREATED'
  | 'SENT'
  | 'RECEIVED'
  | 'SETTLED'
  | 'CLOSED'
  | 'CANCELLED';

export type RefinerySettlementMode = 'CASH' | 'METAL' | 'BOTH';
export type RefineryPaymentMode = 'CASH' | 'BANK' | 'UPI';

export type RefineryBatch = typeof refineryBatches.$inferSelect;
export type NewRefineryBatch = typeof refineryBatches.$inferInsert;

export type RefineryBatchLot = typeof refineryBatchLots.$inferSelect;
export type NewRefineryBatchLot = typeof refineryBatchLots.$inferInsert;

export type RefineryOutputLot = typeof refineryOutputLots.$inferSelect;
export type NewRefineryOutputLot = typeof refineryOutputLots.$inferInsert;

export interface CreateRefineryBatchInput {
  supplierId: string;
  metal: Phase4Metal;
  lotIds: string[];
  notes?: string;
}

export interface ReceiveRefineryMetalPart {
  netWeightMg: number;
  purityPct: number;
}

export interface ReceiveRefineryInput {
  receivedDate: string;
  outputNetWeightMg: number;
  testedPurityPct: number;
  settlementMode: RefinerySettlementMode;
  metal?: ReceiveRefineryMetalPart;
  ratePerGramPaise?: number;
  paymentMode?: RefineryPaymentMode;
  bankAccountId?: string;
  notes?: string;
}

export interface SettlementResult {
  varianceWarning: boolean;
  variancePct: number | null;
  impliedOutputMg: number | null;
}

export interface BatchAnalytics {
  batchId: string;
  firmId: string;
  supplierId: string;
  metal: Phase4Metal;
  status: RefineryBatchStatus;
  settlementMode: RefinerySettlementMode | null;
  sentDate: string | null;
  receivedDate: string | null;
  totalInputNetWeightMg: number;
  totalInputFineMg: number;
  totalInputCostPaise: number | null;
  outputNetWeightMg: number | null;
  testedPurityPct: number | null;
  totalOutputFineMg: number;
  refineryLossNetMg: number | null;
  gainLossMg: number | null;
  yieldPct: number | null;
  totalValuePaise: number | null;
  profitPaise: number | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RefineryGainLossReport {
  batches: BatchAnalytics[];
  totalBatches: number;
  totalInputFineMg: number;
  totalOutputFineMg: number;
  netGainLossMg: number;
  overallYieldPct: number | null;
}

// FIX-P4-PROFIT-1 (v1.31, STEP 10)
export interface RefineryBatchResult {
  batchId: string;
  firmId: string;
  supplierId: string;
  metal: Phase4Metal;
  status: RefineryBatchStatus;
  settlementMode: RefinerySettlementMode | null;
  sentDate: string | null;
  receivedDate: string | null;
  inputNetWeightMg: number;
  inputFineMg: number;
  inputCostPaise: number | null;
  outputNetWeightMg: number | null;
  testedPurityPct: number | null;
  totalOutputFineMg: number | null;
  metalFineMg: number;
  cashFineMg: number;
  ratePerGramPaise: number | null;
  totalValuePaise: number | null;
  cashValuePaise: number | null;
  refineryLossNetMg: number | null;
  gainLossMg: number | null;
  yieldPct: number | null;
  profitPaise: number | null;
  costNotRecorded: boolean;
}

// FIX-P4-PROFIT-1 (v1.31, STEP 10)
export interface UrdToFineChain {
  urdLotId: string;
  urdPurchaseId: string | null;
  metal: Phase4Metal;
  urdNetWeightMg: number;
  urdPurityPct: number;
  urdFineMg: number;
  urdCostPaise: number | null;
  meltBatchId: string | null;
  meltOutputLotId: string | null;
  meltOutputNetWeightMg: number | null;
  meltOutputFineMg: number | null;
  meltLossNetMg: number | null;
  meltLossFineMg: number | null;
  refineryBatchId: string | null;
  settlementMode: RefinerySettlementMode | null;
  shareRatio: number | null;
  refineryInputNetMg: number | null;
  refineryInputFineMg: number | null;
  refineryLossNetMg: number | null;
  testedPurityPct: number | null;
  refineryOutputFineMg: number | null;
  purityGainMg: number | null;
  endToEndGainMg: number | null;
  allocatedValuePaise: number | null;
  allocatedCostPaise: number | null;
  allocatedProfitPaise: number | null;
  costNotRecorded: boolean;
}

// =============================================================================
// MELT BATCH TYPES (Step 6)
// =============================================================================

export type MeltBatchStatus = 'CREATED' | 'CLOSED' | 'CANCELLED';

export type MeltBatch = typeof meltBatches.$inferSelect;
export type NewMeltBatch = typeof meltBatches.$inferInsert;

export type MeltBatchInput = typeof meltBatchInputs.$inferSelect;
export type NewMeltBatchInput = typeof meltBatchInputs.$inferInsert;

export interface CreateMeltBatchInput {
  lotIds: string[];
  meltDate: string;
}

// FIX-P4-MELTNOASSAY-1 (v1.31, D20): no purity parameter — melt output is unassayed
export interface CloseMeltBatchInput {
  batchId: string;
  outputNetWeightMg: number;
  closedDate: string;
}

// =============================================================================
// KARIGAR FLOW TYPES (Step 7, Step 9 & Step 10)
// =============================================================================

export type KarigarIssueStatus = 'ISSUED' | 'PARTIAL_RETURN' | 'CLOSED' | 'REVERSED';

export type KarigarIssue = typeof karigarIssues.$inferSelect;
export type NewKarigarIssue = typeof karigarIssues.$inferInsert;

export type KarigarReturn = typeof karigarReturns.$inferSelect;
export type NewKarigarReturn = typeof karigarReturns.$inferInsert;

// FIX-P4-FINESTOCK-1 / FIX-P4-METAL-RENAME-1 (v1.31, D23): fine stock issue by amount, no sourceLotId
export interface IssueMetalInput {
  karigarId: string;
  metal: Phase4Metal;
  fineWeightMg: number;
  issueDate: string;
  notes?: string;
}

// FIX-P4-WASTAGE-2 + CHARGES-1 (v1.35)
export interface ReturnTerms {
  wastagePct?: number;
  makingChargesPaise?: number;
  castingChargesPaise?: number;
  stoneChargesPaise?: number;
}

export type ReturnNewItemInput = Omit<CreateItemInput, 'metalSource'> & ReturnTerms;

export interface ReturnExistingItemInput extends ReturnTerms {
  itemId: string;
}

// FIX-P4-KRETURNITEM-1 (v1.31, D25) + v1.35 ReturnTerms
export interface ReturnInput {
  returnDate: string;
  newItems?: ReturnNewItemInput[];
  items?: ReturnExistingItemInput[];
  looseFineMg?: number;
}

// v1.35 STEP 9 return shape
export interface KarigarReturnResult {
  returnedFineMg: number;
  wastageMg: number;
  chargesPaise: number;
  outstandingFineMg: number;
}

// FIX-P4-KBAL-1 (v1.22) + v1.35 credit-paid terms (cross-FY, per metal)
export interface KarigarMetalBalance {
  metal: Phase4Metal;
  issuedFineMg: number;
  reversedFineMg: number;
  returnedFineMg: number;
  settledAsMoneyFineMg: number;
  labourMetalFineMg: number;
  creditPaidFineMg: number;
  creditPaidCashFineMg: number;
  outstandingFineMg: number;
}

// =============================================================================
// METAL FY BALANCES & METAL BALANCE ENGINE TYPES (Step 8, Step 10, Step 11B)
// =============================================================================

export type MetalFyBalance = typeof metalFyBalances.$inferSelect;
export type NewMetalFyBalance = typeof metalFyBalances.$inferInsert;

// FIX-P4-FINEBAL-1 (v1.26) + FIX-P4-FINEBAL-2 (v1.31) + FIX-P4-PURCHFINE-1 (v1.32)
// + FIX-P4-KPAY-1 (v1.35) + FIX-P4-KPAYREV-1 (v1.36) — NO LABOUR_IN_METAL firm term
export interface FineBalanceBreakdown {
  metal: Phase4Metal;
  openingFineBalanceMg: number;
  purchaseFineMg: number;
  openingItemFineMg: number;
  oldMetalIntakeFineMg: number;
  openingFineStockMg: number;
  meltInputFineMg: number;
  meltOutputFineMg: number;
  refineryInputFineMg: number;
  refineryOutputFineMg: number;
  purchasedFineMg: number;
  karigarReturnFineMg: number;
  saleFineMg: number;
  karigarIssueFineMg: number;
  karigarCreditPaidFineMg: number;
  karigarIssueReversalFineMg: number;
  supplierMetalGivenFineMg: number;
  currentFineBalanceMg: number;
}

export interface MetalLocationBucket {
  grossWeightMg: number;
  fineWeightMg: number;
  lotCount: number;
}

export interface FineStockLocationBucket {
  goldFineWeightMg: number;
  silverFineWeightMg: number;
  totalFineWeightMg: number;
}

export interface KarigarMetalLocationBucket {
  fineWeightMg: number;
  karigarCount: number;
  perKarigar: Array<{
    karigarId: string;
    karigarName: string;
    metal: Phase4Metal;
    fineWeightMg: number;
  }>;
}

export interface MetalLocationSummary {
  inHand: MetalLocationBucket;
  fineStock: FineStockLocationBucket;
  atRefinery: MetalLocationBucket;
  withKarigar: KarigarMetalLocationBucket;
  consumedMelt: MetalLocationBucket;
  settledRefinery: MetalLocationBucket;
  totalFineWeightMg: number;
}

// =============================================================================
// PHASE 4 AUDIT PAYLOAD DISCRIMINATED UNION (FIX-P4-AUDITPAYLOAD-1, STEP M P4-M2)
// Owned entirely within Phase 4 code — not merged into Phase 1's AuditPayload.
// Phase 2 owns OLD_METAL_LOT_STATUS_CHANGED and FINE_STOCK_OPENING_* events.
// =============================================================================

export type Phase4AuditPayload =
  | {
      eventType: 'REFINERY_BATCH_CREATED';
      payload: {
        batchId: string;
        supplierId: string;
        metal: Phase4Metal;
        lotIds: string[];
        totalInputNetWeightMg: number;
        totalInputFineMg: number;
        [key: string]: unknown;
      };
    }
  | {
      eventType: 'REFINERY_BATCH_SENT';
      payload: {
        batchId: string;
        sentDate: string;
        totalInputNetWeightMg: number;
        totalInputFineMg: number;
        totalInputCostPaise: number | null;
        [key: string]: unknown;
      };
    }
  | {
      eventType: 'REFINERY_OUTPUT_RECEIVED';
      payload: {
        batchId: string;
        settlementMode: RefinerySettlementMode;
        outputNetWeightMg: number;
        testedPurityPct: number;
        totalOutputFineMg: number;
        metalFineMg: number;
        cashFineMg: number;
        totalValuePaise: number | null;
        cashValuePaise: number | null;
        [key: string]: unknown;
      };
    }
  | {
      eventType: 'REFINERY_LOT_SETTLED';
      payload: {
        batchId: string;
        lotId: string;
        outputFineMg: number;
        shareRatio: number;
        [key: string]: unknown;
      };
    }
  | {
      eventType: 'REFINERY_BATCH_CLOSED';
      payload: {
        batchId: string;
        totalInputFineMg: number;
        totalOutputFineMg: number;
        gainLossMg: number;
        profitPaise: number | null;
        yieldPct: number | null;
        [key: string]: unknown;
      };
    }
  | {
      eventType: 'REFINERY_SETTLEMENT_VARIANCE';
      payload: {
        impliedOutputMg: number;
        actualOutputMg: number;
        variancePct: string;
        [key: string]: unknown;
      };
    }
  | {
      eventType: 'REFINERY_BATCH_CANCELLED';
      payload: {
        batchId: string;
        reason: string;
        lotIds: string[];
        [key: string]: unknown;
      };
    }
  | {
      eventType: 'MELT_BATCH_CREATED';
      payload: {
        batchId: string;
        metal: Phase4Metal;
        meltDate: string;
        lotIds: string[];
        totalInputNetWeightMg: number;
        totalInputFineMg: number;
        [key: string]: unknown;
      };
    }
  | {
      eventType: 'MELT_BATCH_CLOSED';
      payload: {
        batchId: string;
        outputLotId: string;
        outputGrossWeightMg: number;
        outputPurityPct: number;
        outputFineWeightMg: number;
        meltLossNetMg: number;
        meltLossFineMg: number;
        [key: string]: unknown;
      };
    }
  | {
      eventType: 'MELT_BATCH_CANCELLED';
      payload: {
        batchId: string;
        reason: string;
        lotIds: string[];
        [key: string]: unknown;
      };
    }
  | {
      eventType: 'KARIGAR_METAL_ISSUED';
      payload: {
        karigarId: string;
        metal: Phase4Metal;
        fineWeightMg: number;
        fineStockMovementId: string;
        [key: string]: unknown;
      };
    }
  | {
      eventType: 'KARIGAR_RETURN_RECORDED';
      payload: {
        issueId: string;
        itemIds: string[];
        looseFineMg: number;
        returnedFineMg: number;
        wastageMg: number;
        chargesPaise: number;
        [key: string]: unknown;
      };
    }
  | {
      eventType: 'KARIGAR_LABOUR_METAL_RECORDED';
      payload: {
        issueId: string;
        karigarId: string;
        metal: Phase4Metal;
        wastageMg: number;
        purityPct: 0;
        [key: string]: unknown;
      };
    }
  | {
      eventType: 'KARIGAR_LABOUR_PAYABLE_RECORDED';
      payload: {
        issueId: string;
        karigarId: string;
        labourAmountPaise: number;
        [key: string]: unknown;
      };
    }
  | {
      eventType: 'KARIGAR_ISSUE_REVERSED';
      payload: {
        karigarId: string;
        fineStockMovementId: string | null;
        reason: string;
        [key: string]: unknown;
      };
    };
