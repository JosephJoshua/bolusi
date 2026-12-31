// Per-op-type rules: what must be true of the current records for an op of this type to be
// recorded (a legal state change, a target that exists in this store, a value only this device may
// mint). Declared once, next to the type's schema and permission (`OperationDeclaration.rule`), and
// run on BOTH sides:
//
//   the device — by the append path, on every op a command produces, inside the append
//                transaction and before the insert, against the device's projection. A command
//                cannot save an op its rule refuses, so a handler has no separate copy of the rule.
//   the server — by push ingestion, against the server's own projection, after the permission
//                check. A refusal spends the op's chain position like any other (pipeline.ts).
//
// The server's answer is the one that counts: it judges against every op it has accepted, while a
// device only knows what it has pulled. A device that acted on a stale view gets the refusal back
// and rolls the op out of its projection.
//
// A rule reads; it never writes. It refuses by throwing a `RuleRefusal`: a `DomainError` that also
// names one of its module's declared reasons (`defineRefusals`), so the person sees what exactly was
// wrong ("Servisan ini sudah dibatalkan"), both when the device refuses a command and when the
// server's refusal comes back under sync problems. Anything else it throws is a fault, not a verdict.
import type { Kysely } from 'kysely';

import type { PaidElsewhere, SignedOperation, StaffAway, StoreKind } from '@bolusi/schemas';

import {
  DomainError,
  type DomainErrorCode,
  type DomainErrorDetails,
} from '../errors/domain-error.js';

export interface HoldsPermissionOptions {
  /**
   * False when the op does not use the power, only asks whether its author has it (asking for an
   * approval of what one may also do oneself). Default true: the author holding a `decision`
   * permission the rule asks about makes the op that decision, which a shared device must prove
   * (server oplog/steps/decision.ts).
   */
  readonly uses?: boolean;
}

/**
 * What a limit is asked for: the record it is used on (a servisan, a sale), whose amount then counts
 * in the author's day; null for a power that takes nothing off by itself, which counts in no day; or
 * only to know, as `HoldsPermissionOptions.uses`.
 */
export type LimitCheck =
  | {
      readonly record: string | null;
      /**
       * All that was taken off the record, where `amount` leaves out what the author's device had
       * not heard of: the day counts the whole of it.
       */
      readonly takenOff?: number;
    }
  | { readonly uses: false };

/** What a rule may consult besides the op itself. */
export interface OpRuleContext<DB> {
  /** The judging side's projection, inside the transaction that will record the op. */
  readonly db: Kysely<DB>;
  /**
   * Whether `userId` holds `permissionId` in the op's store, by the judging side's directory: the
   * device's synced copy on a device, the server's own on the server. For ops that name another
   * user who must be able to do something (a technician being assigned).
   */
  holdsPermission(
    userId: string,
    permissionId: string,
    options?: HoldsPermissionOptions,
  ): Promise<boolean>;
  /**
   * The roles `userId` holds in the op's store, by the same directory as `holdsPermission`: for a
   * rule that limits something to named roles (a cash drawer only some roles may use).
   */
  rolesOf(userId: string): Promise<readonly string[]>;
  /**
   * Whether `userId` held `permissionId` in the op's store until they stopped working there, when
   * the op's device cannot have heard that they did: for what was already handed to them (a kasbon
   * in cash). Absent on a device, which knows only its own directory. Rules ask through
   * {@link refuseUnlessLeftUnheard}.
   */
  heldUntilLeaving?(userId: string, permissionId: string): Promise<boolean>;
  /**
   * When `userId` did not work at the op's store (`away`, open while they are gone) and when they
   * worked at another one (`excused`), as its devices are told (server identity/departures.ts).
   * Absent on a device, whose screens go by the same times from its staff list.
   */
  whereabouts?(userId: string): Promise<{
    readonly away?: readonly StaffAway[];
    readonly excused?: readonly StaffAway[];
  }>;
  /**
   * What the business's other stores set and paid `userId`, for what counts once per person; null
   * when none did. A device goes by what its last pull said.
   */
  paidElsewhere(userId: string): Promise<PaidElsewhere | null>;
  /**
   * Whether any of it changed without the op's device having heard, as {@link unheard} for records
   * of this store. Absent on a device.
   */
  paidElsewhereUnheard?(userId: string): Promise<boolean>;
  /**
   * SHA-256 from the judging side's crypto port, for a value an op must have derived by hash (a
   * customer's status link code) rather than chosen.
   */
  sha256(data: Uint8Array): Uint8Array;
  /**
   * Whether `userId` holds `permissionId` in the op's store AND may use it for `amount` rupiah:
   * within what their store set for a limited role (authz/limits.ts), for one record and, when it
   * names the record it is used on, for the store day with all else they used; or with no limit.
   * `amount` is everything taken off that record so far, this with it. The same directory as
   * `holdsPermission`.
   */
  withinLimit(
    userId: string,
    permissionId: string,
    amount: number,
    check: LimitCheck,
  ): Promise<boolean>;
  /**
   * What kind of store `storeId` is, for an op that names another store (a payment to a Gudang):
   * the server's own record, or on a device the business's stores as its last bundle listed them.
   * Null when the judging side knows no such store; a device that does not know it yet leaves the
   * judgement to the server.
   */
  storeKind(storeId: string): Promise<StoreKind | null>;
  /**
   * Whether `storeId` had closed by `at` (owner decision 2026-12-27), as `storeKind` knows stores:
   * false for one the judging side does not know. A device knows only that it closed, not when.
   */
  storeClosed(storeId: string, at: number): Promise<boolean>;
  /**
   * When the server received the op (ms epoch, server clock); absent on a device, which judges by
   * the op's own timestamp. A rule whose verdict turns on time and must not trust the author's
   * clock (a phone set back to open a free warranty claim) judges by this when present.
   */
  readonly receivedAt?: number;
  /**
   * Up to when the op's device knew what the server held when it made the op (ms epoch, server
   * clock): everything that reached the server before this, it had pulled. Null if it never synced; absent
   * on a device. A rule weighing what the author could have known offline (a price changed since
   * the phone last heard) may accept what stood any time since then.
   */
  readonly deviceSyncedAt?: number | null;
  /**
   * Of these records, the ones another device changed that the op's device had not heard of when it
   * made the op. Absent on a device, whose own records are all it knows. Rules ask through
   * {@link refuseUnlessUnheard}.
   */
  unheard?(entityIds: readonly string[]): Promise<ReadonlySet<string>>;
  /**
   * Whether the op's device had already pulled every change others made to these records when it
   * sent the op, whatever time the op says. Absent on a device. For a record a wrong clock could
   * slip past {@link unheard}: a device sends all it recorded before each pull, so what it sends
   * after a pull it recorded after it, but for one made while a long pull was running. With
   * `types`, only changes of those types count.
   */
  pulled?(entityIds: readonly string[], types?: readonly string[]): Promise<boolean>;
  /**
   * When the first change of these types to these records that {@link unheard} would name was made,
   * by its own device's clock; null when there is none. Absent on a device. See {@link knownFrom}.
   */
  unheardFrom?(types: readonly string[], entityIds: readonly string[]): Promise<number | null>;
  /**
   * The ops of `type` the op's device made before this one and the server refused by a rule in this
   * very push, so its people had not heard: goods they took back, whose money they then handed over.
   * Each author's right to decide it is proven, not their limit. Absent on a device.
   */
  refusedBefore?(type: string): Promise<readonly SignedOperation[]>;
  /**
   * Whether the business's books still take records in this store month (`2026-11`): not one the
   * owner closed, nor one before the business began. A device answers from what it last heard.
   */
  monthOpen?(month: string): Promise<boolean>;
  /** Told the reason an op stands despite a rule ({@link refuseUnlessUnheard}), for its flag. */
  stands?(refusal: string): void;
  /** Told the reason an op stands without a record it names ({@link refuseUnlessHappened}). */
  standsWithout?(refusal: string): void;
  /**
   * Whether the judging side holds the ops read with `permissionId`: a device holds only what its
   * people may read (least-privilege sync). Absent on the server, which holds everything. A rule
   * that weighs records a device may not hold (part costs) leaves that judgement to the server.
   */
  readHere?(permissionId: string): boolean;
  /**
   * True only when the server judges an op it writes itself, signed by the tenant's system device
   * (a delivery priced from its bill). Never set for a pushed op or on a device, so a rule that
   * lets the system author do something lets nobody else.
   */
  readonly bySystem?: boolean;
}

/** Throws a `DomainError` when `op` must not be recorded against the current records. */
export type OpRule<DB> = (op: SignedOperation, ctx: OpRuleContext<DB>) => Promise<void>;

/**
 * A rule's refusal. `refusal` is the copy key `<module>.refusal.<reason>`: the device shows it for a
 * refused command, and the server sends it back as a RULE_VIOLATED op's reason.
 */
export class RuleRefusal extends DomainError {
  readonly refusal: string;

  constructor(
    code: DomainErrorCode,
    refusal: string,
    details?: DomainErrorDetails,
    message?: string,
  ) {
    super(code, { ...details, refusal }, message ?? refusal);
    this.refusal = refusal;
  }
}

/**
 * Refuse an op, unless it records something that already happened (cash handed over) and what
 * stands in its way is a record its device had not heard of. Refusing it then would only lose the
 * record: the money is gone all the same. The server takes it and flags it for an owner (sync
 * conflict-detection.ts, the refusal's key), and the rule goes on to its other checks.
 *
 * `because` names the records that make the op wrong: the pay already recorded, the terms changed.
 * Never for a right the author lacks (a role, a limit lowered): that is refused, heard of or not.
 */
export async function refuseUnlessUnheard(
  ctx: Pick<OpRuleContext<never>, 'unheard' | 'stands'>,
  refusal: RuleRefusal,
  because: readonly string[],
): Promise<void> {
  if (await isUnheard(ctx, because)) {
    ctx.stands?.(refusal.refusal);
    return;
  }
  throw refusal;
}

/**
 * Refuse an op that hands something to `userId`, who does not hold `permissionId` here, unless they
 * did until they stopped working here and the op's device had not heard. The cash is with them all
 * the same: the op stands and is flagged, as with {@link refuseUnlessUnheard}. Someone who then also
 * held `without` (an owner) is refused as before they left.
 */
export async function refuseUnlessLeftUnheard(
  ctx: Pick<OpRuleContext<never>, 'heldUntilLeaving' | 'stands'>,
  refusal: RuleRefusal,
  who: { readonly userId: string; readonly permissionId: string; readonly without: string },
): Promise<void> {
  if (
    (await ctx.heldUntilLeaving?.(who.userId, who.permissionId)) === true &&
    (await ctx.heldUntilLeaving?.(who.userId, who.without)) === false
  ) {
    ctx.stands?.(refusal.refusal);
    return;
  }
  throw refusal;
}

/**
 * Refuse an op naming a record that is not here, on the device, which offers only what it holds.
 * The server takes it, since what it records already happened (cash handed over) whatever became
 * of the other record, and flags it for an owner unless something else about it is flagged. While
 * the record may still come (held for an owner, or lost with a restored backup) the op waits, as a
 * refused one does (the server's oplog/pipeline.ts).
 */
export function refuseUnlessHappened(
  ctx: Pick<OpRuleContext<never>, 'standsWithout'>,
  refusal: RuleRefusal,
): void {
  if (ctx.standsWithout === undefined) throw refusal;
  ctx.standsWithout(refusal.refusal);
}

/**
 * Whether another device changed any of these records without the op's device having heard, by the
 * server's word; never on a device. For what already happened and needs no owner after all: goods
 * sold off the shelf after they left the list. Where one should look, `refuseUnlessUnheard`.
 */
export async function isUnheard(
  ctx: Pick<OpRuleContext<never>, 'unheard'>,
  entityIds: readonly string[],
): Promise<boolean> {
  return entityIds.length > 0 && ((await ctx.unheard?.(entityIds))?.size ?? 0) > 0;
}

/**
 * From when on the op's author may have gone by an older version of these records: any that stood
 * from then to the op is one their device may still have shown (a price, a customer's category).
 * Histories are kept by the changing device's clock, so a change made before it reached the server
 * counts from when it was made, not from when it arrived.
 */
export async function knownFrom(
  op: Pick<SignedOperation, 'timestamp'>,
  ctx: Pick<OpRuleContext<never>, 'deviceSyncedAt' | 'unheardFrom'>,
  types: readonly string[],
  entityIds: readonly string[],
): Promise<number> {
  const first = await ctx.unheardFrom?.(types, entityIds);
  return Math.min(op.timestamp, ctx.deviceSyncedAt ?? op.timestamp, (first ?? Infinity) - 1);
}

interface RefuseOptions {
  readonly code?: DomainErrorCode;
  readonly details?: DomainErrorDetails;
  readonly message?: string;
}

/**
 * A module's closed set of refusal reasons. Rules refuse with `refuse`, so the device and the server
 * give the same verdict. A command refuses only with `refuseOnDevice`, for a reason declared
 * device-only: a check the server cannot judge, such as a drawer figure it only estimates. Lint
 * keeps `refuse` out of commands (`bolusi/refusals-in-rules`).
 */
export interface Refusals<R extends string, D extends string = never> {
  readonly reasons: readonly (R | D)[];
  /**
   * Refuse with `reason`. `code` is the DomainError class a caller can branch on (default
   * INVALID_TRANSITION); the reason is what the person reads.
   */
  refuse(reason: R, options?: RefuseOptions): RuleRefusal;
  refuseOnDevice(reason: D, options?: RefuseOptions): RuleRefusal;
}

/**
 * Declare a module's refusal reasons. List them in the manifest's `refusals`, and give each one copy
 * at `<module>.refusal.<reason>` in every shipped locale: a gate test fails on a reason with none.
 */
export function defineRefusals<const R extends string, const D extends string = never>(
  moduleId: string,
  reasons: readonly R[],
  deviceOnly: readonly D[] = [],
): Refusals<R, D> {
  const make = (reason: R | D, options: RefuseOptions = {}) =>
    new RuleRefusal(
      options.code ?? 'INVALID_TRANSITION',
      `${moduleId}.refusal.${reason}`,
      options.details,
      options.message,
    );
  return { reasons: [...new Set([...reasons, ...deviceOnly])], refuse: make, refuseOnDevice: make };
}

/** The refusal copy key a thrown error carries, or null when it is not a rule's refusal. */
export function refusalKeyOf(error: unknown): string | null {
  return error instanceof RuleRefusal ? error.refusal : null;
}

/**
 * The refusal of a decision made on a shared device without the approval PIN: by the server for a
 * pushed op (oplog/steps/decision.ts) or an online call (`DECISION_PIN_REQUIRED`), and by the device
 * before saving (runtime.ts). The app asks for the approval PIN and tries once more (port.ts
 * `retryAfterDecision`).
 */
export const DECISION_NEEDS_PIN = 'platform.refusal.decisionNeedsPin';

/** Whether `error` is that refusal. */
export function needsApprovalPin(error: unknown): boolean {
  return refusalKeyOf(error) === DECISION_NEEDS_PIN;
}

/** An online call the server answered `DECISION_PIN_REQUIRED`, as the same refusal. */
export function approvalPinRefusal(): RuleRefusal {
  return new RuleRefusal('PERMISSION_DENIED', DECISION_NEEDS_PIN);
}
