// The `money` projection appliers and table manifests.
//
// Each money record is its own entity (`money_entry`), so an entry's row and its lines re-fold
// together; a void is a second op on the same entity, adding reversing lines rather than deleting
// any, so the books keep both. Configured accounts are the `money_account` entity.
//
// Appliers never throw on business surprises concurrency can produce (two owners voiding one
// payment): the rules refuse those, and the fold accepts whatever the server accepted.
import type { ProjectionApplier, ProjectionOperation, ProjectionTableManifest } from '@bolusi/core';
import { sql } from 'kysely';

import {
  CASH_ACCOUNT,
  FROM_BANK,
  DRAWER_KIND,
  MONEY_ACCOUNT_ENTITY,
  MONEY_CATEGORIES_ENTITY,
  MONEY_ENTRY_ENTITY,
  MONEY_MODULE_ID,
  MONEY_OWNER_ENTRY_ENTITY,
  MONEY_OP,
  SYSTEM_ACCOUNT,
  paymentAccountIdOf,
  type EntryKind,
} from './constants.js';
import type { MoneyDocument } from './documents.js';
import {
  bookAccountOf,
  bookPostings,
  isBookKind,
  LOAN_DOCUMENT,
  type BookRecorded,
} from './books.js';
import { recordTimes } from './late.js';
import { depositThatPaid } from './deposits.js';
import { postingsFor, reversalOf, type Posting } from './postings.js';
import type { PayoutKind } from './payouts.js';
import type { MoneyDatabase } from './schema.js';
import { canonicalJson } from '../shared/canonical-json.js';

type Db = Parameters<ProjectionApplier<MoneyDatabase>>[0];

// ── table manifests (column order = DDL order) ─────────────────────────────────────────────────

export const moneyAccountsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    kind: 'text',
    name: 'text',
    active: 'integer',
    store_ids_json: 'text',
    role_ids_json: 'text',
    cash_out_limit: 'integer',
    created_at: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: MONEY_ACCOUNT_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 2,
};

export const moneyEntriesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    kind: 'text',
    document_kind: 'text',
    document_id: 'text',
    document_label: 'text',
    account: 'text',
    amount: 'integer',
    sub_kind: 'text',
    reference: 'text',
    reason: 'text',
    tendered: 'integer',
    related_entry_id: 'text',
    drawer: 'text',
    created_by: 'text',
    created_at: 'integer',
    voided_by: 'text',
    voided_at: 'integer',
    void_reason: 'text',
    provider: 'text',
    checked_outcome: 'text',
    checked_by: 'text',
    checked_at: 'integer',
    category: 'text',
    receipt_json: 'text',
    first_counted: 'integer',
    expected_seen: 'integer',
  },
  primaryKey: ['id'],
  entityType: MONEY_ENTRY_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 3,
};

export const moneyLinesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    entry_id: 'text',
    account: 'text',
    document_kind: 'text',
    document_id: 'text',
    debit: 'integer',
    credit: 'integer',
    at: 'integer',
  },
  primaryKey: ['id'],
  entityType: MONEY_ENTRY_ENTITY,
  entityIdColumn: 'entry_id',
  projectionVersion: 1,
};

export const moneyOwnerEntriesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    kind: 'text',
    account: 'text',
    amount: 'integer',
    name: 'text',
    life_months: 'integer',
    interest: 'integer',
    loan_id: 'text',
    created_by: 'text',
    created_at: 'integer',
    voided_by: 'text',
    voided_at: 'integer',
    void_reason: 'text',
    to_account: 'text',
    move_id: 'text',
  },
  primaryKey: ['id'],
  entityType: MONEY_OWNER_ENTRY_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const moneyOwnerLinesTable: ProjectionTableManifest = {
  ...moneyLinesTable,
  entityType: MONEY_OWNER_ENTRY_ENTITY,
};

export const moneyCategoriesTable: ProjectionTableManifest = {
  columns: {
    tenant_id: 'text',
    kind: 'text',
    items_json: 'text',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['tenant_id', 'kind'],
  entityType: MONEY_CATEGORIES_ENTITY,
  entityIdColumn: 'tenant_id',
  projectionVersion: 1,
};

// ── helpers ────────────────────────────────────────────────────────────────────────────────────

function storeIdOf(op: ProjectionOperation): string {
  if (op.storeId === null) {
    throw new Error(`money applier: ${op.type} on ${op.entityId} has a null storeId`);
  }
  return op.storeId;
}

function payloadOf<T>(op: ProjectionOperation): T {
  return op.payload as unknown as T;
}

function entryKindOf(op: ProjectionOperation): EntryKind {
  if (op.type === MONEY_OP.bankCashTaken) return 'cash_moved';
  // It settles the drawer's first count.
  if (op.type === MONEY_OP.drawerOpened) return 'cash_adjusted';
  // Goods swapped take their value off a sale as any reduction does.
  if (op.type === MONEY_OP.chargeExchanged) return 'charge_reduced';
  return op.type.slice(MONEY_MODULE_ID.length + 1) as EntryKind;
}

async function insertLines(
  db: Db,
  op: ProjectionOperation,
  postings: readonly Posting[],
  document: MoneyDocument | null,
  idPrefix: string,
  at: number = op.timestamp,
  table: 'moneyLines' | 'moneyOwnerLines' = 'moneyLines',
): Promise<void> {
  if (postings.length === 0) return;
  await db
    .insertInto(table)
    .values(
      postings.map((p, n) => ({
        id: `${idPrefix}:${n}`,
        tenantId: op.tenantId,
        storeId: storeIdOf(op),
        entryId: op.entityId,
        account: p.account,
        documentKind: (p.document ?? document)?.kind ?? null,
        documentId: (p.document ?? document)?.id ?? null,
        debit: p.debit,
        credit: p.credit,
        at,
      })),
    )
    .execute();
  if (table === 'moneyOwnerLines') return;
  for (const account of new Set(postings.map((p) => p.account))) {
    if (account === CASH_ACCOUNT || paymentAccountIdOf(account) !== null) {
      await restateOpening(db, storeIdOf(op), account, at);
    }
  }
}

/**
 * A drawer's opening money is what its first count found less what the drawer had taken before it.
 * A payment from before that count that arrives after it was in the drawer when it was counted, so
 * the opening money comes down by it, in whatever order the two came in.
 */
async function restateOpening(db: Db, storeId: string, drawer: string, at: number): Promise<void> {
  const opening = await db
    .selectFrom('moneyEntries as e')
    .innerJoin('moneyEntries as c', (join) =>
      // Only opening money is recorded with its count, in one command.
      join.onRef('c.id', '=', 'e.relatedEntryId').onRef('c.createdAt', '=', 'e.createdAt'),
    )
    .select(['e.id', 'e.amount', 'e.createdAt', 'c.amount as counted'])
    .where('e.storeId', '=', storeId)
    .where('e.kind', '=', 'cash_adjusted')
    .where('e.drawer', '=', drawer)
    .where('e.createdAt', '>=', at)
    .executeTakeFirst();
  if (opening === undefined) return;
  const before = await db
    .selectFrom('moneyLines')
    .select(sql<string | number>`COALESCE(SUM(debit - credit), 0)`.as('held'))
    .where('storeId', '=', storeId)
    .where('account', '=', drawer)
    .where('at', '<', opening.createdAt)
    .executeTakeFirst();
  const amount = Math.max(0, Number(opening.counted) - Number(before?.held ?? 0));
  if (amount === Number(opening.amount)) return;
  await db.updateTable('moneyEntries').set({ amount }).where('id', '=', opening.id).execute();
  await db
    .updateTable('moneyLines')
    .set({ debit: amount })
    .where('entryId', '=', opening.id)
    .where('account', '=', drawer)
    .execute();
  await db
    .updateTable('moneyLines')
    .set({ credit: amount })
    .where('entryId', '=', opening.id)
    .where('account', '=', SYSTEM_ACCOUNT.openingBalance)
    .execute();
}

interface EntryPayload {
  /** The earlier day it moved, when recorded late (late.ts). */
  readonly on?: string | null;
  /** The statement line it was recorded from. */
  readonly bankLine?: string | null;
  readonly document?: MoneyDocument;
  readonly amount: number;
  readonly account?: string | null;
  readonly kind?: string;
  readonly reference?: string | null;
  readonly reason?: string | null;
  readonly note?: string;
  readonly tendered?: number | null;
  readonly countId?: string | null;
  readonly replaces?: string;
  /** The deposit a write-off takes off the bank's book. */
  readonly deposit?: string;
  /** The sale the value of goods brought back moves to ("Tukar barang"). */
  readonly exchangeTo?: string;
  /** The outside technician's repair a store cost pays. */
  readonly outsideJob?: string | null;
  readonly drawer?: string;
  readonly provider?: string;
  readonly category?: string | null;
  readonly receipt?: object | null;
  readonly firstCounted?: number | null;
  readonly checkedCount?: string | null;
  readonly expectedSeen?: number | null;
  /** When the count an adjustment settles was made (v3). */
  readonly countedAt?: number;
  /** How much of an adjustment the drawer already held before Bolusi (v4). */
  readonly opening?: number;
  /** The customer whose deposit a payment or refund through `customerDeposits` moves. */
  readonly depositOf?: string;
}

/** The account an entry moved money through, as its payload names it. */
function entryAccount(kind: EntryKind, payload: EntryPayload): string | null {
  return kind === 'cash_counted' ? null : (payload.account ?? null);
}

/**
 * What a reduction takes off: goods sold come off sales revenue, so a cancelled or returned sale
 * leaves Penjualan in Laba rugi; a bon from before Bolusi comes off the opening balance; anything else (a servisan's price drop) is a revenue adjustment,
 * as before. Read from the document's own charge, so every module's charges reduce the same way.
 */
async function reducedAccount(
  db: Db,
  op: ProjectionOperation,
  document: MoneyDocument | null,
): Promise<string | null> {
  if (document === null) return null;
  const charge = await db
    .selectFrom('moneyEntries')
    .select('account')
    .where('storeId', '=', storeIdOf(op))
    .where('kind', '=', 'charge_recorded')
    .where('documentKind', '=', document.kind)
    .where('documentId', '=', document.id)
    .orderBy('createdAt')
    .executeTakeFirst();
  // A bon from before Bolusi taken off comes off the opening balance it was charged to.
  return charge?.account === SYSTEM_ACCOUNT.salesRevenue ||
    charge?.account === SYSTEM_ACCOUNT.openingBalance
    ? charge.account
    : null;
}

/**
 * The drawer a cash move or count names (the main one when it names none), or that the count an
 * adjustment settles was of. Null for every other record: a payment's drawer is its account.
 */
async function entryDrawer(
  db: Db,
  op: ProjectionOperation,
  kind: EntryKind,
  payload: EntryPayload,
): Promise<string | null> {
  if (kind === 'cash_moved' || kind === 'cash_counted') return payload.drawer ?? CASH_ACCOUNT;
  if (kind !== 'cash_adjusted') return null;
  // v2 names its drawer. A v1 adjustment's is its count's, so it folds right only after the count.
  if (payload.drawer !== undefined) return payload.drawer;
  return (await settledCount(db, op, payload))?.drawer ?? CASH_ACCOUNT;
}

/** The count an adjustment settles, as this store recorded it, or undefined if it names none. */
async function settledCount(db: Db, op: ProjectionOperation, payload: EntryPayload) {
  if (payload.countId === null || payload.countId === undefined) return undefined;
  return db
    .selectFrom('moneyEntries')
    .select('drawer')
    .where('id', '=', payload.countId)
    .where('storeId', '=', storeIdOf(op))
    .where('kind', '=', 'cash_counted')
    .executeTakeFirst();
}

/**
 * When a record's lines stand in the book: a cash short or over (v3) on the day of the count it
 * settles, however much later the owner settles it (Joseph 2026-12-10); a record entered late on
 * the day it names (late.ts); every other when it was made.
 */
function linesAt(op: ProjectionOperation, payload: EntryPayload): number {
  return payload.countedAt ?? recordTimes(op.timestamp, payload.on).createdAt;
}

// ── appliers ───────────────────────────────────────────────────────────────────────────────────

/** Every record but a void: one entry row and its balanced lines. */
export const entryRecordedApplier: ProjectionApplier<MoneyDatabase> = async (db, op) => {
  const kind = entryKindOf(op);
  const payload = payloadOf<EntryPayload>(op);
  // A count's figure is what was counted; a cash move's kind sits in `subKind`.
  const amount =
    kind === 'cash_counted' ? payloadOf<{ counted: number }>(op).counted : payload.amount;
  const subKind =
    op.type === MONEY_OP.bankCashTaken
      ? FROM_BANK
      : kind === 'cash_moved'
        ? (payload.kind ?? null)
        : null;
  const document = payload.document ?? null;
  const account =
    kind === 'charge_reduced'
      ? await reducedAccount(db, op, document)
      : entryAccount(kind, payload);
  const drawer = await entryDrawer(db, op, kind, payload);
  await db
    .insertInto('moneyEntries')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: storeIdOf(op),
      kind,
      documentKind: document?.kind ?? null,
      documentId: document?.id ?? null,
      documentLabel: document?.label ?? null,
      account,
      amount,
      subKind,
      reference: payload.reference ?? payload.bankLine ?? null,
      reason: payload.reason ?? payload.note ?? null,
      tendered: payload.tendered ?? null,
      // The count an adjustment settles, the payment one replaces, the check a count follows.
      // The deposit a write-off settles, the sale an exchange's value moves to, the outside repair
      // a store cost pays.
      relatedEntryId:
        payload.countId ??
        payload.replaces ??
        payload.checkedCount ??
        payload.deposit ??
        payload.exchangeTo ??
        payload.outsideJob ??
        null,
      drawer,
      createdBy: op.userId,
      ...recordTimes(op.timestamp, payload.on),
      voidedBy: null,
      voidedAt: null,
      voidReason: null,
      provider: payload.provider ?? null,
      checkedOutcome: null,
      checkedBy: null,
      checkedAt: null,
      category: kind === 'cash_moved' ? (payload.category ?? null) : null,
      receiptJson:
        (kind === 'cash_moved' || kind === 'card_settled') && payload.receipt != null
          ? canonicalJson(payload.receipt)
          : null,
      firstCounted: kind === 'cash_counted' ? (payload.firstCounted ?? null) : null,
      expectedSeen: kind === 'cash_counted' ? (payload.expectedSeen ?? null) : null,
    })
    .execute();
  await insertLines(
    db,
    op,
    postingsFor({
      kind,
      amount,
      account,
      subKind,
      drawer,
      opening: op.type === MONEY_OP.drawerOpened ? amount : (payload.opening ?? 0),
      // Given back through "Titipan": to the deposit that paid the document.
      depositOf:
        kind === 'refund_paid' && account === SYSTEM_ACCOUNT.customerDeposits && document !== null
          ? await depositThatPaid(db, storeIdOf(op), document)
          : (payload.depositOf ?? null),
    }),
    document,
    op.entityId,
    linesAt(op, payload),
  );
};

/**
 * The lines a record posted, as they stand: a void turns exactly these around, each on its own
 * document (a payment from a deposit names the deposit on one of them).
 */
async function recordedLines(db: Db, entryId: string): Promise<Posting[]> {
  const rows = await db
    .selectFrom('moneyLines')
    .select(['id', 'account', 'debit', 'credit', 'documentKind', 'documentId'])
    .where('entryId', '=', entryId)
    .orderBy('id')
    .execute();
  const own = new RegExp(`^${entryId}:\\d+$`);
  return rows
    .filter((row) => own.test(row.id))
    .map((row) => ({
      account: row.account,
      debit: Number(row.debit),
      credit: Number(row.credit),
      ...(row.documentKind === null || row.documentId === null
        ? {}
        : { document: { kind: row.documentKind, id: row.documentId } }),
    }));
}

/**
 * A record cancelled by an owner: marked voided, and its lines reversed. A payment's reversal is
 * dated now, when the customer's balance went back up. A cash move's is dated with the move, as if
 * it was never recorded, so a count made after the mistake reads right again. A second void of the
 * same record (two owners, offline) changes nothing; the first stands.
 */
function voidedApplier(
  kind: 'payment_received' | 'cash_moved' | 'deposit_opened' | 'card_settled' | PayoutKind,
  datedWith: 'void' | 'entry',
): ProjectionApplier<MoneyDatabase> {
  return async (db, op) => {
    const { reason } = payloadOf<{ reason: string }>(op);
    const entry = await db
      .selectFrom('moneyEntries')
      .selectAll()
      .where('id', '=', op.entityId)
      .where('storeId', '=', storeIdOf(op))
      .executeTakeFirst();
    if (entry === undefined || entry.voidedBy !== null || entry.kind !== kind) return;
    await db
      .updateTable('moneyEntries')
      .set({ voidedBy: op.userId, voidedAt: op.timestamp, voidReason: reason })
      .where('id', '=', op.entityId)
      .execute();
    const postings = await recordedLines(db, op.entityId);
    await insertLines(
      db,
      op,
      reversalOf(postings),
      null,
      `${op.entityId}:void`,
      datedWith === 'entry' ? Number(entry.createdAt) : op.timestamp,
    );
  };
}

export const paymentVoidedApplier = voidedApplier('payment_received', 'void');
/** An opening deposit entered by mistake: as if never recorded. */
export const depositOpeningVoidedApplier = voidedApplier('deposit_opened', 'entry');
export const cashMoveVoidedApplier = voidedApplier('cash_moved', 'entry');
export const cardSettlementVoidedApplier = voidedApplier('card_settled', 'entry');

/** A slip read again: the new total and photo stand, and the first total stays beside them. */
export const cardSettlementCorrectedApplier: ProjectionApplier<MoneyDatabase> = async (db, op) => {
  const { amount, receipt } = payloadOf<{ amount: number; receipt: object }>(op);
  const entry = await db
    .selectFrom('moneyEntries')
    .select(['amount', 'firstCounted'])
    .where('id', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .where('kind', '=', 'card_settled')
    .where('voidedBy', 'is', null)
    .executeTakeFirst();
  if (entry === undefined) return;
  await db
    .updateTable('moneyEntries')
    .set({
      amount,
      receiptJson: canonicalJson(receipt),
      firstCounted: entry.firstCounted ?? (Number(entry.amount) === amount ? null : entry.amount),
    })
    .where('id', '=', op.entityId)
    .execute();
};
/**
 * As a cash move's: a supplier payment, kasbon or payout cancelled was a mistake, so the money never
 * moved.
 */
export const payoutVoidedApplier = (kind: PayoutKind): ProjectionApplier<MoneyDatabase> =>
  voidedApplier(kind, 'entry');

/** A payout into the owners' book (payouts.ts): the entry and its lines, as a shared one's. */
export const ownerPayoutApplier =
  (kind: PayoutKind): ProjectionApplier<MoneyDatabase> =>
  async (db, op) => {
    const { amount, account } = payloadOf<{ amount: number; account: string }>(op);
    await db
      .insertInto('moneyOwnerEntries')
      .values({
        id: op.entityId,
        tenantId: op.tenantId,
        storeId: storeIdOf(op),
        kind,
        account,
        amount,
        createdBy: op.userId,
        createdAt: op.timestamp,
        voidedBy: null,
        voidedAt: null,
        voidReason: null,
      })
      .execute();
    const postings = postingsFor({ kind, amount, account, subKind: null });
    await insertLines(db, op, postings, null, op.entityId, op.timestamp, 'moneyOwnerLines');
  };

/** That payout cancelled: marked, and its lines reversed as of the payout, as a shared one's. */
export const ownerPayoutVoidedApplier =
  (kind: PayoutKind): ProjectionApplier<MoneyDatabase> =>
  async (db, op) => {
    const { reason } = payloadOf<{ reason: string }>(op);
    const entry = await db
      .selectFrom('moneyOwnerEntries')
      .selectAll()
      .where('id', '=', op.entityId)
      .where('storeId', '=', storeIdOf(op))
      .executeTakeFirst();
    if (entry === undefined || entry.voidedBy !== null || entry.kind !== kind) return;
    await db
      .updateTable('moneyOwnerEntries')
      .set({ voidedBy: op.userId, voidedAt: op.timestamp, voidReason: reason })
      .where('id', '=', op.entityId)
      .execute();
    const postings = postingsFor({
      kind,
      amount: Number(entry.amount),
      account: entry.account,
      subKind: null,
    });
    await insertLines(
      db,
      op,
      reversalOf(postings),
      null,
      `${op.entityId}:void`,
      Number(entry.createdAt),
      'moneyOwnerLines',
    );
  };

/** A loan's lines name it, so what is still owed on it is a sum (books.ts). */
function loanDocument(entry: {
  kind: string;
  id: string;
  loanId: string | null;
  name: string | null;
}) {
  const id = entry.kind === 'loan_received' ? entry.id : entry.loanId;
  return id === null ? null : { kind: LOAN_DOCUMENT, id, label: entry.name ?? '' };
}

/** A guided entry into the owners' book (books.ts): the entry and its lines. */
export const bookRecordedApplier: ProjectionApplier<MoneyDatabase> = async (db, op) => {
  const payload = payloadOf<BookRecorded>(op);
  const account = bookAccountOf(payload.source);
  const entry = {
    id: op.entityId,
    kind: payload.kind,
    name: payload.name ?? null,
    loanId: payload.loanId ?? null,
  };
  const interest = payload.interest ?? 0;
  const times = recordTimes(op.timestamp, payload.on);
  await db
    .insertInto('moneyOwnerEntries')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: storeIdOf(op),
      kind: payload.kind,
      account,
      amount: payload.amount,
      name: entry.name,
      lifeMonths: payload.lifeMonths ?? null,
      interest: payload.interest ?? null,
      loanId: entry.loanId,
      createdBy: op.userId,
      ...times,
      voidedBy: null,
      voidedAt: null,
      voidReason: null,
    })
    .execute();
  const postings = bookPostings({ kind: payload.kind, account, amount: payload.amount, interest });
  await insertLines(
    db,
    op,
    postings,
    loanDocument(entry),
    op.entityId,
    times.createdAt,
    'moneyOwnerLines',
  );
};

/** That entry cancelled as a mistake: marked, and its lines reversed as of the entry. */
export const bookVoidedApplier: ProjectionApplier<MoneyDatabase> = async (db, op) => {
  const { reason } = payloadOf<{ reason: string }>(op);
  const entry = await db
    .selectFrom('moneyOwnerEntries')
    .selectAll()
    .where('id', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .executeTakeFirst();
  if (entry === undefined || entry.voidedBy !== null || !isBookKind(entry.kind)) return;
  await db
    .updateTable('moneyOwnerEntries')
    .set({ voidedBy: op.userId, voidedAt: op.timestamp, voidReason: reason })
    .where('id', '=', op.entityId)
    .execute();
  const postings = bookPostings({
    kind: entry.kind,
    account: entry.account,
    amount: Number(entry.amount),
    interest: Number(entry.interest ?? 0),
  });
  await insertLines(
    db,
    op,
    reversalOf(postings),
    loanDocument(entry),
    `${op.entityId}:void`,
    Number(entry.createdAt),
    'moneyOwnerLines',
  );
};

/**
 * A payment, a bank deposit or a card settlement ticked off against the statement: the latest check stands, and a
 * null one takes the answer back. A check on a payment this
 * store does not have changes nothing; the rule refuses it.
 */
export const paymentCheckedApplier: ProjectionApplier<MoneyDatabase> = async (db, op) => {
  const { outcome } = payloadOf<{ outcome: string | null }>(op);
  await db
    .updateTable('moneyEntries')
    .set(
      outcome === null
        ? { checkedOutcome: null, checkedBy: null, checkedAt: null }
        : { checkedOutcome: outcome, checkedBy: op.userId, checkedAt: op.timestamp },
    )
    .where('id', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .where((eb) =>
      eb.or([
        eb('kind', 'in', ['payment_received', 'card_settled']),
        eb.and([eb('kind', '=', 'cash_moved'), eb('subKind', '=', 'deposit')]),
      ]),
    )
    .execute();
};

/**
 * A kasbon made of a deposit found missing: its money names the deposit, which then reads as
 * settled while the kasbon stands (`depositSettlement`, rules.ts).
 */
export const depositKasbonRecordedApplier: ProjectionApplier<MoneyDatabase> = async (db, op) => {
  const { deposit } = payloadOf<{ deposit: string }>(op);
  await db
    .updateTable('moneyEntries')
    .set({ relatedEntryId: deposit })
    .where('id', '=', op.entityId)
    .where('storeId', '=', storeIdOf(op))
    .where('kind', '=', 'kasbon_granted')
    .execute();
};

/** A store's own account, or a central one: the latest save is the account. */
export const accountSavedApplier: ProjectionApplier<MoneyDatabase> = async (db, op) => {
  const payload = payloadOf<{
    kind: string;
    name: string;
    active: boolean;
    storeIds?: readonly string[];
    roleIds?: readonly string[];
    cashOutLimit?: number | null;
  }>(op);
  const values = {
    kind: payload.kind,
    name: payload.name,
    active: payload.active ? 1 : 0,
    storeIdsJson: op.storeId === null ? canonicalJson([...(payload.storeIds ?? [])].sort()) : null,
    roleIdsJson:
      payload.kind === DRAWER_KIND ? canonicalJson([...(payload.roleIds ?? [])].sort()) : null,
    cashOutLimit: payload.kind === DRAWER_KIND ? (payload.cashOutLimit ?? null) : null,
    updatedBy: op.userId,
    updatedAt: op.timestamp,
  };
  const existing = await db
    .selectFrom('moneyAccounts')
    .select('storeId')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (existing === undefined) {
    await db
      .insertInto('moneyAccounts')
      .values({
        id: op.entityId,
        tenantId: op.tenantId,
        storeId: op.storeId,
        createdAt: op.timestamp,
        ...values,
      })
      .execute();
    return;
  }
  // An account belongs to the store that made it (or stays central): a save from anywhere else is
  // not one a real device writes, and the rule refuses it. The one exception is a store's own main
  // drawer (its id is the store's): that is always the store's, even if another store saved it first.
  if (existing.storeId !== op.storeId) {
    if (op.entityId !== op.storeId) return;
    await db
      .updateTable('moneyAccounts')
      .set({ ...values, storeId: op.storeId, createdAt: op.timestamp })
      .where('id', '=', op.entityId)
      .execute();
    return;
  }
  await db.updateTable('moneyAccounts').set(values).where('id', '=', op.entityId).execute();
};

/**
 * One of the business's category lists replaced. The entity is the tenant itself, so an op naming
 * any other entity is not one a real device writes and is ignored.
 */
export const categoriesChangedApplier: ProjectionApplier<MoneyDatabase> = async (db, op) => {
  if (op.entityId !== op.tenantId) return;
  const { kind, items } = payloadOf<{ kind: string; items: readonly object[] }>(op);
  const values = {
    itemsJson: canonicalJson(items),
    updatedBy: op.userId,
    updatedAt: op.timestamp,
  };
  await db
    .insertInto('moneyCategories')
    .values({ tenantId: op.tenantId, kind, ...values })
    .onConflict((oc) => oc.columns(['tenantId', 'kind']).doUpdateSet(values))
    .execute();
};
