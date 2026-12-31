// Approval requests in the made-up store (the previews and Latihan), over the real kinds: who may
// ask and who decides, what is asked, and what approving runs are the module's own. The made-up
// store says only what a request comes to there (repair/demo-approval-kinds.ts). Judged in the order
// commands.ts and rules.ts judge it; `test/demo-approvals-twin.test.ts` holds it to the real module.
import type { RoomOf } from './copy.js';
import { DomainError } from '@bolusi/core';

import { judgeCommand, judgeInput, type DemoCommands } from '../shared/demo-judge.js';
import type { ApprovalStatus } from './constants.js';
import { decisionLimit, decisionPermissions } from './deciders.js';
import type {
  ApprovalKind,
  ApprovalKinds,
  ApprovalSubject,
  AskedRequest,
  DecisionBlock,
} from './kinds.js';
import type { ApprovalRow } from './queries.js';
import { APPROVAL_REFUSALS, requireWaiting, requireWithdrawable } from './rules.js';

const { refuse } = APPROVAL_REFUSALS;

type Input = Readonly<Record<string, unknown>>;

/** What a kind's request comes to in the made-up store, as the real kind's readers of it. */
export interface DemoDecision {
  readonly amount: (input: Input) => number | null;
  readonly basis: (input: Input) => string | null;
  readonly counted?: (input: Input) => number | null;
  readonly blocked?: (input: Input) => DecisionBlock | null;
  readonly subject?: (
    input: Input,
    may: (permissionId: string) => boolean,
    request: AskedRequest,
  ) => ApprovalSubject | null;
  /** The made-up store's own command, which approving this request runs; absent for a permit. */
  readonly apply?: (input: Input, requestId: string) => unknown;
}

export interface DemoActor {
  readonly userId: string;
  readonly name: string;
  readonly can: (permissionId: string) => boolean;
  readonly roomOf: RoomOf;
}

interface DemoRequest {
  readonly id: string;
  readonly kind: string;
  readonly input: Input;
  readonly amount: number;
  readonly basis: string;
  readonly reason: string;
  readonly requestedBy: string;
  readonly requestedByName: string;
  readonly requestedAt: number;
  status: ApprovalStatus;
  decidedBy: string | null;
  decidedByName: string | null;
  decidedAt: number | null;
  note: string | null;
}

export interface DemoApprovalSeed {
  readonly kind: string;
  readonly input: Input;
  readonly reason: string;
  readonly by: { readonly userId: string; readonly name: string };
  readonly at: number;
  /** Already approved by this person, when the demo opens on a decided request. */
  readonly approvedBy?: { readonly userId: string; readonly name: string; readonly at: number };
}

export function demoApprovals(options: {
  readonly kinds: ApprovalKinds;
  readonly decisions: Readonly<Record<string, DemoDecision>>;
  readonly actor: () => DemoActor;
  readonly nameOf: (userId: string) => string | null;
  /** How the real decision's command reads the made-up store when it is judged. */
  readonly commands: () => DemoCommands;
  readonly now: () => number;
  readonly notify: () => void;
  readonly seed?: readonly DemoApprovalSeed[];
}) {
  const { kinds, decisions, actor, nameOf, commands, now, notify } = options;
  for (const id of Object.keys(kinds)) {
    if (decisions[id] === undefined) throw new Error(`the made-up store cannot decide ${id}`);
  }
  let ids = 0;
  const requests: DemoRequest[] = [];

  const kindOf = (id: string): ApprovalKind => {
    const kind = kinds[id];
    if (kind === undefined) throw new DomainError('VALIDATION_FAILED', { field: 'kind' });
    return kind;
  };
  const decisionOf = (kind: ApprovalKind): DemoDecision => decisions[kind.id]!;
  const inputOf = (kind: ApprovalKind, input: unknown): Input => {
    try {
      return judgeInput({ input: kind.input }, input) as Input;
    } catch {
      throw new DomainError('VALIDATION_FAILED', { field: 'input' });
    }
  };
  const targetOf = (kind: ApprovalKind, input: Input) => kind.target(input as never);
  /** What a request for `input` is asked against now; null when its record is gone. */
  const asked = (kind: ApprovalKind, input: Input) => {
    const { basis: basisOf, amount: amountOf } = decisionOf(kind);
    const basis = basisOf(input);
    const amount = amountOf(input);
    return basis === null || amount === null ? null : { basis, amount };
  };
  const countedOf = (kind: ApprovalKind, input: Input, amount: number): number => {
    const { counted } = decisionOf(kind);
    return counted === undefined ? amount : (counted(input) ?? 0);
  };

  const add = (
    seed: DemoApprovalSeed,
    { basis, amount }: { readonly basis: string; readonly amount: number },
  ): DemoRequest => {
    ids += 1;
    const request: DemoRequest = {
      id: `ap-${String(ids)}`,
      kind: seed.kind,
      input: seed.input,
      amount,
      basis,
      reason: seed.reason,
      requestedBy: seed.by.userId,
      requestedByName: seed.by.name,
      requestedAt: seed.at,
      status: seed.approvedBy === undefined ? 'waiting' : 'approved',
      decidedBy: seed.approvedBy?.userId ?? null,
      decidedByName: seed.approvedBy?.name ?? null,
      decidedAt: seed.approvedBy?.at ?? null,
      note: null,
    };
    requests.unshift(request);
    return request;
  };
  for (const seed of options.seed ?? []) {
    const kind = kindOf(seed.kind);
    const input = inputOf(kind, seed.input);
    const against = asked(kind, input);
    if (against === null) throw new Error(`nothing to ask with ${seed.kind}`);
    add({ ...seed, input }, against);
  }

  /** As `requestStands`: a permit keeps while what it allows is enough. */
  const stands = (request: DemoRequest): boolean => {
    const kind = kindOf(request.kind);
    const against = asked(kind, request.input);
    if (against === null || against.basis !== request.basis) return false;
    return kind.handler === undefined
      ? against.amount <= request.amount
      : against.amount === request.amount;
  };
  /** As `waitingBlock`. */
  const blockOn = (request: DemoRequest): 'closed' | DecisionBlock | null => {
    if (!stands(request)) return 'closed';
    const block = decisionOf(kindOf(request.kind)).blocked?.(request.input) ?? null;
    return block?.forGood === true ? 'closed' : block;
  };
  const statusOf = (request: DemoRequest): ApprovalRow['status'] =>
    request.status === 'waiting' && blockOn(request) === 'closed' ? 'closed' : request.status;
  const openPermit = (request: DemoRequest): boolean =>
    request.status === 'approved' && kindOf(request.kind).handler === undefined && stands(request);

  const rowOf = (request: DemoRequest): ApprovalRow => {
    const me = actor();
    const kind = kindOf(request.kind);
    const { input, amount, reason, requestedBy, requestedByName, requestedAt } = request;
    const target = targetOf(kind, input);
    const mine = requestedBy === me.userId;
    const status = statusOf(request);
    const block = status === 'waiting' ? blockOn(request) : null;
    const canDecide = status === 'waiting' && !mine && decisionPermissions(kind).every(me.can);
    return {
      id: request.id,
      kind: request.kind,
      targetType: target.entityType,
      targetId: target.entityId,
      targetName: nameOf(target.entityId),
      subject:
        decisionOf(kind).subject?.(input, me.can, {
          basis: request.basis,
          status,
          decidedAt: request.decidedAt,
        }) ?? null,
      input,
      amount,
      reason,
      requestedBy,
      requestedByName,
      requestedAt,
      status,
      decidedBy: request.decidedBy,
      decidedByName: request.decidedByName,
      decidedAt: request.decidedAt,
      note: request.note,
      mine,
      aiDrafted: false,
      openPermit: openPermit(request),
      canDecide,
      held: block === null || block === 'closed' ? null : block.refusal.refusal,
      counted: canDecide ? countedOf(kind, input, amount) : amount,
      limitedBy: decisionLimit(kind),
      countsInDay: kind.countsInNoDay !== true,
    };
  };
  const find = (input: Input): DemoRequest => {
    const request = requests.find((candidate) => candidate.id === input['requestId']);
    if (request === undefined) throw new DomainError('ENTITY_NOT_FOUND');
    return request;
  };
  const waiting = (input: Input): DemoRequest => {
    const request = find(input);
    requireWaiting(statusOf(request));
    return request;
  };
  const answer = (
    request: DemoRequest,
    status: ApprovalStatus,
    by: DemoActor,
    note: unknown = null,
    at = now(),
  ): { readonly requestId: string } => {
    request.status = status;
    request.decidedBy = by.userId;
    request.decidedByName = by.name;
    request.decidedAt = at;
    request.note = typeof note === 'string' && note.trim() !== '' ? note.trim() : null;
    notify();
    return { requestId: request.id };
  };
  /** What the decision's own command refuses, as it is judged when asked and when approved. */
  const judgeDecision = async (kind: ApprovalKind, input: Input): Promise<void> => {
    const { handler } = kind;
    if (handler !== undefined) await judgeCommand(handler as never, input, commands());
  };
  const requireDecider = (me: DemoActor, request: DemoRequest): void => {
    if (me.userId === request.requestedBy)
      throw refuse('ownRequest', { code: 'PERMISSION_DENIED' });
    if (!me.can(kindOf(request.kind).permission)) {
      throw refuse('cannotDecide', { code: 'PERMISSION_DENIED' });
    }
  };

  const run: Readonly<Record<string, (input: Input, me: DemoActor) => Promise<unknown>>> = {
    requestApproval: async (given, me) => {
      const kind = kindOf(String(given['kind']));
      const input = inputOf(kind, given['input']);
      const against = asked(kind, input);
      if (against === null) throw new DomainError('ENTITY_NOT_FOUND');
      await judgeDecision(kind, input);
      if (!kind.fits(input as never)) throw refuse('notNeeded', { code: 'VALIDATION_FAILED' });
      if (
        (!me.can(kind.askPermission) && !me.can(kind.permission)) ||
        kind.asksFor?.(input as never, me.userId) === false
      ) {
        throw refuse('cannotAsk', { code: 'PERMISSION_DENIED' });
      }
      const blocked = decisionOf(kind).blocked?.(input) ?? null;
      if (blocked !== null) throw blocked.refusal;
      const target = targetOf(kind, input).entityId;
      const twice = requests.some(
        (other) =>
          other.status === 'waiting' &&
          other.kind === kind.id &&
          other.basis === against.basis &&
          blockOn(other) !== 'closed' &&
          targetOf(kind, other.input).entityId === target,
      );
      if (twice) throw refuse('alreadyAsked');
      const reason = String(given['reason']);
      const request = add({ kind: kind.id, input, reason, by: me, at: now() }, against);
      notify();
      return { requestId: request.id };
    },
    approveRequest: async (given, me) => {
      const request = waiting(given);
      const kind = kindOf(request.kind);
      if (!me.can(kind.commandPermission)) throw new DomainError('PERMISSION_DENIED');
      await judgeDecision(kind, request.input);
      requireDecider(me, request);
      const block = blockOn(request);
      if (block !== null && block !== 'closed') throw block.refusal;
      const room = me.roomOf(decisionLimit(kind), targetOf(kind, request.input).entityId);
      const reach = kind.countsInNoDay === true ? room?.perRecord : room?.amount;
      if (reach !== undefined && countedOf(kind, request.input, request.amount) > reach) {
        throw refuse('overLimit', { code: 'PERMISSION_DENIED' });
      }
      // The answer comes before what it does, as the approver's device signs them. The decision's
      // own rules may still refuse it: then the request goes on waiting.
      const at = now();
      await decisionOf(kind).apply?.(request.input, request.id);
      return answer(request, 'approved', me, given['note'], at);
    },
    rejectRequest: async (given, me) => {
      const request = waiting(given);
      requireDecider(me, request);
      return answer(request, 'rejected', me, given['note']);
    },
    withdrawRequest: async (given, me) => {
      const request = find(given);
      const permit = kindOf(request.kind).handler === undefined;
      requireWithdrawable({ status: statusOf(request), permit }, openPermit(request));
      if (request.requestedBy !== me.userId)
        throw refuse('notYours', { code: 'PERMISSION_DENIED' });
      return answer(request, 'withdrawn', me);
    },
  };

  /** As the queries show it (queries.ts `readable`): their own, or of a kind open to them. */
  const readable = (request: DemoRequest): boolean => {
    const { read } = kindOf(request.kind);
    return read === undefined || request.requestedBy === actor().userId || actor().can(read);
  };
  /** Newest first; asked at one moment, the last one asked. */
  const listed = (input: Input): readonly ApprovalRow[] => {
    const rows = requests
      .filter(readable)
      .sort((a, b) => b.requestedAt - a.requestedAt)
      .map(rowOf);
    if (input['mine'] === true) return rows.filter((row) => row.mine);
    const targetId = input['targetId'];
    return typeof targetId === 'string'
      ? rows.filter((row) => row.targetId === targetId)
      : rows.filter((row) => row.status === 'waiting' && (row.mine || row.canDecide));
  };
  const queries: Readonly<Record<string, (input: Input) => readonly unknown[]>> = {
    approvalRequests: listed,
    approvalRequest: (input) => {
      const request = find(input);
      if (!readable(request)) throw new DomainError('ENTITY_NOT_FOUND');
      return [rowOf(request)];
    },
    approvalBasis: (given) => {
      const kind = kindOf(String(given['kind']));
      const input = inputOf(kind, given['input']);
      const against = asked(kind, input);
      return [
        against === null ? null : { ...against, counted: countedOf(kind, input, against.amount) },
      ];
    },
  };

  return {
    /**
     * What was approved under this record's id, as the rules read a permit: what the acting person
     * asked for, or with `anyone` what whoever asked (permits.ts `approvedPermitInputs`).
     */
    approvedInputs: (kind: string, targetId: string, anyone = false): readonly Input[] =>
      requests
        .filter(
          (request) =>
            request.kind === kind &&
            request.status === 'approved' &&
            (anyone || request.requestedBy === actor().userId) &&
            targetOf(kindOf(kind), request.input).entityId === targetId,
        )
        .map((request) => request.input),
    query: async (name: string, input: Input) => ({
      rows: queries[name]!(input),
      nextCursor: null,
    }),
    run: (name: string, input: Input): Promise<unknown> => run[name]!(input, actor()),
  };
}
