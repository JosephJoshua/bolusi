// "Dari rekening bank" (owner decision 2026-12-24): an owner moves money out of a bank account (or
// what a QRIS or card machine holds) into another bank account or into a drawer, with what the bank
// took for it. Owners only (`money.record_account_money`).
//
// - Into a drawer it is a cash move of that drawer (`FROM_BANK`), so whoever counts it sees it.
// - Into another account it sits in the owners' book, which store devices never hold.
// - The owner's own money into or out of one ("Modal dari pemilik", "Diambil pemilik") sits there too
//   (`recordOwnerMoney`): it touches no drawer, so no store device needs it.
// - The bank's charge is a record of its own in the owners' book, as the bank statement lists it,
//   and names the move: cancelling the move cancels its charge.
//
// Platform-free: the ops, appliers, rules, commands and reads the server and both apps share.
import { z } from 'zod';

import type {
  CommandContext,
  CommandHandlerResult,
  OperationUnit,
  ProjectionApplier,
  QueryContext,
  QueryPage,
} from '@bolusi/core';
import { zUuid } from '@bolusi/schemas';

import {
  CASH_ACCOUNT,
  FROM_BANK,
  MAX_AMOUNT,
  MAX_BANK_LINE,
  MAX_REASON,
  MONEY_ENTRY_ENTITY,
  MONEY_OP,
  MONEY_OWNER_ENTRY_ENTITY,
  MONEY_PERMISSION,
  SYSTEM_ACCOUNT,
} from './constants.js';
import { recordTimes, zLateDay } from './late.js';
import type { MoneyDatabase } from './schema.js';

/** The owner's own money through a bank account, as it stands in the owners' book. */
export const OWNER_MONEY_KIND = { withdrawal: 'owner_out', float: 'owner_in' } as const;
/** What of `cash_moved`'s kinds is the owner's own money. */
export type OwnerMoneyMove = keyof typeof OWNER_MONEY_KIND;
export const isOwnerMoney = (kind: string): kind is OwnerMoneyMove => kind in OWNER_MONEY_KIND;

/** How they stand in the owners' book (`money_owner_entries.kind`). */
export const BANK_MOVE_KINDS = [
  'bank_moved',
  'bank_charged',
  OWNER_MONEY_KIND.withdrawal,
  OWNER_MONEY_KIND.float,
] as const;
export type BankMoveKind = (typeof BANK_MOVE_KINDS)[number];
export const isBankMove = (kind: string): kind is BankMoveKind =>
  (BANK_MOVE_KINDS as readonly string[]).includes(kind);

const zAccount = z.string().regex(/^account:[0-9a-f-]{36}$/);
const zPositive = z.number().int().positive().max(MAX_AMOUNT);
const zNote = z.string().trim().min(1).max(MAX_REASON).nullable();

/** Whether the bank took a charge for it: then the two are accepted together or not at all. */
const zCharged = z.boolean();

// ── ops ────────────────────────────────────────────────────────────────────────────────────────

/** Into a drawer: `account` is where it came from, `drawer` where it went. */
export const bankCashTakenPayload = z
  .object({
    account: zAccount,
    drawer: z.union([z.literal(CASH_ACCOUNT), zAccount]),
    amount: zPositive,
    reason: zNote,
    charged: zCharged,
  })
  .strict();

const bankMovedFields = {
  account: zAccount,
  to: zAccount,
  amount: zPositive,
  note: zNote,
  charged: zCharged,
};
export const bankMovedPayloadV1 = z.object(bankMovedFields).strict();
/** v2: the earlier day the money moved, when recorded late (late.ts). */
export const bankMovedPayload = z.object({ ...bankMovedFields, on: zLateDay }).strict();
type BankMoved = z.output<typeof bankMovedPayload>;

const bankChargedFields = { account: zAccount, amount: zPositive, moveId: zUuid };
export const bankChargedPayloadV1 = z.object(bankChargedFields).strict();
/** v2: the day of its move, when that was recorded late. */
export const bankChargedPayload = z.object({ ...bankChargedFields, on: zLateDay }).strict();
type BankCharged = z.output<typeof bankChargedPayload>;

/**
 * The owner's own money out of a bank account (`withdrawal`) or into it (`float`), and what for;
 * `bankLine` is the statement line it was recorded from, in the bank's words.
 */
export const ownerMoneyMovedPayload = z
  .object({
    kind: z.enum(['withdrawal', 'float']),
    account: zAccount,
    amount: zPositive,
    reason: z.string().trim().min(1).max(MAX_REASON),
    on: zLateDay,
    bankLine: z.string().trim().min(1).max(MAX_BANK_LINE).nullable(),
  })
  .strict();
type OwnerMoneyMoved = z.output<typeof ownerMoneyMovedPayload>;

/** A charged move's unit with its charge (core op-units.ts); one without a charge stands alone. */
export const bankMoveUnit: OperationUnit = {
  key: (op) =>
    (op.payload as { readonly charged?: unknown }).charged === true ? op.entityId : null,
  role: 'part',
};
export const bankChargeUnit: OperationUnit = {
  key: (op) => (op.payload as { readonly moveId: string }).moveId,
  role: 'close',
};

// ── projection ─────────────────────────────────────────────────────────────────────────────────

type Applier = ProjectionApplier<MoneyDatabase>;

function ownerApplier(
  read: (payload: unknown) => {
    readonly kind: BankMoveKind;
    readonly account: string;
    readonly amount: number;
    /** The account the money went to: the other bank account, or what banks cost. */
    readonly debit: string;
    /** The account it came from. */
    readonly credit: string;
    readonly name: string | null;
    readonly toAccount: string | null;
    readonly moveId: string | null;
    readonly on: string | null | undefined;
  },
): Applier {
  return async (db, op) => {
    const { kind, account, amount, debit, credit, name, toAccount, moveId, on } = read(op.payload);
    const times = recordTimes(op.timestamp, on);
    const own = { tenantId: op.tenantId, storeId: op.storeId ?? '' };
    await db
      .insertInto('moneyOwnerEntries')
      .values({
        id: op.entityId,
        ...own,
        kind,
        account,
        amount,
        name,
        lifeMonths: null,
        interest: null,
        loanId: null,
        toAccount,
        moveId,
        createdBy: op.userId,
        ...times,
        voidedBy: null,
        voidedAt: null,
        voidReason: null,
      })
      .execute();
    const line = {
      ...own,
      entryId: op.entityId,
      documentKind: null,
      documentId: null,
      at: times.createdAt,
    };
    await db
      .insertInto('moneyOwnerLines')
      .values([
        { ...line, id: `${op.entityId}:0`, account: debit, debit: amount, credit: 0 },
        { ...line, id: `${op.entityId}:1`, account: credit, debit: 0, credit: amount },
      ])
      .execute();
  };
}

export const bankMovedApplier = ownerApplier((payload) => {
  const { account, amount, to, note, on } = payload as BankMoved;
  return {
    kind: 'bank_moved',
    account,
    amount,
    debit: to,
    credit: account,
    name: note,
    toAccount: to,
    moveId: null,
    on,
  };
});

export const ownerMoneyMovedApplier = ownerApplier((payload) => {
  const { kind, account, amount, reason, on, bankLine } = payload as OwnerMoneyMoved;
  const out = kind === 'withdrawal';
  return {
    kind: OWNER_MONEY_KIND[kind],
    account,
    amount,
    debit: out ? SYSTEM_ACCOUNT.ownerDraw : account,
    credit: out ? account : SYSTEM_ACCOUNT.ownerCapital,
    // The bank's words stay findable where the owner wrote their own.
    name: bankLine === null || bankLine.startsWith(reason) ? reason : `${reason} · ${bankLine}`,
    toAccount: null,
    moveId: null,
    on,
  };
});

export const bankChargedApplier = ownerApplier((payload) => {
  const { account, amount, moveId, on } = payload as BankCharged;
  return {
    kind: 'bank_charged',
    account,
    amount,
    debit: SYSTEM_ACCOUNT.bankFees,
    credit: account,
    name: null,
    toAccount: null,
    moveId,
    on,
  };
});

/** Any of them cancelled as a mistake: marked, and its lines turned around as of the record. */
export const bankMoveVoidedApplier: Applier = async (db, op) => {
  const entry = await db
    .selectFrom('moneyOwnerEntries')
    .select(['kind', 'voidedBy'])
    .where('id', '=', op.entityId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  if (entry === undefined || entry.voidedBy !== null || !isBankMove(entry.kind)) return;
  await db
    .updateTable('moneyOwnerEntries')
    .set({
      voidedBy: op.userId,
      voidedAt: op.timestamp,
      voidReason: (op.payload as unknown as { readonly reason: string }).reason,
    })
    .where('id', '=', op.entityId)
    .execute();
  const lines = await db
    .selectFrom('moneyOwnerLines')
    .selectAll()
    .where('entryId', '=', op.entityId)
    .orderBy('id')
    .execute();
  await db
    .insertInto('moneyOwnerLines')
    .values(
      lines.map((line, n) => ({
        ...line,
        id: `${op.entityId}:void:${String(n)}`,
        debit: line.credit,
        credit: line.debit,
      })),
    )
    .execute();
};

// ── reading ────────────────────────────────────────────────────────────────────────────────────

export const bankChargesInput = z.object({ moveId: zUuid }).strict();

/** The bank's standing charges for one move, cancelled with it. */
export const bankChargesQuery = {
  name: 'bankCharges',
  permission: MONEY_PERMISSION.recordAccountMoney,
  input: bankChargesInput,
  handler: async (
    input: z.output<typeof bankChargesInput>,
    qctx: QueryContext<MoneyDatabase>,
  ): Promise<QueryPage<{ readonly id: string; readonly amount: number }>> => {
    // An ordinary cash record has none, and is cancelled where the owners' book is not held
    // (an owner offline at a store's device): that book is read only for money out of a bank.
    const inDrawer = await qctx.db
      .selectFrom('moneyEntries')
      .select('subKind')
      .where('id', '=', input.moveId)
      .where('storeId', '=', qctx.storeId ?? '')
      .executeTakeFirst();
    if (inDrawer !== undefined && inDrawer.subKind !== FROM_BANK) {
      return { rows: [], nextCursor: null };
    }
    const rows = await qctx.db
      .selectFrom('moneyOwnerEntries')
      .select(['id', 'amount'])
      .where('storeId', '=', qctx.storeId ?? '')
      .where('kind', '=', 'bank_charged')
      .where('moveId', '=', input.moveId)
      .where('voidedBy', 'is', null)
      .orderBy('id')
      .execute();
    return { rows, nextCursor: null };
  },
} as const;

// ── commands ───────────────────────────────────────────────────────────────────────────────────

export const moveBankMoneyInput = z
  .object({
    from: zAccount,
    /** Another bank account, or a drawer. */
    to: z.union([z.literal(CASH_ACCOUNT), zAccount]),
    /** What arrives; the charge comes off the account it leaves on top of it. */
    amount: zPositive,
    fee: z.number().int().min(0).max(MAX_AMOUNT),
    note: z.string().trim().max(MAX_REASON).default(''),
    /** The earlier day it moved into another account; into a drawer it is always now. */
    on: zLateDay.default(null),
  })
  .strict();

/** Which side `to` is on: resolved by the command, since both are named `account:<id>`. */
export interface MoveTargets {
  readonly isDrawer: (ref: string, ctx: CommandContext) => Promise<boolean>;
}

export function createMoveBankMoneyHandler({ isDrawer }: MoveTargets) {
  return async (
    input: z.output<typeof moveBankMoneyInput>,
    ctx: CommandContext,
  ): Promise<CommandHandlerResult<{ readonly entryId: string }>> => {
    const { from, to, amount, fee } = input;
    const intoDrawer = await isDrawer(to, ctx);
    const on = intoDrawer ? null : input.on;
    const note = input.note === '' ? null : input.note;
    const entryId = ctx.newId();
    const move = intoDrawer
      ? ctx.op({
          type: MONEY_OP.bankCashTaken,
          entityType: MONEY_ENTRY_ENTITY,
          entityId: entryId,
          payload: { account: from, drawer: to, amount, reason: note, charged: fee > 0 },
        })
      : ctx.op({
          type: MONEY_OP.bankMoved,
          entityType: MONEY_OWNER_ENTRY_ENTITY,
          entityId: entryId,
          payload: { account: from, to, amount, note, charged: fee > 0, on },
        });
    const charge =
      fee === 0
        ? []
        : [
            ctx.op({
              type: MONEY_OP.bankCharged,
              entityType: MONEY_OWNER_ENTRY_ENTITY,
              entityId: ctx.newId(),
              payload: { account: from, amount: fee, moveId: entryId, on },
            }),
          ];
    return { ops: [move, ...charge], result: { entryId } };
  };
}

/** The cancels of the charges a move stands with. */
export async function chargeVoids(ctx: CommandContext, moveId: string, reason: string) {
  return (await ctx.query(bankChargesQuery, { moveId })).rows.map(({ id }) =>
    ctx.op({
      type: MONEY_OP.bankMoveVoided,
      entityType: MONEY_OWNER_ENTRY_ENTITY,
      entityId: id,
      payload: { reason },
    }),
  );
}

export const voidBankMoveInput = z
  .object({ entryId: zUuid, reason: z.string().trim().min(1).max(MAX_REASON) })
  .strict();

/** Cancels a move between accounts with its charge, a charge alone, or the owner's own money. */
export async function voidBankMoveHandler(
  input: z.output<typeof voidBankMoveInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<null>> {
  return {
    ops: [
      ctx.op({
        type: MONEY_OP.bankMoveVoided,
        entityType: MONEY_OWNER_ENTRY_ENTITY,
        entityId: input.entryId,
        payload: { reason: input.reason },
      }),
      ...(await chargeVoids(ctx, input.entryId, input.reason)),
    ],
    result: null,
  };
}
