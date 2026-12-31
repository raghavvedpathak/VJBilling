-- Migration 0006_phase4_gold_intelligence.sql — Phase 4 Metal Intelligence Layer v1.38
-- Cross-Phase Migration File Registry (LOCKED):
-- 0000_phase1_core.sql (Phase 1 v8.2 — all 15 Phase 1 tables, triggers and seed rows; no 0001 Phase 1 file)
-- 0001_phase2_inventory.sql (Phase 2 v2.66 — inventory layer, SENT_TO_MELT, fine_stock_movements)
-- 0002_phase3_billing.sql (Phase 3 v5.80 — billing, purchase invoices, karigar settlement, bookings)
-- 0006_phase4_gold_intelligence.sql (Phase 4 v1.38 — THIS FILE — all 8 Phase 4 tables, indexes, schema_version = 11)

-- =============================================================================
-- Migration Blocks (P4-M1 through P4-M6)
-- =============================================================================

-- IDX-KARIGAR-LEDGER v1.9 (Phase 3 owned — NEVER redefined here):
--   idx_karigar_ledger_firm_karigar ON karigar_ledger(firm_id, karigar_id, type)
--   idx_karigar_ledger_firm_type    ON karigar_ledger(firm_id, type, karigar_id)
-- Phase 2 v2.60+ owns fine_stock_movements (STEP 6A) — NEVER redefined here.

-- P4-M1: karigar_ledger.type enum includes LABOUR_IN_METAL and METAL_OUT_REVERSAL (enforced in schema/app).
-- P4-M2: NO item_events enum change (FIX-P4-M2-1). Phase 4 events are audit_logs events (Phase4AuditPayload).
-- P4-M3: VALID_LOT_TRANSITIONS synced with Phase 2 v2.66 (includes GIVEN_TO_SUPPLIER, VOIDED, cancel returns to RECEIVED).
-- P4-M4: old_metal_lots.metalSource enum: CUSTOMER | KARIGAR | EXCHANGE | PURCHASE | MELT_OUTPUT | REFINERY_OUTPUT.
-- P4-M5: RETIRED in v1.35 (FIX-P4-WASTAGE-2) — NO ALTER TABLE on karigar. Wastage is typed per return on karigar_returns.

-- P4-M6: Create 8 Phase 4 tables + unique & performance indexes

-- 1. Table: refinery_batches
CREATE TABLE IF NOT EXISTS `refinery_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`supplier_id` text NOT NULL,
	`metal` text NOT NULL,
	`status` text DEFAULT 'CREATED' NOT NULL,
	`sent_date` text,
	`received_date` text,
	`total_input_net_weight_mg` integer,
	`total_input_fine_mg` integer,
	`total_input_cost_paise` integer,
	`settlement_mode` text,
	`output_net_weight_mg` integer,
	`tested_purity_pct` real,
	`total_output_fine_mg` integer,
	`refinery_loss_net_mg` integer,
	`metal_fine_mg` integer,
	`cash_fine_mg` integer,
	`rate_per_gram_paise` integer,
	`total_value_paise` integer,
	`cash_value_paise` integer,
	`cash_payment_id` text,
	`fine_stock_movement_id` text,
	`gain_loss_mg` integer,
	`profit_paise` integer,
	`notes` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_refinery_batches_firm` ON `refinery_batches` (`firm_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_refinery_batches_firm_status` ON `refinery_batches` (`firm_id`, `status`);
--> statement-breakpoint

-- 2. Table: refinery_batch_lots
CREATE TABLE IF NOT EXISTS `refinery_batch_lots` (
	`id` text PRIMARY KEY NOT NULL,
	`batch_id` text NOT NULL,
	`lot_id` text NOT NULL,
	`input_net_weight_mg` integer NOT NULL,
	`input_fine_mg` integer NOT NULL,
	`input_cost_paise` integer,
	`output_fine_mg` integer,
	`share_ratio` real,
	`settled` integer DEFAULT 0,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_refinery_batch_lots_batch` ON `refinery_batch_lots` (`batch_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_refinery_batch_lots_lot` ON `refinery_batch_lots` (`lot_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_refinery_batch_lots_settled` ON `refinery_batch_lots` (`batch_id`, `settled`);
--> statement-breakpoint

-- 3. Table: refinery_output_lots (no firm_id — scoped via batch_id -> refinery_batches.firm_id)
CREATE TABLE IF NOT EXISTS `refinery_output_lots` (
	`id` text PRIMARY KEY NOT NULL,
	`batch_id` text NOT NULL,
	`fine_weight_mg` integer NOT NULL,
	`purity_percent` real NOT NULL,
	`gross_weight_mg` integer NOT NULL,
	`fine_stock_movement_id` text NOT NULL,
	`received_date` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_refinery_output_lots_batch` ON `refinery_output_lots` (`batch_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_refinery_output_lots_batch_received` ON `refinery_output_lots` (`batch_id`, `received_date`);
--> statement-breakpoint

-- 4. Table: melt_batches
CREATE TABLE IF NOT EXISTS `melt_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`status` text DEFAULT 'CREATED' NOT NULL,
	`metal` text NOT NULL,
	`melt_date` text NOT NULL,
	`total_input_net_weight_mg` integer NOT NULL,
	`total_input_fine_mg` integer NOT NULL,
	`total_input_cost_paise` integer,
	`output_gross_weight_mg` integer,
	`output_purity_pct` real,
	`output_fine_weight_mg` integer,
	`melt_loss_net_mg` integer,
	`melt_loss_fine_mg` integer,
	`output_lot_id` text,
	`closed_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_melt_batches_firm` ON `melt_batches` (`firm_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_melt_batches_firm_status` ON `melt_batches` (`firm_id`, `status`);
--> statement-breakpoint

-- 5. Table: melt_batch_inputs
CREATE TABLE IF NOT EXISTS `melt_batch_inputs` (
	`id` text PRIMARY KEY NOT NULL,
	`batch_id` text NOT NULL,
	`lot_id` text NOT NULL,
	`input_net_weight_mg` integer NOT NULL,
	`input_fine_mg` integer NOT NULL,
	`input_cost_paise` integer,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_melt_batch_inputs_batch` ON `melt_batch_inputs` (`batch_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_melt_batch_inputs_lot` ON `melt_batch_inputs` (`lot_id`);
--> statement-breakpoint

-- 6. Table: karigar_issues (v1.31: source_lot_id is NULLABLE; new issues draw from fine_stock_movements)
CREATE TABLE IF NOT EXISTS `karigar_issues` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`karigar_id` text NOT NULL,
	`metal` text NOT NULL,
	`source_lot_id` text,
	`issued_gross_weight_mg` integer NOT NULL,
	`issued_purity_pct` real NOT NULL,
	`issued_fine_weight_mg` integer NOT NULL,
	`fine_stock_movement_id` text,
	`status` text DEFAULT 'ISSUED' NOT NULL,
	`issue_date` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`karigar_id`) REFERENCES `karigar`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_lot_id`) REFERENCES `old_metal_lots`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_karigar_issues_firm` ON `karigar_issues` (`firm_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_karigar_issues_karigar` ON `karigar_issues` (`karigar_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_karigar_issues_status_date` ON `karigar_issues` (`firm_id`, `status`, `issue_date`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_karigar_issues_source_lot` ON `karigar_issues` (`source_lot_id`, `firm_id`);
--> statement-breakpoint

-- 7. Table: karigar_returns (no firm_id — scoped via issue_id -> karigar_issues.firm_id)
CREATE TABLE IF NOT EXISTS `karigar_returns` (
	`id` text PRIMARY KEY NOT NULL,
	`issue_id` text NOT NULL,
	`item_id` text,
	`gross_weight_mg` integer NOT NULL,
	`purity_pct` real NOT NULL,
	`fine_weight_mg` integer NOT NULL,
	`fine_stock_movement_id` text,
	`wastage_pct` real DEFAULT 0 NOT NULL,
	`wastage_mg` integer DEFAULT 0 NOT NULL,
	`making_charges_paise` integer DEFAULT 0 NOT NULL,
	`casting_charges_paise` integer DEFAULT 0 NOT NULL,
	`stone_charges_paise` integer DEFAULT 0 NOT NULL,
	`return_date` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`issue_id`) REFERENCES `karigar_issues`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_karigar_returns_item` ON `karigar_returns` (`item_id`) WHERE `item_id` IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_karigar_returns_issue` ON `karigar_returns` (`issue_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_karigar_returns_issue_created` ON `karigar_returns` (`issue_id`, `created_at`);
--> statement-breakpoint

-- 8. Table: metal_fy_balances (STEP 11B — FIX-P4-OPENBAL-1 / FIX-P4-ITEMCARRY-1)
CREATE TABLE IF NOT EXISTS `metal_fy_balances` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`fy_id` text NOT NULL,
	`metal` text NOT NULL,
	`karigar_outstanding_fine_mg` integer NOT NULL,
	`refinery_outstanding_fine_mg` integer NOT NULL,
	`open_lot_fine_mg` integer NOT NULL,
	`open_item_fine_mg` integer DEFAULT 0 NOT NULL,
	`total_opening_fine_mg` integer NOT NULL,
	`closed_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_metal_fy_balances_firm_fy_metal` ON `metal_fy_balances` (`firm_id`, `fy_id`, `metal`);
--> statement-breakpoint

-- Three-part schema_version bump (FIX-P4-SCHEMAVER-1 / FIX-P4-BACKUP-4 — matches constants/dbVersion.ts = 11)
UPDATE `schema_version` SET `current_version` = 11 WHERE `id` = 1;
