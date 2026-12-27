// The owners' guided entries (books.ts) as the app records and lists them: equipment, loans with
// what is still owed on each, and bank balances at the start. Owners only (`record_account_money`):
// the rows live in the owners' book, which store devices never hold.
import { sql } from 'kysely';
import { z } from 'zod';

import type { CommandContext, CommandHandlerResult, QueryContext, QueryPage } from '@bolusi/core';
import { zUuid } from '@bolusi/schemas';

import { bookRecordedPayload, BOOK_KINDS, LOAN_DOCUMENT, type BookKind } from './books.js';
import {
  MAX_REASON,
  MONEY_OP,
  MONEY_OWNER_ENTRY_ENTITY,
  MONEY_PERMISSION,
  SYSTEM_ACCOUNT,
} from './constants.js';
import { loanDue, type LoanDue } from './loan-due.js';
import type { MoneyDatabase } from './schema.js';

/** A new loan may come with its monthly instalment. */
export const recordBookEntryInput = z
  .object({ entry: bookRecordedPayload, due: loanDue.nullish() })
  .strict()
  .refine((input) => input.due == null || input.entry.kind === 'loan_received', {
    path: ['due'],
    message: 'only a loan has instalments',
  });

const dueOp = (ctx: CommandContext, loanId: string, due: LoanDue | null) =>
  ctx.op({
    type: MONEY_OP.loanDueSet,
    entityType: MONEY_OWNER_ENTRY_ENTITY,
    entityId: loanId,
    payload: { due },
  });

export const setLoanDueInput = z.object({ loanId: zUuid, due: loanDue.nullable() }).strict();

/** Sets a loan's monthly instalment, or takes it off. */
export function setLoanDueHandler(
  input: z.output<typeof setLoanDueInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  return { ops: [dueOp(ctx, input.loanId, input.due)], result: null };
}

/** Records one guided entry; its id comes back, so a form can show it. */
export function recordBookEntryHandler(
  input: z.output<typeof recordBookEntryInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ readonly id: string }> {
  const id = ctx.newId();
  return {
    ops: [
      ctx.op({
        type: MONEY_OP.bookRecorded,
        entityType: MONEY_OWNER_ENTRY_ENTITY,
        entityId: id,
        payload: input.entry as unknown as Record<string, unknown>,
      }),
      ...(input.due == null ? [] : [dueOp(ctx, id, input.due)]),
    ],
    result: { id },
  };
}

export const voidBookEntryInput = z
  .object({ entryId: zUuid, reason: z.string().trim().min(1).max(MAX_REASON) })
  .strict();

/** Cancels an entry recorded by mistake: it reads as if it never was. */
export function voidBookEntryHandler(
  input: z.output<typeof voidBookEntryInput>,
  ctx: CommandContext,
): CommandHandlerResult<null> {
  return {
    ops: [
      ctx.op({
        type: MONEY_OP.bookVoided,
        entityType: MONEY_OWNER_ENTRY_ENTITY,
        entityId: input.entryId,
        payload: { reason: input.reason },
      }),
    ],
    result: null,
  };
}

export interface BookEntryRow {
  readonly id: string;
  readonly kind: BookKind;
  /** The equipment's or loan's name; a payment carries its loan's. */
  readonly name: string | null;
  /** The ledger account it came from or went to: `account:<id>`, the owner's capital, or opening. */
  readonly account: string;
  /** Equipment's cost, a loan's amount, a payment's principal, a balance. */
  readonly amount: number;
  readonly interest: number;
  readonly lifeMonths: number | null;
  readonly loanId: string | null;
  /** A tax payment's month, `2026-12`. */
  readonly taxMonth: string | null;
  /** A loan's: what is still owed on it. Null for every other entry. */
  readonly owed: number | null;
  /** A loan's monthly instalment, and the store day it is asked for from. */
  readonly due: LoanDue | null;
  readonly dueFrom: string | null;
  /** The day it counts from; `recordedAt` when it was written down, if that was later (late.ts). */
  readonly createdAt: number;
  readonly recordedAt: number | null;
  readonly createdBy: string;
  readonly voidedAt: number | null;
  readonly voidReason: string | null;
}

export const bookEntriesInput = z.object({ includeVoided: z.boolean().default(false) }).strict();

/** This store's guided entries, newest first. */
export const bookEntriesQuery = {
  name: 'bookEntries',
  permission: MONEY_PERMISSION.recordAccountMoney,
  input: bookEntriesInput,
  handler: async (
    input: z.output<typeof bookEntriesInput>,
    qctx: QueryContext<MoneyDatabase>,
  ): Promise<QueryPage<BookEntryRow>> => {
    const store = qctx.storeId ?? '';
    const rows = await qctx.db
      .selectFrom('moneyOwnerEntries')
      .selectAll()
      .where('storeId', '=', store)
      .where('kind', 'in', [...BOOK_KINDS])
      .$if(!input.includeVoided, (query) => query.where('voidedAt', 'is', null))
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')
      .execute();
    const owed = await qctx.db
      .selectFrom('moneyOwnerLines')
      .select([
        'documentId',
        sql<string | number>`COALESCE(SUM(credit), 0) - COALESCE(SUM(debit), 0)`.as('owed'),
      ])
      .where('storeId', '=', store)
      .where('account', '=', SYSTEM_ACCOUNT.loanPayable)
      .where('documentKind', '=', LOAN_DOCUMENT)
      .groupBy('documentId')
      .execute();
    const owedOf = new Map(owed.map((row) => [row.documentId, Number(row.owed)] as const));
    const names = new Map(rows.map((row) => [row.id, row.name] as const));
    return {
      rows: rows.map((row) => ({
        id: row.id,
        kind: row.kind as BookKind,
        name: row.name ?? (row.loanId === null ? null : (names.get(row.loanId) ?? null)),
        account: row.account,
        amount: Number(row.amount),
        interest: Number(row.interest ?? 0),
        lifeMonths: row.lifeMonths === null ? null : Number(row.lifeMonths),
        loanId: row.loanId,
        taxMonth: row.taxMonth,
        owed: row.kind === 'loan_received' ? (owedOf.get(row.id) ?? 0) : null,
        due:
          row.dueDay === null
            ? null
            : { day: Number(row.dueDay), installment: Number(row.installment) },
        dueFrom: row.dueFrom,
        createdAt: Number(row.createdAt),
        recordedAt: row.recordedAt === null ? null : Number(row.recordedAt),
        createdBy: row.createdBy,
        voidedAt: row.voidedAt === null ? null : Number(row.voidedAt),
        voidReason: row.voidReason,
      })),
      nextCursor: null,
    };
  },
} as const;
