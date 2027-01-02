// Client migration tests against a REAL SQLite engine (better-sqlite3 in-memory).
//
// The DDL is asserted against the 10-db §9 spec list rather than against itself: the
// point is to catch a table or index that drifted away from the spec, which a
// self-referential assertion could never see.
import { beforeEach, describe, expect, test } from 'vitest';

import { CLIENT_MIGRATIONS, runClientMigrations } from '../src/migrations/runner.js';
import type { DbDriver } from '../src/driver.js';
import { openTestDriver } from './better-sqlite3-adapter.js';

// 10-db §9.1–§9.6, transcribed from the spec — all 19 client tables.
const SPEC_TABLES = [
  'approval_requests',
  'auth_permission_denials',
  'auth_sessions',
  'chat_cache',
  'chat_cache_conversations',
  'conflicts',
  'device_registry',
  'inventory_arrival_days',
  'inventory_categories',
  'inventory_consignment_terms',
  'inventory_costs',
  'inventory_item_categories',
  'inventory_item_facets',
  'inventory_item_fits',
  'inventory_items',
  'inventory_markup_history',
  'inventory_markups',
  'inventory_minimums',
  'inventory_movement_owners',
  'inventory_movements',
  'inventory_opname_counts',
  'inventory_opname_recounts',
  'inventory_opname_sheet_photos',
  'inventory_opname_sheets',
  'inventory_opnames',
  'inventory_order_every',
  'inventory_reorder_sources',
  'inventory_stock_requests',
  'inventory_transfer_arrival_lines',
  'inventory_transfer_arrivals',
  'inventory_transfer_damage_lines',
  'inventory_transfer_damages',
  'inventory_transfer_lines',
  'inventory_transfer_prices',
  'inventory_transfer_settlement_lines',
  'inventory_transfer_settlements',
  'inventory_transfer_tracking',
  'inventory_transfers',
  'limit_uses',
  'media_items',
  'meta_kv',
  'migrations',
  'money_accounts',
  'money_categories',
  'money_cost_limits',
  'money_entries',
  'money_fee_rates',
  'money_lines',
  'money_owner_entries',
  'money_owner_lines',
  'money_recurring_costs',
  'money_recurring_settled',
  'notes',
  'operations',
  'paid_elsewhere',
  'pay_adjustments',
  'pay_advances',
  'pay_attendance',
  'pay_bpjs_settings',
  'pay_bpjs_terms',
  'pay_clock_corrections',
  'pay_extras',
  'pay_kasbon_cuts',
  'pay_leaves',
  'pay_payouts',
  'pay_repayments',
  'pay_schedules',
  'pay_store_attendance',
  'pay_store_install_rates',
  'pay_store_rates',
  'pay_store_sales_rates',
  'pay_tax_openings',
  'pay_tax_settings',
  'pay_tax_terms',
  'pay_terms',
  'pay_thr_terms',
  'pending_pin_verifiers',
  'person_photos',
  'phone_models',
  'pin_attempt_state',
  'pin_lockout_events',
  'practice_marks',
  'projection_watermarks',
  'purchasing_bill_lines',
  'purchasing_bills',
  'purchasing_consignment_move_lines',
  'purchasing_consignment_moves',
  'purchasing_credits',
  'purchasing_gudang_payments',
  'purchasing_item_warranties',
  'purchasing_nota_photos',
  'purchasing_order_lines',
  'purchasing_orders',
  'purchasing_payments',
  'purchasing_receipt_lines',
  'purchasing_receipts',
  'purchasing_refunds',
  'purchasing_return_lines',
  'purchasing_return_settlement_lines',
  'purchasing_return_settlements',
  'purchasing_return_shipping',
  'purchasing_return_tracking',
  'purchasing_return_undone',
  'purchasing_returns',
  'purchasing_supplier_words',
  'purchasing_suppliers',
  'quarantined_ops',
  'repair_booking_links',
  'repair_bookings',
  'repair_customers',
  'repair_intake_options',
  'repair_outside_jobs',
  'repair_phone_check_items',
  'repair_phone_checks',
  'repair_price_margin',
  'repair_price_models',
  'repair_price_parts',
  'repair_prices',
  'repair_quote_lines',
  'repair_store_cancel_fees',
  'repair_store_closures',
  'repair_store_hours',
  'repair_store_intake_options',
  'repair_store_jobs',
  'repair_store_late',
  'repair_store_messages',
  'repair_store_prices',
  'repair_store_print_settings',
  'repair_store_reminders',
  'repair_store_skills',
  'repair_store_uncollected',
  'repair_ticket_events',
  'repair_ticket_messages',
  'repair_ticket_photos',
  'repair_ticket_waiting',
  'repair_tickets',
  'repair_unlisted_phones',
  'roles_directory',
  'sales_billings',
  'sales_cash_rounding',
  'sales_category_bon_limits',
  'sales_checkouts',
  'sales_counter_orders',
  'sales_customer_bon_limits',
  'sales_customer_categories',
  'sales_customer_ktp_marks',
  'sales_customer_ktps',
  'sales_emptied_carts',
  'sales_opening_answers',
  'sales_opening_bons',
  'sales_order_links',
  'sales_order_words',
  'sales_paket_versions',
  'sales_price_categories',
  'sales_price_history',
  'sales_price_rules',
  'sales_prices',
  'sales_quote_down_payments',
  'sales_quote_lines',
  'sales_quotes',
  'sales_return_lines',
  'sales_returns',
  'sales_sale_lines',
  'sales_sale_pakets',
  'sales_sales',
  'sales_store_price_history',
  'sales_store_prices',
  'sales_warranties',
  'sales_warranty_claims',
  'search_words',
  'sync_state',
  'user_pin_verifiers',
  'user_prefs',
  'user_roles_directory',
  'user_work',
  'users_directory',
  'visited_people',
];

// Every index the spec declares (10-db §9.2/§9.4/§9.6, §10 query-pattern table).
const SPEC_INDEXES = [
  'idx_approval_requests_store_status',
  'idx_approval_requests_target',
  'idx_conflicts_surfaced',
  'idx_inventory_consignment_terms_item',
  'idx_inventory_costs_item',
  'idx_inventory_item_categories_item',
  'idx_inventory_item_facets_value',
  'idx_inventory_item_fits_model',
  'idx_inventory_items_category',
  'idx_inventory_items_product',
  'idx_inventory_markup_history_category',
  'idx_inventory_movement_owners_item',
  'idx_inventory_movements_part',
  'idx_inventory_movements_use',
  'idx_inventory_opname_counts_opname',
  'idx_inventory_opname_sheet_photos_opname',
  'idx_inventory_opname_sheets_opname',
  'idx_inventory_opnames_store',
  'idx_inventory_stock_requests_from',
  'idx_inventory_stock_requests_store',
  'idx_inventory_transfer_arrival_lines_transfer',
  'idx_inventory_transfer_arrivals_transfer',
  'idx_inventory_transfer_damage_lines_transfer',
  'idx_inventory_transfer_damages_transfer',
  'idx_inventory_transfer_settlement_lines_transfer',
  'idx_inventory_transfer_settlements_transfer',
  'idx_inventory_transfers_from',
  'idx_inventory_transfers_to',
  'idx_media_items_queue',
  'idx_money_entries_document',
  'idx_money_entries_related',
  'idx_money_entries_store_created',
  'idx_money_entries_store_document',
  'idx_money_entries_store_drawer',
  'idx_money_entries_store_kind',
  'idx_money_fee_rates_account',
  'idx_money_lines_document',
  'idx_money_lines_entry',
  'idx_money_lines_store_account',
  'idx_money_lines_store_document',
  'idx_money_owner_entries_store',
  'idx_money_owner_lines_entry',
  'idx_money_owner_lines_store_account',
  'idx_money_recurring_costs_store',
  'idx_money_recurring_settled_cost',
  'idx_notes_created',
  'idx_operations_arrival_seq',
  'idx_operations_device_seq',
  'idx_operations_entity_canonical',
  'idx_operations_entity_type',
  'idx_operations_push_queue',
  'idx_operations_rejected',
  'idx_pay_adjustments_user',
  'idx_pay_advances_user',
  'idx_pay_attendance_store',
  'idx_pay_bpjs_settings_tenant',
  'idx_pay_bpjs_terms_user',
  'idx_pay_clock_corrections_store',
  'idx_pay_extras_user',
  'idx_pay_kasbon_cuts_user',
  'idx_pay_leaves_store',
  'idx_pay_payouts_user',
  'idx_pay_repayments_user',
  'idx_pay_schedules_store',
  'idx_pay_store_attendance_store',
  'idx_pay_store_install_rates_store',
  'idx_pay_store_rates_store',
  'idx_pay_store_sales_rates_store',
  'idx_pay_tax_openings_user',
  'idx_pay_tax_settings_tenant',
  'idx_pay_tax_terms_user',
  'idx_pay_terms_user',
  'idx_pay_thr_terms_user',
  'idx_practice_marks_tenant',
  'idx_purchasing_bills_order',
  'idx_purchasing_bills_store',
  'idx_purchasing_consignment_moves_supplier',
  'idx_purchasing_credits_store',
  'idx_purchasing_gudang_payments_store',
  'idx_purchasing_nota_photos_order',
  'idx_purchasing_orders_device_counter',
  'idx_purchasing_orders_number',
  'idx_purchasing_orders_store',
  'idx_purchasing_payments_bill',
  'idx_purchasing_payments_supplier',
  'idx_purchasing_receipt_lines_order',
  'idx_purchasing_receipts_order',
  'idx_purchasing_refunds_supplier',
  'idx_purchasing_return_settlements_return',
  'idx_purchasing_return_shipping_return',
  'idx_purchasing_return_undone_return',
  'idx_purchasing_returns_store',
  'idx_repair_bookings_slot',
  'idx_repair_bookings_ticket',
  'idx_repair_outside_jobs_store',
  'idx_repair_outside_jobs_ticket',
  'idx_repair_phone_check_items_ticket',
  'idx_repair_phone_checks_store',
  'idx_repair_price_models_key',
  'idx_repair_prices_type',
  'idx_repair_quote_lines_ticket',
  'idx_repair_store_closures_store',
  'idx_repair_store_hours_store',
  'idx_repair_store_jobs_taken',
  'idx_repair_store_jobs_ticket',
  'idx_repair_store_jobs_to',
  'idx_repair_ticket_events_ticket',
  'idx_repair_tickets_claim_of',
  'idx_repair_tickets_customer',
  'idx_repair_tickets_device_counter',
  'idx_repair_tickets_number',
  'idx_repair_tickets_store_created',
  'idx_sales_billings_customer',
  'idx_sales_cash_rounding_store',
  'idx_sales_category_bon_limits',
  'idx_sales_checkouts_device_counter',
  'idx_sales_checkouts_number',
  'idx_sales_counter_orders_sent',
  'idx_sales_customer_bon_limits_customer',
  'idx_sales_customer_categories_customer',
  'idx_sales_customer_ktp_marks_customer',
  'idx_sales_customer_ktps_customer',
  'idx_sales_opening_answers_store',
  'idx_sales_opening_bons_customer',
  'idx_sales_order_words_said',
  'idx_sales_paket_versions_paket',
  'idx_sales_price_categories_tenant',
  'idx_sales_price_history_item',
  'idx_sales_price_rules_tenant',
  'idx_sales_quote_down_payments_quote',
  'idx_sales_quotes_number',
  'idx_sales_quotes_written',
  'idx_sales_return_lines_sale',
  'idx_sales_returns_exchange',
  'idx_sales_returns_sale',
  'idx_sales_sales_device_counter',
  'idx_sales_sales_number',
  'idx_sales_sales_order',
  'idx_sales_sales_quote',
  'idx_sales_sales_store',
  'idx_sales_store_price_history_item',
  'idx_sales_store_prices_store',
  'idx_sales_warranties_category',
  'idx_sales_warranty_claims_sale',
];

let driver: DbDriver;

beforeEach(async () => {
  driver = await openTestDriver();
});

async function objectNames(type: 'table' | 'index'): Promise<string[]> {
  // sqlite_autoindex_* rows are SQLite's own artefacts for UNIQUE constraints, not our DDL.
  const result = await driver.execute(
    `SELECT name FROM sqlite_master WHERE type = ? AND name NOT LIKE 'sqlite_%' ORDER BY name`,
    [type],
  );
  return result.rows.map((row) => String(row['name']));
}

describe('runClientMigrations against a fresh database', () => {
  test('creates exactly the tables 10-db §9 specifies', async () => {
    await runClientMigrations(driver, { now: () => 1_700_000_000_000 });
    expect(await objectNames('table')).toEqual(SPEC_TABLES);
  });

  test('creates exactly the indexes 10-db §9/§10 specify', async () => {
    await runClientMigrations(driver, { now: () => 1_700_000_000_000 });
    expect(await objectNames('index')).toEqual(SPEC_INDEXES);
  });

  test('operations partial indexes carry their WHERE clauses', async () => {
    await runClientMigrations(driver, { now: () => 1_700_000_000_000 });
    const rows = await driver.execute(
      `SELECT name, sql FROM sqlite_master WHERE type = 'index' AND name IN (?, ?, ?, ?)`,
      [
        'idx_operations_push_queue',
        'idx_operations_rejected',
        'idx_media_items_queue',
        'idx_conflicts_surfaced',
      ],
    );
    const byName = new Map(rows.rows.map((row) => [String(row['name']), String(row['sql'])]));

    // A partial index silently created as a full index would still "exist" but would stop
    // serving the push-queue / surfacing query patterns (10-db §10).
    expect(byName.get('idx_operations_push_queue')).toContain("WHERE sync_status = 'local'");
    expect(byName.get('idx_operations_rejected')).toContain("WHERE sync_status = 'rejected'");
    expect(byName.get('idx_media_items_queue')).toContain("WHERE upload_status <> 'uploaded'");
    expect(byName.get('idx_conflicts_surfaced')).toContain("WHERE status = 'surfaced'");
  });

  test('idx_operations_device_seq is UNIQUE', async () => {
    await runClientMigrations(driver, { now: () => 1_700_000_000_000 });
    const rows = await driver.execute(
      `SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_operations_device_seq'`,
    );
    expect(String(rows.rows[0]?.['sql'])).toContain('CREATE UNIQUE INDEX');
  });

  test('user_prefs.locale is NOT NULL with NO column default (task 76)', async () => {
    // The column holds a `Locale` (`id` | `en`), written verbatim by the platform applier from
    // the `z.enum(['id','en'])` payload — NOT an Intl formatting tag. It once carried
    // `DEFAULT 'id-ID'`, which is `INTL_LOCALE_TAG.id` and not a `Locale` at all: a decoy no fold
    // could reach (the applier always supplies `locale`) but that a reader would trust. The read
    // fallback ("default `id` when the row is absent") lives in the reader (`resolveLocale`), which
    // a column default cannot express anyway. So the default is dropped, and the column stays
    // NOT NULL because the applier always supplies the value.
    await runClientMigrations(driver, { now: () => 1_700_000_000_000 });
    const info = await driver.execute(
      `SELECT name, [notnull], dflt_value FROM pragma_table_info('user_prefs') WHERE name = 'locale'`,
    );
    expect(info.rows).toEqual([{ name: 'locale', notnull: 1, dflt_value: null }]);
  });

  test('seeds the sync_state singleton row id = 1', async () => {
    await runClientMigrations(driver, { now: () => 1_700_000_000_000 });
    const rows = await driver.execute(`SELECT id, pull_cursor, push_halted FROM sync_state`);
    expect(rows.rows).toEqual([{ id: 1, pull_cursor: 0, push_halted: 0 }]);
  });

  test('records the applied version with the injected clock', async () => {
    const result = await runClientMigrations(driver, { now: () => 1_700_000_000_000 });
    expect(result.applied).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 13, 14, 15, 16, 17, 18, 19, 20, 21, 23, 24, 28, 29, 31, 32, 33,
      34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56,
      57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79,
      80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102,
      103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121,
      122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 132, 133, 134, 135, 136, 137, 138, 139, 140,
      141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155, 156, 157, 158, 159,
      160, 161, 162, 163, 164, 165,
    ]);

    const rows = await driver.execute(`SELECT version, name, applied_at FROM migrations`);
    expect(rows.rows).toEqual([
      { version: 1, name: 'initial_schema', applied_at: 1_700_000_000_000 },
      { version: 2, name: 'note_media_ref', applied_at: 1_700_000_000_000 },
      // D22: establishes at-rest column encryption. No DDL — it VACUUMs (post-commit, outside the
      // transaction) so an in-place plaintext→ciphertext conversion leaves no stale cleartext.
      { version: 3, name: 'column_encryption', applied_at: 1_700_000_000_000 },
      { version: 4, name: 'repair', applied_at: 1_700_000_000_000 },
      { version: 5, name: 'operations_arrival_index', applied_at: 1_700_000_000_000 },
      { version: 6, name: 'operations_single_copy', applied_at: 1_700_000_000_000 },
      { version: 7, name: 'repair_ticket_counter_index', applied_at: 1_700_000_000_000 },
      { version: 8, name: 'phone_models', applied_at: 1_700_000_000_000 },
      { version: 9, name: 'repair_intake_options', applied_at: 1_700_000_000_000 },
      { version: 11, name: 'repair_cancel_fees', applied_at: 1_700_000_000_000 },
      { version: 13, name: 'repair_printing', applied_at: 1_700_000_000_000 },
      { version: 14, name: 'pending_pin_verifiers', applied_at: 1_700_000_000_000 },
      { version: 15, name: 'user_work', applied_at: 1_700_000_000_000 },
      { version: 16, name: 'sync_token_rejections', applied_at: 1_700_000_000_000 },
      { version: 17, name: 'repair_uncollected', applied_at: 1_700_000_000_000 },
      { version: 18, name: 'money', applied_at: 1_700_000_000_000 },
      { version: 19, name: 'inventory', applied_at: 1_700_000_000_000 },
      { version: 20, name: 'repair_types', applied_at: 1_700_000_000_000 },
      { version: 21, name: 'role_limits', applied_at: 1_700_000_000_000 },
      { version: 23, name: 'approvals', applied_at: 1_700_000_000_000 },
      { version: 24, name: 'repair_status_link', applied_at: 1_700_000_000_000 },
      { version: 28, name: 'read_scope', applied_at: 1_700_000_000_000 },
      { version: 29, name: 'purchasing', applied_at: 1_700_000_000_000 },
      { version: 31, name: 'rejection_handled', applied_at: 1_700_000_000_000 },
      { version: 32, name: 'transfers', applied_at: 1_700_000_000_000 },
      { version: 33, name: 'inventory_costs', applied_at: 1_700_000_000_000 },
      { version: 34, name: 'supplier_bills', applied_at: 1_700_000_000_000 },
      { version: 35, name: 'cash_drawers', applied_at: 1_700_000_000_000 },
      { version: 36, name: 'supplier_payments', applied_at: 1_700_000_000_000 },
      { version: 37, name: 'stock-opname', applied_at: 1_700_000_000_000 },
      { version: 38, name: 'repair_phone_checks', applied_at: 1_700_000_000_000 },
      { version: 39, name: 'stock_places', applied_at: 1_700_000_000_000 },
      { version: 40, name: 'nota_photos', applied_at: 1_700_000_000_000 },
      { version: 41, name: 'opname_count_places', applied_at: 1_700_000_000_000 },
      { version: 42, name: 'money_categories', applied_at: 1_700_000_000_000 },
      { version: 43, name: 'conflict_authors', applied_at: 1_700_000_000_000 },
      { version: 44, name: 'supplier_returns', applied_at: 1_700_000_000_000 },
      { version: 45, name: 'repair_prices', applied_at: 1_700_000_000_000 },
      { version: 46, name: 'opname_adjusted', applied_at: 1_700_000_000_000 },
      { version: 47, name: 'staff_pay', applied_at: 1_700_000_000_000 },
      { version: 48, name: 'cash_out_controls', applied_at: 1_700_000_000_000 },
      { version: 49, name: 'supplier_words', applied_at: 1_700_000_000_000 },
      { version: 50, name: 'search_words', applied_at: 1_700_000_000_000 },
      { version: 51, name: 'money_payment_checks', applied_at: 1_700_000_000_000 },
      { version: 52, name: 'conflict_nota', applied_at: 1_700_000_000_000 },
      { version: 53, name: 'sales_price_categories', applied_at: 1_700_000_000_000 },
      { version: 54, name: 'sales_prices', applied_at: 1_700_000_000_000 },
      { version: 55, name: 'inventory_product_options', applied_at: 1_700_000_000_000 },
      { version: 56, name: 'price_margins', applied_at: 1_700_000_000_000 },
      { version: 57, name: 'repair_reminders', applied_at: 1_700_000_000_000 },
      { version: 58, name: 'repair_late_days', applied_at: 1_700_000_000_000 },
      { version: 59, name: 'inventory_minimums', applied_at: 1_700_000_000_000 },
      { version: 60, name: 'cash_first_count', applied_at: 1_700_000_000_000 },
      { version: 61, name: 'stock_receipt_voids', applied_at: 1_700_000_000_000 },
      { version: 62, name: 'harga_kirim', applied_at: 1_700_000_000_000 },
      { version: 63, name: 'kiriman_tracking', applied_at: 1_700_000_000_000 },
      { version: 64, name: 'gudang_payments', applied_at: 1_700_000_000_000 },
      { version: 65, name: 'money_owner_book', applied_at: 1_700_000_000_000 },
      { version: 66, name: 'stock_requests', applied_at: 1_700_000_000_000 },
      { version: 67, name: 'sales_sales', applied_at: 1_700_000_000_000 },
      { version: 68, name: 'sales_checkouts', applied_at: 1_700_000_000_000 },
      { version: 69, name: 'rusak_proof', applied_at: 1_700_000_000_000 },
      { version: 70, name: 'supplier_refunds', applied_at: 1_700_000_000_000 },
      { version: 71, name: 'sales_price_history', applied_at: 1_700_000_000_000 },
      { version: 72, name: 'sales_commission', applied_at: 1_700_000_000_000 },
      { version: 73, name: 'bpjs', applied_at: 1_700_000_000_000 },
      { version: 74, name: 'pph21', applied_at: 1_700_000_000_000 },
      { version: 75, name: 'sales_discount', applied_at: 1_700_000_000_000 },
      { version: 76, name: 'sales_bon', applied_at: 1_700_000_000_000 },
      { version: 77, name: 'markup_history', applied_at: 1_700_000_000_000 },
      { version: 78, name: 'money_books', applied_at: 1_700_000_000_000 },
      { version: 79, name: 'sales_cancel', applied_at: 1_700_000_000_000 },
      { version: 80, name: 'sales_returns', applied_at: 1_700_000_000_000 },
      { version: 81, name: 'sales_warranty', applied_at: 1_700_000_000_000 },
      { version: 82, name: 'inventory_cost_totals', applied_at: 1_700_000_000_000 },
      { version: 83, name: 'sales_order_words', applied_at: 1_700_000_000_000 },
      { version: 84, name: 'inventory_cost_replaced', applied_at: 1_700_000_000_000 },
      { version: 85, name: 'sales_bon_days', applied_at: 1_700_000_000_000 },
      { version: 86, name: 'inventory_service_categories', applied_at: 1_700_000_000_000 },
      { version: 87, name: 'pay_attendance', applied_at: 1_700_000_000_000 },
      { version: 88, name: 'sales_checkout_cart', applied_at: 1_700_000_000_000 },
      { version: 89, name: 'sales_cash_rounding', applied_at: 1_700_000_000_000 },
      { version: 90, name: 'inventory_item_pack', applied_at: 1_700_000_000_000 },
      { version: 91, name: 'sales_pakets', applied_at: 1_700_000_000_000 },
      { version: 92, name: 'purchasing_credit_void', applied_at: 1_700_000_000_000 },
      { version: 93, name: 'sales_category_bon_limits', applied_at: 1_700_000_000_000 },
      { version: 94, name: 'conflict_device_synced', applied_at: 1_700_000_000_000 },
      { version: 95, name: 'conflict_read_scope', applied_at: 1_700_000_000_000 },
      { version: 96, name: 'pay_attendance_grace', applied_at: 1_700_000_000_000 },
      { version: 97, name: 'sales_opening_bons', applied_at: 1_700_000_000_000 },
      { version: 98, name: 'history_indexes', applied_at: 1_700_000_000_000 },
      { version: 99, name: 'drawer_book_index', applied_at: 1_700_000_000_000 },
      { version: 100, name: 'cash_count_expected_seen', applied_at: 1_700_000_000_000 },
      { version: 101, name: 'sales_quotes', applied_at: 1_700_000_000_000 },
      { version: 102, name: 'year_read_indexes', applied_at: 1_700_000_000_000 },
      { version: 103, name: 'bill_discount', applied_at: 1_700_000_000_000 },
      { version: 104, name: 'pay_leaves', applied_at: 1_700_000_000_000 },
      { version: 105, name: 'chat_cache', applied_at: 1_700_000_000_000 },
      { version: 106, name: 'supplier_claims', applied_at: 1_700_000_000_000 },
      { version: 107, name: 'inventory_reorder', applied_at: 1_700_000_000_000 },
      { version: 108, name: 'media_audio', applied_at: 1_700_000_000_000 },
      { version: 109, name: 'titip_jual', applied_at: 1_700_000_000_000 },
      { version: 110, name: 'media_document', applied_at: 1_700_000_000_000 },
      { version: 111, name: 'sales_order_links', applied_at: 1_700_000_000_000 },
      { version: 112, name: 'repair_queue', applied_at: 1_700_000_000_000 },
      { version: 113, name: 'money_recurring_costs', applied_at: 1_700_000_000_000 },
      { version: 114, name: 'repair_bookings', applied_at: 1_700_000_000_000 },
      { version: 115, name: 'restored_server', applied_at: 1_700_000_000_000 },
      { version: 116, name: 'sales_customer_ktps', applied_at: 1_700_000_000_000 },
      { version: 117, name: 'sales_price_rules', applied_at: 1_700_000_000_000 },
      { version: 118, name: 'receipt_note', applied_at: 1_700_000_000_000 },
      { version: 119, name: 'sales_emptied_carts', applied_at: 1_700_000_000_000 },
      { version: 120, name: 'repair_booking_requests', applied_at: 1_700_000_000_000 },
      { version: 121, name: 'repair_booking_parts', applied_at: 1_700_000_000_000 },
      { version: 122, name: 'sales_exchange', applied_at: 1_700_000_000_000 },
      { version: 123, name: 'practice_marks', applied_at: 1_700_000_000_000 },
      { version: 124, name: 'repair_joined_customers', applied_at: 1_700_000_000_000 },
      { version: 125, name: 'repair_messages', applied_at: 1_700_000_000_000 },
      { version: 126, name: 'repair_unrepairable', applied_at: 1_700_000_000_000 },
      { version: 127, name: 'pay_schedules', applied_at: 1_700_000_000_000 },
      { version: 128, name: 'repair_store_hours', applied_at: 1_700_000_000_000 },
      { version: 129, name: 'pay_extras', applied_at: 1_700_000_000_000 },
      { version: 130, name: 'money_fee_rates', applied_at: 1_700_000_000_000 },
      { version: 131, name: 'money_bank_moves', applied_at: 1_700_000_000_000 },
      { version: 132, name: 'repair_sent_out', applied_at: 1_700_000_000_000 },
      { version: 133, name: 'repair_outside_jobs', applied_at: 1_700_000_000_000 },
      { version: 134, name: 'repair_store_jobs', applied_at: 1_700_000_000_000 },
      { version: 135, name: 'repair_store_job_outcomes', applied_at: 1_700_000_000_000 },
      { version: 136, name: 'repair_separated_customers', applied_at: 1_700_000_000_000 },
      { version: 137, name: 'media_reading_asked', applied_at: 1_700_000_000_000 },
      { version: 138, name: 'purchasing_return_undone', applied_at: 1_700_000_000_000 },
      { version: 139, name: 'inventory_transfer_damage', applied_at: 1_700_000_000_000 },
      { version: 140, name: 'money_loan_due', applied_at: 1_700_000_000_000 },
      { version: 141, name: 'money_late_records', applied_at: 1_700_000_000_000 },
      { version: 142, name: 'sales_opening_answers', applied_at: 1_700_000_000_000 },
      { version: 143, name: 'money_cost_months', applied_at: 1_700_000_000_000 },
      { version: 144, name: 'money_tax_paid', applied_at: 1_700_000_000_000 },
      { version: 145, name: 'money_bank_accounts', applied_at: 1_700_000_000_000 },
      { version: 146, name: 'sales_quote_down_payments', applied_at: 1_700_000_000_000 },
      { version: 147, name: 'visited_people', applied_at: 1_700_000_000_000 },
      { version: 148, name: 'person_photos', applied_at: 1_700_000_000_000 },
      { version: 149, name: 'repair_price_corrections', applied_at: 1_700_000_000_000 },
      { version: 150, name: 'pay_leave_hours', applied_at: 1_700_000_000_000 },
      { version: 151, name: 'pay_extra_tax', applied_at: 1_700_000_000_000 },
      { version: 152, name: 'paid_elsewhere', applied_at: 1_700_000_000_000 },
      { version: 153, name: 'pay_changes', applied_at: 1_700_000_000_000 },
      { version: 154, name: 'repair_customer_notes', applied_at: 1_700_000_000_000 },
      { version: 155, name: 'count_shift', applied_at: 1_700_000_000_000 },
      { version: 156, name: 'repair_price_choices', applied_at: 1_700_000_000_000 },
      { version: 157, name: 'opname_sheet_photos', applied_at: 1_700_000_000_000 },
      { version: 158, name: 'unlisted_phones', applied_at: 1_700_000_000_000 },
      { version: 159, name: 'money_paid_into', applied_at: 1_700_000_000_000 },
      { version: 160, name: 'money_cost_limits', applied_at: 1_700_000_000_000 },
      { version: 161, name: 'limit_uses', applied_at: 1_700_000_000_000 },
      { version: 162, name: 'install_commission', applied_at: 1_700_000_000_000 },
      { version: 163, name: 'sales_billings', applied_at: 1_700_000_000_000 },
      { version: 164, name: 'supplies_for_work', applied_at: 1_700_000_000_000 },
      { version: 165, name: 'sales_counter_orders', applied_at: 1_700_000_000_000 },
    ]);
  });
});

describe('runner is idempotent', () => {
  test('a second run applies nothing and leaves one bookkeeping row', async () => {
    const first = await runClientMigrations(driver, { now: () => 1 });
    const second = await runClientMigrations(driver, { now: () => 2 });

    expect(first.applied).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 13, 14, 15, 16, 17, 18, 19, 20, 21, 23, 24, 28, 29, 31, 32, 33,
      34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56,
      57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79,
      80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102,
      103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121,
      122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 132, 133, 134, 135, 136, 137, 138, 139, 140,
      141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155, 156, 157, 158, 159,
      160, 161, 162, 163, 164, 165,
    ]);
    expect(second.applied).toEqual([]);

    const rows = await driver.execute(`SELECT COUNT(*) AS c FROM migrations`);
    expect(rows.rows).toEqual([{ c: 158 }]);
    // Re-running must not re-seed the singleton either.
    const state = await driver.execute(`SELECT COUNT(*) AS c FROM sync_state`);
    expect(state.rows).toEqual([{ c: 1 }]);
  });

  test('a device that already ran every later migration still gets 007 (ticket counter index)', async () => {
    // 007 merged after 008-015 shipped, so updated devices meet it out of order.
    await runClientMigrations(driver, {
      now: () => 1,
      migrations: CLIENT_MIGRATIONS.filter((m) => m.version !== 7),
    });

    const result = await runClientMigrations(driver, { now: () => 2 });

    expect(result.applied).toEqual([7]);
    const index = await driver.execute(
      `SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_repair_tickets_device_counter'`,
    );
    expect(index.rows).toHaveLength(1);
  });
});

// The first version number NOT taken by a shipped migration. Derived, never hardcoded: these tests
// inject a synthetic migration that must sort AFTER every real one, and writing `2` here (as they
// originally did) silently collides the moment a real migration 2 ships — which is exactly what
// happened when `note_media_ref` landed.
const NEXT_FREE_VERSION = Math.max(...CLIENT_MIGRATIONS.map((m) => m.version)) + 1;
const SHIPPED_VERSIONS = CLIENT_MIGRATIONS.map((m) => ({ version: m.version }));

describe('transactional apply', () => {
  test('a failing migration leaves NO partial schema', async () => {
    await expect(
      runClientMigrations(driver, {
        now: () => 1,
        migrations: [
          {
            version: 1,
            name: 'broken',
            statements: [
              `CREATE TABLE first_half (id TEXT PRIMARY KEY)`,
              `CREATE TABLE second_half (this is not valid sql`,
            ],
          },
        ],
      }),
    ).rejects.toMatchObject({ name: 'DbError' });

    // The rollback must take the already-created table with it — a half-applied schema is
    // worse than none: the next run would skip nothing and fail on CREATE TABLE.
    expect(await objectNames('table')).toEqual([]);
  });

  test('a migration failing midway does not record its version', async () => {
    await runClientMigrations(driver, { now: () => 1 });
    await expect(
      runClientMigrations(driver, {
        now: () => 2,
        migrations: [
          ...CLIENT_MIGRATIONS,
          {
            version: NEXT_FREE_VERSION,
            name: 'broken',
            statements: [`CREATE TABLE x (bad sql here`],
          },
        ],
      }),
    ).rejects.toMatchObject({ name: 'DbError' });

    const rows = await driver.execute(`SELECT version FROM migrations ORDER BY version`);
    expect(rows.rows).toEqual(SHIPPED_VERSIONS);
  });

  test('applies pending migrations after an already-applied one', async () => {
    await runClientMigrations(driver, { now: () => 1 });
    const result = await runClientMigrations(driver, {
      now: () => 2,
      migrations: [
        ...CLIENT_MIGRATIONS,
        {
          version: NEXT_FREE_VERSION,
          name: 'adds_table',
          statements: [`CREATE TABLE later (id TEXT PRIMARY KEY)`],
        },
      ],
    });

    expect(result.applied).toEqual([NEXT_FREE_VERSION]);
    expect(await objectNames('table')).toContain('later');
  });
});

describe('migration 6 keeps one copy of each op', () => {
  const pragma = async (name: string): Promise<number> =>
    Number(Object.values((await driver.execute(`PRAGMA ${name}`)).rows[0] ?? {})[0]);

  test('drops payload and location from a populated v5 log, keeps the signed text, and shrinks the file', async () => {
    await runClientMigrations(driver, {
      now: () => 1,
      migrations: CLIENT_MIGRATIONS.filter((m) => m.version <= 5),
    });
    const payload = JSON.stringify({ body: 'x'.repeat(1500) });
    for (let seq = 1; seq <= 200; seq += 1) {
      await driver.execute(
        `INSERT INTO operations (id, tenant_id, user_id, device_id, seq, type, entity_type, entity_id,
           schema_version, payload, timestamp_ms, location, source, previous_hash, hash, signature,
           signed_core_jcs)
         VALUES (?, 't', 'u', 'd', ?, 'notes.note_created', 'note', 'n', 1, ?, 1, 'null', 'ui', 'p',
           'h', 's', ?)`,
        [`op-${seq}`, seq, payload, `{"payload":${payload},"seq":${seq}}`],
      );
    }
    const pagesBefore = await pragma('page_count');

    // Only migration 6: later ones add tables and indexes of their own, which take pages too.
    const result = await runClientMigrations(driver, {
      now: () => 2,
      migrations: CLIENT_MIGRATIONS.filter((m) => m.version <= 6),
    });

    expect(result.applied).toEqual([6]);
    const columns = await driver.execute(`SELECT name FROM pragma_table_info('operations')`);
    const names = columns.rows.map((row) => String(row['name']));
    expect(names).not.toContain('payload');
    expect(names).not.toContain('location');
    expect(names).toContain('signed_core_jcs');
    const kept = await driver.execute(`SELECT signed_core_jcs FROM operations WHERE id = 'op-7'`);
    expect(kept.rows[0]?.['signed_core_jcs']).toBe(`{"payload":${payload},"seq":7}`);
    expect((await driver.execute(`SELECT COUNT(*) AS n FROM operations`)).rows[0]?.['n']).toBe(200);
    // The VACUUM ran: the freed pages went back to the file system rather than staying as free space.
    expect(await pragma('freelist_count')).toBe(0);
    expect(await pragma('page_count')).toBeLessThan(pagesBefore * 0.7);
  });
});

// The CHECK constraints are not decoration: they are the last line of defence for enum
// columns the op log and state machines depend on (10-db §9.2/§9.3).
describe('CHECK constraints are live', () => {
  beforeEach(async () => {
    await runClientMigrations(driver, { now: () => 1 });
  });

  const insertOperation = (overrides: Record<string, string | number>) => {
    const row: Record<string, string | number> = {
      id: 'op-1',
      tenant_id: 't',
      user_id: 'u',
      device_id: 'd',
      seq: 1,
      type: 'notes.note_created',
      entity_type: 'note',
      entity_id: 'n',
      schema_version: 1,
      timestamp_ms: 1,
      source: 'ui',
      previous_hash: 'p',
      hash: 'h',
      signature: 's',
      signed_core_jcs: '{}',
      ...overrides,
    };
    const columns = Object.keys(row);
    return driver.execute(
      `INSERT INTO operations (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
      Object.values(row),
    );
  };

  test('operations.source outside the enum is rejected', async () => {
    await expect(insertOperation({ source: 'bogus' })).rejects.toMatchObject({
      name: 'DbError',
      code: 'constraint',
    });
    await expect(insertOperation({ source: 'agent' })).resolves.toBeDefined();
  });

  test('operations.seq = 0 is rejected (seq >= 1)', async () => {
    await expect(insertOperation({ seq: 0 })).rejects.toMatchObject({ code: 'constraint' });
  });

  test('operations.schema_version = 0 is rejected (schema_version >= 1)', async () => {
    await expect(insertOperation({ schema_version: 0 })).rejects.toMatchObject({
      code: 'constraint',
    });
  });

  test('operations.sync_status outside the enum is rejected and defaults to local', async () => {
    await expect(insertOperation({ sync_status: 'bogus' })).rejects.toMatchObject({
      code: 'constraint',
    });
    await insertOperation({});
    const rows = await driver.execute(`SELECT sync_status FROM operations WHERE id = 'op-1'`);
    expect(rows.rows).toEqual([{ sync_status: 'local' }]);
  });

  test('a second sync_state row is rejected (id = 1 singleton)', async () => {
    await expect(driver.execute(`INSERT INTO sync_state (id) VALUES (2)`)).rejects.toMatchObject({
      code: 'constraint',
    });
    const rows = await driver.execute(`SELECT COUNT(*) AS c FROM sync_state`);
    expect(rows.rows).toEqual([{ c: 1 }]);
  });

  test('idx_operations_device_seq rejects a duplicate (device_id, seq)', async () => {
    await insertOperation({});
    await expect(insertOperation({ id: 'op-2' })).rejects.toMatchObject({ code: 'constraint' });
  });

  const enumCases: readonly (readonly [string, string, string])[] = [
    [
      'media_items.type',
      `INSERT INTO media_items (id, tenant_id, captured_by_user_id, device_id, type, mime_type, byte_size, sha256, captured_at) VALUES ('m', 't', 'u', 'd', ?, 'image/jpeg', 1, 'x', 1)`,
      'bogus',
    ],
    [
      'users_directory.status',
      `INSERT INTO users_directory (id, name, status) VALUES ('u', 'n', ?)`,
      'bogus',
    ],
    [
      'roles_directory.scope_type',
      `INSERT INTO roles_directory (id, name, scope_type, permission_ids) VALUES ('r', 'n', ?, '[]')`,
      'bogus',
    ],
    [
      'device_registry.kind',
      `INSERT INTO device_registry (id, kind, signing_key_public, status) VALUES ('d', ?, 'k', 'active')`,
      'bogus',
    ],
    [
      'quarantined_ops.reason',
      `INSERT INTO quarantined_ops (id, device_id, server_seq, signed_core_jcs, hash, signature, reason, quarantined_at) VALUES ('q', 'd', 1, '{}', 'h', 's', ?, 1)`,
      'bogus',
    ],
    [
      'conflicts.severity',
      `INSERT INTO conflicts (id, tenant_id, entity_type, entity_id, conflict_key, severity, status, op_a_id, op_b_id, detected_at) VALUES ('c', 't', 'note', 'n', 'k', ?, 'detected', 'a', 'b', 1)`,
      'bogus',
    ],
    [
      'user_pin_verifiers.algo',
      `INSERT INTO user_pin_verifiers (user_id, algo, salt, params, hash, as_of_timestamp, as_of_device_id, as_of_seq) VALUES ('u', ?, 's', '{}', 'h', 1, 'd', 1)`,
      'bcrypt',
    ],
    [
      'pin_lockout_events.kind',
      `INSERT INTO pin_lockout_events (id, tenant_id, user_id, device_id, kind, at) VALUES ('p', 't', 'u', 'd', ?, 1)`,
      'bogus',
    ],
  ];

  for (const [label, sql, badValue] of enumCases) {
    test(`${label} outside the enum is rejected`, async () => {
      await expect(driver.execute(sql, [badValue])).rejects.toMatchObject({ code: 'constraint' });
    });
  }
});

describe('migration 108 lets a media item be a voice note', () => {
  test('a device that upgrades keeps its queued photos, and may then hold audio', async () => {
    await runClientMigrations(driver, {
      migrations: CLIENT_MIGRATIONS.filter((m) => m.version <= 107),
    });
    const insert = (id: string, type: string): Promise<unknown> =>
      driver.execute(
        `INSERT INTO media_items (id, tenant_id, captured_by_user_id, device_id, type, mime_type,
           byte_size, sha256, captured_at, upload_attempts)
         VALUES (?, 't', 'u', 'd', ?, 'image/jpeg', 10, 'h', 5, 2)`,
        [id, type],
      );
    await insert('photo-1', 'image');
    await expect(insert('note-1', 'audio')).rejects.toThrow();

    await runClientMigrations(driver);
    const kept = await driver.execute(
      `SELECT id, type, upload_status, upload_attempts FROM media_items`,
    );
    expect(kept.rows).toEqual([
      { id: 'photo-1', type: 'image', upload_status: 'pending', upload_attempts: 2 },
    ]);
    await insert('note-1', 'audio');
    await expect(insert('bad-1', 'film')).rejects.toThrow();
    // The queue's index came back with the table.
    const index = await driver.execute(
      `SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_media_items_queue'`,
    );
    expect(index.rows).toHaveLength(1);
  });
});

describe('migration 110 lets a media item be a document', () => {
  test('a device that upgrades keeps its queued voice notes, and may then hold a PDF', async () => {
    await runClientMigrations(driver, {
      migrations: CLIENT_MIGRATIONS.filter((m) => m.version <= 109),
    });
    const insert = (id: string, type: string): Promise<unknown> =>
      driver.execute(
        `INSERT INTO media_items (id, tenant_id, captured_by_user_id, device_id, type, mime_type,
           byte_size, sha256, captured_at, upload_attempts)
         VALUES (?, 't', 'u', 'd', ?, 'audio/mp4', 10, 'h', 5, 1)`,
        [id, type],
      );
    await insert('note-1', 'audio');
    await expect(insert('pdf-1', 'document')).rejects.toThrow();

    await runClientMigrations(driver);
    const kept = await driver.execute(
      `SELECT id, type, upload_status, upload_attempts FROM media_items`,
    );
    expect(kept.rows).toEqual([
      { id: 'note-1', type: 'audio', upload_status: 'pending', upload_attempts: 1 },
    ]);
    await insert('pdf-1', 'document');
    await expect(insert('bad-1', 'film')).rejects.toThrow();
    const index = await driver.execute(
      `SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_media_items_queue'`,
    );
    expect(index.rows).toHaveLength(1);
  });
});
