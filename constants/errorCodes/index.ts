// constants/errorCodes/index.ts
// Unified Error Code Hub aggregating all phase-wise error registries
// Phase 2 v2.59 FIX-ERRSPLIT-1: Compile-time overlap guards prevent silent spread shadowing.

import { ERR_PHASE1 } from './phase1';
import { ERR_PHASE2 } from './phase2';
import { ERR_PHASE3 } from './phase3';
import { ERR_PHASE4 } from './phase4';

export * from './phase1';
export * from './phase2';
export * from './phase3';
export * from './phase4';

type AssertNoOverlap<A, B> = Extract<keyof A, keyof B> extends never ? true : never;

const _assertNoErrorCodeOverlap: readonly [
  AssertNoOverlap<typeof ERR_PHASE1, typeof ERR_PHASE2>,
  AssertNoOverlap<typeof ERR_PHASE1, typeof ERR_PHASE3>,
  AssertNoOverlap<typeof ERR_PHASE1, typeof ERR_PHASE4>,
  AssertNoOverlap<typeof ERR_PHASE2, typeof ERR_PHASE3>,
  AssertNoOverlap<typeof ERR_PHASE2, typeof ERR_PHASE4>,
  AssertNoOverlap<typeof ERR_PHASE3, typeof ERR_PHASE4>,
] = [true, true, true, true, true, true];
void _assertNoErrorCodeOverlap;

export const ERR = {
  ...ERR_PHASE1,
  ...ERR_PHASE2,
  ...ERR_PHASE3,
  ...ERR_PHASE4,
  // Phase 3 invoicePostService.ts compatibility key kept outside ERR_PHASE2 so ERR_PHASE2 maintains exact 86 canonical keys
  PHANTOM_ITEM_ALREADY_SOLD: 'PHANTOM_ITEM_ALREADY_SOLD',
} as const;

export type ErrCode = (typeof ERR)[keyof typeof ERR];
export type ErrorCode = ErrCode;
export default ERR;
