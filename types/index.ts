// types/index.ts — Phase 1 & Phase 2 Type Exports

export * from './phase1/firm';
export * from './phase1/audit';
export * from './phase1/settings';
export type { FinancialYear, NewFinancialYear, FYStatus } from './phase1/fy.types';
export * from './phase2/phase2.types';
export * from './phase3/phase3.types';
export type {
  RefineryBatchStatus,
  RefineryBatch,
  NewRefineryBatch,
  RefineryBatchLot,
  NewRefineryBatchLot,
  RefineryOutputLot,
  NewRefineryOutputLot,
  CreateRefineryBatchInput,
  ReceiveRefineryInput,
  SettlementResult,
  BatchAnalytics,
  RefineryGainLossReport,
  MeltBatchStatus,
  MeltBatch,
  NewMeltBatch,
  MeltBatchInput,
  NewMeltBatchInput,
  CreateMeltBatchInput,
  CloseMeltBatchInput,
  KarigarIssueStatus,
  KarigarIssue,
  NewKarigarIssue,
  KarigarReturn,
  NewKarigarReturn,
  IssueGoldInput,
  IssueGoldToKarigarInput,
  ReturnInput,
  ReturnGoldFromKarigarInput,
  KarigarReturnResult,
  KarigarBalance,
  FineBalanceBreakdown,
  MetalLocationBucket,
  KarigarMetalLocationBucket,
  MetalLocationSummary,
  FYCloseHook,
  Phase4AuditPayload,
} from './phase4/phase4.types';


