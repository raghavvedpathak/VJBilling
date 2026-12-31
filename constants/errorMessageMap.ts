// constants/errorMessageMap.ts — Phase 1–4 Canonical UI Error Message Registry
// Strictly implements Phase 2 v2.66 STEP EC & Phase 3 v5.80 STEP E UI Obligation:
// "The raw error code string must never be displayed to the shop owner."

import { ERR } from './errorCodes';

export const ERROR_MESSAGES: Record<string, string> = {
  // --- Phase 1 Core Guards ---
  [ERR.LEASE_HELD]: 'Another write operation is currently in progress. Please wait a moment and try again.',
  [ERR.SAFE_MODE_ACTIVE]: 'The app is in Safe Mode to protect your data. Resolve integrity issues in Verify Data before making changes.',
  [ERR.FIRM_NOT_FOUND]: 'Firm not found. Please restart the app and try again.',
  [ERR.ENTRY_DATE_IN_CLOSED_FY]: 'This date belongs to a closed financial year. You cannot add entries to a closed FY. Use a reversal entry to correct prior-period transactions.',
  [ERR.INVALID_TEXT_CONTENT]: 'Text contains invalid characters or unsafe content. Please check and try again.',
  [ERR.PIN_DATA_CORRUPTED]: 'Security PIN data is corrupted. Please reset your PIN in Settings.',

  // --- Phase 2 v2.66 Inventory Truth Layer ---
  [ERR.FIRM_ID_REQUIRED]: 'Active firm is required to complete this action.',
  [ERR.FIRM_ID_AND_CATEGORY_ID_REQUIRED]: 'Both firm and category must be specified.',
  [ERR.FIRM_ID_AND_DESIGN_ID_REQUIRED]: 'Both firm and design must be specified.',
  [ERR.FIRM_ID_AND_ITEM_ID_REQUIRED]: 'Both firm and stock item must be specified.',

  // Category
  [ERR.CATEGORY_NOT_FOUND_OR_WRONG_FIRM]: 'Category not found for the active firm.',
  [ERR.CATEGORY_HAS_ACTIVE_ITEMS]: 'Cannot delete this category while active stock items are linked to it.',
  [ERR.CATEGORY_NAME_DUPLICATE]: 'A category with this name already exists for your firm.',
  [ERR.CATEGORY_CODE_GENERATION_FAILED]: 'Unable to generate a unique category code. Please try again.',

  // Design
  [ERR.DESIGN_NOT_FOUND_OR_WRONG_FIRM]: 'Design not found for the active firm.',
  [ERR.DESIGN_HAS_ACTIVE_ITEMS]: 'Cannot delete this design while active stock items or loose lots exist.',
  [ERR.DESIGN_NAME_INVALID]: 'Design name must be 1 or 2 words containing letters only.',
  [ERR.DESIGN_NAME_TAKEN]: 'A design with this name and metal already exists for your firm.',
  [ERR.DESIGN_CODE_GENERATION_FAILED]: 'Unable to generate a unique design code. Please try again.',
  [ERR.DESIGN_PURITY_LOW_STOCK_THRESHOLD_INVALID]: 'Low stock threshold must be a whole number (0 or greater).',

  // Stone / Gemstone
  [ERR.STONE_NOT_FOUND_OR_WRONG_FIRM]: 'Stone master not found for the active firm.',
  [ERR.GEMSTONE_WEIGHT_INVALID]: 'Gemstone carat weight must be greater than zero.',
  [ERR.GEMSTONE_QUANTITY_INVALID]: 'Gemstone quantity must be greater than zero.',
  [ERR.GEMSTONE_LOT_NOT_FOUND_OR_WRONG_FIRM]: 'Gemstone lot not found for the active firm.',
  [ERR.INVALID_GEMSTONE_TRANSITION]: 'This gemstone lot status change is not permitted.',

  // HSN / SKU
  [ERR.ITEM_HSN_MISSING]: 'A valid Chapter 71 HSN code is required.',
  [ERR.SKU_GENERATION_FAILED]: 'Unable to generate a unique SKU. Please check sequence counters and try again.',

  // Item core
  [ERR.ITEM_NOT_FOUND_OR_WRONG_FIRM]: 'Stock item not found for the active firm.',
  [ERR.ITEM_GROSS_WEIGHT_INVALID]: 'Gross weight must be greater than zero.',
  [ERR.ITEM_PURITY_PERCENT_INVALID]: 'Purity percentage must be greater than 0 and at most 100.',
  [ERR.ITEM_NET_WEIGHT_INVALID]: 'Net weight must be greater than zero (stone + beads weight cannot exceed gross weight).',
  [ERR.ITEM_NOT_AVAILABLE]: 'This stock item is not available in stock.',
  [ERR.ITEM_ALREADY_SOLD]: 'This stock item has already been sold in another bill.',
  [ERR.ITEM_NOT_DRAFT]: 'This action is allowed only while the item is in DRAFT status.',
  [ERR.ITEM_DELETE_LOCKED_TERMINAL_STATUS]: 'Sold, melted, or returned items cannot be deleted.',
  [ERR.ITEM_ACTION_REASON_REQUIRED]: 'Please enter a reason to record this action in the audit log.',
  [ERR.INVALID_TRANSITION]: 'This stock status change is not permitted.',
  [ERR.INVALID_KARAT]: 'Invalid gold karat value specified.',
  [ERR.WEIGHT_EDIT_AFTER_DRAFT_FORBIDDEN]: 'Item cannot be edited once sold, melted, or returned.',
  [ERR.ITEM_EDIT_LOCKED_TERMINAL_STATUS]: 'Item cannot be edited once sold, melted, or returned.',
  [ERR.ITEM_SIZE_PAIRING_INVALID]: 'Size value and size unit must both be entered or both left blank.',
  [ERR.BULK_ITEM_MAX_EXCEEDED]: 'You can add at most 50 items in a single bulk batch.',
  [ERR.ITEM_DESIGN_IS_LOOSE_STOCK]: 'This design is sold by weight (loose stock). Remove the stock fields from this line and add the stock with Add Loose Stock.',
  [ERR.KARIGAR_LOOP_LIMIT_EXCEEDED]: 'Maximum issue-return cycle count reached (3 times).',

  // HUID
  [ERR.HUID_INVALID]: 'HUID must be exactly 6 uppercase alphanumeric characters (BIS format).',
  [ERR.HUID_ALREADY_EXISTS]: 'This HUID already exists — check and re-enter.',
  [ERR.HUID_ALREADY_SET]: 'HUID is already assigned to this item. Use Correct HUID to update it.',
  [ERR.HUID_NOT_SET]: 'No HUID is set on this item yet. Use Add HUID first.',

  // Phantom inventory
  [ERR.PHANTOM_ITEM_NOT_FOUND]: 'Phantom item not found. Please check the entry and try again.',
  [ERR.PHANTOM_NOT_YET_SOLD]: 'This phantom item has not been billed yet. Bill it first, then reconcile.',
  [ERR.PHANTOM_ALREADY_RECONCILED]: 'This phantom item has already been reconciled with a real stock entry.',
  [ERR.REAL_ITEM_NOT_FOUND]: 'Stock item not found. Please check the entry and try again.',
  [ERR.REAL_ITEM_NOT_AVAILABLE_FOR_RECONCILE]: 'The selected stock item is not available for reconciliation. It may have already been sold.',
  [ERR.REAL_ITEM_ALREADY_USED_FOR_RECONCILE]: 'This stock item is already linked to another phantom entry. Choose a different item.',
  [ERR.RECONCILE_DESIGN_MISMATCH]: 'The selected item has a different design than the phantom entry. Please select a matching item.',
  [ERR.RECONCILE_WEIGHT_MISMATCH]: "The selected item's weight does not match the phantom entry. Please select a matching item.",
  [ERR.RECONCILE_PURITY_MISMATCH]: "The selected item's purity does not match the phantom entry. Please select a matching item.",

  // Phase 2 Verify issue codes (plain strings — not ERR entries)
  FY_CLOSE_BLOCKED_PHANTOM_ITEMS: 'You have unreconciled phantom items. Please reconcile all phantom inventory before closing the financial year.',
  STALE_PHANTOM_ITEMS: 'You have phantom items that have not been reconciled for over 30 days. Please review and reconcile them promptly.',
  SEQUENCE_COUNTER_BEHIND: 'One or more sequence counters are behind the highest issued number. Run counter repair before issuing new numbers.',

  // FY Close & Sequence Admin
  [ERR.FY_OWNERSHIP_MISMATCH]: "This entry's financial year could not be verified, so nothing was saved. Please check the financial year settings.",
  [ERR.FY_NOT_ACTIVE]: 'This financial year is already closed and cannot be modified.',
  [ERR.FY_CLOSE_BLOCKED_DRAFT_ITEMS]: 'Draft stock items still exist. Publish or delete them before closing the financial year.',
  [ERR.FY_CLOSE_BLOCKED_DRAFT_URDS]: 'This year still has URD purchases that are not confirmed. Confirm or cancel them before closing the financial year.',
  [ERR.FY_CLOSE_BLOCKED_CRITICAL_VERIFY]: 'Critical data verification issues must be resolved before closing the financial year.',
  [ERR.ENTRY_DATE_IN_FUTURE]: 'Entry date cannot be in the future.',
  [ERR.SEQUENCE_COUNTER_NOT_FOUND_OR_WRONG_FIRM]: 'Sequence counter not found for the active firm.',
  [ERR.SEQUENCE_COUNTER_NO_REPAIR_NEEDED]: 'This sequence counter is already up to date and needs no repair.',

  // Old Metal / URD
  [ERR.OLD_METAL_PURITY_PERCENT_INVALID]: 'Old metal purity percentage must be greater than 0 and at most 100.',
  [ERR.OLD_METAL_GROSS_WEIGHT_INVALID]: 'Old metal gross weight must be greater than zero.',
  [ERR.OLD_METAL_TYPE_INVALID]: 'Old metal type must be GOLD or SILVER.',
  [ERR.OLD_METAL_LOT_NOT_FOUND_OR_WRONG_FIRM]: 'Old metal lot not found for the active firm.',
  [ERR.OLD_METAL_LINK_CONFLICT]: 'An old metal lot cannot link to both a sale invoice and a URD purchase.',
  [ERR.OLD_METAL_COST_CONFLICT]: 'Specify either a purchase rate per gram or a total cost amount, not both.',
  [ERR.OLD_METAL_TOTAL_AMOUNT_INVALID]: 'Total cost amount must be a whole number of paise (zero or greater).',
  [ERR.INVALID_LOT_TRANSITION]: 'This old metal lot status change is not permitted.',
  [ERR.ISSUED_TO_KARIGAR_REQUIRES_MELT_OUTPUT]: 'Only melted or refined fine-stage lots can be issued to a karigar.',
  [ERR.URD_NOT_FOUND_OR_WRONG_FIRM]: 'URD purchase not found for the active firm.',
  [ERR.URD_ALREADY_CONFIRMED]: 'This URD purchase is already confirmed.',
  [ERR.URD_NOT_CONFIRMED]: 'Only confirmed URD purchases can be printed.',
  [ERR.URD_CUSTOMER_NAME_REQUIRED]: 'Customer name is required for a URD purchase.',
  [ERR.URD_GROSS_WEIGHT_INVALID]: 'URD net weight must be greater than zero.',
  [ERR.URD_PURITY_PERCENT_INVALID]: 'URD purity percentage must be greater than 0 and at most 100.',
  [ERR.URD_RATE_INVALID]: 'URD rate per gram must be greater than zero.',
  [ERR.URD_BANK_ACCOUNT_REQUIRED]: 'Please select a bank account for Bank/UPI payment mode.',
  [ERR.URD_BANK_ACCOUNT_MUST_BE_NULL_FOR_CASH]: 'Bank account must not be selected for Cash payments.',
  [ERR.URD_AMOUNT_EXCEEDS_MAX]: 'URD total amount exceeds the maximum printable limit.',
  [ERR.URD_ALREADY_CANCELLED]: 'This URD purchase has already been cancelled.',
  [ERR.URD_NOT_CANCELLABLE]: 'This URD purchase cannot be cancelled because its metal lot has already been sent to melt, refinery, or settled.',
  [ERR.URD_CANCEL_VIA_PHASE3]: 'Confirmed URD purchases must be reversed from Billing so the payment is reversed together.',
  [ERR.URD_CANCEL_REASON_REQUIRED]: 'Please enter a cancellation reason (1 to 200 characters).',

  // Loose Stock
  [ERR.LOOSE_STOCK_DESIGN_TYPE_MISMATCH]: 'Design must have stock type LOOSE to be entered as loose stock.',
  [ERR.LOOSE_STOCK_QUANTITY_INVALID]: 'Piece count must be greater than zero.',
  [ERR.LOOSE_STOCK_WEIGHT_INVALID]: 'Weight is invalid — weight must be positive, and selling the final piece must sell the entire remaining weight.',
  [ERR.LOOSE_LOT_NOT_FOUND_OR_WRONG_FIRM]: 'Loose stock lot not found or is depleted.',
  [ERR.LOOSE_LOT_INSUFFICIENT_QUANTITY]: 'Quantity sold exceeds available pieces in this loose stock lot.',
  [ERR.LOOSE_LOT_INSUFFICIENT_WEIGHT]: 'Weight sold exceeds available weight in this loose stock lot.',

  // Fine Stock
  [ERR.FINE_STOCK_INSUFFICIENT]: 'Not enough fine metal in stock for this amount. Record the fine metal receipt first.',
  [ERR.FINE_STOCK_WEIGHT_INVALID]: 'Fine stock weight must be a whole number of milligrams greater than zero.',
  [ERR.FINE_STOCK_MOVEMENT_INVALID]: 'This fine stock movement or opening reversal is not valid.',

  // --- Phase 3 v5.80 Step E Canonical User-Facing Error Messages (All 79 Keys) ---
  // Rate Engine
  [ERR.RATE_NOT_CONFIGURED]: "Today's gold/silver rates have not been entered. Please configure rates before billing.",
  [ERR.RATE_ENGINE_INVALID_INPUT]: 'All rate inputs must be positive whole rupees (and silver rate per kg must be a multiple of ₹10).',

  // Tax Master
  [ERR.TAX_GROUP_INVALID_COMPONENTS]: 'Tax Group must contain exactly one CGST and one SGST component.',
  [ERR.TAX_GROUP_ASYMMETRIC_RATES]: 'CGST rate must equal SGST rate for intra-state GST.',
  [ERR.TAX_RATE_IN_USE]: 'Cannot deactivate a tax rate that is currently in use by a Tax Group.',
  [ERR.TAX_GROUP_IN_USE]: 'Cannot deactivate a tax group that is referenced by posted invoices.',
  [ERR.DUPLICATE_TAX_RATE_NAME]: 'A tax rate with this name already exists for your firm.',
  [ERR.RATE_BPS_IMMUTABLE]: 'Cannot change rate once an invoice references it. Create a new rate instead.',

  // Party Masters (Customer / Supplier / Karigar)
  [ERR.CUSTOMER_NOT_FOUND]: 'Customer not found. Please check the customer details and try again.',
  [ERR.CUSTOMER_REQUIRED]: 'Please select or add a customer before proceeding.',
  [ERR.CUSTOMER_HAS_TRANSACTIONS]: 'This customer has transaction history and cannot be permanently deleted. Deactivate instead.',
  [ERR.CUSTOMER_SEARCH_QUERY_TOO_SHORT]: 'Please enter at least 2 characters to search customers.',
  [ERR.SUPPLIER_NOT_FOUND]: 'Supplier not found. Please check the supplier details and try again.',
  [ERR.SUPPLIER_TYPE_INVALID]: 'Supplier type must be SUPPLIER, REFINERY, or VENDOR. Karigars are managed separately.',
  [ERR.SUPPLIER_HAS_TRANSACTIONS]: 'This supplier has transaction history and cannot be permanently deleted. Deactivate instead.',
  [ERR.SUPPLIER_SEARCH_QUERY_TOO_SHORT]: 'Please enter at least 2 characters to search suppliers.',
  [ERR.KARIGAR_NOT_FOUND]: 'Karigar not found. Please check the karigar details and try again.',
  [ERR.KARIGAR_HAS_TRANSACTIONS]: 'This karigar has transaction history and cannot be permanently deleted. Deactivate instead.',

  // Karigar Settlement & Metal Credit
  [ERR.SETTLEMENT_WEIGHT_INVALID]: 'Settlement fine weight must be greater than zero.',
  [ERR.SETTLEMENT_RATE_INVALID]: 'Settlement rate must be greater than zero.',
  [ERR.LINKED_METAL_ENTRY_INVALID]: 'Linked metal entry is invalid or does not belong to this karigar.',
  [ERR.SETTLEMENT_EXCEEDS_METAL_BALANCE]: 'Cannot settle more metal than is outstanding for this karigar.',
  [ERR.KARIGAR_PAYMENT_NOTHING_TO_PAY]: 'Please enter a metal amount, a cash amount, or both to record a karigar payment.',
  [ERR.KARIGAR_CREDIT_EXCEEDED]: 'Payment exceeds the fine metal credit owed to this karigar.',
  [ERR.KARIGAR_PAYMENT_NOT_FOUND]: 'Karigar metal payment not found for this firm.',
  [ERR.KARIGAR_PAYMENT_ALREADY_REVERSED]: 'This karigar metal payment has already been reversed.',
  [ERR.KARIGAR_PAYMENT_REVERSAL_REASON_REQUIRED]: 'Please enter a reason to reverse this karigar metal payment.',

  // Numbering & Prefixes
  [ERR.DUPLICATE_INVOICE_NUMBER]: 'This invoice number already exists. Please choose a different number or let the system generate one.',
  [ERR.INVOICE_PREFIX_INVALID]: 'Document prefix must be 1 to 4 uppercase letters or digits, and total number length cannot exceed 16 characters.',
  [ERR.INVOICE_PREFIX_LOCKED]: 'This document prefix cannot be changed because documents of this type already exist.',

  // Drafts, Calculation & Posting
  [ERR.INVOICE_NOT_FOUND]: 'Invoice not found. The original invoice may have been deleted or does not belong to this firm.',
  [ERR.INVOICE_NOT_DRAFT]: 'Only draft invoices can be modified or discarded.',
  [ERR.INVOICE_NOT_POSTED]: 'This action is only allowed on posted invoices.',
  [ERR.FIRM_INVOICE_MISMATCH]: 'This invoice does not belong to your account.',
  [ERR.DRAFT_CHANGED_DURING_POST]: 'This invoice was changed while posting. Please review and post again.',
  [ERR.ITEM_ALREADY_ON_DRAFT]: 'This item is already added to the current draft invoice.',
  [ERR.DRAFT_LINE_NOT_FOUND]: 'The selected line item was not found on this draft invoice.',
  [ERR.OLD_METAL_LINE_INVALID]: 'Old metal line requires whole-milligram gross weight > 0, purity between 0 and 100, and rate > 0.',
  [ERR.DISCOUNT_EXCEEDS_VALUE]: 'Discount cannot be negative or greater than the gross invoice value.',
  [ERR.EXCESS_SETTLEMENT_REQUIRED]: 'Old metal trade-in value exceeds the invoice total. Choose Pay Now or Pay Later before posting.',
  [ERR.PHANTOM_ITEM_ALREADY_SOLD]: 'This item was already billed in another session. Please refresh and try again.',

  // Estimates
  [ERR.ESTIMATE_NOT_FOUND]: 'Estimate not found. It may have been deleted or does not belong to this account.',
  [ERR.ESTIMATE_NOT_DRAFT]: 'Only draft estimates can be edited or saved.',
  [ERR.ESTIMATE_NOT_SAVED]: 'Only saved estimates can be converted to an invoice. Please save the estimate first.',
  [ERR.ESTIMATE_EMPTY]: 'Add at least one item before saving the estimate.',
  [ERR.ESTIMATE_EXPIRED]: 'This estimate has expired. Please create a new estimate with current prices.',

  // Payments, Settlements, Reversals, Refinery & URD
  [ERR.BANK_ACCOUNT_REQUIRED]: 'Please select a bank account for Bank/UPI payment mode.',
  [ERR.PAYMENT_INVOICE_MISMATCH]: 'This payment cannot be linked to the selected bill. The bill does not belong to this party.',
  [ERR.MONEY_OUT_NOT_PENDING]: 'This payout is not an unsettled pending refund for this firm.',
  [ERR.MONEY_OUT_SETTLEMENT_INVALID]: 'Settlement amount must be greater than zero and cannot exceed the remaining unpaid balance.',
  [ERR.SUPPLIER_METAL_PAYMENT_INVALID]: 'Please enter valid metal details (purity, rate, lot/fine stock selection) to record a supplier metal payment.',
  [ERR.SUPPLIER_PAYMENT_NOTHING_TO_PAY]: 'Please enter a metal amount, a cash amount, or both to record a payment.',
  [ERR.PAYMENT_NOT_REVERSIBLE]: 'This payment cannot be reversed.',
  [ERR.PAYMENT_ALREADY_REVERSED]: 'This payment has already been reversed.',
  [ERR.REFINERY_SUPPLIER_REQUIRED]: 'Refinery cash settlement requires a supplier of type REFINERY.',
  [ERR.REFINERY_CASH_AMOUNT_INVALID]: 'Refinery cash receipt amount must be a whole number of paise greater than zero.',
  [ERR.URD_SELLER_REQUIRED]: 'Choose or add the seller before confirming this URD purchase.',

  // Metal Rate Bookings & Receipt Reversal (Step 11E)
  [ERR.BOOKING_NOT_FOUND]: 'Metal rate booking not found for this firm.',
  [ERR.BOOKING_WEIGHT_INVALID]: 'Booked fine weight must be a whole number of milligrams greater than zero.',
  [ERR.BOOKING_RATE_INVALID]: 'Booked rate or rate basis is invalid for this firm.',
  [ERR.BOOKING_PARTY_MISMATCH]: 'Selected party does not match the metal rate booking.',
  [ERR.BOOKING_METAL_MISMATCH]: 'Selected metal does not match the metal rate booking.',
  [ERR.BOOKING_QTY_EXCEEDED]: 'Fulfilment weight exceeds the open weight remaining on this booking.',
  [ERR.BOOKING_CANCEL_EXCEEDS_OPEN]: 'Cancellation weight exceeds the open weight remaining on this booking.',
  [ERR.BOOKING_CASH_LIMIT]: 'Cash receipts for this customer/booking would reach or exceed ₹2,00,000. Use Bank or UPI instead.',
  [ERR.BOOKING_REFUND_EXCEEDS_PAID]: 'Refund amount exceeds the refundable amount paid on this booking/receipt.',
  [ERR.BOOKING_FINE_PURITY_INVALID]: 'Fine-stock purchase lines must use fine GOLD/SILVER purity and cannot specify a design or category.',
  [ERR.RECEIPT_REVERSAL_NOT_ALLOWED]: 'This customer receipt cannot be reversed because it is already reversed, refunded, or invalid.',

  // Credit Notes & Returns
  [ERR.CREDIT_NOTE_NOT_VALID]: 'This credit note is invalid or does not link to the selected bill.',
  [ERR.CREDIT_NOTE_NO_ITEMS]: 'Select at least one item to issue a credit note.',
  [ERR.ITEM_NOT_ON_INVOICE]: 'One or more selected items do not belong to the original invoice.',
  [ERR.ITEM_ALREADY_RETURNED]: 'One or more selected items have already been returned on an earlier credit note.',
  [ERR.ITEM_NOT_SOLD]: 'This item cannot be returned because it has not been marked as sold.',
  [ERR.ITEM_NOT_RETURNED]: 'This item has not been marked as returned.',
  [ERR.ITEM_RETURNED_TO_SUPPLIER]: 'This item was returned to a supplier and cannot be approved back into saleable stock.',

  // Debit Notes, Purchase & PDF
  [ERR.DEBIT_NOTE_AMOUNT_ZERO]: 'Debit note amount must be greater than zero.',
  [ERR.DEBIT_NOTE_REASON_EMPTY]: 'Please enter a reason for the debit note.',
  [ERR.PURCHASE_STOCK_LINE_INCOMPLETE]: 'Stock line is incomplete. Both category and design must be selected together.',
  [ERR.AMOUNT_WORDS_EMPTY]: 'Invoice PDF cannot be generated. Internal error: amount-in-words is empty.',

  // --- Phase 3 Audit / Verify Finding Codes & UI Validation Helpers (plain string keys — NOT ERR entries) ---
  PHANTOM_RECONCILE_BROKEN: 'A reconciled phantom item was returned. Both inventory links have been reset. Please verify stock.',
  CHECK_1_INVOICE_NO_LEDGER: 'Posted invoice has no ledger entry. Customer receivable not recorded. System has entered Safe Mode.',
  CHECK_2_MONEY_OUT_STALE_30_DAYS: 'Pending customer refund has remained unpaid.',
  CHECK_3_PAYMENT_ORPHAN_PARTY: 'Payment record references an invalid or non-existent party.',
  CHECK_4_OLD_METAL_LOT_NO_RECORD: 'Old metal lot has no purchase record (missing saleInvoiceId and urdPurchaseId).',
  CHECK_5_INVOICE_TAMPER: 'Invoice net payable amount does not match recalculated value. Exact integer match required. System has entered Safe Mode.',
  CHECK_6_DEBIT_NOTE_BAD_REF: 'Debit note references an invalid or non-existent original invoice.',
  CHECK_7_PARTIAL_CN_LOTS: 'Partial Credit Note returned item was not reversed to inventory.',
  CHECK_8_NEGATIVE_PAYABLE_NO_MONEY_OUT: 'Data integrity violated: A posted invoice with negative net payable has no corresponding MONEY_OUT payment record. System has entered Safe Mode.',
  CHECK_9_OLD_METAL_CREDIT_MISSING: 'Old metal sale invoice is missing its matching customer CREDIT ledger entry. System has entered Safe Mode.',
  CHECK_10_KARIGAR_METAL_AGGREGATE: 'Karigar fine metal aggregate integrity violated: settled fine metal exceeds issued fine metal. System has entered Safe Mode.',
  CHECK_11_CN_EXCEEDS_INVOICE: 'Total credit notes for an invoice exceed the invoice ledger debit. System has entered Safe Mode.',
  BANK_ACCOUNT_MUST_BE_NULL_FOR_CASH: 'Bank account must not be provided for Cash payments.',
  INVALID_PAYMENT_AMOUNT: 'Payment amount must be greater than zero.',
  BANK_NAME_REQUIRED: 'Bank name is required.',
  ACCOUNT_HOLDER_REQUIRED: 'Account holder name is required.',
  ACCOUNT_NUMBER_REQUIRED: 'Account number is required.',
  IFSC_REQUIRED: 'IFSC code is required.',
  IFSC_INVALID: 'Invalid IFSC code. It must be an 11-character code (e.g., SBIN0001234).',
  BANK_ACCOUNT_NOT_FOUND: 'Bank account not found.',
  BANK_ACCOUNT_ALREADY_ARCHIVED: 'This bank account is already archived.',
  DEFAULT_BANK_ACCOUNT_CANNOT_BE_ARCHIVED: 'The default bank account cannot be archived while other active accounts exist. Please set another default bank account first.',
  INVALID_SHARE_METHOD: 'Invalid share method specified. Supported methods are WhatsApp, Email, or Print.',
  EMAIL_NOT_AVAILABLE: 'Email service is not available or configured on this device.',

  // --- Phase 4 v1.38 Step E Canonical User-Facing Error Messages ---
  [ERR.INVALID_LOT_SOURCE]: 'One or more selected lots are not eligible for this batch (check lot status, metal, and source).',
  [ERR.KARIGAR_ISSUE_WEIGHT_INVALID]: 'Fine metal weight issued to a karigar must be a whole number of milligrams greater than zero.',
  [ERR.KARIGAR_RETURN_WEIGHT_INVALID]: 'Loose fine metal return weight must be a whole number of milligrams greater than zero.',
  [ERR.KARIGAR_REVERSAL_HAS_RETURNS]: 'Cannot reverse this metal issue because return records already exist for it.',
  [ERR.KARIGAR_REVERSAL_HAS_SETTLEMENT]: 'Cannot reverse this metal issue because a money settlement is already linked to it.',
  [ERR.KARIGAR_WASTAGE_INVALID]: 'Wastage percentage must be between 0 and 100.',
  [ERR.KARIGAR_CHARGE_INVALID]: 'Making, casting, and stone charges must be whole paise amounts (0 or greater).',
  [ERR.BATCH_NOT_CANCELLABLE]: 'Only batches in CREATED status can be cancelled.',
  [ERR.KARIGAR_REVERSAL_NOT_ISSUED]: 'Only metal issues in ISSUED status can be reversed.',
  [ERR.REFINERY_OUTPUT_WEIGHT_INVALID]: 'Refinery output net weight must be a whole number of milligrams greater than zero.',
  [ERR.REFINERY_OUTPUT_PURITY_INVALID]: 'Refinery tested purity percentage must be greater than 0 and at most 100.',
  [ERR.REFINERY_BATCH_NOT_SENT]: 'Output can only be received for a refinery batch in SENT status.',
  [ERR.REFINERY_BATCH_NOT_RECEIVED]: 'Lots can only be settled for a refinery batch in RECEIVED status.',
  [ERR.REFINERY_BATCH_NO_LOTS]: 'Cannot send an empty refinery batch. Add at least one lot first.',
  [ERR.REFINERY_BATCH_NOT_ALL_SETTLED]: 'All lots in the batch must be settled before closing the refinery batch.',
  [ERR.REFINERY_LOT_ALREADY_SETTLED]: 'This refinery lot has already been settled.',
  [ERR.MELT_BATCH_NOT_CREATED]: 'Only melt batches in CREATED status can be closed.',
  [ERR.MELT_OUTPUT_WEIGHT_INVALID]: 'Melt output net weight must be a whole number of milligrams greater than zero.',
  [ERR.REFINERY_MIXED_METAL]: 'All lots in a refinery batch must be of the same metal (GOLD or SILVER).',
  [ERR.MELT_MIXED_METAL]: 'All lots in a melt batch must be of the same metal (GOLD or SILVER).',
  [ERR.KARIGAR_LABOUR_AMOUNT_INVALID]: 'Karigar labour payable amount must be a whole number of paise greater than zero.',
  [ERR.REFINERY_RECEIVE_INPUT_INVALID]: 'Refinery output details are incomplete or inconsistent for the selected settlement mode.',
  [ERR.REFINERY_RATE_REQUIRED]: 'A rate per gram is required whenever cash settlement is included.',
  [ERR.REFINERY_METAL_EXCEEDS_TESTED_FINE]: 'Metal weight taken exceeds the tested fine weight of the refinery batch.',
  [ERR.REFINERY_SETTLEMENT_SUM_MISMATCH]: 'Settled lot fine weights must add up exactly to the batch total output fine weight.',
  [ERR.KARIGAR_RETURN_EMPTY]: 'Select or add at least one returned item, or enter a loose fine metal weight.',
  [ERR.KARIGAR_RETURN_ITEM_INVALID]: 'Returned item must be available, belong to this firm and metal, have JOB_WORK_RETURN source, and not already be booked as a return.',
  [ERR.REFINERY_SETTLEMENT_VARIANCE]: 'Refinery settlement fine weight deviates by more than 20% from its proportional share.',

  // --- Phase 4 Operational Supporting Codes ---
  [ERR.REFINERY_BATCH_NOT_FOUND]: 'Refinery batch not found for the active firm.',
  [ERR.INVALID_REFINERY_BATCH_STATUS]: 'This action is not allowed in the current refinery batch status.',
  [ERR.SUPPLIER_NOT_REFINERY]: 'Selected supplier must have type REFINERY.',
  [ERR.MELT_BATCH_NO_LOTS]: 'Select at least one eligible old metal lot to create a melt batch.',
  [ERR.MELT_BATCH_NOT_FOUND]: 'Melt batch not found for the active firm.',
  [ERR.KARIGAR_ISSUE_NOT_FOUND]: 'Karigar metal issue not found for the active firm.',
  [ERR.INVALID_KARIGAR_ISSUE_STATUS]: 'This action is not allowed in the current karigar issue status.',

  // --- Phase 4 Verify-My-Data Integrity Checks (Step 12, Checks 1–17 minus retired Check 12) ---
  [ERR.OLD_METAL_SENT_TO_REFINERY_WITHOUT_OPEN_BATCH]: 'Old metal lot marked SENT_TO_REFINERY is not linked to any open refinery batch. System has entered Safe Mode.',
  [ERR.REFINERY_OUTPUT_LOT_IN_REFINERY_BATCH]: 'A previously refined lot (REFINERY_OUTPUT) was assigned as input to another refinery batch. System has entered Safe Mode.',
  [ERR.MELT_BATCH_CLOSED_WITHOUT_OUTPUT_LOT]: 'A closed melt batch has no recorded output lot. System has entered Safe Mode.',
  [ERR.REFINERY_BATCH_SENT_OVERDUE]: 'A refinery batch has been sent for over 30 days without output received.',
  [ERR.REFINERY_BATCH_RECEIVED_NOT_CLOSED]: 'A refinery batch was received but has not been settled and closed.',
  [ERR.KARIGAR_ISSUE_OVERDUE]: 'Metal issued to a karigar has had no returns for over 30 days.',
  [ERR.KARIGAR_OVER_SETTLED_METAL]: 'Settled fine metal exceeds total net metal issued to a karigar. System has entered Safe Mode.',
  [ERR.MELT_BATCH_CREATED_OVERDUE]: 'A melt batch has remained open for over 7 days.',
  [ERR.NEGATIVE_FINE_BALANCE]: 'Total fine metal balance is negative, indicating an event sequence error. System has entered Safe Mode.',
  [ERR.REFINERY_BATCH_LOT_SHARES_DISCREPANCY]: 'Refinery batch lot output fine weights do not add up exactly to total batch output fine weight.',
  [ERR.KARIGAR_ISSUE_INVALID_SOURCE_LOT]: 'Legacy karigar issue references an invalid raw old metal lot instead of fine-stage metal. System has entered Safe Mode.',
  [ERR.FINE_STOCK_RECONCILIATION_MISMATCH]: 'Fine stock movements do not reconcile with refinery receipts or karigar issues. System has entered Safe Mode.',
  [ERR.FINE_STOCK_NEGATIVE_BALANCE]: 'Fine metal stock balance is negative, which is not permitted. System has entered Safe Mode.',
  [ERR.KARIGAR_RETURN_ITEM_INVALID_DATA]: 'A karigar return references a missing, duplicate, wrong-firm, or wrong-metal inventory item. System has entered Safe Mode.',
  [ERR.REFINERY_BATCH_MISSING_SETTLEMENT_LINK]: 'A received or closed refinery batch is missing its required cash payment or fine stock movement link. System has entered Safe Mode.',
};

/**
 * Returns a human-friendly, user-facing error message for any error or error code.
 * Ensures the raw error string constant is NEVER shown to the shop owner.
 */
export function getUserFriendlyErrorMessage(error: unknown): string {
  if (!error) {
    return 'An unexpected error occurred. Please try again.';
  }

  let code = '';

  if (typeof error === 'string') {
    code = error.trim();
  } else if (error instanceof Error) {
    code = error.message.trim();
  } else if (typeof error === 'object' && 'message' in (error as Record<string, unknown>)) {
    code = String((error as Record<string, unknown>).message).trim();
  }

  if (code.includes(':')) {
    const parts = code.split(':');
    const potentialCode = parts[parts.length - 1].trim();
    if (ERROR_MESSAGES[potentialCode]) {
      return ERROR_MESSAGES[potentialCode];
    }
    const prefixCode = parts[0].trim();
    if (ERROR_MESSAGES[prefixCode]) {
      return ERROR_MESSAGES[prefixCode];
    }
  }

  if (ERROR_MESSAGES[code]) {
    return ERROR_MESSAGES[code];
  }

  if (
    typeof error === 'object' &&
    error instanceof Error &&
    error.message.length > 20 &&
    error.message.includes(' ')
  ) {
    return error.message;
  }

  return 'An unexpected error occurred. Please check the details and try again.';
}
