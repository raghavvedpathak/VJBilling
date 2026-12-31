// services/index.ts — Phase 1–4 Barrel Exports (Phase 2 v2.59 Seams Wired)

export * from './phase1/auditRetentionService';
export * from './phase1/auditService';
export * from './phase1/autoBackupService';
export * from './phase1/backupNotificationService';
export * from './phase1/backupService';
export * from './phase1/bootstrapService';
export * from './phase1/factoryResetService';
export * from './phase1/firmService';
export {
  fyCoreService,
  fyService,
  closeCoreFY,
  resolveTransactionFyId,
  getActiveFY,
  createInitialFY,
  registerFYCloseHook,
  clearFYCloseHooks,
  type FYCloseHook,
  type FYCloseHookResult,
} from './phase1/fyService';
export * from './phase1/headlessService';
export * from './phase1/leaseService';
export * from './phase1/pinService';
export * from './phase1/restoreService';
export * from './phase1/safeModeService';
export * from './phase1/settingsService';
export {
  verifyService,
  runVerify,
  runAll,
  type VerifyStatus,
  type VerifyFinding,
  type VerifyResult,
} from './phase1/verifyService';

export * from './phase2/barcodeLabelService';
export * from './phase2/categoryService';
export * from './phase2/designService';
export {
  fyInventoryService,
  preCloseChecks,
  computeFYInventoryBalances,
  closeFY,
} from './phase2/fyInventoryService';
export * from './phase2/gemstoneLotService';
export * from './phase2/inventoryDrillDownService';
export * from './phase2/inventorySearchService';
export {
  inventoryVerifyService,
  phase2VerifyService,
} from './phase2/inventoryVerifyService';
export * from './phase2/itemService';
export {
  karigarService,
  type KarigarOutcome,
} from './phase2/karigarService';
export {
  looseStockService,
  getLooseStockLots,
  getLooseStockLotById,
  getLooseStockLotEvents,
} from './phase2/looseStockService';
export {
  oldMetalLotService,
  oldGoldLotService,
  computeOldMetalStage,
  getOldMetalLotsForInventory,
  findAvailableForIssuance,
  findAvailableForRefinery,
  findBySaleInvoiceId,
  createOldMetalLotTx,
  createOldMetalLot,
  createOldGoldLot,
  updateOldMetalLotStatusTx,
  updateOldMetalLotStatus,
  updateOldGoldLotStatus,
  getOldMetalLotById,
  getOldGoldLotById,
  getOldMetalLotsByFirm,
  getOldGoldLotsByFirm,
} from './phase2/oldMetalLotService';
export * from './phase2/skuEngine';
export * from './phase2/stoneService';
export * from './phase2/urdPrintService';
export * from './phase2/urdPurchaseService';
export * from './phase2/inventoryAuditService';
export * from './phase2/inventoryBackupService';
export * from './phase2/inventoryRestoreService';
export * from './phase2/fineStockService';

export * from './phase3/taxMasterService';
export * from './phase3/accountingTruthService';
export * from './phase3/rateEngineService';
export * from './phase3/customerService';
export * from './phase3/supplierService';
export * from './phase3/karigarMasterService';
export * from './phase3/invoiceNumberService';
export * from './phase3/invoicePrintSettingsService';
export * from './phase3/draftInvoiceService';
export * from './phase3/estimateService';
export { invoicePostService, postInvoice } from './phase3/invoicePostService';
export * from './phase3/paymentService';
export * from './phase3/supplierPaymentService';
export * from './phase3/metalBookingService';
export * from './phase3/billingVerifyService';
export * from './phase3/creditNoteService';
export * from './phase3/debitNoteService';
export * from './phase3/purchaseInvoiceService';
export * from './phase3/bankAccountService';
export * from './phase3/invoicePreviewService';
export * from './phase3/invoicePdfService';
export * from './phase3/transactionShareService';
export * from './phase3/billingBackupService';
export * from './phase3/billingRestoreService';
export * from './phase3/stepMMigrationService';

export * from './phase4/refineryBatchService';
export * from './phase4/meltBatchService';
export * from './phase4/metalFlowService';
export * from './phase4/karigarFlowService';
export * from './phase4/bootstrapPhase4';
export * from './phase4/goldIntelligenceVerifyService';
export * from './phase4/goldIntelligenceBackupService';
export * from './phase4/goldIntelligenceRestoreService';

export {
  centralVerifyService,
} from './centralVerifyService';
export {
  centralBackupService,
  assembleFullBackupPayload,
  getRegisteredBackupExporterIds,
  getAllBackupRecordCounts,
} from './centralBackupService';
export {
  centralRestoreService,
  validate8PointDryRunRestore,
  getRegisteredRestoreHandlerIds,
  getRegisteredWarningProviderIds,
  type DryRunPointCheck,
  type DryRunRestoreResult,
} from './centralRestoreService';
