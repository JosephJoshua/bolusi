// Identifiers for the `money` module: the store's money ledger (product-scope.md, "Repair
// payments"). Every module that takes or pays money records it here, through these op types, so
// the cash drawer, what a customer still owes and the books come from one place.
//
// Op types are past tense and permission ids present tense, as in every other module.

export const MONEY_MODULE_ID = 'money' as const;

/** One money record: a charge, a payment, a refund, a cash movement or a cash count. */
export const MONEY_ENTRY_ENTITY = 'money_entry' as const;
/** A payout in the owners' book (`MONEY_TABLE.ownerEntries`). */
export const MONEY_OWNER_ENTRY_ENTITY = 'money_owner_entry' as const;
/** A place money lands other than the drawer: a QRIS, an EDC machine, a bank account. */
export const MONEY_ACCOUNT_ENTITY = 'money_account' as const;
/** The business's lists of expense and other-income categories: one entity, the tenant itself. */
export const MONEY_CATEGORIES_ENTITY = 'money_categories' as const;

/** What a bank keeps of a QRIS or card machine's payments, as set from a day on (bank-fees.ts). */
export const MONEY_FEE_RATE_ENTITY = 'money_fee_rate' as const;

/** A cost the store pays each month ("Biaya rutin": rent, electricity). */
export const MONEY_RECURRING_ENTITY = 'money_recurring_cost' as const;

/** What one person spends on one store's costs in a day unasked; the entity id is the store id. */
export const MONEY_COST_LIMIT_ENTITY = 'money_cost_limit' as const;

export const MONEY_TABLE = {
  accounts: 'money_accounts',
  entries: 'money_entries',
  lines: 'money_lines',
  categories: 'money_categories',
  /**
   * The owners' book: payouts through a bank account or the owner's own money for records only the
   * owners read (a supplier or Gudang payment). Store devices never hold it (payouts.ts).
   */
  ownerEntries: 'money_owner_entries',
  ownerLines: 'money_owner_lines',
  recurringCosts: 'money_recurring_costs',
  recurringSettled: 'money_recurring_settled',
  feeRates: 'money_fee_rates',
  costLimits: 'money_cost_limits',
} as const;

export const MONEY_OP = {
  /** A store's own payment account added or changed. */
  accountSaved: 'money.account_saved',
  /** A payment account shared by the franchise's stores (one central bank or QRIS). */
  centralAccountSaved: 'money.central_account_saved',
  /** What a customer owes for a document (a finished servisan, later a sale) is recorded. */
  chargeRecorded: 'money.charge_recorded',
  /** An owner lowers what a customer owes: a write-off or a refund beyond what was overpaid. */
  chargeReduced: 'money.charge_reduced',
  /**
   * What pieces swapped for other goods ("Tukar barang") took off the sale they came from. A
   * seller's own to record, since no money leaves: its value only moves to the new sale.
   */
  chargeExchanged: 'money.charge_exchanged',
  paymentReceived: 'money.payment_received',
  /** An owner cancels a payment recorded by mistake. */
  paymentVoided: 'money.payment_voided',
  /** An owner ticks a non-cash payment off against the bank or provider statement. */
  paymentChecked: 'money.payment_checked',
  refundPaid: 'money.refund_paid',
  /** Cash taken out of or put into the drawer, with a reason. */
  cashMoved: 'money.cash_moved',
  /** An owner cancels a cash move recorded by mistake (a typo in its amount). */
  cashMoveVoided: 'money.cash_move_voided',
  /** The drawer counted ("Tutup kas"). */
  cashCounted: 'money.cash_counted',
  /** An owner settles a counted difference, so the drawer's book matches the cash again. */
  cashAdjusted: 'money.cash_adjusted',
  /**
   * The cash a drawer already held when the store started on Bolusi, recorded with the drawer's
   * very first count while its book is still empty (rules.ts `drawerOpenedRule`).
   */
  drawerOpened: 'money.drawer_opened',
  /**
   * A card machine settled at closing ("Tutup EDC"): the total its slip prints, with the slip's
   * photo. No money moves; it covers the machine's card payments since its settlement before.
   */
  cardSettled: 'money.card_settled',
  /** The counter read the slip wrong: its total and photo again. The first total stays shown. */
  cardSettlementCorrected: 'money.card_settlement_corrected',
  /** An owner cancels a settlement recorded by mistake: its payments wait for the next one. */
  cardSettlementVoided: 'money.card_settlement_voided',
  /** The business's list of one kind of category replaced (last save wins). */
  categoriesChanged: 'money.categories_changed',
  /** An owner set how much one person spends on store costs in a day without asking. */
  costLimitSet: 'money.cost_limit_set',
  /** An owner adds or changes a store's monthly cost ("Biaya rutin"): name, amount, day due. */
  recurringCostSaved: 'money.recurring_cost_saved',
  /** A month of a monthly cost done: recorded as a store cost, or skipped by an owner. */
  recurringCostSettled: 'money.recurring_cost_settled',
  /**
   * Money paid to a supplier from the drawer, a bank account or the owner's own money. Recorded
   * only with the owner's supplier payment it pays out (purchasing), under the same id: the payment
   * says what it was for, this takes it off the account it was paid from.
   */
  supplierPaid: 'money.supplier_paid',
  /** That payment cancelled with its supplier payment. */
  supplierPaymentVoided: 'money.supplier_payment_voided',
  /** Money a store pays its Gudang for parts that came in from it (purchasing gudang-payments). */
  gudangPaid: 'money.gudang_paid',
  gudangPaymentVoided: 'money.gudang_payment_voided',
  /**
   * The same two payouts through a bank account or the owner's own money: into the owners' book,
   * which store devices never hold. A drawer's stay above, as Kas counts them.
   */
  ownerSupplierPaid: 'money.owner_supplier_paid',
  ownerSupplierPaymentVoided: 'money.owner_supplier_payment_voided',
  ownerGudangPaid: 'money.owner_gudang_paid',
  ownerGudangPaymentVoided: 'money.owner_gudang_payment_voided',
  /**
   * Money a supplier gave back into a drawer, out of the store's credit with them. Recorded only
   * with purchasing's refund under the same id.
   */
  supplierRefunded: 'money.supplier_refunded',
  /** That money into a bank account: into the owners' book, as a bank supplier payment is. */
  ownerSupplierRefunded: 'money.owner_supplier_refunded',
  /** A kasbon given out, recorded only with pay's kasbon under the same id. */
  kasbonGranted: 'money.kasbon_granted',
  /**
   * A deposit the owner found missing from the statement, written off as the store's loss: the
   * bank account it named is taken back down by it ("Catat sebagai kerugian").
   */
  depositLossRecorded: 'money.deposit_loss_recorded',
  /**
   * "Mulai menggunakan Bolusi": money a customer had left with the store as a deposit ("Titipan") before
   * it started with Bolusi. Owners only; it comes from the opening balance, not from any drawer.
   */
  depositOpened: 'money.deposit_opened',
  /** An owner cancels that opening deposit entered by mistake, while none of it was used. */
  depositOpeningVoided: 'money.deposit_opening_voided',
  /**
   * A deposit found missing turned into a kasbon for whoever deposited it ("Jadikan kasbon"): names
   * the deposit on that kasbon's money, in the kasbon's own unit (pay's `kasbonFromDeposit`).
   */
  depositKasbonRecorded: 'money.deposit_kasbon_recorded',
  /** That kasbon cancelled with pay's. */
  kasbonGrantedVoided: 'money.kasbon_granted_voided',
  /**
   * Kasbon paid back: into the drawer or a bank, held back from pay, or written off. Recorded only
   * with pay's repayment under the same id.
   */
  kasbonSettled: 'money.kasbon_settled',
  /** That repayment cancelled with pay's. */
  kasbonSettledVoided: 'money.kasbon_settled_voided',
  /** A month's pay paid out, recorded only with pay's payout under the same id. */
  salaryPaid: 'money.salary_paid',
  /** That payout cancelled with pay's. */
  salaryPaidVoided: 'money.salary_paid_voided',
  /**
   * A guided bookkeeping entry in the owners' book (books.ts): equipment bought, a loan taken or
   * paid, or a bank account's balance when Bolusi started.
   */
  bookRecorded: 'money.book_recorded',
  /** That entry cancelled, as a mistake. */
  bookVoided: 'money.book_voided',
  /** A loan's monthly instalment and the day it is due, or neither any more (loan-due.ts). */
  loanDueSet: 'money.loan_due_set',
  /** What the bank keeps of a store's own QRIS or card machine, from a day on ("Biaya bank"). */
  feeRateSet: 'money.fee_rate_set',
  /** The same for a method shared by stores. */
  centralFeeRateSet: 'money.central_fee_rate_set',
  /** A method's fee for one store day, counted by the server into the owners' book. */
  bankFeeRecorded: 'money.bank_fee_recorded',
  /** An owner takes money out of an account into a drawer ("Dari rekening bank", bank-moves.ts). */
  bankCashTaken: 'money.bank_cash_taken',
  /** The same into another bank account: into the owners' book. */
  bankMoved: 'money.bank_moved',
  ownerMoneyMoved: 'money.owner_money_moved',
  /** What the bank took for such a move. */
  bankCharged: 'money.bank_charged',
  /** A move between accounts, or a charge, cancelled as a mistake. */
  bankMoveVoided: 'money.bank_move_voided',
} as const;

/**
 * The conflict the server records when a change to a drawer reaches it after a count of that drawer
 * that it predates: the count's expected cash moves after it was made ("berubah setelah dihitung").
 */
export const MONEY_CONFLICT_KEY = {
  beforeCount: 'money.before_count',
  /**
   * A store cost whose nota photo, read by the server, does not back it: the amount is more than the
   * nota's total, or the nota is dated well before the cost ("nota tidak cocok").
   */
  notaMismatch: 'money.nota_mismatch',
  /**
   * A payment that reached the server on a document already called off (a cancelled servisan) and
   * left more paid than it costs: most often a handover's money taken on a phone that had not heard
   * of the cancel. The money stays recorded, and the counter does not give it back until an owner
   * looked (owner decision 2026-12-12).
   */
  paidAfterCancel: 'money.paid_after_cancel',
  /**
   * A payment that took its document above its charge while a payment another device recorded,
   * which this one had not heard of, stands on it: most likely one payment entered on both. Both
   * stand, since the customer may have paid twice; the counter gives nothing back until an owner
   * looked or one is cancelled (rules.ts `otherPaymentsOf`).
   */
  paidTwice: 'money.paid_twice',
  /**
   * Money given back on a document another device had also given back on, which this one had not
   * heard of. Both stand, since the cash left both times (Joseph 2026-12-26); an owner checks whether
   * the customer got it twice (rules.ts `otherRefundsOf`).
   */
  refundedTwice: 'money.refunded_twice',
  /**
   * A count that shows less of a difference than the count before it, which was off and unsettled:
   * a blind check counted again to the figure it showed, or a shortfall counted away later. An
   * owner checks the drawer.
   */
  countRedone: 'money.count_redone',
  /**
   * A card payment or refund that reached the server after an owner had matched the settlement that
   * covers it: the total they agreed to did not have it.
   */
  cardAfterMatch: 'money.card_after_match',
  /**
   * A payment cancelled after it was found in the bank statement, or after the card settlement that
   * covers it was matched: the money did come in, so the books now miss it. Whoever cancelled may
   * well be right (a payment typed twice), so it stands and is looked at.
   */
  voidedAfterMatch: 'money.voided_after_match',
  /**
   * A monthly cost recorded for a month already paid by another store cost, or skipped by someone
   * else, on a device that had not heard of it. Both stand, since both may have paid; an owner
   * cancels one or gets the money back.
   */
  recurringTwice: 'money.recurring_twice',
  /**
   * Store costs under an earlier day than the same device had already stamped, by one person, where
   * what the server got from them that day is above the store's limit for a day.
   * A device that was offline for days stamps them in order; only a clock set back does this.
   */
  cashOutBackdated: 'money.cash_out_backdated',
  /**
   * Money recorded offline through an account or drawer another device had turned off meanwhile: it
   * stands (rules.ts `accountUsed`), under the refusal's own key. An owner checks where it went.
   */
  accountClosed: 'money.refusal.accountNotUsable',
  /**
   * Money given back at a handover by a phone that had not heard of a new fee or price: it stands
   * (rules.ts `refundPaidRule`), under the refusal's own key. An owner sets the fee again.
   */
  refundedUnheard: 'money.refusal.notCharged',
  /**
   * Money given back on a servisan whose cancel or handover the server then refused: the cash is
   * gone, so it stands, but the servisan reads as it did before (sync/money-conflicts.ts). An owner
   * checks where the phone is and what the customer still owes.
   */
  refundedForRefused: 'money.refunded_for_refused',
  /**
   * Goods brought back, swapped or cancelled on a phone that had not heard their bill was lowered:
   * more came off it than was charged. It stands (rules.ts `requireStillCharged`), under the
   * refusal's own key. An owner checks what the customer got back.
   */
  takenOffTwice: 'money.refusal.aboveCharged',
  /**
   * Cash given back on a phone that had not heard what took the reason for it away: its return or
   * cancel was refused, or the payment was cancelled elsewhere. The cash is gone, so it stands
   * (rules.ts `refundPaidRule`), under the refusal's own key. An owner checks what is owed.
   */
  refundedTooMuch: 'money.refusal.refundAboveCredit',
  /**
   * A store cost paying an outside repair the server has no record of, because the phone's return
   * was refused: the cash left the drawer all the same, so it stands (rules.ts `cashMovedRule`),
   * under the refusal's own key. An owner checks what it was for.
   */
  outsideJobMissing: 'money.refusal.outsideJobNotFound',
} as const;

/** A nota dated more than this many store days before its cost is flagged as old. */
export const NOTA_OLD_DAYS = 2;

/**
 * The counter's changes that put cash into or take it out of a drawer, so can move a count's
 * expected: payments, refunds, cash moves, and a kasbon given or paid back (a Manajer's). An
 * owner's void, supplier payment or month's pay is a decision proven by their approval PIN, so it
 * is not flagged.
 */
export const DRAWER_CHANGING_OPS = [
  MONEY_OP.paymentReceived,
  MONEY_OP.refundPaid,
  MONEY_OP.cashMoved,
  MONEY_OP.kasbonGranted,
  MONEY_OP.kasbonSettled,
] as const;

/**
 * The split follows the cash-fraud rules (product-scope.md): the counter takes payments, moves and
 * counts cash; only owners lower what a customer owes, give back more than was overpaid, cancel a
 * payment or settle a cash difference.
 */
export const MONEY_PERMISSION = {
  /** See the store's money: payments, the drawer, counts and what customers owe. */
  read: 'money.read',
  /** Record a charge, a payment, and give back what a customer overpaid. */
  receive: 'money.receive',
  /** Refund more than a customer overpaid, or lower what they owe (owners). */
  refund: 'money.refund',
  /** Cancel a payment recorded by mistake (owners). */
  voidPayment: 'money.void_payment',
  /** Tick non-cash payments off against the statement (owners, or whom they give it). */
  checkPayments: 'money.check_payments',
  /** Take cash out of the drawer or put it in, with a reason. */
  moveCash: 'money.move_cash',
  countCash: 'money.count_cash',
  /** Settle a counted difference (owners). */
  adjustCash: 'money.adjust_cash',
  /** Let a customer take their goods before paying in full, leaving a debt (owners). */
  extendCredit: 'money.extend_credit',
  /** Store-scoped: the store's own QRIS, EDC and bank accounts. */
  manageAccounts: 'money.manage_accounts',
  /** Tenant-scoped: accounts shared by every store. */
  manageCentralAccounts: 'money.manage_central_accounts',
  /** Tenant-scoped: the categories of store costs and of other money coming in. */
  manageCategories: 'money.manage_categories',
  /** Record money coming into the drawer other than from a customer ("Uang masuk lain"). */
  recordIncome: 'money.record_income',
  /**
   * Record a store cost paid from, or other money received into, a QRIS, card machine or bank
   * account rather than a drawer (owners: no count checks an account, only its bank statement).
   */
  recordAccountMoney: 'money.record_account_money',
} as const;

/**
 * The store's main cash drawer: every store has one, and records name it `cash`. A store may add
 * more drawers ("Laci aksesoris"), each a configured account of kind `drawer` named
 * `account:<id>`. The main drawer's own settings (its name, the roles that use it) are a `drawer`
 * account whose id is the store's id (`drawerAccountId`).
 */
export const CASH_ACCOUNT = 'cash' as const;
const PAYMENT_ACCOUNT_PREFIX = 'account:';

/** The configured account that holds a drawer's settings: the store's id for the main drawer. */
export function drawerAccountId(drawer: string, storeId: string): string | null {
  return drawer === CASH_ACCOUNT ? storeId : paymentAccountIdOf(drawer);
}

/** How records name the drawer whose settings are account `accountId`. */
export function drawerRef(accountId: string, storeId: string): string {
  return accountId === storeId ? CASH_ACCOUNT : paymentAccountRef(accountId);
}

/** The ledger account of a configured payment account. */
export function paymentAccountRef(accountId: string): string {
  return `${PAYMENT_ACCOUNT_PREFIX}${accountId}`;
}

/** The configured payment account an account ref names, or null for the drawer and system codes. */
export function paymentAccountIdOf(ref: string): string | null {
  return ref.startsWith(PAYMENT_ACCOUNT_PREFIX) ? ref.slice(PAYMENT_ACCOUNT_PREFIX.length) : null;
}

/** How a method's fee for a day stands in the owners' book (`money_owner_entries.kind`). */
export const BANK_FEE_KIND = 'bank_fee' as const;

/** Entry kinds that move money for another module's record (payouts.ts). */
export const PAYOUT_KINDS = [
  'supplier_paid',
  'gudang_paid',
  'kasbon_granted',
  'kasbon_settled',
  'salary_paid',
  'supplier_refunded',
] as const;

/** Which way each such record moves the account it names: out of it, or into it. */
export const PAYOUT_DIRECTION = {
  supplier_paid: 'out',
  gudang_paid: 'out',
  kasbon_granted: 'out',
  kasbon_settled: 'in',
  salary_paid: 'out',
  supplier_refunded: 'in',
} as const satisfies Readonly<Record<(typeof PAYOUT_KINDS)[number], 'in' | 'out'>>;

/**
 * The ledger's own accounts. A line on `receivable` names its document, so one document's balance
 * is a sum: positive while the customer owes, negative while they have paid ahead (a DP).
 * The stock and purchasing accounts are reserved for that module, which posts through here too.
 */
export const SYSTEM_ACCOUNT = {
  receivable: 'receivable',
  serviceRevenue: 'service_revenue',
  cancelFeeRevenue: 'cancel_fee_revenue',
  /**
   * A down payment the store keeps because an owner let the phone go (Lepas HP). The server
   * charges it, so the DP stops standing as money paid ahead.
   */
  keptDepositRevenue: 'kept_deposit_revenue',
  /** Goods sold at the counter (sales). */
  salesRevenue: 'sales_revenue',
  /**
   * Paying from money a customer left with the store ("Titipan"): the payment method a sale names
   * when it is paid out of the customer's deposit. Its lines move the money between the deposit's
   * document and the sale's on `receivable`; nothing posts to an account of this name.
   */
  customerDeposits: 'customer_deposits',
  /**
   * "Tukar barang": the value of pieces brought back, moved from the sale they came from (a refund
   * through this) to the sale of the goods taken instead (a payment through this). Both stand in
   * one command, so the account comes back to nothing and no drawer or bank is touched.
   */
  exchangedSale: 'exchanged_sale',
  /** What owners took off customers' bills after they were charged (contra revenue). */
  revenueAdjustment: 'revenue_adjustment',
  cashOverShort: 'cash_over_short',
  ownerDraw: 'owner_draw',
  ownerCapital: 'owner_capital',
  expense: 'expense',
  /** Supplies bought for repair work (categories.ts `REPAIR_SUPPLIES_CATEGORY`). */
  repairSupplies: 'repair_supplies',
  /** Store costs paid for months still to come (cost-months.ts). */
  prepaidCosts: 'prepaid_costs',
  /** Kasbon out to staff, still owed back. */
  staffAdvances: 'staff_advances',
  /** Salaries and commission paid, with what was held back of them for kasbon. */
  salaries: 'salaries',
  /** Money that came in other than from a customer: scrap sold, a supplier's cashback. */
  otherIncome: 'other_income',
  // Reserved for parts, stock and purchasing.
  inventory: 'inventory',
  partsOnOrder: 'parts_on_order',
  cogs: 'cogs',
  payable: 'payable',
  /** What a store owes its Gudang for parts sent at harga kirim. */
  gudangPayable: 'gudang_payable',
  purchaseReturns: 'purchase_returns',
  /** What banks and providers kept of QRIS and card payments (bank-fees.ts). */
  bankFees: 'bank_fees',
  // The owners' guided entries (books.ts).
  /** Equipment at what it cost; what it has worn down is read from its months of use. */
  equipment: 'equipment',
  /** What is still owed on loans. */
  loanPayable: 'loan_payable',
  /** Interest paid on loans. */
  interest: 'interest',
  /** PPh final paid (books.ts). */
  incomeTax: 'income_tax',
  /** What the business held and owed when Bolusi started: the other side of an opening entry. */
  openingBalance: 'opening_balance',
} as const;

/**
 * The document money a customer leaves with a store sits on ("Titipan uang"): one per customer per
 * store, its id the customer's. Paid in like a DP that is never charged, given back by refund, and
 * spent on a sale through `SYSTEM_ACCOUNT.customerDeposits`.
 */
export const DEPOSIT_DOCUMENT_KIND = 'customer_deposit' as const;

/** A customer's deposit document, as money records name it: never by the customer's name. */
export function depositDocument(customerId: string): {
  readonly kind: typeof DEPOSIT_DOCUMENT_KIND;
  readonly id: string;
  readonly label: string;
} {
  return { kind: DEPOSIT_DOCUMENT_KIND, id: customerId, label: 'Titipan' };
}

/** The revenue accounts a charge may credit. */
export const REVENUE_ACCOUNTS = [
  SYSTEM_ACCOUNT.serviceRevenue,
  SYSTEM_ACCOUNT.cancelFeeRevenue,
  SYSTEM_ACCOUNT.keptDepositRevenue,
  SYSTEM_ACCOUNT.salesRevenue,
] as const;
export type RevenueAccount = (typeof REVENUE_ACCOUNTS)[number];

/**
 * What a charge may credit: a revenue account, or the opening balance for what a customer already
 * owed before the store started with Bolusi (never revenue of any month here).
 */
export const CHARGE_ACCOUNTS = [...REVENUE_ACCOUNTS, SYSTEM_ACCOUNT.openingBalance] as const;
export type ChargeAccount = (typeof CHARGE_ACCOUNTS)[number];

/** The places other than cash a customer pays through. */
export const PAYMENT_ACCOUNT_KINDS = ['qris', 'edc', 'transfer'] as const;
export type PaymentAccountKind = (typeof PAYMENT_ACCOUNT_KINDS)[number];

/** A store's extra cash drawer (or the main drawer's settings): always the store's own. */
export const DRAWER_KIND = 'drawer' as const;
/** What a configured account is: a payment method, or a cash drawer. */
export const MONEY_ACCOUNT_KINDS = [...PAYMENT_ACCOUNT_KINDS, DRAWER_KIND] as const;
export type MoneyAccountKind = (typeof MONEY_ACCOUNT_KINDS)[number];
/** The most roles one drawer may name. */
export const MAX_DRAWER_ROLES = 50;

/**
 * What an owner found for a payment on the statement. `missing` stays flagged, with who took the
 * payment, until the payment is voided or checked again as `matched`.
 */
export const PAYMENT_CHECK_OUTCOMES = ['matched', 'missing'] as const;
/** The most payments one "Cocok" answers for: a push request holds 1024 ops. */
export const MAX_CHECKED_AT_ONCE = 1_000;
export type PaymentCheckOutcome = (typeof PAYMENT_CHECK_OUTCOMES)[number];

/**
 * Who confirmed a payment on their side, in records made while Bolusi took QRIS through Xendit; such a
 * payment needs no check against a statement.
 */
export const PAYMENT_PROVIDERS = ['xendit'] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

/** EDC slips carry an approval code, the one thing that ties the payment to the bank's record. */
export function referenceRequired(kind: PaymentAccountKind | 'cash' | 'deposit'): boolean {
  return kind === 'edc';
}

/**
 * Why cash leaves or enters a drawer other than a sale or refund, in the order a form offers them,
 * money out first: `withdrawal` an owner takes the takings ("Setor ke pemilik"), `expense` a small
 * store cost, `deposit` cash paid into one of the store's bank accounts, `transfer` cash moved to
 * another of the store's drawers ("Pindah laci"), `float` change money put in, `income` money that
 * came in other than from a customer ("Uang masuk lain").
 */
export const CASH_MOVE_KINDS = [
  'withdrawal',
  'expense',
  'deposit',
  'transfer',
  'float',
  'income',
] as const;
export type CashMoveKind = (typeof CASH_MOVE_KINDS)[number];
/** A cash move into a drawer out of an account (`money.bank_cash_taken`), beside those of the form. */
export const FROM_BANK = 'from_bank' as const;
/** How a cash move stands in Kas's book (`money_entries.sub_kind`). */
export type CashEntryKind = CashMoveKind | typeof FROM_BANK;

/** The kinds `money.cash_moved` v1 knew. */
export const CASH_MOVE_KINDS_V1 = [
  'withdrawal',
  'expense',
  'deposit',
  'float',
  'transfer',
] as const;

/**
 * The moves that take money out of the business: for the owner, or a store cost. An owner's own is
 * their decision, proven by their approval PIN. Of everyone else's, a store cost is held to the
 * store's limit for a day (rules.ts `requireCashOutAllowed`); drawer cash for the owner is not,
 * since an owner confirms it in Perlu dicek afterwards ("Sudah terima", owner decision 2026-12-31).
 * A bank deposit ("Setor ke bank") is not one: its cash stays the store's and waits in Cek catatan
 * bank until the owner finds it on the statement (owner decision 2026-12-09).
 */
export const CASH_OUT_KINDS = ['withdrawal', 'expense'] as const satisfies readonly CashMoveKind[];

/**
 * The kinds a cash-out request was ever asked for. A deposit was one until 2026-12-09 and drawer
 * cash for the owner until 2026-12-31: a stored request still reads, and the approval kind treats a
 * waiting one as closed (approval-kinds.ts).
 */
export const CASH_OUT_REQUEST_KINDS = [
  ...CASH_OUT_KINDS,
  'deposit',
] as const satisfies readonly CashMoveKind[];

export function isCashOut(kind: string): boolean {
  return (CASH_OUT_KINDS as readonly string[]).includes(kind);
}

/** What one person spends on a store's costs in a day without asking, until its owner sets it. */
export const DEFAULT_COST_LIMIT = 500_000;

/** Whether a move takes cash out of the drawer (all but change money put in and other income). */
export function movesOut(kind: CashEntryKind): boolean {
  return kind !== 'float' && kind !== 'income' && kind !== FROM_BANK;
}

/** Which way the money of a cash move goes, as the phone's "Uang keluar" and "Uang masuk" open it. */
export type MoveDirection = 'out' | 'in';

/** The cash moves that name a category, each from its own list. */
export const CATEGORY_KINDS = ['expense', 'income'] as const;
export type CategoryKind = (typeof CATEGORY_KINDS)[number];
export function hasCategory(kind: CashEntryKind): kind is CategoryKind {
  return kind === 'expense' || kind === 'income';
}

/**
 * The moves an owner may make through a bank account instead of a drawer: a store cost, other
 * income, and the owner's own money out of the business or into it.
 */
export function goesThroughAccount(kind: CashEntryKind): boolean {
  return hasCategory(kind) || kind === 'withdrawal' || kind === 'float';
}
export const MAX_CATEGORIES = 50;
export const MAX_CATEGORY_NAME = 40;

/** The largest rupiah amount one money record may carry. */
export const MAX_AMOUNT = 1_000_000_000_000;
/** The most of a statement line's words that is kept with the record made from it. */
export const MAX_BANK_LINE = 200;
export const MAX_REASON = 500;

/** "Lainnya" on the category choices: a record with no category. Never a category's id. */
export const OTHER_CATEGORY = 'other';
export const MAX_REFERENCE = 100;
export const MAX_DOCUMENT_LABEL = 80;
export const MAX_ACCOUNT_NAME = 60;
/** A bank account's number: digits alone. */
export const BANK_NUMBER = /^\d{6,20}$/;
export const MAX_BANK_HOLDER = 100;

/**
 * The reason a refund made at handover records: a code, so the history reads it in each reader's
 * language (`historyLine`) rather than in the words of the device that saved it.
 */
export const HANDOVER_REFUND_REASON = 'handover_refund';

/**
 * The entries that settle a deposit found missing, in the bank or by the owner it was handed to,
 * naming it as their related entry: a kasbon for whoever deposited it, or the loss written off.
 * While one stands (not voided), the deposit is settled and leaves Cek catatan bank or Perlu dicek;
 * a kasbon cancelled later opens it again.
 */
export const DEPOSIT_SETTLING_KINDS = ['kasbon_granted', 'deposit_loss_recorded'] as const;

/**
 * Where money paid out for a person comes from when no drawer or bank of the store gives it: the
 * owner's pocket, what was owed before Bolusi, or cash said to have reached the owner. Owners only.
 */
export function movesNoStoreMoney(account: string): boolean {
  return (
    account === SYSTEM_ACCOUNT.ownerCapital ||
    account === SYSTEM_ACCOUNT.openingBalance ||
    account === SYSTEM_ACCOUNT.ownerDraw
  );
}

/** Cash handed to the owner ("Setor ke pemilik") out of the store, which an owner says they got. */
export function handedToOwner(entry: { readonly kind: string; readonly subKind: string | null }) {
  return entry.kind === 'cash_moved' && entry.subKind === 'withdrawal';
}

/**
 * The account a settling entry takes the money off: the bank a missing deposit was said to be in,
 * or what the owner was said to have taken for cash that never reached them.
 */
export function settledFrom(entry: {
  readonly kind: string;
  readonly subKind: string | null;
  readonly account: string | null;
}): string | null {
  return handedToOwner(entry) ? SYSTEM_ACCOUNT.ownerDraw : entry.account;
}

/** Ways a payment or refund goes that move no money in or out of the store. */
export const NO_MONEY_ACCOUNTS: readonly string[] = [
  SYSTEM_ACCOUNT.customerDeposits,
  SYSTEM_ACCOUNT.exchangedSale,
];

/** What a cash count does to its drawer (drawer-shift.ts). */
export const COUNT_SHIFTS = ['open', 'close', 'handover'] as const;
export type CountShift = (typeof COUNT_SHIFTS)[number];

/** What an entry is, on its row: the op type without the module prefix. */
export const ENTRY_KINDS = [
  'charge_recorded',
  'charge_reduced',
  'payment_received',
  'refund_paid',
  'cash_moved',
  'cash_counted',
  'cash_adjusted',
  'card_settled',
  'supplier_paid',
  'gudang_paid',
  'kasbon_granted',
  'kasbon_settled',
  'salary_paid',
  'supplier_refunded',
  'deposit_loss_recorded',
  'deposit_opened',
] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

/** The money decisions an owner may hand out through an approval request (approval-kinds.ts). */
export const MONEY_APPROVAL_KIND = {
  /** Cancelling a payment recorded by mistake, asked from Kas. */
  voidPayment: 'money.voidPayment',
  /** Giving money back beyond a manager's limit, asked from the servisan. */
  refund: 'money.refund',
  /** Lowering a bill beyond a manager's limit, asked from the servisan. */
  reduceCharge: 'money.reduceCharge',
  /** A store cost above the store's limit for a day, asked from Kas. */
  cashOut: 'money.cashOut',
} as const;
