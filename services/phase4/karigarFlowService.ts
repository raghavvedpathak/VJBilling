// services/phase4/karigarFlowService.ts
// Phase 4: Metal Intelligence Layer v1.38 — Karigar Flow Service
// Enforces: FIX-P4-SYNC-1, FIX-P4-SAFETX-1, ESLINT-DECIMAL, G41, D1, D2, D5, D6, D23, D25,
//           FIX-P4-FINESTOCK-1, FIX-P4-KARIGAR100-1, FIX-P4-KRETURNITEM-1, FIX-P4-WASTAGE-2,
//           CHARGES-1, FIX-P4-MGINPUT-1, FIX-P4-LABOURPAYABLE-1, FIX-P4-REVSETTLE-1,
//           FIX-P4-REVERSEEVENT-1, FIX-P4-SANITIZE-1, FIX-P4-KBAL-1, FIX-P4-FYCREDIT-1

import Decimal from 'decimal.js';
import * as Crypto from 'expo-crypto';
import { eq, and, inArray } from 'drizzle-orm';
import { safeTransaction } from '@/db/safeTransaction';
import { karigarLedger } from '@/db/schema/phase3_money_truth';
import { ERR } from '@/constants/errorCodes';
import { now } from '@/utils/now';
import { sanitizeText } from '@/utils/sanitize';
import { resolveFineWeightMg } from '@/utils/purity.constants';
import { karigarFlowRepository } from '@/repositories/phase4/karigarFlowRepository';
import { itemRepository } from '@/repositories/phase2/itemRepository';
import { karigarLedgerRepository } from '@/repositories/phase3/karigarLedgerRepository';
import { karigarMasterRepository } from '@/repositories/phase3/karigarMasterRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { leaseService } from '@/services/phase1/leaseService';
import { safeModeService } from '@/services/phase1/safeModeService';
import { fyService } from '@/services/phase1/fyService';
import { fineStockService } from '@/services/phase2/fineStockService';
import { itemService } from '@/services/phase2/itemService';
import type { DrizzleTransaction } from '@/types/phase2/phase2.types';
import type {
  Phase4Metal,
  KarigarIssue,
  KarigarReturn,
  IssueMetalInput,
  ReturnTerms,
  ReturnInput,
  KarigarReturnResult,
  KarigarMetalBalance,
} from '@/types/phase4/phase4.types';

function isPositiveWholeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function isNonNegativeWholeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function extractId(result: string | { id: string }): string {
  return typeof result === 'string' ? result : result.id;
}

function validateReturnTerms(terms: ReturnTerms): {
  wastagePct: number;
  makingChargesPaise: number;
  castingChargesPaise: number;
  stoneChargesPaise: number;
} {
  const wastagePct = terms.wastagePct ?? 0;
  if (
    typeof wastagePct !== 'number' ||
    !Number.isFinite(wastagePct) ||
    wastagePct < 0 ||
    wastagePct > 100
  ) {
    throw new Error(ERR.KARIGAR_WASTAGE_INVALID);
  }

  const makingChargesPaise = terms.makingChargesPaise ?? 0;
  const castingChargesPaise = terms.castingChargesPaise ?? 0;
  const stoneChargesPaise = terms.stoneChargesPaise ?? 0;

  if (
    !isNonNegativeWholeInt(makingChargesPaise) ||
    !isNonNegativeWholeInt(castingChargesPaise) ||
    !isNonNegativeWholeInt(stoneChargesPaise)
  ) {
    throw new Error(ERR.KARIGAR_CHARGE_INVALID);
  }

  return {
    wastagePct,
    makingChargesPaise,
    castingChargesPaise,
    stoneChargesPaise,
  };
}

function computeWastageMg(netWeightMg: number, wastagePct: number): number {
  if (wastagePct <= 0) return 0;
  return new Decimal(netWeightMg)
    .times(wastagePct)
    .dividedBy(100)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .toNumber();
}

export const karigarFlowService = {
  /**
   * STEP 9 — ISSUE METAL TO KARIGAR (FIX-P4-FINESTOCK-1 / D23 / FIX-P4-KARIGAR100-1)
   * Draws fine metal from fine_stock_movements by amount (no source lot).
   * Purity is 100, so issuedGrossWeightMg = issuedFineWeightMg = fineWeightMg.
   */
  async issueMetalToKarigar(
    input: IssueMetalInput,
    firmId: string
  ): Promise<KarigarIssue> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!input.karigarId) throw new Error(ERR.KARIGAR_NOT_FOUND);
    if (input.metal !== 'GOLD' && input.metal !== 'SILVER') {
      throw new Error(ERR.OLD_METAL_TYPE_INVALID);
    }
    if (!isPositiveWholeInt(input.fineWeightMg)) {
      throw new Error(ERR.KARIGAR_ISSUE_WEIGHT_INVALID);
    }

    const issueDate = input.issueDate || now().slice(0, 10);
    const today = now().slice(0, 10);
    if (issueDate > today) {
      throw new Error(ERR.ENTRY_DATE_IN_FUTURE);
    }

    const sanitizedNotes = input.notes ? sanitizeText(input.notes) : null;
    const fyId = await fyService.resolveTransactionFyId(firmId, issueDate);

    return safeTransaction((tx) => {
      // Validate karigar exists and belongs to this firm
      const karigarRecord = karigarMasterRepository.findById(tx, firmId, input.karigarId);
      if (!karigarRecord || karigarRecord.firmId !== firmId) {
        throw new Error(ERR.KARIGAR_NOT_FOUND);
      }

      const issueId = Crypto.randomUUID();

      // 1. Atomic fine-stock OUT (throws FINE_STOCK_INSUFFICIENT if over balance — D23 / D9)
      const movementRes = fineStockService.recordOutTx(tx, {
        firmId,
        metal: input.metal,
        fineWeightMg: input.fineWeightMg,
        movementType: 'ISSUED_TO_KARIGAR',
        movementDate: issueDate,
        refType: 'KARIGAR_ISSUE',
        refId: issueId,
      });
      const fineStockMovementId = extractId(movementRes);

      // 2. Insert karigar_issues (sourceLotId NULL; issuedPurityPct = 100)
      const issue = karigarFlowRepository.insertIssue(tx, {
        id: issueId,
        firmId,
        karigarId: input.karigarId,
        metal: input.metal,
        sourceLotId: null,
        issuedGrossWeightMg: input.fineWeightMg,
        issuedPurityPct: 100,
        issuedFineWeightMg: input.fineWeightMg,
        fineStockMovementId,
        status: 'ISSUED',
        issueDate,
      });

      // 3. Append karigar_ledger METAL_OUT (GROSS = fine at purity 100; FY-scoped — D6)
      karigarLedgerRepository.insert(tx, {
        firmId,
        fyId,
        karigarId: input.karigarId,
        type: 'METAL_OUT',
        metal: input.metal,
        weightMg: input.fineWeightMg,
        purityPct: 100,
        linkedEntityId: issue.id,
        notes: sanitizedNotes,
      });

      // 4. Audit: KARIGAR_METAL_ISSUED (live tx — G41)
      auditRepository.log(tx, {
        eventType: 'KARIGAR_METAL_ISSUED',
        firmId,
        entityId: issue.id,
        payload: {
          karigarId: input.karigarId,
          metal: input.metal,
          fineWeightMg: input.fineWeightMg,
          fineStockMovementId,
        },
      });

      return issue;
    });
  },

  /**
   * STEP 9 — RECORD KARIGAR RETURN (FIX-P4-KRETURNITEM-1 / FIX-P4-WASTAGE-2 / CHARGES-1 / FIX-P4-MGINPUT-1)
   * Books returned items (newly created via Phase 2 createItemTx(JOB_WORK_RETURN) or existing
   * unbooked JOB_WORK_RETURN items) and/or loose fine metal into fine stock.
   * Writes per-item LABOUR_IN_METAL for wastage and one LABOUR_PAYABLE for total charges > 0.
   */
  async recordKarigarReturn(
    issueId: string,
    input: ReturnInput,
    firmId: string
  ): Promise<KarigarReturnResult> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!issueId) throw new Error(ERR.KARIGAR_ISSUE_NOT_FOUND);

    const newItems = input.newItems ?? [];
    const existingItems = input.items ?? [];
    const hasLooseFine = input.looseFineMg !== undefined && input.looseFineMg !== null;

    if (newItems.length === 0 && existingItems.length === 0 && !hasLooseFine) {
      throw new Error(ERR.KARIGAR_RETURN_EMPTY);
    }

    // FIX-P4-MGINPUT-1 (v1.37) + FIX-P4-TEST-MG-1 (v1.38): whole integer mg > 0 required
    if (hasLooseFine && !isPositiveWholeInt(input.looseFineMg)) {
      throw new Error(ERR.KARIGAR_RETURN_WEIGHT_INVALID);
    }

    // Validate duplicate itemIds in the same return request
    if (existingItems.length > 0) {
      const seenIds = new Set<string>();
      for (const entry of existingItems) {
        if (!entry.itemId || seenIds.has(entry.itemId)) {
          throw new Error(ERR.KARIGAR_RETURN_ITEM_INVALID);
        }
        seenIds.add(entry.itemId);
      }
    }

    // Validate wastage & charges before opening transaction
    const validatedNewItems = newItems.map((entry) => ({
      entry,
      terms: validateReturnTerms(entry),
    }));
    const validatedExistingItems = existingItems.map((entry) => ({
      entry,
      terms: validateReturnTerms(entry),
    }));

    // Preconditions for Phase 2 createItemTx & FY scoping (must run BEFORE safeTransaction)
    const returnDate = input.returnDate || now().slice(0, 10);
    const today = now().slice(0, 10);
    if (returnDate > today) {
      throw new Error(ERR.ENTRY_DATE_IN_FUTURE);
    }
    const fyId = await fyService.resolveTransactionFyId(firmId, returnDate);

    return safeTransaction((tx) => {
      const issue = karigarFlowRepository.getIssueById(tx, issueId, firmId);
      if (!issue || issue.firmId !== firmId) {
        throw new Error(ERR.KARIGAR_ISSUE_NOT_FOUND);
      }
      if (issue.status !== 'ISSUED' && issue.status !== 'PARTIAL_RETURN') {
        throw new Error(ERR.INVALID_KARIGAR_ISSUE_STATUS);
      }

      let returnedFineMg = 0;
      let totalWastageMg = 0;
      let totalChargesPaise = 0;
      const bookedItemIds: string[] = [];

      const recordItemReturnTx = (
        item: {
          id: string;
          netWeightMg: number;
          purityPercent: number;
          fineWeightMg: number;
        },
        terms: {
          wastagePct: number;
          makingChargesPaise: number;
          castingChargesPaise: number;
          stoneChargesPaise: number;
        }
      ) => {
        const wastageMg = computeWastageMg(item.netWeightMg, terms.wastagePct);

        // 1. Insert karigar_returns row (item.netWeightMg / purityPercent / STORED item.fineWeightMg)
        karigarFlowRepository.insertReturn(tx, {
          issueId: issue.id,
          itemId: item.id,
          grossWeightMg: item.netWeightMg,
          purityPct: item.purityPercent,
          fineWeightMg: item.fineWeightMg,
          fineStockMovementId: null,
          wastagePct: terms.wastagePct,
          wastageMg,
          makingChargesPaise: terms.makingChargesPaise,
          castingChargesPaise: terms.castingChargesPaise,
          stoneChargesPaise: terms.stoneChargesPaise,
          returnDate,
        });

        // 2. Append karigar_ledger METAL_IN (GROSS = item.netWeightMg; purity applied at query time)
        karigarLedgerRepository.insert(tx, {
          firmId,
          fyId,
          karigarId: issue.karigarId,
          type: 'METAL_IN',
          metal: issue.metal,
          weightMg: item.netWeightMg,
          purityPct: item.purityPercent,
          linkedEntityId: issue.id,
          notes: null,
        });

        // 2A. Per item with wastageMg > 0: LABOUR_IN_METAL (weightMg IS fine mg, purityPct = 0 — D2)
        if (wastageMg > 0) {
          karigarLedgerRepository.insert(tx, {
            firmId,
            fyId,
            karigarId: issue.karigarId,
            type: 'LABOUR_IN_METAL',
            metal: issue.metal,
            weightMg: wastageMg,
            purityPct: 0,
            linkedEntityId: issue.id,
            notes: null,
          });

          auditRepository.log(tx, {
            eventType: 'KARIGAR_LABOUR_METAL_RECORDED',
            firmId,
            entityId: issue.id,
            payload: {
              issueId: issue.id,
              karigarId: issue.karigarId,
              metal: issue.metal,
              wastageMg,
              purityPct: 0,
            },
          });
        }

        returnedFineMg += item.fineWeightMg;
        totalWastageMg += wastageMg;
        totalChargesPaise +=
          terms.makingChargesPaise + terms.castingChargesPaise + terms.stoneChargesPaise;
        bookedItemIds.push(item.id);
      };

      // A. Newly returned items -> create via Phase 2 seam P2-9 (metalSource = JOB_WORK_RETURN)
      for (const { entry, terms } of validatedNewItems) {
        const {
          wastagePct: _w,
          makingChargesPaise: _m,
          castingChargesPaise: _c,
          stoneChargesPaise: _s,
          ...createItemPayload
        } = entry;

        const resolvedMaking =
          terms.makingChargesPaise > 0
            ? terms.makingChargesPaise
            : createItemPayload.makingChargePaise;
        const resolvedStone =
          terms.stoneChargesPaise > 0
            ? terms.stoneChargesPaise
            : createItemPayload.stoneCostPaise;

        const createdItem = itemService.createItemTx(
          tx,
          {
            ...createItemPayload,
            metalSource: 'JOB_WORK_RETURN',
            ...(resolvedMaking !== undefined ? { makingChargePaise: resolvedMaking } : {}),
            ...(resolvedStone !== undefined ? { stoneCostPaise: resolvedStone } : {}),
          },
          firmId,
          returnDate,
          { initialStatus: 'AVAILABLE' }
        );

        if (createdItem.metal !== issue.metal) {
          throw new Error(ERR.KARIGAR_RETURN_ITEM_INVALID);
        }

        recordItemReturnTx(createdItem, terms);
      }

      // B. Existing inventory items -> atomic race guard via Phase 2 seam P2-18
      for (const { entry, terms } of validatedExistingItems) {
        const existingItem = itemRepository.getByIdForReturnTx(tx, entry.itemId);
        if (
          !existingItem ||
          existingItem.firmId !== firmId ||
          existingItem.status !== 'AVAILABLE' ||
          existingItem.metal !== issue.metal ||
          existingItem.metalSource !== 'JOB_WORK_RETURN'
        ) {
          throw new Error(ERR.KARIGAR_RETURN_ITEM_INVALID);
        }

        const alreadyBooked = karigarFlowRepository.getReturnByItemId(tx, existingItem.id);
        if (alreadyBooked) {
          throw new Error(ERR.KARIGAR_RETURN_ITEM_INVALID);
        }

        recordItemReturnTx(existingItem, terms);
      }

      // C. Loose fine metal return (no wastage, no charges -> IN to fine stock)
      if (hasLooseFine) {
        const looseFineMg = input.looseFineMg!;
        const looseReturnId = Crypto.randomUUID();

        const movementRes = fineStockService.recordInTx(tx, {
          firmId,
          metal: issue.metal,
          fineWeightMg: looseFineMg,
          movementType: 'KARIGAR_RETURN',
          movementDate: returnDate,
          refType: 'KARIGAR_RETURN',
          refId: looseReturnId,
        });
        const fineStockMovementId = extractId(movementRes);

        karigarFlowRepository.insertReturn(tx, {
          id: looseReturnId,
          issueId: issue.id,
          itemId: null,
          grossWeightMg: looseFineMg,
          purityPct: 100,
          fineWeightMg: looseFineMg,
          fineStockMovementId,
          wastagePct: 0,
          wastageMg: 0,
          makingChargesPaise: 0,
          castingChargesPaise: 0,
          stoneChargesPaise: 0,
          returnDate,
        });

        karigarLedgerRepository.insert(tx, {
          firmId,
          fyId,
          karigarId: issue.karigarId,
          type: 'METAL_IN',
          metal: issue.metal,
          weightMg: looseFineMg,
          purityPct: 100,
          linkedEntityId: issue.id,
          notes: null,
        });

        returnedFineMg += looseFineMg;
      }

      // 2B. Charges: ONE LABOUR_PAYABLE row if total charges > 0 (breakdown stays on karigar_returns)
      if (totalChargesPaise > 0) {
        karigarLedgerRepository.insert(tx, {
          firmId,
          fyId,
          karigarId: issue.karigarId,
          type: 'LABOUR_PAYABLE',
          metal: null,
          amountPaise: totalChargesPaise,
          weightMg: 0,
          purityPct: 0,
          linkedEntityId: issue.id,
          notes: null,
        });
      }

      // 4. Issue status: closedFine = SUM(returned fine + wastageMg) >= issuedFineWeightMg -> CLOSED
      const closedFine = karigarFlowRepository.sumClosedFineForIssueTx(tx, issue.id);
      const newStatus = closedFine >= issue.issuedFineWeightMg ? 'CLOSED' : 'PARTIAL_RETURN';
      karigarFlowRepository.updateIssue(tx, issue.id, firmId, {
        status: newStatus,
      });

      // 5. Audit: KARIGAR_RETURN_RECORDED (live tx — G41)
      auditRepository.log(tx, {
        eventType: 'KARIGAR_RETURN_RECORDED',
        firmId,
        entityId: issue.id,
        payload: {
          issueId: issue.id,
          itemIds: bookedItemIds,
          looseFineMg: hasLooseFine ? input.looseFineMg! : 0,
          returnedFineMg,
          wastageMg: totalWastageMg,
          chargesPaise: totalChargesPaise,
        },
      });

      const balance = this.getKarigarMetalBalanceTx(tx, issue.karigarId, firmId, issue.metal);

      return {
        returnedFineMg,
        wastageMg: totalWastageMg,
        chargesPaise: totalChargesPaise,
        outstandingFineMg: balance.outstandingFineMg,
      };
    });
  },

  /**
   * STEP 9 — RECORD KARIGAR LABOUR PAYABLE (FIX-P4-LABOURPAYABLE-1 v1.22)
   * Sign convention mirrors Phase 3 v5.55+: LABOUR_PAYABLE raises what the shop owes the karigar.
   */
  async recordKarigarLabourPayable(
    issueId: string,
    labourAmountPaise: number,
    firmId: string
  ): Promise<void> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!issueId) throw new Error(ERR.KARIGAR_ISSUE_NOT_FOUND);
    if (!isPositiveWholeInt(labourAmountPaise)) {
      throw new Error(ERR.KARIGAR_LABOUR_AMOUNT_INVALID);
    }

    const today = now().slice(0, 10);
    const fyId = await fyService.resolveTransactionFyId(firmId, today);

    safeTransaction((tx) => {
      const issue = karigarFlowRepository.getIssueById(tx, issueId, firmId);
      if (!issue || issue.firmId !== firmId) {
        throw new Error(ERR.KARIGAR_ISSUE_NOT_FOUND);
      }
      if (issue.status !== 'PARTIAL_RETURN' && issue.status !== 'CLOSED') {
        throw new Error(ERR.INVALID_KARIGAR_ISSUE_STATUS);
      }

      karigarLedgerRepository.insert(tx, {
        firmId,
        fyId,
        karigarId: issue.karigarId,
        type: 'LABOUR_PAYABLE',
        metal: null,
        amountPaise: labourAmountPaise,
        weightMg: 0,
        purityPct: 0,
        linkedEntityId: issue.id,
        notes: null,
      });

      auditRepository.log(tx, {
        eventType: 'KARIGAR_LABOUR_PAYABLE_RECORDED',
        firmId,
        entityId: issue.id,
        payload: {
          issueId: issue.id,
          karigarId: issue.karigarId,
          labourAmountPaise,
        },
      });
    });
  },

  /**
   * STEP 9 — REVERSE KARIGAR ISSUE (P3-FIX-3 / FIX-P4-SANITIZE-1 / FIX-P4-REVERSEEVENT-1 / FIX-P4-REVSETTLE-1)
   * Pre: status === 'ISSUED', zero returns, zero linked METAL_SETTLED_AS_MONEY.
   * Restores fine metal to fine_stock_movements (KARIGAR_ISSUE_REVERSAL), appends METAL_OUT_REVERSAL,
   * sets status = REVERSED, and writes KARIGAR_ISSUE_REVERSED audit row (NO item_events write).
   */
  async reverseKarigarIssue(
    issueId: string,
    reason: string,
    firmId: string
  ): Promise<void> {
    await leaseService.assertNoActiveLease();
    safeModeService.assertNotInSafeMode();

    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!issueId) throw new Error(ERR.KARIGAR_ISSUE_NOT_FOUND);

    // FIX-P4-SANITIZE-1: throws INVALID_TEXT_CONTENT on rejection
    const sanitizedReason = sanitizeText(reason);
    const reversalDate = now().slice(0, 10);
    const fyId = await fyService.resolveTransactionFyId(firmId, reversalDate);

    safeTransaction((tx) => {
      const issue = karigarFlowRepository.getIssueById(tx, issueId, firmId);
      if (!issue || issue.firmId !== firmId) {
        throw new Error(ERR.KARIGAR_ISSUE_NOT_FOUND);
      }

      // Pre 1: No returns may exist
      const returns = karigarFlowRepository.getReturnsByIssueId(tx, issueId);
      if (returns.length > 0) {
        throw new Error(ERR.KARIGAR_REVERSAL_HAS_RETURNS);
      }

      // Pre 2: status === 'ISSUED'
      if (issue.status !== 'ISSUED') {
        throw new Error(ERR.KARIGAR_REVERSAL_NOT_ISSUED);
      }

      // Pre 3 (FIX-P4-REVSETTLE-1 v1.35): No METAL_SETTLED_AS_MONEY linked to this issue's METAL_OUT row
      const metalOutRows = (tx as any)
        .select({ id: karigarLedger.id })
        .from(karigarLedger)
        .where(
          and(
            eq(karigarLedger.firmId, firmId),
            eq(karigarLedger.karigarId, issue.karigarId),
            eq(karigarLedger.type, 'METAL_OUT'),
            eq(karigarLedger.linkedEntityId, issueId)
          )
        )
        .all() as Array<{ id: string }>;

      const candidateLinkedIds = [issueId, ...metalOutRows.map((r) => r.id)];
      const linkedSettlement = (tx as any)
        .select({ id: karigarLedger.id })
        .from(karigarLedger)
        .where(
          and(
            eq(karigarLedger.firmId, firmId),
            eq(karigarLedger.karigarId, issue.karigarId),
            eq(karigarLedger.type, 'METAL_SETTLED_AS_MONEY'),
            inArray(karigarLedger.linkedEntityId, candidateLinkedIds)
          )
        )
        .get();

      if (linkedSettlement) {
        throw new Error(ERR.KARIGAR_REVERSAL_HAS_SETTLEMENT);
      }

      // 1. Restore fine metal to fine_stock_movements (D23)
      const movementRes = fineStockService.recordInTx(tx, {
        firmId,
        metal: issue.metal,
        fineWeightMg: issue.issuedFineWeightMg,
        movementType: 'KARIGAR_ISSUE_REVERSAL',
        movementDate: reversalDate,
        refType: 'KARIGAR_ISSUE',
        refId: issueId,
      });
      const reversalMovementId = extractId(movementRes);

      // 2. Audit: KARIGAR_ISSUE_REVERSED (live tx — G41; FIX-P4-REVERSEEVENT-1: audit event, NOT item_events)
      auditRepository.log(tx, {
        eventType: 'KARIGAR_ISSUE_REVERSED',
        firmId,
        entityId: issueId,
        payload: {
          karigarId: issue.karigarId,
          fineStockMovementId: reversalMovementId,
          reason: sanitizedReason,
        },
      });

      // 3. Append karigar_ledger METAL_OUT_REVERSAL (GROSS weight, original purity, metal set)
      karigarLedgerRepository.insert(tx, {
        firmId,
        fyId,
        karigarId: issue.karigarId,
        type: 'METAL_OUT_REVERSAL',
        metal: issue.metal,
        weightMg: issue.issuedGrossWeightMg,
        purityPct: issue.issuedPurityPct,
        linkedEntityId: issueId,
        notes: `Reversal of issue ${issueId}: ${sanitizedReason}`,
      });

      // 4. Write-once status transition ISSUED -> REVERSED
      karigarFlowRepository.updateIssue(tx, issueId, firmId, {
        status: 'REVERSED',
      });
    });
  },

  // ─── PER-METAL BALANCE & FY-CLOSE HELPERS (STEP 10, STEP 11A) ────────────────

  /**
   * STEP 10 (FIX-P4-KBAL-1 / KARIGAR-BALANCE-SCOPE / FIX-P4-KARIGAR100-1 / v1.35):
   * Cross-FY per-metal balance (NO fyId parameter).
   * Delegates outstandingFineMg to Phase 3 karigarLedgerRepository.getMetalBalanceByMetal()
   * so 100%-purity rule and Phase 3 credit payments/reversals stay 100% aligned.
   */
  getKarigarMetalBalanceTx(
    tx: DrizzleTransaction,
    karigarId: string,
    firmId: string,
    metal: Phase4Metal
  ): KarigarMetalBalance {
    const rows = (tx as any)
      .select()
      .from(karigarLedger)
      .where(
        and(
          eq(karigarLedger.firmId, firmId),
          eq(karigarLedger.karigarId, karigarId),
          eq(karigarLedger.metal, metal)
        )
      )
      .all() as Array<{
      type: string;
      weightMg: number;
      purityPct: number;
    }>;

    let issuedFineMg = 0;
    let reversedFineMg = 0;
    let returnedFineMg = 0;
    let settledAsMoneyFineMg = 0;
    let labourMetalFineMg = 0;
    let creditPaidFineMg = 0;
    let creditPaidCashFineMg = 0;

    for (const row of rows) {
      const weightMg = Number(row.weightMg ?? 0);
      const purityPct = Number(row.purityPct ?? 0);

      switch (row.type) {
        case 'METAL_OUT':
          issuedFineMg += resolveFineWeightMg(weightMg, purityPct, metal).fineWeightMg;
          break;
        case 'METAL_OUT_REVERSAL':
          reversedFineMg += resolveFineWeightMg(weightMg, purityPct, metal).fineWeightMg;
          break;
        case 'METAL_IN':
          returnedFineMg += resolveFineWeightMg(weightMg, purityPct, metal).fineWeightMg;
          break;
        case 'METAL_SETTLED_AS_MONEY':
          // Fine weight stored directly — NO purity multiply
          settledAsMoneyFineMg += weightMg;
          break;
        case 'LABOUR_IN_METAL':
        case 'LABOUR_IN_GOLD':
          // D2 / P3-FIX-5: weightMg IS fine mg — NO purity multiply
          labourMetalFineMg += weightMg;
          break;
        case 'METAL_CREDIT_PAID_FINE':
          creditPaidFineMg += weightMg;
          break;
        case 'METAL_CREDIT_PAID_FINE_REVERSAL':
          creditPaidFineMg -= weightMg;
          break;
        case 'METAL_CREDIT_PAID_CASH':
          creditPaidCashFineMg += weightMg;
          break;
        case 'METAL_CREDIT_PAID_CASH_REVERSAL':
          creditPaidCashFineMg -= weightMg;
          break;
        default:
          break;
      }
    }

    const phase3MetalBal = karigarLedgerRepository.getMetalBalanceByMetal(firmId, karigarId, tx);
    const outstandingFineMg = Number(phase3MetalBal?.[metal] ?? 0);

    return {
      metal,
      issuedFineMg,
      reversedFineMg,
      returnedFineMg,
      settledAsMoneyFineMg,
      labourMetalFineMg,
      creditPaidFineMg,
      creditPaidCashFineMg,
      outstandingFineMg,
    };
  },

  async getKarigarMetalBalance(
    karigarId: string,
    firmId: string,
    metal: Phase4Metal
  ): Promise<KarigarMetalBalance> {
    if (!firmId) throw new Error(ERR.FIRM_ID_REQUIRED);
    if (!karigarId) throw new Error(ERR.KARIGAR_NOT_FOUND);
    return safeTransaction((tx) => this.getKarigarMetalBalanceTx(tx, karigarId, firmId, metal));
  },

  /**
   * STEP 11A (FIX-P4-FYCREDIT-1 v1.35):
   * Synchronous total held by karigars per metal = SUM over karigars of max(outstandingFineMg, 0).
   * One karigar's credit (negative balance) never reduces metal held by another karigar.
   */
  getTotalOutstandingFineMgTx(
    tx: DrizzleTransaction,
    firmId: string,
    metal: Phase4Metal
  ): number {
    const distinctRows = (tx as any)
      .selectDistinct({ karigarId: karigarLedger.karigarId })
      .from(karigarLedger)
      .where(and(eq(karigarLedger.firmId, firmId), eq(karigarLedger.metal, metal)))
      .all() as Array<{ karigarId: string }>;

    let total = 0;
    for (const row of distinctRows) {
      const bal = karigarLedgerRepository.getMetalBalanceByMetal(firmId, row.karigarId, tx);
      const metalOutstanding = Number(bal?.[metal] ?? 0);
      if (metalOutstanding > 0) {
        total += metalOutstanding;
      }
    }
    return total;
  },

  async getTotalOutstandingFineMg(firmId: string, metal: Phase4Metal): Promise<number> {
    return safeTransaction((tx) => this.getTotalOutstandingFineMgTx(tx, firmId, metal));
  },

  // ─── READ HELPERS ────────────────────────────────────────────────────────────

  async getIssueById(issueId: string, firmId: string): Promise<KarigarIssue | null> {
    return karigarFlowRepository.getIssueById(issueId, firmId);
  },

  async listIssuesByFirm(firmId: string, metal?: Phase4Metal): Promise<KarigarIssue[]> {
    return karigarFlowRepository.listIssuesByFirm(firmId, metal);
  },

  async listIssuesByKarigar(
    firmId: string,
    karigarId: string,
    metal?: Phase4Metal
  ): Promise<KarigarIssue[]> {
    return karigarFlowRepository.listIssuesByKarigar(firmId, karigarId, metal);
  },

  async getReturnsByIssueId(issueId: string): Promise<KarigarReturn[]> {
    return karigarFlowRepository.getReturnsByIssueId(issueId);
  },
};
