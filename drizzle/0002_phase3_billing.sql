-- Migration 0002_phase3_billing.sql — Phase 3 Money Truth Layer (Spec v5.80)
-- Aligned with Phase 1 v8.2 + Phase 2 v2.66.
-- FIX-MIGRATION-FRESH-1: Creates all Phase 3 tables at their final v5.80 shape.
-- Authoritative index count: exactly 40 indexes (36 core + 4 booking indexes).
-- NOTE: karigar Phase 4 columns (allowed_wastage_pct, wastage_type, wastage_fixed_mg)
-- are intentionally omitted here so 0006_phase4_gold_intelligence.sql (P4-M5) runs cleanly.

CREATE TABLE IF NOT EXISTS `rate_engine_config` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`gold_24_base_per_10g_paise` integer NOT NULL,
	`gold_22_base_per_10g_paise` integer NOT NULL,
	`gold_cash_per_10g_paise` integer NOT NULL,
	`silver_cash_per_kg_paise` integer NOT NULL,
	`last_updated_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `idx_rate_engine_config_firm` ON `rate_engine_config` (`firm_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `customers` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`fy_id` text,
	`name` text NOT NULL,
	`mobile` text,
	`gstin` text,
	`address` text,
	`aadhaar_number` text,
	`pan_number` text,
	`is_deleted` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fy_id`) REFERENCES `financial_years`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_customers_firm_name` ON `customers` (`firm_id`, `name`) WHERE `is_deleted` = 0;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_customers_firm_mobile` ON `customers` (`firm_id`, `mobile`) WHERE `is_deleted` = 0;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `suppliers` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`name` text NOT NULL,
	`mobile` text,
	`gstin` text,
	`address` text,
	`type` text DEFAULT 'SUPPLIER' NOT NULL,
	`bank_name` text,
	`bank_account` text,
	`ifsc` text,
	`is_archived` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_suppliers_firm_name` ON `suppliers` (`firm_id`, `name`) WHERE `is_archived` = 0;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `karigar` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`name` text NOT NULL,
	`mobile` text,
	`address` text,
	`speciality` text,
	`bank_name` text,
	`bank_account` text,
	`ifsc` text,
	`is_archived` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_karigar_firm_archived` ON `karigar` (`firm_id`, `is_archived`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `karigar_ledger` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`fy_id` text,
	`karigar_id` text NOT NULL,
	`type` text NOT NULL,
	`weight_mg` integer DEFAULT 0 NOT NULL,
	`purity_pct` real DEFAULT 0 NOT NULL,
	`metal` text,
	`amount_paise` integer DEFAULT 0 NOT NULL,
	`money_mode` text,
	`bank_account_id` text,
	`payment_date` text,
	`rate_paise_per_gram` integer DEFAULT 0 NOT NULL,
	`is_manual_rate` integer DEFAULT 0 NOT NULL,
	`linked_entity_id` text,
	`linked_job_work_id` text,
	`notes` text,
	`created_at` text NOT NULL,
	CHECK (`type` IN ('LABOUR_PAYABLE','LABOUR_PAID') OR (`metal` IS NOT NULL AND `metal` IN ('GOLD','SILVER'))),
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fy_id`) REFERENCES `financial_years`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`karigar_id`) REFERENCES `karigar`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_karigar_ledger_firm_karigar` ON `karigar_ledger` (`firm_id`, `karigar_id`, `type`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_karigar_ledger_firm_type` ON `karigar_ledger` (`firm_id`, `type`, `karigar_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_karigar_ledger_job_work` ON `karigar_ledger` (`linked_job_work_id`) WHERE `linked_job_work_id` IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `invoice_number_config` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`fy_id` text NOT NULL,
	`doc_type` text NOT NULL,
	`prefix` text NOT NULL,
	`last_sequence` integer DEFAULT 0 NOT NULL,
	`allow_manual_override` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fy_id`) REFERENCES `financial_years`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `idx_invoice_number_config_key` ON `invoice_number_config` (`firm_id`, `fy_id`, `doc_type`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `invoice_print_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`paper_size` text DEFAULT 'A5' NOT NULL,
	`orientation` text DEFAULT 'LANDSCAPE' NOT NULL,
	`show_terms_and_conditions` integer DEFAULT 0 NOT NULL,
	`terms_and_conditions_text` text DEFAULT '' NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_invoice_print_settings_firm` ON `invoice_print_settings` (`firm_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `metal_bookings` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`fy_id` text NOT NULL,
	`booking_number` text NOT NULL,
	`party_type` text NOT NULL,
	`party_id` text NOT NULL,
	`metal` text NOT NULL,
	`fine_weight_mg` integer NOT NULL,
	`rate_basis` text NOT NULL,
	`rate_paise_per_gram` integer NOT NULL,
	`tax_group_id` text,
	`booking_date` text NOT NULL,
	`due_date` text,
	`linked_booking_id` text,
	`notes` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fy_id`) REFERENCES `financial_years`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`linked_booking_id`) REFERENCES `metal_bookings`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `idx_booking_firm_number` ON `metal_bookings` (`firm_id`, `booking_number`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_booking_party` ON `metal_bookings` (`firm_id`, `party_type`, `party_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `metal_booking_events` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`booking_id` text NOT NULL,
	`type` text NOT NULL,
	`fine_weight_mg` integer NOT NULL,
	`sale_invoice_id` text,
	`sale_invoice_item_id` text,
	`purchase_invoice_id` text,
	`event_date` text NOT NULL,
	`reason` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`booking_id`) REFERENCES `metal_bookings`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_booking_events` ON `metal_booking_events` (`booking_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `sale_invoices` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`fy_id` text NOT NULL,
	`customer_id` text,
	`invoice_number` text,
	`invoice_date` text NOT NULL,
	`status` text DEFAULT 'DRAFT' NOT NULL,
	`metal_rate_paise_per_gram` integer NOT NULL,
	`silver_rate_paise_per_gram` integer,
	`is_manual_rate` integer DEFAULT 0 NOT NULL,
	`making_charges_mode` text DEFAULT 'FLAT' NOT NULL,
	`making_charges_paise` integer DEFAULT 0 NOT NULL,
	`making_rate_per_gram_paise` integer DEFAULT 0 NOT NULL,
	`taxable_value_paise` integer DEFAULT 0 NOT NULL,
	`tax_group_id` text,
	`cgst_paise` integer DEFAULT 0 NOT NULL,
	`sgst_paise` integer DEFAULT 0 NOT NULL,
	`stone_amt_paise` integer DEFAULT 0 NOT NULL,
	`old_metal_deduction_paise` integer DEFAULT 0 NOT NULL,
	`discount_paise` integer DEFAULT 0 NOT NULL,
	`round_off_paise` integer DEFAULT 0 NOT NULL,
	`net_payable_paise` integer DEFAULT 0 NOT NULL,
	`old_metal_lines_json` text,
	`snapshot_json` text,
	`invoice_type` text,
	`notes` text,
	`created_at` text NOT NULL,
	`posted_at` text,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fy_id`) REFERENCES `financial_years`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_sale_invoices_firm_status` ON `sale_invoices` (`firm_id`, `status`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_sale_invoices_firm_customer` ON `sale_invoices` (`firm_id`, `customer_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_sale_invoices_firm_fy_date` ON `sale_invoices` (`firm_id`, `fy_id`, `invoice_date`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `idx_sale_invoices_firm_number` ON `sale_invoices` (`firm_id`, `invoice_number`) WHERE `invoice_number` IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `sale_invoice_items` (
	`id` text PRIMARY KEY NOT NULL,
	`invoice_id` text NOT NULL,
	`stock_lot_id` text NOT NULL,
	`sku` text,
	`item_name` text NOT NULL,
	`metal` text NOT NULL,
	`purity_pct` real NOT NULL,
	`gross_weight_mg` integer,
	`stone_weight_mg` integer DEFAULT 0,
	`net_weight_mg` integer,
	`fine_weight_mg` integer,
	`hsn_code` text,
	`huid` text,
	`stone_amount_paise` integer DEFAULT 0 NOT NULL,
	`metal_value_paise` integer DEFAULT 0 NOT NULL,
	`making_charges_paise` integer DEFAULT 0 NOT NULL,
	`line_discount_paise` integer DEFAULT 0 NOT NULL,
	`line_gst_paise` integer DEFAULT 0 NOT NULL,
	`line_total_paise` integer DEFAULT 0 NOT NULL,
	`tax_group_id` text,
	`metal_rate_paise_per_gram` integer,
	`booking_id` text,
	`booked_fine_mg` integer DEFAULT 0 NOT NULL,
	`booked_metal_value_paise` integer DEFAULT 0 NOT NULL,
	`line_type` text DEFAULT 'SERIALIZED_ITEM' NOT NULL,
	`qty_sold` integer,
	`weight_sold_mg` integer,
	FOREIGN KEY (`invoice_id`) REFERENCES `sale_invoices`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`booking_id`) REFERENCES `metal_bookings`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_sii_invoice` ON `sale_invoice_items` (`invoice_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_sii_stock_lot` ON `sale_invoice_items` (`stock_lot_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_sii_tax_group` ON `sale_invoice_items` (`tax_group_id`) WHERE `tax_group_id` IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `estimate_invoices` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`fy_id` text NOT NULL,
	`customer_id` text,
	`estimate_number` text,
	`estimate_date` text NOT NULL,
	`status` text DEFAULT 'DRAFT' NOT NULL,
	`metal_rate_paise_per_gram` integer NOT NULL,
	`silver_rate_paise_per_gram` integer,
	`is_manual_rate` integer DEFAULT 0 NOT NULL,
	`making_charges_mode` text DEFAULT 'FLAT' NOT NULL,
	`making_charges_paise` integer DEFAULT 0 NOT NULL,
	`making_rate_per_gram_paise` integer DEFAULT 0 NOT NULL,
	`discount_paise` integer DEFAULT 0 NOT NULL,
	`tax_group_id` text,
	`net_payable_paise` integer DEFAULT 0 NOT NULL,
	`notes` text,
	`converted_invoice_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fy_id`) REFERENCES `financial_years`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`converted_invoice_id`) REFERENCES `sale_invoices`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_estimate_invoices_firm_status` ON `estimate_invoices` (`firm_id`, `status`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `estimate_items` (
	`id` text PRIMARY KEY NOT NULL,
	`estimate_id` text NOT NULL,
	`stock_lot_id` text NOT NULL,
	`sku` text,
	`item_name` text NOT NULL,
	`metal` text NOT NULL,
	`purity_pct` real NOT NULL,
	`gross_weight_mg` integer,
	`net_weight_mg` integer,
	`fine_weight_mg` integer,
	`hsn_code` text,
	`stone_amount_paise` integer DEFAULT 0 NOT NULL,
	`line_type` text DEFAULT 'SERIALIZED_ITEM' NOT NULL,
	`qty_sold` integer,
	`weight_sold_mg` integer,
	`metal_value_paise` integer DEFAULT 0 NOT NULL,
	`making_charges_paise` integer DEFAULT 0 NOT NULL,
	`line_total_paise` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimate_invoices`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_estimate_items_estimate` ON `estimate_items` (`estimate_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ledger_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`fy_id` text NOT NULL,
	`party_id` text NOT NULL,
	`party_type` text NOT NULL,
	`type` text NOT NULL,
	`amount_paise` integer NOT NULL,
	`linked_entity_type` text NOT NULL,
	`linked_entity_id` text NOT NULL,
	`description` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fy_id`) REFERENCES `financial_years`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_ledger_entries_firm_party` ON `ledger_entries` (`firm_id`, `party_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_ledger_entries_linked` ON `ledger_entries` (`linked_entity_type`, `linked_entity_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `payments` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`fy_id` text NOT NULL,
	`party_id` text NOT NULL,
	`party_type` text NOT NULL,
	`type` text NOT NULL,
	`amount_paise` integer NOT NULL,
	`mode` text NOT NULL,
	`bank_account_id` text,
	`status` text DEFAULT 'PAID' NOT NULL,
	`reason` text,
	`linked_invoice_id` text,
	`linked_payment_id` text,
	`reverses_payment_id` text,
	`linked_refinery_batch_id` text,
	`receipt_number` text,
	`linked_booking_id` text,
	`reference` text,
	`payment_date` text,
	`refund_voucher_number` text,
	`refund_of_payment_id` text,
	`notes` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fy_id`) REFERENCES `financial_years`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`linked_payment_id`) REFERENCES `payments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reverses_payment_id`) REFERENCES `payments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`linked_booking_id`) REFERENCES `metal_bookings`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`refund_of_payment_id`) REFERENCES `payments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_payments_firm_party` ON `payments` (`firm_id`, `party_id`, `party_type`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_payments_linked_invoice` ON `payments` (`linked_invoice_id`) WHERE `linked_invoice_id` IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_payments_firm_type_status` ON `payments` (`firm_id`, `type`, `status`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_payments_linked_payment` ON `payments` (`linked_payment_id`) WHERE `linked_payment_id` IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `idx_payments_firm_receipt` ON `payments` (`firm_id`, `receipt_number`) WHERE `receipt_number` IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_payments_booking` ON `payments` (`linked_booking_id`) WHERE `linked_booking_id` IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `supplier_metal_payments` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`fy_id` text NOT NULL,
	`supplier_id` text NOT NULL,
	`payment_date` text NOT NULL,
	`metal_weight_mg` integer DEFAULT 0 NOT NULL,
	`metal_purity_pct` real DEFAULT 0 NOT NULL,
	`metal_fine_weight_mg` integer DEFAULT 0 NOT NULL,
	`metal_rate_paise_per_gram` integer DEFAULT 0 NOT NULL,
	`metal_value_paise` integer DEFAULT 0 NOT NULL,
	`money_amount_paise` integer DEFAULT 0 NOT NULL,
	`money_mode` text,
	`bank_account_id` text,
	`total_value_paise` integer NOT NULL,
	`linked_purchase_invoice_id` text,
	`source_lot_id` text,
	`from_fine_stock` integer DEFAULT 0 NOT NULL,
	`fine_stock_movement_id` text,
	`metal` text,
	`linked_booking_id` text,
	`reference` text,
	`reverses_payment_id` text,
	`notes` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fy_id`) REFERENCES `financial_years`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_lot_id`) REFERENCES `old_metal_lots`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fine_stock_movement_id`) REFERENCES `fine_stock_movements`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`linked_booking_id`) REFERENCES `metal_bookings`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reverses_payment_id`) REFERENCES `supplier_metal_payments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_smp_firm_supplier` ON `supplier_metal_payments` (`firm_id`, `supplier_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_smp_invoice` ON `supplier_metal_payments` (`linked_purchase_invoice_id`) WHERE `linked_purchase_invoice_id` IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `credit_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`fy_id` text NOT NULL,
	`original_invoice_id` text NOT NULL,
	`cn_number` text NOT NULL,
	`cn_date` text NOT NULL,
	`reason` text NOT NULL,
	`returned_item_ids` text NOT NULL,
	`credit_amount_paise` integer NOT NULL,
	`taxable_value_paise` integer DEFAULT 0 NOT NULL,
	`cgst_paise` integer DEFAULT 0 NOT NULL,
	`sgst_paise` integer DEFAULT 0 NOT NULL,
	`is_partial` integer DEFAULT 0 NOT NULL,
	`remaining_old_metal_credit_paise` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'POSTED' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fy_id`) REFERENCES `financial_years`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`original_invoice_id`) REFERENCES `sale_invoices`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_credit_notes_invoice` ON `credit_notes` (`original_invoice_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_credit_notes_firm_fy` ON `credit_notes` (`firm_id`, `fy_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `debit_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`fy_id` text NOT NULL,
	`original_invoice_id` text NOT NULL,
	`dn_number` text NOT NULL,
	`entry_date` text NOT NULL,
	`reason` text NOT NULL,
	`additional_amount_paise` integer NOT NULL,
	`taxable_value_paise` integer DEFAULT 0 NOT NULL,
	`cgst_paise` integer DEFAULT 0 NOT NULL,
	`sgst_paise` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'POSTED' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fy_id`) REFERENCES `financial_years`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`original_invoice_id`) REFERENCES `sale_invoices`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_debit_notes_firm_status` ON `debit_notes` (`firm_id`, `status`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `purchase_invoices` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`fy_id` text NOT NULL,
	`supplier_id` text NOT NULL,
	`supplier_invoice_number` text,
	`supplier_invoice_date` text NOT NULL,
	`invoice_number` text NOT NULL,
	`status` text DEFAULT 'POSTED' NOT NULL,
	`taxable_amount_paise` integer NOT NULL,
	`cgst_paise` integer DEFAULT 0 NOT NULL,
	`sgst_paise` integer DEFAULT 0 NOT NULL,
	`total_amount_paise` integer NOT NULL,
	`tax_group_id` text,
	`notes` text,
	`created_at` text NOT NULL,
	`posted_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fy_id`) REFERENCES `financial_years`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_purchase_invoices_firm_status` ON `purchase_invoices` (`firm_id`, `status`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_purchase_invoices_firm_supplier` ON `purchase_invoices` (`firm_id`, `supplier_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `idx_purchase_invoices_firm_number` ON `purchase_invoices` (`firm_id`, `invoice_number`) WHERE `invoice_number` IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `purchase_invoice_items` (
	`id` text PRIMARY KEY NOT NULL,
	`invoice_id` text NOT NULL,
	`item_description` text NOT NULL,
	`metal_type` text,
	`gross_weight_mg` integer DEFAULT 0 NOT NULL,
	`purity_pct` real DEFAULT 0 NOT NULL,
	`fine_weight_mg` integer DEFAULT 0 NOT NULL,
	`rate_per_gram_paise` integer DEFAULT 0 NOT NULL,
	`taxable_amount_paise` integer NOT NULL,
	`cgst_paise` integer DEFAULT 0 NOT NULL,
	`sgst_paise` integer DEFAULT 0 NOT NULL,
	`line_total_paise` integer NOT NULL,
	`hsn_code` text,
	`created_item_id` text,
	`booking_id` text,
	`to_fine_stock` integer DEFAULT 0 NOT NULL,
	`fine_stock_movement_id` text,
	FOREIGN KEY (`invoice_id`) REFERENCES `purchase_invoices`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`booking_id`) REFERENCES `metal_bookings`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fine_stock_movement_id`) REFERENCES `fine_stock_movements`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_pii_invoice` ON `purchase_invoice_items` (`invoice_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `bank_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`bank_name` text NOT NULL,
	`account_holder` text NOT NULL,
	`account_number` text NOT NULL,
	`ifsc` text NOT NULL,
	`branch` text,
	`upi_ids` text,
	`is_default` integer DEFAULT 0 NOT NULL,
	`is_archived` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_bank_accounts_firm` ON `bank_accounts` (`firm_id`, `is_archived`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `migration_log` (
	`id` text PRIMARY KEY NOT NULL,
	`step_key` text NOT NULL UNIQUE,
	`description` text,
	`applied_at` text NOT NULL
);
--> statement-breakpoint
UPDATE `schema_version` SET `current_version` = 10 WHERE `id` = 1 AND `current_version` < 10;
