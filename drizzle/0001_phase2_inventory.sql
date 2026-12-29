-- =============================================================================
-- PHASE 2 — INVENTORY TRUTH LAYER MIGRATION (v2.66 ALIGNED)
-- PRAGMA foreign_keys = ON safe: zero forward FKs to Phase 3, lot/URD cycle cut.
-- All CREATE TABLE statements execute before CREATE INDEX statements.
-- Includes fine_stock_movements (v2.60 FIX-P2-FINESTOCK-1, v2.61 FIX-P2-PURCHFINE-1,
-- v2.63 FIX-P2-KPAY-1, v2.64 FIX-P2-KPAYREV-1).
-- Does NOT modify schema_version (owned by Phase 3 STEP 21, FIX-SCHEMAVER-OWNER-2).
-- =============================================================================

-- =============================================================================
-- MASTER & LOOKUP TABLES
-- =============================================================================

CREATE TABLE IF NOT EXISTS `categories` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`name` text NOT NULL,
	`is_active` integer DEFAULT 1 NOT NULL,
	`code` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_category_firm_name` ON `categories` (`firm_id`, lower(`name`));
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `stones` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`firm_id` text NOT NULL,
	`is_active` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `hsn_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`description` text NOT NULL,
	`chapter` text DEFAULT '71' NOT NULL,
	`is_active` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `hsn_codes_code_unique` ON `hsn_codes` (`code`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `designs` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`code` text NOT NULL,
	`metal` text NOT NULL,
	`default_hsn` text,
	`firm_id` text NOT NULL,
	`stock_type` text DEFAULT 'SERIALIZED' NOT NULL,
	`is_active` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_design_firm_name` ON `designs` (`firm_id`, lower(`name`), `metal`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `design_category_map` (
	`id` text PRIMARY KEY NOT NULL,
	`design_id` text NOT NULL,
	`category_id` text NOT NULL,
	`firm_id` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`design_id`) REFERENCES `designs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `design_category_map_design_id_category_id_firm_id_unique` ON `design_category_map` (`design_id`, `category_id`, `firm_id`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `design_purity_thresholds` (
	`design_id` text NOT NULL,
	`purity_percent` real NOT NULL,
	`low_stock_threshold` integer NOT NULL,
	PRIMARY KEY (`design_id`, `purity_percent`),
	FOREIGN KEY (`design_id`) REFERENCES `designs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `sequence_counters` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`month` text NOT NULL,
	`year` text NOT NULL,
	`current_seq` integer DEFAULT 0 NOT NULL,
	`last_used_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint

-- =============================================================================
-- INVENTORY & LOT TABLES
-- =============================================================================

CREATE TABLE IF NOT EXISTS `gemstone_lots` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`stone_id` text NOT NULL,
	`name` text NOT NULL,
	`weight_carat_x100` integer NOT NULL,
	`quantity` integer DEFAULT 1 NOT NULL,
	`purchase_rate_paise_per_carat` integer,
	`total_purchase_amount_paise` integer,
	`supplier_name` text,
	`certification_ref` text,
	`status` text DEFAULT 'AVAILABLE' NOT NULL,
	`notes` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`stone_id`) REFERENCES `stones`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `old_metal_lots` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`received_from` text NOT NULL,
	`received_date` text NOT NULL,
	`gross_weight_mg` integer NOT NULL,
	`metal` text DEFAULT 'GOLD' NOT NULL,
	`purity_percent` real NOT NULL,
	`metal_source` text DEFAULT 'CUSTOMER' NOT NULL,
	`notes` text,
	`status` text DEFAULT 'RECEIVED' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`customer_id` text,
	`sale_invoice_id` text,
	`urd_purchase_id` text,
	`fine_weight_mg` integer DEFAULT 0 NOT NULL,
	`purity_rounding_delta_mg` integer DEFAULT 0 NOT NULL,
	`purchase_rate_paise` integer,
	`total_amount_paise` integer,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint

-- Backward-compatibility read view for any legacy queries referencing old_gold_lots
CREATE VIEW IF NOT EXISTS `old_gold_lots` AS SELECT * FROM `old_metal_lots`;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `urd_purchases` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`fy_id` text NOT NULL,
	`urd_number` text,
	`purchase_date` text NOT NULL,
	`customer_id` text,
	`customer_name` text NOT NULL,
	`customer_address` text,
	`customer_mobile` text,
	`customer_aadhaar` text,
	`customer_pan` text,
	`metal_type` text NOT NULL,
	`gross_weight_mg` integer NOT NULL,
	`purity_percent` real NOT NULL,
	`fine_weight_mg` integer NOT NULL,
	`purity_rounding_delta_mg` integer DEFAULT 0 NOT NULL,
	`rate_per_gram_paise` integer NOT NULL,
	`total_value_paise` integer NOT NULL,
	`payment_mode` text NOT NULL,
	`bank_account_id` text,
	`old_metal_lot_id` text NOT NULL,
	`status` text DEFAULT 'DRAFT' NOT NULL,
	`cancelled_at` text,
	`cancel_reason` text,
	`notes` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fy_id`) REFERENCES `financial_years`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`old_metal_lot_id`) REFERENCES `old_metal_lots`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `items` (
	`id` text PRIMARY KEY NOT NULL,
	`sku` text NOT NULL,
	`barcode` text NOT NULL,
	`barcode_reprint_required` integer DEFAULT 0 NOT NULL,
	`huid` text,
	`design_id` text NOT NULL,
	`category_id` text NOT NULL,
	`firm_id` text NOT NULL,
	`primary_stone_id` text,
	`metal` text DEFAULT 'GOLD' NOT NULL CHECK (`metal` IN ('GOLD', 'SILVER')),
	`purity_percent` real NOT NULL,
	`purity_karat` real NOT NULL,
	`gross_weight_mg` integer NOT NULL,
	`stone_weight_mg` integer DEFAULT 0 NOT NULL,
	`beads_weight_mg` integer DEFAULT 0 NOT NULL,
	`net_weight_mg` integer NOT NULL,
	`fine_weight_mg` integer NOT NULL,
	`purity_rounding_delta_mg` integer DEFAULT 0 NOT NULL,
	`wastage_percent` real DEFAULT 0 NOT NULL,
	`fine_gold_charged_mg` integer,
	`purchase_rate_paise` integer,
	`making_charge_paise` integer,
	`stone_cost_paise` integer,
	`location` text,
	`sale_invoice_id` text,
	`purchase_invoice_id` text,
	`phantom_stock_id` text,
	`hsn_code` text NOT NULL,
	`size_value` real,
	`size_unit` text,
	`metal_source` text DEFAULT 'SUPPLIER_PURCHASE' NOT NULL,
	`status` text DEFAULT 'DRAFT' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CHECK ((`size_value` IS NULL AND `size_unit` IS NULL) OR (`size_value` IS NOT NULL AND `size_unit` IS NOT NULL)),
	FOREIGN KEY (`design_id`) REFERENCES `designs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`primary_stone_id`) REFERENCES `stones`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_items_firm_sku` ON `items` (`firm_id`, `sku`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_items_firm_barcode` ON `items` (`firm_id`, `barcode`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `items_huid_unique` ON `items` (`huid`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `item_events` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`firm_id` text NOT NULL,
	`karigar_id` text DEFAULT NULL,
	`event_type` text NOT NULL,
	`severity` text NOT NULL,
	`performed_by` text NOT NULL,
	`reason` text,
	`old_value` text,
	`new_value` text,
	`timestamp` text NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `loose_stock_lots` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`design_id` text NOT NULL,
	`category_id` text,
	`purity_percent` real NOT NULL,
	`purity_karat` real NOT NULL,
	`metal` text NOT NULL,
	`piece_count` integer NOT NULL,
	`total_weight_mg` integer NOT NULL,
	`hsn_code` text NOT NULL,
	`status` text DEFAULT 'ACTIVE' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`design_id`) REFERENCES `designs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `loose_stock_lots_design_id_purity_percent_firm_id_unique` ON `loose_stock_lots` (`design_id`, `purity_percent`, `firm_id`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `loose_stock_events` (
	`id` text PRIMARY KEY NOT NULL,
	`lot_id` text NOT NULL,
	`firm_id` text NOT NULL,
	`event_type` text NOT NULL,
	`piece_count_delta` integer NOT NULL,
	`weight_mg_delta` integer NOT NULL,
	`purchase_rate_paise` integer,
	`wastage_percent` real,
	`sale_invoice_id` text,
	`credit_note_id` text,
	`performed_by` text NOT NULL,
	`timestamp` text NOT NULL,
	FOREIGN KEY (`lot_id`) REFERENCES `loose_stock_lots`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint

-- STEP 12.16 (v2.60 FIX-P2-FINESTOCK-1 + v2.61 FIX-P2-PURCHFINE-1 + v2.63 FIX-P2-KPAY-1 + v2.64 FIX-P2-KPAYREV-1): Append-only fine metal stock
CREATE TABLE IF NOT EXISTS `fine_stock_movements` (
	`id` text PRIMARY KEY NOT NULL,
	`firm_id` text NOT NULL,
	`metal` text NOT NULL CHECK (`metal` IN ('GOLD', 'SILVER')),
	`direction` text NOT NULL CHECK (`direction` IN ('IN', 'OUT')),
	`fine_weight_mg` integer NOT NULL CHECK (`fine_weight_mg` > 0),
	`movement_type` text NOT NULL CHECK (`movement_type` IN ('REFINERY_RECEIPT', 'SUPPLIER_PAYMENT_REVERSAL', 'KARIGAR_RETURN', 'KARIGAR_ISSUE_REVERSAL', 'OPENING', 'PURCHASE_RECEIPT', 'KARIGAR_PAYMENT_REVERSAL', 'ISSUED_TO_KARIGAR', 'GIVEN_TO_SUPPLIER', 'OPENING_REVERSAL', 'PAID_TO_KARIGAR')),
	`movement_date` text NOT NULL,
	`ref_type` text,
	`ref_id` text,
	`notes` text,
	`created_at` text NOT NULL,
	CHECK (
		(`direction` = 'IN' AND `movement_type` IN ('REFINERY_RECEIPT', 'SUPPLIER_PAYMENT_REVERSAL', 'KARIGAR_RETURN', 'KARIGAR_ISSUE_REVERSAL', 'OPENING', 'PURCHASE_RECEIPT', 'KARIGAR_PAYMENT_REVERSAL'))
		OR
		(`direction` = 'OUT' AND `movement_type` IN ('ISSUED_TO_KARIGAR', 'GIVEN_TO_SUPPLIER', 'OPENING_REVERSAL', 'PAID_TO_KARIGAR'))
	),
	FOREIGN KEY (`firm_id`) REFERENCES `firms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint

-- =============================================================================
-- CONSTITUTIONAL TRIGGERS & INDEXES (PHASE 2 v2.66 ALIGNED)
-- =============================================================================

CREATE TRIGGER IF NOT EXISTS prevent_phantom_stock_id_update BEFORE UPDATE OF phantom_stock_id ON items
WHEN OLD.phantom_stock_id IS NOT NULL AND NEW.phantom_stock_id IS NOT NULL AND NEW.phantom_stock_id != OLD.phantom_stock_id
BEGIN
  SELECT RAISE(ABORT, 'PHANTOM_STOCK_ID_IMMUTABLE: cannot change once set');
END;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_items_firm_status ON items(firm_id, status);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_items_design_id ON items(design_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_designs_firm_id ON designs(firm_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_old_metal_lots_firm ON old_metal_lots(firm_id, status, metal_source);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_old_metal_lots_customer ON old_metal_lots(firm_id, customer_id) WHERE customer_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_old_metal_lots_sale_invoice ON old_metal_lots(firm_id, sale_invoice_id) WHERE sale_invoice_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_gemstone_lots_firm_status ON gemstone_lots(firm_id, status);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_gemstone_lots_name ON gemstone_lots(name);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_items_design_status ON items(design_id, status);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_items_sku ON items(sku, firm_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_items_huid ON items(huid) WHERE huid IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_items_category ON items(category_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_items_category_status ON items(firm_id, category_id, status);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_items_sale_invoice ON items(sale_invoice_id) WHERE sale_invoice_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_items_purchase_invoice ON items(purchase_invoice_id) WHERE purchase_invoice_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_items_phantom_available ON items(firm_id, phantom_stock_id) WHERE status = 'PHANTOM_AVAILABLE';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_items_phantom_sold ON items(firm_id, phantom_stock_id) WHERE status = 'PHANTOM_SOLD';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_item_events_item ON item_events(item_id, firm_id, timestamp DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_item_events_firm_type ON item_events(firm_id, event_type);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_item_events_karigar ON item_events(firm_id, karigar_id) WHERE karigar_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_loose_stock_lots_firm_status ON loose_stock_lots(firm_id, status);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_loose_stock_lots_design ON loose_stock_lots(design_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_loose_stock_lots_category ON loose_stock_lots(firm_id, category_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_loose_stock_events_lot ON loose_stock_events(lot_id, timestamp DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_loose_stock_events_firm ON loose_stock_events(firm_id, event_type);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_fine_stock_firm_metal_date ON fine_stock_movements(firm_id, metal, movement_date);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_fine_stock_ref ON fine_stock_movements(movement_type, ref_id) WHERE ref_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_designs_firm_active ON designs(firm_id, is_active);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_designs_firm_metal ON designs(firm_id, metal);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_categories_firm_active ON categories(firm_id, is_active);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_sequence_counters_firm_month ON sequence_counters(firm_id, month);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_urd_purchases_firm ON urd_purchases(firm_id, status, purchase_date);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_urd_purchases_customer ON urd_purchases(firm_id, customer_id) WHERE customer_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_urd_purchases_fy ON urd_purchases(firm_id, fy_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_dcm_design ON design_category_map(design_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_dcm_category ON design_category_map(category_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_hsn_code ON hsn_codes(code);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_hsn_chapter ON hsn_codes(chapter);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_items_size ON items(firm_id, size_unit, size_value) WHERE size_value IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity_event ON audit_logs(entity_id, event_type, firm_id, created_at DESC);
