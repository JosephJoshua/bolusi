// Who can decide a request: the same reading on the device (Perlu dicek, `canDecide`) and on the
// server (who is told a request waits). Deciding needs the decision's permission and its command's;
// approving is held to the limit on `limitedBy` for what it counts.
import type { Kysely } from 'kysely';

import type { ApprovalKind, ApprovalKinds, ApprovalScope } from './kinds.js';

/** The permissions whoever decides a request of `kind` holds. */
export function decisionPermissions(kind: ApprovalKind): readonly string[] {
  return [kind.permission, kind.commandPermission];
}

/** The permission whose limit approving a request of `kind` is held to. */
export function decisionLimit(kind: ApprovalKind): string {
  return kind.limitPermission ?? kind.permission;
}

/** A stored request, as far as its standing reads it. */
export interface StoredRequest {
  readonly kind: string;
  readonly inputJson: string;
  readonly basis: string;
  readonly amount: number | string | bigint;
  readonly status: string;
}

/**
 * Whether the request's record still stands as it was asked: the same basis and amount now (for a
 * permit, an amount no larger). A waiting request that no longer stands reads closed and is never
 * approved.
 */
export async function requestStands(
  db: Kysely<never>,
  scope: ApprovalScope,
  kind: ApprovalKind | undefined,
  input: unknown,
  row: Pick<StoredRequest, 'basis' | 'amount'>,
): Promise<boolean> {
  if (kind === undefined) return false;
  const parsed = kind.input.safeParse(input);
  if (!parsed.success) return false;
  const basis = await kind.basis(db, scope, parsed.data as never);
  const amount = await kind.amount(db, scope, parsed.data as never);
  if (basis === null || basis !== row.basis || amount === null) return false;
  // A permit allows up to its amount, so money paid in since (a smaller amount now) keeps it.
  return kind.handler === undefined ? amount <= Number(row.amount) : amount === Number(row.amount);
}

/** What deciding a waiting request needs of the decider now. */
export interface DecisionNeeds {
  readonly permissions: readonly string[];
  readonly limitedBy: string;
  /** What approving counts against `limitedBy`. */
  readonly counted: number;
}

/**
 * What deciding `row` needs now, or null when nobody can decide it: it is not waiting, its kind is
 * unknown, or its record moved on since it was asked.
 */
export async function decisionNeeds(
  db: Kysely<never>,
  scope: ApprovalScope,
  kinds: ApprovalKinds,
  row: StoredRequest,
): Promise<DecisionNeeds | null> {
  const kind = kinds[row.kind];
  if (row.status !== 'waiting' || kind === undefined) return null;
  const input = JSON.parse(row.inputJson) as unknown;
  if (!(await requestStands(db, scope, kind, input, row))) return null;
  const parsed = kind.input.safeParse(input);
  if (!parsed.success) return null;
  return {
    permissions: decisionPermissions(kind),
    limitedBy: decisionLimit(kind),
    counted:
      kind.counted === undefined
        ? Number(row.amount)
        : await kind.counted(db, scope, parsed.data as never),
  };
}
