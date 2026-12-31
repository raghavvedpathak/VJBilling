// services/centralVerifyService.ts
// Central Verify Coordinator across Phases 1–4.
// Registers all phase verify hooks in deterministic order (Phase 2 -> Phase 3 -> Phase 4)
// without deleting any phase verify module or requiring Phase 1 verifyService.ts to import Phases 2–4.

import {
  verifyService,
  runVerify,
  runAll,
  getRegisteredVerifyCheckIds,
  type VerifyStatus,
  type VerifySeverity,
  type VerifyFinding,
  type VerifyResult,
} from '@/services/phase1/verifyService';
import {
  inventoryVerifyService,
  phase2VerifyService,
} from '@/services/phase2/inventoryVerifyService';
import {
  billingVerifyService,
  phase3VerifyService,
  runBillingChecks,
} from '@/services/phase3/billingVerifyService';
import {
  goldIntelligenceVerifyService,
  metalIntelligenceVerifyService,
  phase4VerifyService,
  runGoldIntelligenceChecks,
} from '@/services/phase4/goldIntelligenceVerifyService';

export const centralVerifyService = {
  runVerify,
  runAll,
  invalidateCache: (): Promise<void> => verifyService.invalidateCache(),
  getRegisteredCheckIds: getRegisteredVerifyCheckIds,
  runInventoryChecks: (firmId: string) => inventoryVerifyService.runInventoryChecks(firmId),
  runBillingChecks,
  runGoldIntelligenceChecks,
  phases: {
    phase1: verifyService,
    phase2: inventoryVerifyService,
    phase2Alias: phase2VerifyService,
    phase3: billingVerifyService,
    phase3Alias: phase3VerifyService,
    phase4: goldIntelligenceVerifyService,
    phase4Alias: metalIntelligenceVerifyService,
    phase4PhaseAlias: phase4VerifyService,
  },
};

export type { VerifyStatus, VerifySeverity, VerifyFinding, VerifyResult };
export default centralVerifyService;
