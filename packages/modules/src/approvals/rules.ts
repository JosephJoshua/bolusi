// The `approvals` op rules, run on the device and the server alike (core module/op-rules.ts).
//
// A request asks for one decision another module owns, and approving it records that decision as
// the approver's, in the same command, judged by its own rules. These rules guard the request
// itself: someone who may ask, about something that still stands as it was asked; answered once,
// never by the asker (whatever roles they hold), and only by someone who holds the decision.
import type { Kysely } from 'kysely';

import { defineRefusals, type Led, type OperationUnit, type OpRule } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';

import type { RequestedPayload } from './applier.js';
import { requestStands, waitingBlock } from './deciders.js';
import type { ApprovalKind, ApprovalKinds, ApprovalScope, DecisionOp } from './kinds.js';
import type { ApprovalsDatabase } from './schema.js';

type Rule = OpRule<ApprovalsDatabase>;
type Db = Pick<Kysely<ApprovalsDatabase>, 'selectFrom'>;

/** Every reason an approval change is refused, each with its copy at `approvals.refusal.<reason>`. */
export const APPROVAL_REFUSALS = defineRefusals('approvals', [
  'unknownKind',
  'notNeeded',
  'cannotAsk',
  'targetNotFound',
  'changed',
  'alreadyAsked',
  'requestNotFound',
  'alreadyAnswered',
  'ownRequest',
  'cannotDecide',
  'notYours',
  'overLimit',
  'permitUsed',
] as const);
const { refuse } = APPROVAL_REFUSALS;

function storeOf(op: SignedOperation): string {
  return op.storeId ?? '';
}

function asNever(db: Db): Kysely<never> {
  return db as unknown as Kysely<never>;
}

function kindOf(kinds: ApprovalKinds, id: string): ApprovalKind {
  const kind = kinds[id];
  if (kind === undefined) {
    throw refuse('unknownKind', {
      code: 'VALIDATION_FAILED',
      details: { field: 'kind', issue: `no approval kind ${id}` },
    });
  }
  return kind;
}

/** The request's input as its kind reads it; a payload its kind cannot read is refused. */
function inputOf(kind: ApprovalKind, input: unknown): never {
  const parsed = kind.input.safeParse(input);
  if (!parsed.success) {
    throw refuse('notNeeded', {
      code: 'VALIDATION_FAILED',
      details: { field: 'input', issue: parsed.error.issues[0]?.message ?? 'invalid' },
    });
  }
  return parsed.data;
}

function scopeOf(op: SignedOperation): ApprovalScope {
  return { tenantId: op.tenantId, storeId: storeOf(op) };
}

/** A request is sent against its target as it stands now: this very basis and amount. */
async function requireAsRead(
  db: Db,
  op: SignedOperation,
  kind: ApprovalKind,
  input: never,
  asked: { readonly basis: string; readonly amount: number },
): Promise<void> {
  const basis = await kind.basis(asNever(db), scopeOf(op), input);
  if (basis === null) throw refuse('targetNotFound', { code: 'ENTITY_NOT_FOUND' });
  const amount = await kind.amount(asNever(db), scopeOf(op), input);
  if (basis !== asked.basis || amount !== asked.amount) throw refuse('changed');
}

interface WaitingRequest {
  readonly kind: ApprovalKind;
  readonly input: never;
  readonly basis: string;
  readonly amount: number;
  readonly requestedBy: string;
}

/** A request is answered or withdrawn only while it waits; a closed one changed under it. */
export function requireWaiting(status: string): void {
  if (status !== 'waiting') throw refuse(status === 'closed' ? 'changed' : 'alreadyAnswered');
}

/**
 * Its asker takes a request back while it waits, or an approved permit (a kind with no `handler`)
 * while it is not used yet: what it was asked against still stands, so nothing was done with it.
 */
export function requireWithdrawable(
  request: { readonly status: string; readonly permit: boolean },
  unused: boolean,
): void {
  if (request.status === 'approved' && request.permit) {
    if (!unused) throw refuse('permitUsed');
    return;
  }
  requireWaiting(request.status);
}

async function loadRequest(db: Db, kinds: ApprovalKinds, op: SignedOperation) {
  const row = await db
    .selectFrom('approvalRequests')
    .select(['kind', 'inputJson', 'basis', 'amount', 'requestedBy', 'status'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', storeOf(op))
    .executeTakeFirst();
  if (row === undefined) throw refuse('requestNotFound', { code: 'ENTITY_NOT_FOUND' });
  const kind = kindOf(kinds, row.kind);
  return {
    kind,
    input: inputOf(kind, JSON.parse(row.inputJson)),
    basis: row.basis,
    amount: Number(row.amount),
    requestedBy: row.requestedBy,
    status: row.status,
  };
}

async function loadWaiting(
  db: Db,
  kinds: ApprovalKinds,
  op: SignedOperation,
): Promise<WaitingRequest> {
  const request = await loadRequest(db, kinds, op);
  requireWaiting(request.status);
  return request;
}

/** Whether what a request was asked against still stands, as its row reads it (`requestStands`). */
function stillStands(db: Db, op: SignedOperation, request: WaitingRequest): Promise<boolean> {
  return requestStands(asNever(db), scopeOf(op), request.kind, request.input, request);
}

/** The approver or rejecter: not the asker, and holding the decision. */
async function requireDecider(
  op: SignedOperation,
  ctx: Parameters<Rule>[1],
  request: WaitingRequest,
): Promise<void> {
  if (op.userId === request.requestedBy) {
    throw refuse('ownRequest', {
      code: 'PERMISSION_DENIED',
      details: { permissionId: request.kind.permission },
    });
  }
  if (!(await ctx.holdsPermission(op.userId, request.kind.permission))) {
    throw refuse('cannotDecide', {
      code: 'PERMISSION_DENIED',
      details: { permissionId: request.kind.permission },
    });
  }
}

/** Whether `payload` holds all `expected` says; a nested object is matched the same way. */
function holds(payload: unknown, expected: unknown): boolean {
  if (typeof expected !== 'object' || expected === null) return payload === expected;
  if (typeof payload !== 'object' || payload === null) return false;
  return Object.entries(expected).every(([key, value]) =>
    holds((payload as Readonly<Record<string, unknown>>)[key], value),
  );
}

function recordedAs(op: SignedOperation, one: DecisionOp): boolean {
  return (
    op.type === one.type &&
    (one.entityId === undefined || op.entityId === one.entityId) &&
    holds(op.payload, one.payload ?? {})
  );
}

/**
 * What an approval takes along (core module/op-units.ts, a lead): the ops after it that are the
 * decision its request asks for, as its kind names them. The two stand or fall together, so a
 * request answered another way elsewhere never leaves its decision made; and what the request did
 * not ask for, or asked for once and finds twice, is no part of it. One no longer waiting leads
 * nothing: its decision was made, or never will be.
 */
export function approvedUnit(kinds: ApprovalKinds): OperationUnit {
  const led = async (
    lead: SignedOperation,
    rest: readonly SignedOperation[],
    db: Kysely<ApprovalsDatabase>,
  ): Promise<Led> => {
    const nothing = { count: rest.length, whole: false };
    const row = await db
      .selectFrom('approvalRequests')
      .select(['kind', 'inputJson', 'amount', 'status'])
      .where('id', '=', lead.entityId)
      .where('tenantId', '=', lead.tenantId)
      .where('storeId', '=', storeOf(lead))
      .executeTakeFirst();
    if (row === undefined || row.status !== 'waiting') return nothing;
    const kind = kinds[row.kind];
    // A permit records nothing: what follows it is another command's.
    if (kind?.records === undefined) return { count: 0, whole: true };
    const input = kind.input.safeParse(JSON.parse(row.inputJson));
    if (!input.success) return nothing;
    const { decision, repeated = [] } = await kind.records(
      asNever(db),
      scopeOf(lead),
      input.data as never,
      { id: lead.entityId, amount: Number(row.amount) },
    );
    const missing = [...decision];
    let count = 0;
    for (const op of rest) {
      const at = missing.findIndex((one) => recordedAs(op, one));
      if (at >= 0) missing.splice(at, 1);
      else if (!repeated.some((one) => recordedAs(op, one))) break;
      count += 1;
    }
    return missing.length === 0 ? { count, whole: true } : nothing;
  };
  return { role: 'lead', key: () => null, led };
}

export function createApprovalRules(kinds: ApprovalKinds) {
  const requestedRule: Rule = async (op, ctx) => {
    const payload = op.payload as unknown as RequestedPayload;
    const kind = kindOf(kinds, payload.kind);
    const input = inputOf(kind, payload.input);
    if (!kind.fits(input)) throw refuse('notNeeded', { code: 'VALIDATION_FAILED' });
    const target = kind.target(input);
    if (
      target.entityType !== payload.target.entityType ||
      target.entityId !== payload.target.entityId
    ) {
      throw refuse('notNeeded', {
        code: 'VALIDATION_FAILED',
        details: { field: 'target', issue: 'not what the input is about' },
      });
    }
    // Asking is not deciding, so neither check needs a PIN: a manager asks offline at the counter.
    const mayAsk =
      (await ctx.holdsPermission(op.userId, kind.askPermission, { uses: false })) ||
      (await ctx.holdsPermission(op.userId, kind.permission, { uses: false }));
    if (!mayAsk || kind.asksFor?.(input, op.userId) === false) {
      throw refuse('cannotAsk', {
        code: 'PERMISSION_DENIED',
        details: { permissionId: kind.askPermission },
      });
    }
    await requireAsRead(ctx.db, op, kind, input, payload);
    const scope = scopeOf(op);
    const blocked = await kind.blocked?.(asNever(ctx.db), scope, input, op.timestamp);
    if (blocked != null) throw blocked.refusal;
    // One open question per decision on a record: a second would be answered twice.
    const waiting = await ctx.db
      .selectFrom('approvalRequests')
      .select(['inputJson', 'basis', 'amount'])
      .where('storeId', '=', storeOf(op))
      .where('kind', '=', kind.id)
      .where('targetId', '=', target.entityId)
      .where('status', '=', 'waiting')
      .where('basis', '=', payload.basis)
      .where('id', '!=', op.entityId)
      .execute();
    for (const row of waiting) {
      // A closed one (the store's cancel fee moved) holds nothing.
      const asked = JSON.parse(row.inputJson) as unknown;
      const held = await waitingBlock(asNever(ctx.db), scope, kind, asked, row, op.timestamp);
      if (held !== 'closed') throw refuse('alreadyAsked');
    }
  };

  const approvedRule: Rule = async (op, ctx) => {
    const request = await loadWaiting(ctx.db, kinds, op);
    await requireDecider(op, ctx, request);
    const blocked = await waitingBlock(
      asNever(ctx.db),
      scopeOf(op),
      request.kind,
      request.input,
      request,
      op.timestamp,
    );
    if (blocked === 'closed') throw refuse('changed');
    if (blocked !== null) throw blocked.refusal;
    // The decision's own rules hold the approver to their limit; the approval is held to it too,
    // so a request never reads approved while its decision was refused.
    const counted =
      request.kind.counted === undefined
        ? request.amount
        : await request.kind.counted(asNever(ctx.db), scopeOf(op), request.input);
    const limited = request.kind.limitPermission ?? request.kind.permission;
    // On the request's record, so the approver's own day counts it once with the decision it runs.
    const record =
      request.kind.countsInNoDay === true ? null : request.kind.target(request.input).entityId;
    if (!(await ctx.withinLimit(op.userId, limited, counted, { record }))) {
      throw refuse('overLimit', { code: 'PERMISSION_DENIED', details: { permissionId: limited } });
    }
  };

  const rejectedRule: Rule = async (op, ctx) => {
    await requireDecider(op, ctx, await loadWaiting(ctx.db, kinds, op));
  };

  const withdrawnRule: Rule = async (op, ctx) => {
    const request = await loadRequest(ctx.db, kinds, op);
    const permit = request.kind.handler === undefined;
    requireWithdrawable(
      { status: request.status, permit },
      request.status === 'approved' && permit && (await stillStands(ctx.db, op, request)),
    );
    if (op.userId !== request.requestedBy) {
      throw refuse('notYours', { code: 'PERMISSION_DENIED' });
    }
  };

  return { requestedRule, approvedRule, rejectedRule, withdrawnRule };
}
