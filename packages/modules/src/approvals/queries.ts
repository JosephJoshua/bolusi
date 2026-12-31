// The `approvals` queries: the requests on one record (a servisan's page), the waiting ones someone
// can answer or asked (the list behind the badge), and what a request would be asked against.
//
// A waiting request whose record changed since it was asked no longer fits: it is shown as closed
// and can never be approved (rules.ts), so nobody acts on a price that is not the price any more.
import type { Kysely } from 'kysely';
import { z } from 'zod';

import { DomainError, type QueryContext, type QueryPage } from '@bolusi/core';
import { zUuid } from '@bolusi/schemas';

import { userNames } from '../shared/user-names.js';
import { APPROVAL_PERMISSION, type ApprovalStatus } from './constants.js';
import { decisionLimit, decisionPermissions, requestStands, waitingBlock } from './deciders.js';
import type { ApprovalKind, ApprovalKinds, ApprovalSubject } from './kinds.js';
import { aiDraftedIds } from '../shared/ai-drafted.js';
import type { ApprovalRequestsTable, ApprovalsDatabase } from './schema.js';

type Qctx = QueryContext<ApprovalsDatabase>;

/** A request as people see it. `closed` is a waiting one its record has moved on from. */
export interface ApprovalRow {
  readonly id: string;
  readonly kind: string;
  readonly targetType: string;
  readonly targetId: string;
  /** The target's name when it is a person (a kasbon for an employee); null otherwise. */
  readonly targetName: string | null;
  /** What it is about by name (a sale's number and items); null when the kind names nothing. */
  readonly subject: ApprovalSubject | null;
  readonly input: Readonly<Record<string, unknown>>;
  readonly amount: number;
  readonly reason: string;
  readonly requestedBy: string;
  readonly requestedByName: string | null;
  readonly requestedAt: number;
  readonly status: ApprovalStatus | 'closed';
  readonly decidedBy: string | null;
  readonly decidedByName: string | null;
  readonly decidedAt: number | null;
  readonly note: string | null;
  /** The asker, who may withdraw it while it waits. */
  readonly mine: boolean;
  /**
   * An approved permit not used yet (its record still stands as asked): its asker may still take
   * it back, so nobody uses it later.
   */
  readonly openPermit: boolean;
  /** Whether the caller may approve or reject it now. */
  readonly canDecide: boolean;
  /** Why it cannot be approved while it waits (the phone is out), as its refusal's copy; rejecting can. */
  readonly held: string | null;
  /**
   * What approving counts against the approver's limit on `limitedBy`, as the rules count it, so a
   * limited approver sees up front that it is beyond them. Read only while the caller may decide.
   */
  readonly counted: number;
  readonly limitedBy: string | null;
  /** Whether it counts in the approver's day too, or only up to their limit per record. */
  readonly countsInDay: boolean;
  /** Asked from work Tanya AI filled in: what is recorded on it carries the same mark. */
  readonly aiDrafted: boolean;
}

function storeOf(qctx: Qctx): string {
  return qctx.storeId ?? '';
}

function scopeOf(qctx: Qctx): { tenantId: string; storeId: string } {
  return { tenantId: qctx.tenantId, storeId: storeOf(qctx) };
}

function asNever(qctx: Qctx): Kysely<never> {
  return qctx.db as unknown as Kysely<never>;
}

function kindOf(kinds: ApprovalKinds, id: string): ApprovalKind {
  const kind = kinds[id];
  if (kind === undefined) {
    throw new DomainError('VALIDATION_FAILED', { field: 'kind', issue: `no approval kind ${id}` });
  }
  return kind;
}

/** Whether the caller is one who decides `row` while it waits; the asker never is. */
function decides(
  qctx: Qctx,
  kind: ApprovalKind | undefined,
  row: Pick<ApprovalRequestsTable, 'requestedBy'>,
): boolean {
  return (
    row.requestedBy !== qctx.userId &&
    kind !== undefined &&
    decisionPermissions(kind).every((permission) => qctx.hasPermission(permission))
  );
}

/** Whether the caller may read `row`: their own, or one of a kind open to them (`read`). */
function readable(qctx: Qctx, kinds: ApprovalKinds, row: ApprovalRequestsTable): boolean {
  const read = kinds[row.kind]?.read;
  return read === undefined || row.requestedBy === qctx.userId || qctx.hasPermission(read);
}

/**
 * Of the waiting `rows`, those of the caller's that still stand. A closed one stays `waiting` in the
 * table for good, so there may be many: whether it stands is all that is read of it.
 */
async function openRequests(
  qctx: Qctx,
  kinds: ApprovalKinds,
  rows: readonly ApprovalRequestsTable[],
  now?: number,
): Promise<ApprovalRequestsTable[]> {
  const open: ApprovalRequestsTable[] = [];
  for (const row of rows) {
    const kind = kinds[row.kind];
    if (row.requestedBy !== qctx.userId && !decides(qctx, kind, row)) continue;
    const input = JSON.parse(row.inputJson) as unknown;
    const at = now ?? Number(row.requestedAt);
    const block = await waitingBlock(asNever(qctx), scopeOf(qctx), kind, input, row, at);
    if (block !== 'closed') open.push(row);
  }
  return open;
}

async function rowsOf(
  qctx: Qctx,
  kinds: ApprovalKinds,
  rows: readonly ApprovalRequestsTable[],
  now?: number,
): Promise<ApprovalRow[]> {
  const names = await userNames(
    qctx.db,
    rows.flatMap((row) => [row.requestedBy, row.decidedBy, row.targetId]),
  );
  const drafted = await aiDraftedIds(
    qctx.db,
    rows.map((row) => row.id),
  );
  const out: ApprovalRow[] = [];
  for (const row of rows) {
    const kind = kinds[row.kind];
    const input = JSON.parse(row.inputJson) as Record<string, unknown>;
    let status = row.status as ApprovalStatus | 'closed';
    const parsed = kind?.input.safeParse(input);
    const permit = kind !== undefined && kind.handler === undefined;
    let openPermit = false;
    let held: string | null = null;
    if (status === 'waiting') {
      // Closed exactly when approving would be refused as changed (rules.ts).
      const at = now ?? Number(row.requestedAt);
      const block = await waitingBlock(asNever(qctx), scopeOf(qctx), kind, input, row, at);
      if (block === 'closed') status = 'closed';
      else held = block?.refusal.refusal ?? null;
    } else if (status === 'approved' && permit) {
      // An approved permit whose record moved on was used.
      openPermit = await requestStands(asNever(qctx), scopeOf(qctx), kind, input, row);
    }
    const mine = row.requestedBy === qctx.userId;
    const canDecide = status === 'waiting' && decides(qctx, kind, row);
    const counted =
      !canDecide || kind?.counted === undefined || parsed?.success !== true
        ? Number(row.amount)
        : await kind.counted(asNever(qctx), scopeOf(qctx), parsed.data as never);
    out.push({
      id: row.id,
      kind: row.kind,
      targetType: row.targetType,
      targetId: row.targetId,
      targetName: names.get(row.targetId) ?? null,
      input,
      amount: Number(row.amount),
      reason: row.reason,
      requestedBy: row.requestedBy,
      requestedByName: names.get(row.requestedBy) ?? null,
      requestedAt: Number(row.requestedAt),
      status,
      decidedBy: row.decidedBy,
      decidedByName: row.decidedBy === null ? null : (names.get(row.decidedBy) ?? null),
      decidedAt: row.decidedAt === null ? null : Number(row.decidedAt),
      note: row.note,
      mine,
      openPermit,
      canDecide,
      held,
      counted,
      limitedBy: kind === undefined ? null : decisionLimit(kind),
      countsInDay: kind?.countsInNoDay !== true,
      aiDrafted: drafted.has(row.id),
      subject:
        kind?.subject === undefined || parsed?.success !== true
          ? null
          : await kind.subject(
              asNever(qctx),
              scopeOf(qctx),
              parsed.data as never,
              (id) => qctx.hasPermission(id),
              {
                basis: row.basis,
                status,
                decidedAt: row.decidedAt === null ? null : Number(row.decidedAt),
              },
            ),
    });
  }
  return out;
}

/** The reader's clock, for a request with a deadline; without it, none has passed. */
const zNow = z.number().int().optional();

export const approvalRequestsInput = z
  .object({
    now: zNow,
    /** One record's requests, newest first; left out, the waiting ones the caller asked or may answer. */
    targetId: zUuid.optional(),
    /** Only the caller's own requests, in any state, newest first: so an asker hears the answer. */
    mine: z.literal(true).optional(),
  })
  .strict();

/** The most of a history (one record's, or the caller's own) a list shows, the newest first. */
const HISTORY_ROWS = 200;

export function createApprovalQueries(kinds: ApprovalKinds) {
  const approvalRequestsQuery = {
    name: 'approvalRequests',
    permission: APPROVAL_PERMISSION.use,
    input: approvalRequestsInput,
    handler: async (
      input: z.infer<typeof approvalRequestsInput>,
      qctx: Qctx,
    ): Promise<QueryPage<ApprovalRow>> => {
      let query = qctx.db
        .selectFrom('approvalRequests')
        .selectAll()
        .where('tenantId', '=', qctx.tenantId)
        .where('storeId', '=', storeOf(qctx));
      query =
        input.mine === true
          ? query.where('requestedBy', '=', qctx.userId)
          : input.targetId === undefined
            ? query.where('status', '=', 'waiting')
            : query.where('targetId', '=', input.targetId);
      query = query.orderBy('requestedAt', 'desc');
      // Someone waits for each open request, the oldest the longest, so none of those is cut off.
      const waiting = input.targetId === undefined && input.mine !== true;
      const found = await (waiting ? query : query.limit(HISTORY_ROWS)).execute();
      const rows = found.filter((row) => readable(qctx, kinds, row));
      const open = waiting ? await openRequests(qctx, kinds, rows, input.now) : rows;
      return {
        rows: await rowsOf(qctx, kinds, open, input.now),
        nextCursor: null,
      };
    },
  } as const;

  const approvalBasisInput = z
    .object({ kind: z.string().min(1), input: z.record(z.string(), z.unknown()) })
    .strict();

  /** What a request for `input` would be asked against: its basis and amount, or null if gone. */
  const approvalBasisQuery = {
    name: 'approvalBasis',
    permission: APPROVAL_PERMISSION.use,
    input: approvalBasisInput,
    handler: async (
      input: z.infer<typeof approvalBasisInput>,
      qctx: Qctx,
    ): Promise<
      QueryPage<{
        readonly basis: string;
        readonly amount: number;
        /** What deciding it counts against a limit, with what its record already had taken off. */
        readonly counted: number;
      } | null>
    > => {
      const kind = kindOf(kinds, input.kind);
      const parsed = kind.input.parse(input.input) as never;
      const basis = await kind.basis(asNever(qctx), scopeOf(qctx), parsed);
      const amount = await kind.amount(asNever(qctx), scopeOf(qctx), parsed);
      if (basis === null || amount === null) return { rows: [null], nextCursor: null };
      const counted =
        kind.counted === undefined
          ? amount
          : await kind.counted(asNever(qctx), scopeOf(qctx), parsed);
      return { rows: [{ basis, amount, counted }], nextCursor: null };
    },
  } as const;

  const approvalRequestInput = z.object({ requestId: zUuid, now: zNow }).strict();

  const approvalRequestQuery = {
    name: 'approvalRequest',
    permission: APPROVAL_PERMISSION.use,
    input: approvalRequestInput,
    handler: async (
      input: z.infer<typeof approvalRequestInput>,
      qctx: Qctx,
    ): Promise<QueryPage<ApprovalRow>> => {
      const found = await qctx.db
        .selectFrom('approvalRequests')
        .selectAll()
        .where('id', '=', input.requestId)
        .where('tenantId', '=', qctx.tenantId)
        .where('storeId', '=', storeOf(qctx))
        .execute();
      const rows = found.filter((row) => readable(qctx, kinds, row));
      if (rows.length === 0) {
        throw new DomainError('ENTITY_NOT_FOUND', {
          entityType: 'approval_request',
          entityId: input.requestId,
        });
      }
      return { rows: await rowsOf(qctx, kinds, rows, input.now), nextCursor: null };
    },
  } as const;

  return { approvalRequestsQuery, approvalBasisQuery, approvalRequestQuery };
}
