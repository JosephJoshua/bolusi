// What can be asked for. A module whose decisions an owner may hand out declares each as a kind:
// the command approval runs, who may ask, who may decide, and what the request depends on. The
// approvals module knows no other module; the one module list (src/index.ts) hands it the kinds,
// as it hands money its document sources.
import type { Kysely } from 'kysely';
import type { z } from 'zod';

import { RuleRefusal, type CommandContext, type CommandHandlerResult } from '@bolusi/core';

/** Where a request is judged: the business and store it was asked in. */
export interface ApprovalScope {
  readonly tenantId: string;
  readonly storeId: string;
}

/** What a request is about, as the asker's store records it (a servisan). */
export interface ApprovalTarget {
  readonly entityType: string;
  readonly entityId: string;
}

/** One thing a request is about, by name: a piece of a sale, with how many. */
export interface ApprovalSubjectLine {
  readonly name: string;
  readonly qty: number;
  /** It goes to Rusak. */
  readonly damaged: boolean;
}

/** What a request is about, for the approver to read: the record's number and its lines. */
export interface ApprovalSubject {
  readonly label: string;
  readonly lines: readonly ApprovalSubjectLine[];
  /** Whom the record is for (a sale's customer); null or absent when it names nobody. */
  readonly customer?: string | null;
  /** What the record's customer still owes on it now (a sale's bon); absent when none is read. */
  readonly owed?: number;
  /** The customer's bon limit and what they owe on it besides this record; null without a limit. */
  readonly bon?: { readonly limit: number; readonly owed: number } | null;
  /** What the record comes to now (a servisan's price), which the request lowers. */
  readonly total?: number;
  /** The price line a correction puts right, as the servisan names it. */
  readonly line?: string;
  /** What a cancel charges, and how much of the down payment goes back; that is absent unread. */
  readonly cancel?: { readonly fee: number; readonly refund?: number };
  /** A down payment to fix: what was paid when it was asked, and the method the fix names. */
  readonly downPayment?: {
    readonly paid: number;
    readonly account: string;
    /** The name the store gave it; null for the main drawer's cash. */
    readonly method: string | null;
    /** All of it is recorded again through that method, which none of it came by. */
    readonly moved: boolean;
  };
  /** What was approved has been taken back since (a cancelled servisan opened again). */
  readonly undone?: boolean;
}

/** The request a subject is read for: what it was asked against and how it stands. */
export interface AskedRequest {
  readonly basis: string;
  readonly status: string;
  readonly decidedAt: number | null;
}

/** An op as a decision records it: its type, the record it is on and what its payload says. */
export interface DecisionOp {
  readonly type: string;
  readonly entityId?: string;
  /** What the payload holds, among the rest: a nested object is matched the same way. */
  readonly payload?: Readonly<Record<string, unknown>>;
}

/** The ops approving a request records, for the server to take exactly those with the approval. */
export interface DecisionOps {
  /** Each of these is there, once, with the money it moves: what the request does not name included. */
  readonly decision: readonly DecisionOp[];
  /**
   * What may come with them any number of times: a list only the decision's own unit counts, such as
   * the pieces a cancelled sale brings back. Never money.
   */
  readonly repeated?: readonly DecisionOp[];
}

/** Why a decision cannot be made now, though its record stands as it was asked. */
export interface DecisionBlock {
  readonly refusal: RuleRefusal;
  /** It never can be again (too late): the request closes. False when it only waits (sent out). */
  readonly forGood: boolean;
}

/** What a decision's own check refused with, as what blocks it; any other failure is thrown on. */
export function blockOf(error: unknown, forGood: (refusal: RuleRefusal) => boolean): DecisionBlock {
  if (!(error instanceof RuleRefusal)) throw error;
  return { refusal: error, forGood: forGood(error) };
}

export interface ApprovalKind<Input = never> {
  /** `<module>.<decision>`, e.g. `repair.discount`; its copy is `approvals.kind.<id>`. */
  readonly id: string;
  /** What is asked: the input of the command approval runs. */
  readonly input: z.ZodType<Input>;
  /**
   * The command approval runs, as the approver. Left out, the approval is a permit the counter uses
   * later, with the customer there (Bayar nanti at handover), and the owning module's rules read it.
   */
  readonly handler?: (
    input: Input,
    ctx: CommandContext,
  ) => CommandHandlerResult<unknown> | Promise<CommandHandlerResult<unknown>>;
  /**
   * What `handler` records for this request, asked before it is judged. Every kind with a handler
   * says it (`approvalKind`): the approval and these stand or fall together, and nothing else is
   * taken with it.
   */
  readonly records?: (
    db: Kysely<never>,
    scope: ApprovalScope,
    input: Input,
    request: { readonly id: string; readonly amount: number },
  ) => DecisionOps | Promise<DecisionOps>;
  /** The command's own permission, required of the approver as running it would. */
  readonly commandPermission: string;
  /**
   * The decision's permission, the one a limit covers: whoever decides holds it (within their
   * limit, which the command's own rules check), and holding it lets someone ask too.
   */
  readonly permission: string;
  /**
   * What someone other than the asker must hold to read such a request at all, when asking tells
   * something personal (why they are away). Left out, everyone who works in approvals may.
   */
  readonly read?: string;
  /** Who else may ask: someone who can start this work (the counter asks for a discount). */
  readonly askPermission: string;
  /** Whose decision someone may ask for, where not everyone's: their own forgotten clock only. */
  readonly asksFor?: (input: Input, askedBy: string) => boolean;
  /** Whether the input really needs a decision (a discount lowers the price). */
  readonly fits: (input: Input) => boolean;
  readonly target: (input: Input) => ApprovalTarget;
  /**
   * What the decision is worth in rupiah, for the approver to read and the limit to count, or null
   * when the target is gone. Read with the same queries on the device and the server.
   */
  readonly amount: (
    db: Kysely<never>,
    scope: ApprovalScope,
    input: Input,
  ) => Promise<number | null>;
  /**
   * What the approver's limit counts when they approve, if more than `amount`: this decision with
   * the ones of its kind already standing on the target (a servisan's other discounts). Checked
   * on the approval itself, so it is refused together with a decision over the approver's limit.
   */
  readonly counted?: (db: Kysely<never>, scope: ApprovalScope, input: Input) => Promise<number>;
  /** The decision takes nothing off by itself (a handover taken back), so it counts in no day. */
  readonly countsInNoDay?: true;
  /**
   * The permission whose limit the decision's own rules hold the approver to, when not
   * `permission` (a down payment fix voids payments, so the refund limit counts it).
   */
  readonly limitPermission?: string;
  /**
   * What the request depends on, as one string (the servisan's state and price): a request asked
   * against one basis no longer fits once it changes, and is never approved then. Null when the
   * target is gone.
   */
  readonly basis: (db: Kysely<never>, scope: ApprovalScope, input: Input) => Promise<string | null>;
  /**
   * What stops the decision at `at`, as its own rules hold it, limits aside; null when nothing does.
   * An ask for a step that is blocked is refused, so nobody waits on an approval that cannot run; a
   * waiting one closes when it is blocked for good, and until then says why it cannot be approved.
   * Left out, any record `basis` finds is open.
   */
  readonly blocked?: (
    db: Kysely<never>,
    scope: ApprovalScope,
    input: Input,
    at: number,
  ) => Promise<DecisionBlock | null>;
  /**
   * What the request is about by name (a sale's number and the items asked about), read with the
   * request so the approver sees it; null when the record is not on this device.
   */
  readonly subject?: (
    db: Kysely<never>,
    scope: ApprovalScope,
    input: Input,
    /** Whether the reader holds a permission: money they may not read is left out. */
    may: (permissionId: string) => boolean,
    request: AskedRequest,
  ) => Promise<ApprovalSubject | null>;
}

/** The registered kinds, by id. */
export type ApprovalKinds = Readonly<Record<string, ApprovalKind>>;

/** Declares a kind with its input type checked against its handler, and what the handler records. */
export function approvalKind<Input>(
  kind: ApprovalKind<Input> &
    (
      | { readonly handler?: undefined; readonly records?: undefined }
      | Required<Pick<ApprovalKind<Input>, 'handler' | 'records'>>
    ),
): ApprovalKind {
  return kind as unknown as ApprovalKind;
}
