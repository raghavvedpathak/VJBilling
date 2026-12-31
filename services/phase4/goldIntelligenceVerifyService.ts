// services/phase4/goldIntelligenceVerifyService.ts
// Phase 4: Metal Intelligence Layer v1.38 — Verify-My-Data (Step 12, Checks 1–17 minus retired Check 12)
// Enforces: P3-FIX-1, FIX-P4-MELTREFINE-1, REVIEW-4, FIX-P4-METALSPLIT-1, FIX-P4-REFLINK-1,
//           FIX-P4-KARIGAR100-1, FIX-P4-FINESTOCK-1, FIX-P4-KRETURNITEM-1, FIX-P4-REFSETTLE-1,
//           FIX-P4-BATCHCANCEL-1, v1.35 karigar credit & retired Check 12

import db, { expoDb } from '@/db/client';
import { firms } from '@/db/schema';
import { ERR } from '@/constants/errorCodes';
import { fineSqlExpr } from '@/utils/purity.constants';
import { metalFlowService } from './metalFlowService';
import {
  registerVerifyFirmCheck,
  type VerifyFinding,
} from '@/services/phase1/verifyService';

function queryAllRaw(sqlQuery: string, params: any[] = []): any[] {
  try {
    const rawExpo = expoDb as any;
    if (rawExpo) {
      if (typeof rawExpo.prepare === 'function') {
        return rawExpo.prepare(sqlQuery).all(...params) || [];
      }
      if (typeof rawExpo.getAllSync === 'function') {
        return rawExpo.getAllSync(sqlQuery, params) || [];
      }
    }
  } catch {}

  try {
    const client = (db as any)?.__rawClient;
    if (client?.sqlite && typeof client.sqlite.prepare === 'function') {
      return client.sqlite.prepare(sqlQuery).all(...params) || [];
    }
  } catch {}

  return [];
}

function resolveFirmFyIdForVerify(firmId: string): string | null {
  const active = queryAllRaw(
    `SELECT id FROM financial_years WHERE firm_id = ? AND status = 'ACTIVE' ORDER BY start_date DESC LIMIT 1`,
    [firmId]
  );
  if (active.length > 0 && active[0]?.id) {
    return String(active[0].id);
  }
  const latest = queryAllRaw(
    `SELECT id FROM financial_years WHERE firm_id = ? ORDER BY start_date DESC LIMIT 1`,
    [firmId]
  );
  return latest.length > 0 && latest[0]?.id ? String(latest[0].id) : null;
}

export const goldIntelligenceVerifyService = {
  /**
   * Runs all active Phase 4 v1.38 VerifyMyData checks (Checks 1–17, excluding retired Check 12).
   * Check 4 (SENT_TO_MELT with CREATED melt batch) is informational HEALTHY and emits no finding.
   */
  async runGoldIntelligenceChecks(firmId?: string): Promise<VerifyFinding[]> {
    const findings: VerifyFinding[] = [];

    let allFirmIds: string[] = [];
    try {
      if (firmId) {
        allFirmIds = [firmId];
      } else {
        const firmRows = await db.select({ id: firms.id }).from(firms);
        allFirmIds = firmRows.map((r) => r.id);
      }
    } catch {
      return findings;
    }

    if (allFirmIds.length === 0) {
      return findings;
    }

    // FIX-P2-PURITYSQL-1 / FIX-P4-KARIGAR100-1: generated from Phase 2 PURITY_ROUND_TO_100
    const fineExpr = fineSqlExpr('weight_mg', 'purity_pct', 'metal');

    for (const fid of allFirmIds) {
      // =======================================================================
      // CHECK 1: OldMetalLot SENT_TO_REFINERY with no open batch (CRITICAL)
      // Excludes both CLOSED and CANCELLED batches (FIX-P4-BATCHCANCEL-1).
      // =======================================================================
      try {
        const sql1 = `
          SELECT ol.id FROM old_metal_lots ol
          WHERE ol.firm_id = ? AND ol.status = 'SENT_TO_REFINERY'
            AND NOT EXISTS (
              SELECT 1 FROM refinery_batch_lots rbl
              JOIN refinery_batches rb ON rbl.batch_id = rb.id
              WHERE rbl.lot_id = ol.id AND rb.status NOT IN ('CLOSED', 'CANCELLED')
            )
        `;
        for (const row of queryAllRaw(sql1, [fid])) {
          findings.push({
            severity: 'CRITICAL',
            check: ERR.OLD_METAL_SENT_TO_REFINERY_WITHOUT_OPEN_BATCH,
            detail: `OldMetalLot ${row.id} has status SENT_TO_REFINERY but is not linked to any open refinery batch.`,
            firmId: fid,
          });
        }
      } catch {}

      // =======================================================================
      // CHECK 2: OldMetalLot with metalSource='REFINERY_OUTPUT' as refinery input (CRITICAL)
      // FIX-P4-MELTREFINE-1 (v1.27): MELT_OUTPUT is valid; REFINERY_OUTPUT is never re-refined.
      // =======================================================================
      try {
        const sql2 = `
          SELECT rbl.lot_id FROM refinery_batch_lots rbl
          JOIN old_metal_lots ol ON ol.id = rbl.lot_id
          WHERE ol.firm_id = ? AND ol.metal_source = 'REFINERY_OUTPUT'
        `;
        for (const row of queryAllRaw(sql2, [fid])) {
          findings.push({
            severity: 'CRITICAL',
            check: ERR.REFINERY_OUTPUT_LOT_IN_REFINERY_BATCH,
            detail: `OldMetalLot ${row.lot_id} with metalSource 'REFINERY_OUTPUT' exists as refinery batch input.`,
            firmId: fid,
          });
        }
      } catch {}

      // =======================================================================
      // CHECK 3: OldMetalLot SENT_TO_MELT + meltBatch CLOSED + output_lot_id IS NULL (CRITICAL)
      // (Check 4: SENT_TO_MELT + meltBatch CREATED is HEALTHY — intentionally emits no finding.)
      // =======================================================================
      try {
        const sql3 = `
          SELECT ol.id FROM old_metal_lots ol
          JOIN melt_batch_inputs mbi ON mbi.lot_id = ol.id
          JOIN melt_batches mb ON mb.id = mbi.batch_id
          WHERE ol.firm_id = ? AND ol.status = 'SENT_TO_MELT'
            AND mb.status = 'CLOSED' AND mb.output_lot_id IS NULL
        `;
        for (const row of queryAllRaw(sql3, [fid])) {
          findings.push({
            severity: 'CRITICAL',
            check: ERR.MELT_BATCH_CLOSED_WITHOUT_OUTPUT_LOT,
            detail: `OldMetalLot ${row.id} was SENT_TO_MELT in a closed melt batch without an output lot.`,
            firmId: fid,
          });
        }
      } catch {}

      // =======================================================================
      // CHECK 5: Refinery batch SENT > 30 days with no RECEIVED (WARNING)
      // =======================================================================
      try {
        const sql5 = `
          SELECT id FROM refinery_batches
          WHERE firm_id = ? AND status = 'SENT'
            AND date(sent_date, '+' || 30 || ' days') < date('now')
        `;
        for (const row of queryAllRaw(sql5, [fid])) {
          findings.push({
            severity: 'WARNING',
            check: ERR.REFINERY_BATCH_SENT_OVERDUE,
            detail: `Refinery batch ${row.id} has been SENT for more than 30 days without output received.`,
            firmId: fid,
          });
        }
      } catch {}

      // =======================================================================
      // CHECK 6: Refinery batch RECEIVED but not CLOSED (WARNING)
      // =======================================================================
      try {
        const sql6 = `
          SELECT id FROM refinery_batches
          WHERE firm_id = ? AND status = 'RECEIVED'
        `;
        for (const row of queryAllRaw(sql6, [fid])) {
          findings.push({
            severity: 'WARNING',
            check: ERR.REFINERY_BATCH_RECEIVED_NOT_CLOSED,
            detail: `Refinery batch ${row.id} has status RECEIVED but has not been settled and closed.`,
            firmId: fid,
          });
        }
      } catch {}

      // =======================================================================
      // CHECK 7: Karigar issue ISSUED > 30 days with no return (WARNING — REVIEW-4)
      // AND status != 'REVERSED' retained explicitly per REVIEW-4 audit clarity note.
      // =======================================================================
      try {
        const sql7 = `
          SELECT id FROM karigar_issues
          WHERE firm_id = ? AND status = 'ISSUED'
            AND date(issue_date, '+' || 30 || ' days') < date('now')
            AND status != 'REVERSED'
        `;
        for (const row of queryAllRaw(sql7, [fid])) {
          findings.push({
            severity: 'WARNING',
            check: ERR.KARIGAR_ISSUE_OVERDUE,
            detail: `Karigar issue ${row.id} has remained ISSUED for more than 30 days without return.`,
            firmId: fid,
          });
        }
      } catch {}

      // =======================================================================
      // CHECK 8: Karigar settled more metal than was issued (CRITICAL — v1.35)
      // A negative karigar balance is a valid karigar credit, NOT a fault.
      // Uses shared 100%-rule fineSqlExpr generated from PURITY_ROUND_TO_100.
      // =======================================================================
      try {
        const sql8 = `
          SELECT karigar_id, metal,
            SUM(CASE type WHEN 'METAL_SETTLED_AS_MONEY' THEN weight_mg ELSE 0 END) AS settled_mg,
            SUM(CASE type
              WHEN 'METAL_OUT' THEN ${fineExpr}
              WHEN 'METAL_OUT_REVERSAL' THEN -(${fineExpr})
              ELSE 0 END) AS net_issued_mg
          FROM karigar_ledger
          WHERE firm_id = ? AND metal IS NOT NULL
          GROUP BY karigar_id, metal
          HAVING settled_mg > net_issued_mg + 1
        `;
        for (const row of queryAllRaw(sql8, [fid])) {
          findings.push({
            severity: 'CRITICAL',
            check: ERR.KARIGAR_OVER_SETTLED_METAL,
            detail: `Karigar ${row.karigar_id} (${row.metal}) settled ${row.settled_mg}mg exceeding net issued ${row.net_issued_mg}mg.`,
            firmId: fid,
          });
        }
      } catch {}

      // =======================================================================
      // CHECK 9: Melt batch CREATED > 7 days without closing (WARNING)
      // =======================================================================
      try {
        const sql9 = `
          SELECT id FROM melt_batches
          WHERE firm_id = ? AND status = 'CREATED'
            AND date(created_at, '+' || 7 || ' days') < date('now')
        `;
        for (const row of queryAllRaw(sql9, [fid])) {
          findings.push({
            severity: 'WARNING',
            check: ERR.MELT_BATCH_CREATED_OVERDUE,
            detail: `Melt batch ${row.id} has remained in CREATED status for more than 7 days without closing.`,
            firmId: fid,
          });
        }
      } catch {}

      // =======================================================================
      // CHECK 10: Fine balance negative — run separately for GOLD and SILVER (CRITICAL)
      // FIX-P4-METALSPLIT-1 (v1.22) + FIX-P4-FINEBAL-2 (v1.31)
      // =======================================================================
      try {
        const targetFyId = resolveFirmFyIdForVerify(fid);
        if (targetFyId) {
          for (const metal of ['GOLD', 'SILVER'] as const) {
            const balanceMg = await metalFlowService.getFineBalance(fid, targetFyId, metal);
            if (balanceMg < 0) {
              findings.push({
                severity: 'CRITICAL',
                check: ERR.NEGATIVE_FINE_BALANCE,
                detail: `Firm ${fid} has negative ${metal} fine balance (${balanceMg}mg) in FY ${targetFyId}. Event sequence error; review audit trail.`,
                firmId: fid,
              });
            }
          }
        }
      } catch {}

      // =======================================================================
      // CHECK 11: Refinery batch lot shares sum differs from totalOutputFineMg AT ALL (WARNING)
      // v1.31 FIX-P4-REFLINK-1: exact delta > 0 (was > 1mg in P3-FIX-4).
      // =======================================================================
      try {
        const sql11 = `
          SELECT rbl.batch_id, ABS(SUM(rbl.output_fine_mg) - rb.total_output_fine_mg) AS delta
          FROM refinery_batch_lots rbl
          JOIN refinery_batches rb ON rb.id = rbl.batch_id
          WHERE rb.firm_id = ? AND rb.status = 'CLOSED'
          GROUP BY rbl.batch_id
          HAVING delta > 0
        `;
        for (const row of queryAllRaw(sql11, [fid])) {
          findings.push({
            severity: 'WARNING',
            check: ERR.REFINERY_BATCH_LOT_SHARES_DISCREPANCY,
            detail: `Refinery batch ${row.batch_id} lot output sum differs from totalOutputFineMg by ${row.delta}mg (must be exact).`,
            firmId: fid,
          });
        }
      } catch {}

      // CHECK 12: RETIRED in v1.35 (wastage may be 0 and is written inside recordKarigarReturn).

      // =======================================================================
      // CHECK 13: Legacy rows only — karigar_issues linked to non-fine-stage lot (CRITICAL)
      // =======================================================================
      try {
        const sql13 = `
          SELECT ki.id, ol.metal_source FROM karigar_issues ki
          JOIN old_metal_lots ol ON ol.id = ki.source_lot_id
          WHERE ki.firm_id = ?
            AND ol.metal_source NOT IN ('MELT_OUTPUT', 'REFINERY_OUTPUT')
        `;
        for (const row of queryAllRaw(sql13, [fid])) {
          findings.push({
            severity: 'CRITICAL',
            check: ERR.KARIGAR_ISSUE_INVALID_SOURCE_LOT,
            detail: `Legacy karigar issue ${row.id} references raw lot with metalSource '${row.metal_source}'.`,
            firmId: fid,
          });
        }
      } catch {}

      // =======================================================================
      // CHECK 14: Fine stock reconciles to refinery receipts and karigar issues (CRITICAL — v1.31)
      // Checks both directions so altered, extra, or deleted rows are all caught.
      // =======================================================================
      try {
        const sql14a = `
          SELECT m.metal, m.s AS stock_mg, COALESCE(b.s, 0) AS batch_mg
          FROM (
            SELECT metal, SUM(fine_weight_mg) AS s FROM fine_stock_movements
            WHERE firm_id = ? AND movement_type = 'REFINERY_RECEIPT' GROUP BY metal
          ) m
          LEFT JOIN (
            SELECT metal, SUM(COALESCE(metal_fine_mg, 0)) AS s FROM refinery_batches
            WHERE firm_id = ? AND status IN ('RECEIVED', 'SETTLED', 'CLOSED') GROUP BY metal
          ) b ON b.metal = m.metal
          WHERE m.s <> COALESCE(b.s, 0)
          UNION ALL
          SELECT b.metal, COALESCE(m.s, 0) AS stock_mg, b.s AS batch_mg
          FROM (
            SELECT metal, SUM(COALESCE(metal_fine_mg, 0)) AS s FROM refinery_batches
            WHERE firm_id = ? AND status IN ('RECEIVED', 'SETTLED', 'CLOSED') GROUP BY metal
          ) b
          LEFT JOIN (
            SELECT metal, SUM(fine_weight_mg) AS s FROM fine_stock_movements
            WHERE firm_id = ? AND movement_type = 'REFINERY_RECEIPT' GROUP BY metal
          ) m ON m.metal = b.metal
          WHERE m.metal IS NULL AND b.s <> 0
        `;
        for (const row of queryAllRaw(sql14a, [fid, fid, fid, fid])) {
          findings.push({
            severity: 'CRITICAL',
            check: ERR.FINE_STOCK_RECONCILIATION_MISMATCH,
            detail: `Fine stock REFINERY_RECEIPT mismatch for ${row.metal}: stock=${row.stock_mg}mg vs batches=${row.batch_mg}mg.`,
            firmId: fid,
          });
        }

        const sql14b = `
          SELECT m.metal, m.s AS stock_mg, COALESCE(k.s, 0) AS issue_mg
          FROM (
            SELECT metal, SUM(fine_weight_mg) AS s FROM fine_stock_movements
            WHERE firm_id = ? AND movement_type = 'ISSUED_TO_KARIGAR' GROUP BY metal
          ) m
          LEFT JOIN (
            SELECT metal, SUM(issued_fine_weight_mg) AS s FROM karigar_issues
            WHERE firm_id = ? AND fine_stock_movement_id IS NOT NULL GROUP BY metal
          ) k ON k.metal = m.metal
          WHERE m.s <> COALESCE(k.s, 0)
          UNION ALL
          SELECT k.metal, COALESCE(m.s, 0) AS stock_mg, k.s AS issue_mg
          FROM (
            SELECT metal, SUM(issued_fine_weight_mg) AS s FROM karigar_issues
            WHERE firm_id = ? AND fine_stock_movement_id IS NOT NULL GROUP BY metal
          ) k
          LEFT JOIN (
            SELECT metal, SUM(fine_weight_mg) AS s FROM fine_stock_movements
            WHERE firm_id = ? AND movement_type = 'ISSUED_TO_KARIGAR' GROUP BY metal
          ) m ON m.metal = k.metal
          WHERE m.metal IS NULL AND k.s <> 0
        `;
        for (const row of queryAllRaw(sql14b, [fid, fid, fid, fid])) {
          findings.push({
            severity: 'CRITICAL',
            check: ERR.FINE_STOCK_RECONCILIATION_MISMATCH,
            detail: `Fine stock ISSUED_TO_KARIGAR mismatch for ${row.metal}: stock=${row.stock_mg}mg vs issues=${row.issue_mg}mg.`,
            firmId: fid,
          });
        }
      } catch {}

      // =======================================================================
      // CHECK 15: Fine stock balance negative (CRITICAL — v1.31)
      // =======================================================================
      try {
        const sql15 = `
          SELECT metal,
            SUM(CASE direction WHEN 'IN' THEN fine_weight_mg ELSE -fine_weight_mg END) AS bal
          FROM fine_stock_movements
          WHERE firm_id = ?
          GROUP BY metal
          HAVING bal < 0
        `;
        for (const row of queryAllRaw(sql15, [fid])) {
          findings.push({
            severity: 'CRITICAL',
            check: ERR.FINE_STOCK_NEGATIVE_BALANCE,
            detail: `Fine stock balance for ${row.metal} is negative (${row.bal}mg).`,
            firmId: fid,
          });
        }
      } catch {}

      // =======================================================================
      // CHECK 16: Karigar return item invalid — missing, foreign firm, wrong metal, or duplicated (CRITICAL)
      // =======================================================================
      try {
        const sql16 = `
          SELECT kr.item_id FROM karigar_returns kr
          JOIN karigar_issues ki ON ki.id = kr.issue_id
          LEFT JOIN items i ON i.id = kr.item_id
          WHERE ki.firm_id = ? AND kr.item_id IS NOT NULL
            AND (i.id IS NULL OR i.firm_id <> ki.firm_id OR i.metal <> ki.metal)
          UNION ALL
          SELECT item_id FROM karigar_returns
          WHERE item_id IS NOT NULL
          GROUP BY item_id
          HAVING COUNT(*) > 1
        `;
        for (const row of queryAllRaw(sql16, [fid])) {
          findings.push({
            severity: 'CRITICAL',
            check: ERR.KARIGAR_RETURN_ITEM_INVALID_DATA,
            detail: `Karigar return references invalid, cross-firm, wrong-metal, or duplicated item ${row.item_id}.`,
            firmId: fid,
          });
        }
      } catch {}

      // =======================================================================
      // CHECK 17: Refinery batch RECEIVED/SETTLED/CLOSED missing cash payment or fine stock link (CRITICAL)
      // =======================================================================
      try {
        const sql17 = `
          SELECT id FROM refinery_batches
          WHERE firm_id = ? AND status IN ('RECEIVED', 'SETTLED', 'CLOSED')
            AND ((COALESCE(cash_fine_mg, 0) > 0 AND cash_payment_id IS NULL)
              OR (COALESCE(metal_fine_mg, 0) > 0 AND fine_stock_movement_id IS NULL))
        `;
        for (const row of queryAllRaw(sql17, [fid])) {
          findings.push({
            severity: 'CRITICAL',
            check: ERR.REFINERY_BATCH_MISSING_SETTLEMENT_LINK,
            detail: `Refinery batch ${row.id} is missing its required cash_payment_id or fine_stock_movement_id link.`,
            firmId: fid,
          });
        }
      } catch {}
    }

    return findings;
  },
};

registerVerifyFirmCheck('phase4_gold_intelligence', (firmId: string) =>
  goldIntelligenceVerifyService.runGoldIntelligenceChecks(firmId)
);

export const metalIntelligenceVerifyService = goldIntelligenceVerifyService;
export const phase4VerifyService = goldIntelligenceVerifyService;
export const runGoldIntelligenceChecks =
  goldIntelligenceVerifyService.runGoldIntelligenceChecks.bind(goldIntelligenceVerifyService);
export const runMetalIntelligenceChecks = runGoldIntelligenceChecks;
export const runPhase4Checks = runGoldIntelligenceChecks;
