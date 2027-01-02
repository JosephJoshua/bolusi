// Versioned client migration runner (10-db §9.1 `migrations` table, §11.4).
import { toDbError, type DbDriver } from '../driver.js';
import { initialSchemaMigration } from './001-initial-schema.js';
import { noteMediaRefMigration } from './002-note-media-ref.js';
import { columnEncryptionMigration } from './003-column-encryption.js';
import { repairMigration } from './004-repair.js';
import { operationsArrivalIndexMigration } from './005-operations-arrival-index.js';
import { operationsSingleCopyMigration } from './006-operations-single-copy.js';
import { repairTicketCounterIndexMigration } from './007-repair-ticket-counter-index.js';
import { phoneModelsMigration } from './008-phone-models.js';
import { repairIntakeOptionsMigration } from './009-repair-intake-options.js';
import { repairCancelFeesMigration } from './011-repair-cancel-fees.js';
import { repairPrintingMigration } from './013-repair-printing.js';
import { pendingPinVerifiersMigration } from './014-pending-pin-verifiers.js';
import { userWorkMigration } from './015-user-work.js';
import { syncTokenRejectionsMigration } from './016-sync-token-rejections.js';
import { repairUncollectedMigration } from './017-repair-uncollected.js';
import { moneyMigration } from './018-money.js';
import { inventoryMigration } from './019-inventory.js';
import { repairTypesMigration } from './020-repair-types.js';
import { roleLimitsMigration } from './021-role-limits.js';
import { approvalsMigration } from './023-approvals.js';
import { repairStatusLinkMigration } from './024-repair-status-link.js';
import { readScopeMigration } from './028-read-scope.js';
import { purchasingMigration } from './029-purchasing.js';
import { rejectionHandledMigration } from './031-rejection-handled.js';
import { transfersMigration } from './032-transfers.js';
import { inventoryCostsMigration } from './033-inventory-costs.js';
import { supplierBillsMigration } from './034-supplier-bills.js';
import { cashDrawersMigration } from './035-cash-drawers.js';
import { supplierPaymentsMigration } from './036-supplier-payments.js';
import { stockOpnameMigration } from './037-stock-opname.js';
import { repairPhoneChecksMigration } from './038-repair-phone-checks.js';
import { stockPlacesMigration } from './039-stock-places.js';
import { notaPhotosMigration } from './040-nota-photos.js';
import { opnameCountPlacesMigration } from './041-opname-count-places.js';
import { moneyCategoriesMigration } from './042-money-categories.js';
import { conflictAuthorsMigration } from './043-conflict-authors.js';
import { supplierReturnsMigration } from './044-supplier-returns.js';
import { repairPricesMigration } from './045-repair-prices.js';
import { opnameAdjustedMigration } from './046-opname-adjusted.js';
import { staffPayMigration } from './047-staff-pay.js';
import { cashOutControlsMigration } from './048-cash-out-controls.js';
import { supplierWordsMigration } from './049-supplier-words.js';
import { searchWordsMigration } from './050-search-words.js';
import { moneyPaymentChecksMigration } from './051-money-payment-checks.js';
import { conflictNotaMigration } from './052-conflict-nota.js';
import { salesPriceCategoriesMigration } from './053-sales-price-categories.js';
import { salesPricesMigration } from './054-sales-prices.js';
import { inventoryProductOptionsMigration } from './055-inventory-product-options.js';
import { priceMarginsMigration } from './056-price-margins.js';
import { repairRemindersMigration } from './057-repair-reminders.js';
import { repairLateDaysMigration } from './058-repair-late-days.js';
import { inventoryMinimumsMigration } from './059-inventory-minimums.js';
import { cashFirstCountMigration } from './060-cash-first-count.js';
import { stockReceiptVoidsMigration } from './061-stock-receipt-voids.js';
import { hargaKirimMigration } from './062-harga-kirim.js';
import { kirimanTrackingMigration } from './063-kiriman-tracking.js';
import { gudangPaymentsMigration } from './064-gudang-payments.js';
import { moneyOwnerBookMigration } from './065-money-owner-book.js';
import { stockRequestsMigration } from './066-stock-requests.js';
import { salesSalesMigration } from './067-sales-sales.js';
import { salesCheckoutsMigration } from './068-sales-checkouts.js';
import { rusakProofMigration } from './069-rusak-proof.js';
import { supplierRefundsMigration } from './070-supplier-refunds.js';
import { salesPriceHistoryMigration } from './071-sales-price-history.js';
import { salesCommissionMigration } from './072-sales-commission.js';
import { bpjsMigration } from './073-bpjs.js';
import { pph21Migration } from './074-pph21.js';
import { salesDiscountMigration } from './075-sales-discount.js';
import { salesBonMigration } from './076-sales-bon.js';
import { markupHistoryMigration } from './077-markup-history.js';
import { moneyBooksMigration } from './078-money-books.js';
import { salesCancelMigration } from './079-sales-cancel.js';
import { salesReturnsMigration } from './080-sales-returns.js';
import { salesWarrantyMigration } from './081-sales-warranty.js';
import { inventoryCostTotalsMigration } from './082-inventory-cost-totals.js';
import { salesOrderWordsMigration } from './083-sales-order-words.js';
import { inventoryCostReplacedMigration } from './084-inventory-cost-replaced.js';
import { salesBonDaysMigration } from './085-sales-bon-days.js';
import { inventoryServiceCategoriesMigration } from './086-inventory-service-categories.js';
import { payAttendanceMigration } from './087-pay-attendance.js';
import { salesCheckoutCartMigration } from './088-sales-checkout-cart.js';
import { salesCashRoundingMigration } from './089-sales-cash-rounding.js';
import { inventoryItemPackMigration } from './090-inventory-item-pack.js';
import { salesPaketsMigration } from './091-sales-pakets.js';
import { purchasingCreditVoidMigration } from './092-purchasing-credit-void.js';
import { salesCategoryBonLimitsMigration } from './093-sales-category-bon-limits.js';
import { conflictDeviceSyncedMigration } from './094-conflict-device-synced.js';
import { conflictReadScopeMigration } from './095-conflict-read-scope.js';
import { payAttendanceGraceMigration } from './096-pay-attendance-grace.js';
import { salesOpeningBonsMigration } from './097-sales-opening-bons.js';
import { historyIndexesMigration } from './098-history-indexes.js';
import { drawerBookIndexMigration } from './099-drawer-book-index.js';
import { cashCountExpectedSeenMigration } from './100-cash-count-expected-seen.js';
import { salesQuotesMigration } from './101-sales-quotes.js';
import { yearReadIndexesMigration } from './102-year-read-indexes.js';
import { billDiscountMigration } from './103-bill-discount.js';
import { payLeavesMigration } from './104-pay-leaves.js';
import { chatCacheMigration } from './105-chat-cache.js';
import { supplierClaimsMigration } from './106-supplier-claims.js';
import { inventoryReorderMigration } from './107-inventory-reorder.js';
import { mediaAudioMigration } from './108-media-audio.js';
import { titipJualMigration } from './109-titip-jual.js';
import { mediaDocumentMigration } from './110-media-document.js';
import { salesOrderLinksMigration } from './111-sales-order-links.js';
import { repairQueueMigration } from './112-repair-queue.js';
import { moneyRecurringCostsMigration } from './113-money-recurring-costs.js';
import { repairBookingsMigration } from './114-repair-bookings.js';
import { restoredServerMigration } from './115-restored-server.js';
import { salesCustomerKtpsMigration } from './116-sales-customer-ktps.js';
import { salesPriceRulesMigration } from './117-sales-price-rules.js';
import { receiptNoteMigration } from './118-receipt-note.js';
import { salesEmptiedCartsMigration } from './119-sales-emptied-carts.js';
import { repairBookingRequestsMigration } from './120-repair-booking-requests.js';
import { repairBookingPartsMigration } from './121-repair-booking-parts.js';
import { salesExchangeMigration } from './122-sales-exchange.js';
import { practiceMarksMigration } from './123-practice-marks.js';
import { repairJoinedCustomersMigration } from './124-repair-joined-customers.js';
import { repairMessagesMigration } from './125-repair-messages.js';
import { repairUnrepairableMigration } from './126-repair-unrepairable.js';
import { paySchedulesMigration } from './127-pay-schedules.js';
import { repairStoreHoursMigration } from './128-repair-store-hours.js';
import { payExtrasMigration } from './129-pay-extras.js';
import { moneyFeeRatesMigration } from './130-money-fee-rates.js';
import { moneyBankMovesMigration } from './131-money-bank-moves.js';
import { repairSentOutMigration } from './132-repair-sent-out.js';
import { repairOutsideJobsMigration } from './133-repair-outside-jobs.js';
import { repairStoreJobsMigration } from './134-repair-store-jobs.js';
import { repairStoreJobOutcomesMigration } from './135-repair-store-job-outcomes.js';
import { repairSeparatedCustomersMigration } from './136-repair-separated-customers.js';
import { mediaReadingAskedMigration } from './137-media-reading-asked.js';
import { purchasingReturnUndoneMigration } from './138-purchasing-return-undone.js';
import { inventoryTransferDamageMigration } from './139-inventory-transfer-damage.js';
import { moneyLoanDueMigration } from './140-money-loan-due.js';
import { moneyLateRecordsMigration } from './141-money-late-records.js';
import { salesOpeningAnswersMigration } from './142-sales-opening-answers.js';
import { moneyCostMonthsMigration } from './143-money-cost-months.js';
import { moneyTaxPaidMigration } from './144-money-tax-paid.js';
import { moneyBankAccountsMigration } from './145-money-bank-accounts.js';
import { salesQuoteDownPaymentsMigration } from './146-sales-quote-down-payments.js';
import { visitedPeopleMigration } from './147-visited-people.js';
import { personPhotosMigration } from './148-person-photos.js';
import { repairPriceCorrectionsMigration } from './149-repair-price-corrections.js';
import { payLeaveHoursMigration } from './150-pay-leave-hours.js';
import { payExtraTaxMigration } from './151-pay-extra-tax.js';
import { paidElsewhereMigration } from './152-paid-elsewhere.js';
import { payChangesMigration } from './153-pay-changes.js';
import { repairCustomerNotesMigration } from './154-repair-customer-notes.js';
import { countShiftMigration } from './155-count-shift.js';
import { repairPriceChoicesMigration } from './156-repair-price-choices.js';
import { opnameSheetPhotosMigration } from './157-opname-sheet-photos.js';
import { unlistedPhonesMigration } from './158-unlisted-phones.js';
import { moneyPaidIntoMigration } from './159-money-paid-into.js';
import { moneyCostLimitsMigration } from './160-money-cost-limits.js';
import { limitUsesMigration } from './161-limit-uses.js';
import { installCommissionMigration } from './162-install-commission.js';
import { salesBillingsMigration } from './163-sales-billings.js';
import { suppliesForWorkMigration } from './164-supplies-for-work.js';
import { salesCounterOrdersMigration } from './165-sales-counter-orders.js';
import type { ClientMigration } from './types.js';

/** Every client migration, in version order. Append new ones; never rewrite a shipped one. */
export const CLIENT_MIGRATIONS: readonly ClientMigration[] = [
  initialSchemaMigration,
  noteMediaRefMigration,
  columnEncryptionMigration,
  repairMigration,
  operationsArrivalIndexMigration,
  operationsSingleCopyMigration,
  repairTicketCounterIndexMigration,
  phoneModelsMigration,
  repairIntakeOptionsMigration,
  repairCancelFeesMigration,
  repairPrintingMigration,
  pendingPinVerifiersMigration,
  userWorkMigration,
  syncTokenRejectionsMigration,
  repairUncollectedMigration,
  moneyMigration,
  inventoryMigration,
  repairTypesMigration,
  roleLimitsMigration,
  approvalsMigration,
  repairStatusLinkMigration,
  readScopeMigration,
  purchasingMigration,
  rejectionHandledMigration,
  transfersMigration,
  inventoryCostsMigration,
  supplierBillsMigration,
  cashDrawersMigration,
  supplierPaymentsMigration,
  stockOpnameMigration,
  repairPhoneChecksMigration,
  stockPlacesMigration,
  notaPhotosMigration,
  opnameCountPlacesMigration,
  moneyCategoriesMigration,
  conflictAuthorsMigration,
  supplierReturnsMigration,
  repairPricesMigration,
  opnameAdjustedMigration,
  staffPayMigration,
  cashOutControlsMigration,
  supplierWordsMigration,
  searchWordsMigration,
  moneyPaymentChecksMigration,
  conflictNotaMigration,
  salesPriceCategoriesMigration,
  salesPricesMigration,
  inventoryProductOptionsMigration,
  priceMarginsMigration,
  repairRemindersMigration,
  repairLateDaysMigration,
  inventoryMinimumsMigration,
  cashFirstCountMigration,
  stockReceiptVoidsMigration,
  hargaKirimMigration,
  kirimanTrackingMigration,
  gudangPaymentsMigration,
  moneyOwnerBookMigration,
  stockRequestsMigration,
  salesSalesMigration,
  salesCheckoutsMigration,
  rusakProofMigration,
  supplierRefundsMigration,
  salesPriceHistoryMigration,
  salesCommissionMigration,
  bpjsMigration,
  pph21Migration,
  salesDiscountMigration,
  salesBonMigration,
  markupHistoryMigration,
  moneyBooksMigration,
  salesCancelMigration,
  salesReturnsMigration,
  salesWarrantyMigration,
  inventoryCostTotalsMigration,
  salesOrderWordsMigration,
  inventoryCostReplacedMigration,
  salesBonDaysMigration,
  inventoryServiceCategoriesMigration,
  payAttendanceMigration,
  salesCheckoutCartMigration,
  salesCashRoundingMigration,
  inventoryItemPackMigration,
  salesPaketsMigration,
  purchasingCreditVoidMigration,
  salesCategoryBonLimitsMigration,
  conflictDeviceSyncedMigration,
  conflictReadScopeMigration,
  payAttendanceGraceMigration,
  salesOpeningBonsMigration,
  historyIndexesMigration,
  drawerBookIndexMigration,
  cashCountExpectedSeenMigration,
  salesQuotesMigration,
  yearReadIndexesMigration,
  billDiscountMigration,
  payLeavesMigration,
  chatCacheMigration,
  supplierClaimsMigration,
  inventoryReorderMigration,
  mediaAudioMigration,
  titipJualMigration,
  mediaDocumentMigration,
  salesOrderLinksMigration,
  repairQueueMigration,
  moneyRecurringCostsMigration,
  repairBookingsMigration,
  restoredServerMigration,
  salesCustomerKtpsMigration,
  salesPriceRulesMigration,
  receiptNoteMigration,
  salesEmptiedCartsMigration,
  repairBookingRequestsMigration,
  repairBookingPartsMigration,
  salesExchangeMigration,
  practiceMarksMigration,
  repairJoinedCustomersMigration,
  repairMessagesMigration,
  repairUnrepairableMigration,
  paySchedulesMigration,
  repairStoreHoursMigration,
  payExtrasMigration,
  moneyFeeRatesMigration,
  moneyBankMovesMigration,
  repairSentOutMigration,
  repairOutsideJobsMigration,
  repairStoreJobsMigration,
  repairStoreJobOutcomesMigration,
  repairSeparatedCustomersMigration,
  mediaReadingAskedMigration,
  purchasingReturnUndoneMigration,
  inventoryTransferDamageMigration,
  moneyLoanDueMigration,
  moneyLateRecordsMigration,
  salesOpeningAnswersMigration,
  moneyCostMonthsMigration,
  moneyTaxPaidMigration,
  moneyBankAccountsMigration,
  salesQuoteDownPaymentsMigration,
  visitedPeopleMigration,
  personPhotosMigration,
  repairPriceCorrectionsMigration,
  payLeaveHoursMigration,
  payExtraTaxMigration,
  paidElsewhereMigration,
  payChangesMigration,
  repairCustomerNotesMigration,
  countShiftMigration,
  repairPriceChoicesMigration,
  opnameSheetPhotosMigration,
  unlistedPhonesMigration,
  moneyPaidIntoMigration,
  moneyCostLimitsMigration,
  limitUsesMigration,
  installCommissionMigration,
  salesBillingsMigration,
  suppliesForWorkMigration,
  salesCounterOrdersMigration,
];

export interface RunMigrationsOptions {
  /**
   * Injected clock for the `applied_at` stamp. Defaults to wall time; tests pass a fake
   * so the recorded rows are deterministic.
   */
  readonly now?: () => number;
  /** Defaults to {@link CLIENT_MIGRATIONS}. */
  readonly migrations?: readonly ClientMigration[];
}

export interface MigrationRunResult {
  /** Versions applied by THIS call — empty on a re-run (the runner is idempotent). */
  readonly applied: readonly number[];
}

/**
 * The `migrations` table is itself created by migration 1, so "which versions are
 * applied?" cannot start by querying it. sqlite_master is the bootstrap-safe probe: no
 * table means nothing has ever been applied.
 *
 * The alternative — CREATE TABLE IF NOT EXISTS ahead of the run — would fork the DDL
 * away from the verbatim §9.1 text the codegen types are generated from.
 */
async function readAppliedVersions(driver: DbDriver): Promise<Set<number>> {
  const probe = await driver.execute(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'migrations'`,
  );
  if (probe.rows.length === 0) return new Set();

  const rows = await driver.execute(`SELECT version FROM migrations`);
  return new Set(rows.rows.map((row) => Number(row['version'])));
}

/**
 * Applies every not-yet-applied migration, each inside its own transaction.
 *
 * Transactional apply is the guarantee that a failing migration leaves NO partial schema
 * (SQLite DDL is transactional). The bookkeeping row is inserted in the same transaction
 * as the statements it describes, so "recorded" and "applied" cannot drift apart.
 */
export async function runClientMigrations(
  driver: DbDriver,
  options: RunMigrationsOptions = {},
): Promise<MigrationRunResult> {
  const now = options.now ?? (() => Date.now());
  const migrations = [...(options.migrations ?? CLIENT_MIGRATIONS)].sort(
    (a, b) => a.version - b.version,
  );

  const alreadyApplied = await readAppliedVersions(driver);
  const applied: number[] = [];

  for (const migration of migrations) {
    if (alreadyApplied.has(migration.version)) continue;

    await driver.begin();
    try {
      for (const statement of migration.statements) {
        await driver.execute(statement);
      }
      await driver.execute(`INSERT INTO migrations (version, name, applied_at) VALUES (?, ?, ?)`, [
        migration.version,
        migration.name,
        now(),
      ]);
      await driver.commit();
    } catch (error) {
      // A failed commit can leave no active transaction, making rollback throw too. The
      // original failure is the one worth reporting — never let cleanup bury it.
      try {
        await driver.rollback();
      } catch {
        /* preserve the original error */
      }
      throw toDbError(error);
    }

    // Post-commit statements run OUTSIDE the transaction — `VACUUM` (the at-rest encryption migration,
    // 003) cannot run inside one. The bookkeeping row is already committed, so the migration counts as
    // applied even if a device dies here; `VACUUM` only ever reclaims free space, never data.
    if (migration.postCommitStatements !== undefined) {
      for (const statement of migration.postCommitStatements) {
        await driver.execute(statement).catch((error: unknown) => {
          throw toDbError(error);
        });
      }
    }

    applied.push(migration.version);
  }

  return { applied };
}
