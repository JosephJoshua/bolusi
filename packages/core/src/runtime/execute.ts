// The command runtime (04-module-contract §5.1) — THE only write path, and the single
// enforcement point for authorization (02-permissions §4).
//
// It composes three finished layers and adds no logic of its own to any of them:
//   the permission evaluator (task 09, ../authz)   — DECIDES. This file never re-derives a scope,
//                                                    never re-reads the directory, never builds a
//                                                    second registry (CLAUDE.md §2.8).
//   the op append path (task 06, ../oplog)         — completes, signs, chains, inserts.
//   the projection engine (task 08, ../projection) — applies, inside the append's transaction.
//
// THE SEQUENCE (§5.1), in this order, always:
//   1. input = command.input.parse(rawInput)      strict Zod → VALIDATION_FAILED
//   2. requirePermission(command.permission)      fail closed → PERMISSION_DENIED + denial op
//   3. result = command.handler(input, ctx)       PURE: reads via ctx.query only
//   4. complete drafts with EVERY §2.1 field      one timestamp stamp; location via the port
//   5. append locally          ┐ atomic
//   6. apply projections       ┘ one transaction
//   7. schedule sync (debounced)
//
// WHY STEP 2 DOES NOT CALL `ctx.requirePermission`. §5.1 writes the step as
// `ctx.requirePermission(command.permission)`, and this file deliberately does NOT do that. `ctx`
// is an ARGUMENT to `execute`, so anything ctx-shaped can be passed — including a ctx whose
// `requirePermission` is a no-op and whose `userId` is someone else's. Routing THE control through
// a caller-supplied object would make the one thing 02 §4 calls "the only control" overridable by
// its own caller. So step 2 calls the runtime's own evaluator directly, and the ctx is checked for
// this runtime's brand first (a foreign ctx denies). `ctx.requirePermission` remains, delegating to
// the identical internal function, for handlers that need a second input-dependent check — one
// implementation, two entry points.
//
// WHY A DENIAL IS AN ERROR AND NEVER AN EMPTY RESULT. 02 §4 / FR-1036: an empty result leaks "the
// store exists and is quiet". Every denial path here throws.
import {
  containsUnstorableText,
  MAX_PUSH_REQUEST_OPS,
  type Location,
  type OpSource,
} from '@bolusi/schemas';

import {
  DenialEmitter,
  PERMISSION_DENIAL_ENTITY_TYPE,
  PERMISSION_DENIED_OP_TYPE,
  type DenialSurface,
} from '../authz/denials.js';
import { authOperationRegistry } from '../auth/operations.js';
import { limitOfAllowance, type LimitRoom } from '../authz/limits.js';
import type { PermissionEvaluator } from '../authz/memo.js';
import { describeParseFailure } from '../errors/describe-parse-failure.js';
import { DomainError } from '../errors/domain-error.js';
// Type-only, and therefore erased: the module layer imports this file for `CommandHandlerResult`,
// so a value import here would be a genuine ESM cycle. `import type` makes the edge disappear at
// runtime (verbatimModuleSyntax keeps it honest).
import type { OperationScope } from '../module/define-module.js';
import type { OperationRegistry } from '../module/registry.js';
import { findUnits } from '../module/op-units.js';
import {
  appendLocalOps,
  type AppendContext,
  type AppendedOp,
  type OpAppendStore,
  type OpCheck,
  type ProjectionApply,
} from '../oplog/append.js';
import type { OpDraft } from '../oplog/draft.js';
import type { CryptoPort } from '../crypto/port.js';
import {
  assertDeviceClockTrusted,
  notBeforeServer,
  type ClockReading,
} from '../sync/clock-guard.js';
import {
  createCommandContext,
  CTX_RUNTIME_BRAND,
  defaultInvocation,
  isOwnContext,
  type BrandedCommandContext,
  type CommandContext,
  type CommandIdentity,
  type InputParser,
  type InvocationMeta,
  type QueryExecutorPort,
} from './ctx.js';
import type {
  ClockPort,
  DenialAuditDiagnosticsPort,
  IdSource,
  LocationPort,
  RuntimeTimerPort,
  SigningKeyPort,
  SyncSchedulerPort,
} from './ports.js';
import {
  DENIAL_AUDIT_EMIT_TIMEOUT_MS,
  PermissionEnforcementPoint,
  type DenialAuditBound,
} from './enforce.js';
import {
  assertSanctionedEmission,
  type SanctionedRuntimeEmissionType,
} from './runtime-emissions.js';

/**
 * The device's fixed scope (05 §2.1 attribution; 02 §5.2's v0 rule).
 *
 * **Held at CONSTRUCTION, not passed per command — deliberately.** 02 §5.2 is normative: the
 * evaluation store is the enrolled device's store, ALWAYS. If the caller supplied `storeId` per
 * command it could hand one store to the permission check and another to the envelope, and
 * "an op's recorded scope always equals the scope it was authorized in" would be a convention
 * someone has to honor instead of a fact. One field feeds both. A store visit (another store the
 * person works at, read live) is a runtime of its own whose identity names the store visited
 * (`CommandRuntimeOptions.homeStoreId`), so the rule still holds there.
 *
 * `userId` is NOT here: it is the one part of the identity that legitimately changes at runtime
 * (user switching, FR-1014), so it arrives with the context.
 */
export interface DeviceIdentity {
  readonly tenantId: string;
  /** Null = a tenant-scoped device context (05 §2.1). */
  readonly storeId: string | null;
  readonly deviceId: string;
}

/** What a handler returns (04 §5.1): op drafts + an optional typed result. */
export interface CommandHandlerResult<TResult = void> {
  readonly ops: readonly OpDraft[];
  readonly result?: TResult;
}

/**
 * A command (04 §5). The static `permission` declaration is what registry assembly resolves
 * (02 §3.2 rule 3) and what step 2 enforces.
 */
export interface CommandDefinition<TInput = unknown, TResult = void> {
  /**
   * The command's name — the manifest key (`commands: { createNote: {...} }`, 04 §5). Task 11's
   * `defineModule` populates it from that key; it is required here because the denial op's
   * `target` field (02 §7) names the command that was denied, and an audit record that cannot say
   * WHAT was attempted is not much of an audit record.
   */
  readonly name: string;
  /** The permission this command requires (04 §5, 02 §3.2 rule 3). */
  readonly permission: string;
  /** Strict Zod schema (04 §5.1 step 1). Unknown key / wrong type → VALIDATION_FAILED. */
  readonly input: InputParser<TInput>;
  /** PURE (04 §5.2): no clock, no db, no network, no nested commands. */
  readonly handler: (
    input: TInput,
    ctx: CommandContext,
  ) => CommandHandlerResult<TResult> | Promise<CommandHandlerResult<TResult>>;
}

/** Per-call options for `execute`. */
export interface ExecuteOptions {
  /**
   * A local write that must commit atomically with the command's ops, such as a secret that cannot
   * ride in a payload. Runs inside the append transaction after the ops are inserted and projected;
   * a throw rolls the command back. It runs after the permission check and the handler, so it can
   * never let a refused command write anything.
   */
  readonly withinAppend?: (ops: readonly AppendedOp[]) => Promise<void>;
}

/** What `execute` returns: the appended ops and the handler's optional typed result. */
export interface CommandOutcome<TResult = void> {
  readonly ops: readonly AppendedOp[];
  readonly result: TResult | undefined;
  /** The single §5.2 stamp applied to every op of this command. */
  readonly timestamp: number;
}

/** The sanctioned types are auth's, so their version is the one the auth registry declares. */
function sanctionedSchemaVersion(type: SanctionedRuntimeEmissionType): number {
  const version = authOperationRegistry.schemaVersionFor(type);
  if (version === undefined) {
    throw new Error(`runtime emission ${type} is not declared by the auth operation registry`);
  }
  return version;
}

/** An op the runtime appends without a command (04 §5.1's six sanctioned emissions). */
export interface RuntimeEmissionDraft {
  /** Compile-time restricted to the six; `assertSanctionedEmission` is the runtime backstop. */
  readonly type: SanctionedRuntimeEmissionType;
  readonly entityType: string;
  readonly entityId: string;
  readonly payload: Record<string, unknown>;
  /**
   * The op's `userId` (05 §2.1). Explicit because the six do not share one answer: a lockout op
   * is attributed to the locked-out user, a denial to the denied actor, a user-switch to the user
   * being switched to.
   */
  readonly userId: string;
  readonly source?: OpSource;
  readonly agentInitiated?: boolean;
  readonly agentConversationId?: string | null;
}

export interface CommandRuntimeOptions {
  readonly device: DeviceIdentity;
  /**
   * The device's own store, when this runtime acts in another one (`device.storeId`, a store visit):
   * only op types declared `anyStore` are written, and the runtime's own records (sign-in, denials) stay the home
   * store's. Absent: the device's own store, the usual case.
   */
  readonly homeStoreId?: string | null;
  /** The store visited has closed: what settles it may be written too (`anyStore: 'closed'`). */
  readonly visitClosed?: boolean;
  /** DECIDES authorization (task 09). The runtime calls it; it never re-implements it. */
  readonly evaluator: PermissionEvaluator;
  /**
   * The 04 §3 operation registry — resolves each op type's declared `schemaVersion` for `ctx.op()`.
   *
   * REQUIRED, not optional. An optional registry would need a fallback, and the only available
   * fallback is the `1` that task 10 left as a stopgap for exactly this task to remove — i.e. the
   * second answer CLAUDE.md §2.8 forbids, reintroduced as a default parameter. A runtime that
   * cannot say what version an op type is at cannot mint that op.
   */
  readonly operations: OperationRegistry;
  readonly store: OpAppendStore;
  readonly crypto: CryptoPort;
  readonly clock: ClockPort;
  readonly idSource: IdSource;
  readonly location: LocationPort;
  readonly signingKey: SigningKeyPort;
  readonly queryExecutor: QueryExecutorPort;
  /** Task 08's engine plugs in here; it runs INSIDE the append transaction (§5.1 steps 5–6). */
  readonly applyProjection: ProjectionApply;
  /**
   * The op-type rules (module/op-rules.ts), run on every op before it is saved. `createModuleRuntime`
   * always wires the registry's; only a runtime built by hand for modules without rules omits it.
   */
  readonly checkOp?: OpCheck;
  /** Once a command's changes are saved, before it answers. Must not throw. */
  readonly afterAppend?: () => Promise<void>;
  /**
   * What the last pull told of this device's clock (sync/clock-guard.ts): a command is refused on a
   * clock known to be wrong, and never stamped before a time the server already gave. Devices wire
   * it; the harness and tests may not.
   */
  readonly readClock?: () => Promise<ClockReading>;
  readonly syncScheduler: SyncSchedulerPort;
  /** Overrides the §7 denial-throttle window. For the suite's boundary cases only. */
  readonly denialThrottleWindowMs?: number;
  /**
   * Bounds the denial-audit emit so a never-settling op-append cannot wedge `execute()` on the deny
   * path (task 40, liveness). The app binds its `RuntimeTimerPort` (apps/mobile `systemTimer`); a test
   * binds a controllable one.
   *
   * OPTIONAL and OFF when absent — a caller that does not pass it keeps the pre-task-40 unbounded await,
   * so out-of-tree composition roots are unaffected until they wire it (activation is a one-line add at
   * the `createModuleRuntime` call site). The deny itself is NEVER conditional on this: a bounded-out
   * audit is treated like a failed one and the denial is thrown regardless (runtime/enforce.ts).
   */
  readonly denialAuditTimer?: RuntimeTimerPort;
  /**
   * The task-40 bound in ms (default `DENIAL_AUDIT_EMIT_TIMEOUT_MS`). Only consulted when
   * `denialAuditTimer` is set.
   */
  readonly denialAuditTimeoutMs?: number;
  /**
   * Where a LOST denial audit is reported (task 99; 02 §7, FR-1045). The app binds its client
   * diagnostics log; a monitor reads the run of `consecutiveFailures`.
   *
   * OPTIONAL and silent when absent — absent restores the pre-task-99 behaviour exactly, so no
   * composition root is forced to change. Wiring it is what turns "the denial audit trail is
   * quietly incomplete" into something an operator can see. It NEVER affects the denial: a denial
   * is thrown whether this is wired, unwired, or throws (runtime/enforce.ts).
   */
  readonly denialAuditDiagnostics?: DenialAuditDiagnosticsPort;
}

/**
 * The command runtime. One instance per device.
 *
 * Everything effectful is injected (08 §3.2), so the whole runtime is constructible from a
 * FakeClock + seeded IdSource and reproduces byte-for-byte per seed (testing-guide T-6) — which is
 * what every CHAOS scenario's simulator is built on.
 */
export class CommandRuntime {
  readonly #device: DeviceIdentity;
  /** The device's own store: `#device.storeId`, except on a store visit's runtime. */
  readonly #homeStoreId: string | null;
  readonly #visitClosed: boolean;
  readonly #evaluator: PermissionEvaluator;
  readonly #operations: OperationRegistry;
  readonly #store: OpAppendStore;
  readonly #crypto: CryptoPort;
  readonly #clock: ClockPort;
  readonly #idSource: IdSource;
  readonly #location: LocationPort;
  readonly #signingKey: SigningKeyPort;
  readonly #queryExecutor: QueryExecutorPort;
  readonly #applyProjection: ProjectionApply;
  readonly #checkOp: OpCheck | undefined;
  readonly #afterAppend: (() => Promise<void>) | undefined;
  readonly #readClock: (() => Promise<ClockReading>) | undefined;
  readonly #syncScheduler: SyncSchedulerPort;
  readonly #denialEmitter: DenialEmitter;
  /**
   * THE single control (02 §4), shared with the query runtime — see runtime/enforce.ts for why it
   * is one object rather than one per surface.
   */
  readonly #enforcement: PermissionEnforcementPoint;
  /** Identity of THIS runtime, for the ctx brand (ctx.ts). A fresh object per instance. */
  readonly #brand: object = {};

  constructor(options: CommandRuntimeOptions) {
    this.#device = options.device;
    this.#homeStoreId =
      options.homeStoreId === undefined ? options.device.storeId : options.homeStoreId;
    this.#visitClosed = options.visitClosed === true;
    this.#evaluator = options.evaluator;
    this.#operations = options.operations;
    this.#store = options.store;
    this.#crypto = options.crypto;
    this.#clock = options.clock;
    this.#idSource = options.idSource;
    this.#location = options.location;
    this.#signingKey = options.signingKey;
    this.#queryExecutor = options.queryExecutor;
    this.#applyProjection = options.applyProjection;
    this.#checkOp = options.checkOp;
    this.#afterAppend = options.afterAppend;
    this.#readClock = options.readClock;
    this.#syncScheduler = options.syncScheduler;

    // The emitter is constructed HERE, with its port bound to this runtime's emission channel —
    // it is not an injectable option. Task 09 owns the payload and the throttle ("decides WHETHER
    // to emit, never HOW"); this binding is the HOW. Injecting a pre-built emitter would let a
    // caller supply one whose port silently drops the op, turning the denial audit trail
    // (02 §7, FR-1045) off from the outside without changing a line of this file.
    this.#denialEmitter = new DenialEmitter(
      {
        emit: async (payload, context) => {
          await this.#emitSanctioned({
            type: PERMISSION_DENIED_OP_TYPE,
            entityType: PERMISSION_DENIAL_ENTITY_TYPE,
            entityId: this.#idSource(),
            payload: { ...payload },
            userId: context.userId,
            // §7: mirror the denied attempt's attribution — a denied agent attempt must be
            // visible AS one (ARCH-001 §9.3).
            source: asOpSource(context.source),
            agentInitiated: context.agentInitiated,
            agentConversationId: context.agentConversationId ?? null,
          });
        },
      },
      {
        now: () => this.#clock.now(),
        ...(options.denialThrottleWindowMs !== undefined
          ? { windowMs: options.denialThrottleWindowMs }
          : {}),
      },
    );

    // The task-40 liveness bound on the denial-audit emit, or null (unbounded) when no timer is
    // wired — see `CommandRuntimeOptions.denialAuditTimer`.
    const denialAuditBound: DenialAuditBound | null =
      options.denialAuditTimer !== undefined
        ? {
            timer: options.denialAuditTimer,
            timeoutMs: options.denialAuditTimeoutMs ?? DENIAL_AUDIT_EMIT_TIMEOUT_MS,
          }
        : null;

    this.#enforcement = new PermissionEnforcementPoint(
      this.#evaluator,
      this.#denialEmitter,
      denialAuditBound,
      // Task 99: where a lost denial audit surfaces, or null for the pre-task-99 silence. Unlike
      // the emitter above this IS injectable, and safely so — it is a write-only diagnostics sink
      // with no authority over the emission: a caller supplying a hostile one can make itself
      // deaf to lost audits, which is exactly the state every caller is in without it, and can
      // neither suppress an op nor influence a denial.
      options.denialAuditDiagnostics ?? null,
    );
  }

  /** Whether this runtime acts in a store other than the device's own (a store visit). */
  get visiting(): boolean {
    return this.#device.storeId !== this.#homeStoreId;
  }

  /** Whether the store visited has closed, so only what settles it is written. */
  get settling(): boolean {
    return this.visiting && this.#visitClosed;
  }

  /**
   * Whether screens offer a permission's actions now: on a store visit, none whose work belongs to
   * the store's own devices (`OperationRegistry.homeStoreOnly`), so the visit reads as a view.
   */
  offers(permissionId: string): boolean {
    return !this.visiting || !this.#operations.homeStoreOnly(permissionId, this.#visitClosed);
  }

  /** The denial emitter's throttle state — for diagnostics and for the suite's denominator (T-14). */
  get denialEmitter(): DenialEmitter {
    return this.#denialEmitter;
  }

  /** What is left of the user's limit on `record` (null: a new one) in today's store day. */
  roomOf(identity: CommandIdentity, permissionId: string, record: string | null): LimitRoom | null {
    return this.#enforcement.room(identity, permissionId, record, this.#clock.now());
  }

  /**
   * THE enforcement point (02 §4), for the query runtime to share.
   *
   * Exposing it grants no authority: every method on it consults this runtime's real evaluator, so
   * a holder can only ask the question, never decide the answer. What it DOES do is guarantee the
   * query surface is checked by the same object as the command surface — same evaluator reference,
   * same §7 throttle memory (runtime/enforce.ts).
   */
  get enforcementPoint(): PermissionEnforcementPoint {
    return this.#enforcement;
  }

  /**
   * Build a `ctx` for the active user (04 §5.2).
   *
   * `userId` is the only per-context identity input — the device scope is fixed at construction
   * (see `DeviceIdentity`). `invocation` carries the 05 §2.1 attribution defaults unless the
   * caller is the agent (ARCH-001 §9.3).
   */
  createContext(userId: string, invocation?: Partial<InvocationMeta>): BrandedCommandContext {
    return this.#contextFor(userId, '(ad-hoc)', { ...defaultInvocation(), ...invocation });
  }

  #contextFor(userId: string, target: string, invocation: InvocationMeta): BrandedCommandContext {
    return createCommandContext(
      {
        identity: this.#identityFor(userId),
        newId: this.#idSource,
        randomBytes: (length) => this.#crypto.randomBytes(length),
        sha256: (data) => this.#crypto.sha256(data),
        resolveSchemaVersion: (type) => this.#resolveSchemaVersion(type),
        resolveScope: (type) => this.#resolveScope(type),
        requirePermission: (identity, permissionId, tgt, surface) =>
          this.#requirePermission(identity, permissionId, tgt, surface, invocation),
        hasPermission: (identity, permissionId) =>
          this.#enforcement.hasPermission(identity, permissionId),
        limitOf: (identity, permissionId) =>
          limitOfAllowance(this.#enforcement.allowance(identity, permissionId)),
        queryExecutor: this.#queryExecutor,
        invocation,
        brand: this.#brand,
      },
      target,
    );
  }

  /**
   * The op type's declared `schemaVersion` (04 §3) — the operation registry's answer.
   *
   * FAILS CLOSED on an unregistered type, before anything is appended. An unregistered type has no
   * declared version AND no applier (both come from the same 04 §3 declaration), so an op of that
   * type would append, sync to every device, and be folded by nobody — a permanent silent hole in
   * every projection, discoverable only by noticing data that never appears. Guessing `1` here is
   * how that op gets written.
   */
  #resolveSchemaVersion(type: string): number {
    const version = this.#operations.schemaVersionFor(type);
    if (version === undefined) {
      throw new DomainError(
        'VALIDATION_FAILED',
        { opType: type, issue: 'op type not declared by any registered module' },
        `op type ${type} is not in the operation registry (04 §3) — declare it in the module's \`operations\` block, with its schemaVersion, reversal and applier. An op type with no applier folds into nothing on every device.`,
      );
    }
    return version;
  }

  /**
   * The op type's declared envelope scope (01 §6) — the same registry entry `#resolveSchemaVersion`
   * reads.
   *
   * FAILS CLOSED on an unregistered type for the same reason that one does, and the failure is
   * unreachable in practice precisely because it does: `ctx.op()` resolves the version first, so an
   * undeclared type has already thrown by the time scope is asked for. It is written as a throw
   * rather than a `?? 'store'` fallback anyway — defaulting the scope of a type nobody declared
   * would silently record a tenant-scoped op in a store (or the reverse), permanently, in a signed
   * append-only log.
   */
  #resolveScope(type: string): OperationScope {
    const scope = this.#operations.scopeFor(type);
    if (scope === undefined) {
      throw new DomainError(
        'VALIDATION_FAILED',
        { opType: type, issue: 'op type not declared by any registered module' },
        `op type ${type} is not in the operation registry (04 §3) — its envelope scope (01 §6) is undeclared.`,
      );
    }
    return scope;
  }

  #identityFor(userId: string): CommandIdentity {
    return {
      tenantId: this.#device.tenantId,
      storeId: this.#device.storeId,
      userId,
      deviceId: this.#device.deviceId,
    };
  }

  /**
   * Execute a command — the 04 §5.1 sequence. See the file header for the step list and for why
   * step 2 does not route through `ctx`.
   *
   * @throws {DomainError} `VALIDATION_FAILED` (step 1), `PERMISSION_DENIED` (step 2), or whatever
   *   the handler throws (04 §5.2: typed DomainError).
   */
  async execute<TInput, TResult>(
    command: CommandDefinition<TInput, TResult>,
    rawInput: unknown,
    ctx: CommandContext,
    options: ExecuteOptions = {},
  ): Promise<CommandOutcome<TResult>> {
    // Step 0 — provenance. A ctx this runtime did not mint has an identity this runtime never
    // established, so there is nothing trustworthy to evaluate the permission against. Fail closed
    // (02 §5.2 step 7): deny, do not "probably fine" it. This is what stops a hand-rolled ctx from
    // walking a handler past step 2 with a borrowed userId.
    if (!isOwnContext(ctx, this.#brand)) {
      throw new DomainError(
        'PERMISSION_DENIED',
        { target: command.name, reason: 'evaluation_error' },
        'ctx was not created by this CommandRuntime (04 §5.2)',
      );
    }
    // BOTH recovered from the brand — never re-read off the ctx's own fields.
    //
    // `identity` decides what the permission is evaluated against and what every op is attributed
    // to; `invocation` decides how a denial op is attributed (02 §7). Same rule for both: an input
    // to an authorization decision comes from the binding THIS runtime minted, not from a property
    // of the object the call site handed back. `ctx.userId` is the §5.2 handler-facing copy of the
    // same value, and is deliberately not the source here.
    //
    // Neither is a discovered hole — the ctx is frozen and `createContext(userId)` takes the user
    // as an argument, so the trust boundary is "whoever holds the runtime instance names the
    // acting user" either way. It is that the decision path should not read a field a caller could
    // ever reach, so this stays correct if the freeze is lost or a field is added.
    const { identity, invocation } = ctx[CTX_RUNTIME_BRAND];

    // Step 1 — strict parse. An unknown key or a wrong type is VALIDATION_FAILED, and the handler
    // is never reached: nothing is appended and no projection moves.
    let input: TInput;
    try {
      input = command.input.parse(rawInput);
    } catch (cause) {
      throw new DomainError(
        'VALIDATION_FAILED',
        { command: command.name, issue: describeParseFailure(cause) },
        `input rejected by ${command.name}.input (04 §5.1 step 1)`,
      );
    }

    // Step 2 — THE control (02 §4). Unconditional, awaited, and ahead of the handler. There is no
    // flag, no fast path and no caller-supplied hook that can skip it: it is a direct call to this
    // runtime's own evaluator, and a denial throws before step 3 exists.
    await this.#requirePermission(
      identity,
      command.permission,
      command.name,
      'command',
      invocation,
    );

    // A device whose clock runs ahead would stamp ops the server refuses, so it saves nothing.
    const clock = await this.#readClock?.();
    if (clock !== undefined) assertDeviceClockTrusted(clock, this.#clock.now());

    // Step 3 — the handler. PURE (§5.2): its whole surface is the ctx built here.
    //
    // A handler may DECLARE a §5.4 restriction denial (e.g. auth.pin_change targeting non-self,
    // 02 §5.4.6) by throwing PERMISSION_DENIED/restriction_violated. It cannot EMIT the audit op —
    // it is pure — so the runtime does it here, through the SAME enforcement point step 2 uses
    // (02 §7 amended "Emitted by"): the handler declares, the runtime emits. Without this a
    // handler-level restriction denial is invisible in the FR-1045 audit — the exact gap task 44
    // closes. `denyRestriction` records (throttled, in try/catch) then throws, so the denial can
    // never slip the audit AND a failed audit can never un-deny it (task 10 ordering).
    const handlerCtx = this.#contextFor(ctx.userId, command.name, invocation);
    let handlerResult: CommandHandlerResult<TResult>;
    try {
      handlerResult = await command.handler(input, handlerCtx);
    } catch (cause) {
      if (isRestrictionDenial(cause)) {
        await this.#enforcement.denyRestriction(
          identity,
          command.permission,
          command.name,
          'command',
          invocation,
          cause.message,
        );
      }
      throw cause;
    }

    // A command's ops travel in one push request (a unit is judged whole), so a command with more
    // ops than a request holds could never reach the server and would block every later push.
    if (handlerResult.ops.length > MAX_PUSH_REQUEST_OPS) {
      throw new DomainError(
        'VALIDATION_FAILED',
        { command: command.name, issue: 'too many changes at once' },
        `${command.name} emitted ${handlerResult.ops.length} ops; a push request holds ${MAX_PUSH_REQUEST_OPS}`,
      );
    }

    // Step 3b — every emitted op type declares the permission its author must hold, and the server
    // re-checks exactly that on push. A command whose own permission differs from an op type it
    // emits must not write an op the server will refuse, so the actor must hold that one too. A
    // type declared with no permission is one only the runtime or the server writes; a command
    // emitting it would be an op nobody authorizes, so that is a defect, not a fast path.
    const opPermissions = new Set<string>();
    // An approval's decision goes where the approval may (`OperationUnit` lead): made alone, the
    // same change stays the store's own.
    const first = handlerResult.ops[0];
    const ledAnywhere =
      first !== undefined &&
      this.#operations.unitFor(first.type)?.role === 'lead' &&
      this.#operations.anyStoreFor(first.type, this.#visitClosed);
    for (const draft of handlerResult.ops) {
      // The server refuses an op holding U+0000 or an unpaired surrogate (Postgres cannot store
      // either), so the phone must not sign one: refused here as invalid input, before anything is
      // appended.
      if (containsUnstorableText(draft)) {
        throw new DomainError(
          'VALIDATION_FAILED',
          { command: command.name, issue: 'contains text that cannot be stored' },
          `${command.name} emitted ${draft.type} holding a NUL character or an unpaired surrogate`,
        );
      }
      // The record kind is part of the type's contract too: the server refuses a mismatch, so the
      // runtime must never write one.
      const entityType = this.#operations.entityTypeFor(draft.type);
      if (draft.entityType !== entityType) {
        throw new Error(
          `${command.name} emitted ${draft.type} on entityType ${draft.entityType}; the type declares ${String(entityType)}`,
        );
      }
      // A store visit makes decisions only (`OperationDeclaration.anyStore`): other work leans on
      // what belongs to the store's own devices (its drawer, its servisan numbers, its printer).
      if (
        this.visiting &&
        !ledAnywhere &&
        !this.#operations.anyStoreFor(draft.type, this.#visitClosed)
      ) {
        throw new DomainError(
          'HOME_STORE_ONLY',
          { command: command.name, opType: draft.type },
          `${command.name} emitted ${draft.type}, which a store visit does not write (OperationDeclaration.anyStore)`,
        );
      }
      const permission = this.#operations.permissionFor(draft.type);
      if (typeof permission !== 'string') {
        throw new Error(
          `${command.name} emitted ${draft.type}, which declares no permission; only the runtime or the server may write it`,
        );
      }
      if (permission !== command.permission) opPermissions.add(permission);
    }
    for (const permission of opPermissions) {
      await this.#requirePermission(identity, permission, command.name, 'command', invocation);
    }
    // Ops that stand only together (module/op-units.ts) are emitted together: the server refuses a
    // unit missing its part or its close, so a command that writes half of one is a defect.
    const half = findUnits(handlerResult.ops, (type) => this.#operations.unitFor(type)).find(
      (unit) => !unit.complete,
    );
    if (half !== undefined) {
      throw new Error(
        `${command.name} emitted ${handlerResult.ops[half.start]!.type} without the rest of its unit`,
      );
    }

    // Steps 4–6 — completion + atomic append + projection.
    //
    // The `location` port is read EXACTLY ONCE per command, here, and never retried or polled: it
    // returns the best fix it already has or null, and null never blocks (04 §5.1, PRD-009
    // FR-802). The `timestamp` is stamped once for the whole command by `appendLocalOps` (04 §5.2
    // atomic stamp) — every draft of this command shares it.
    const location: Location | null = this.#location.getBestFix();
    const now = this.#clock.now();
    const ownClock = handlerResult.ops.some((draft) => this.#operations.ownClockFor(draft.type));
    const timestamp = clock === undefined || ownClock ? now : notBeforeServer(clock, now);

    const appendContext: AppendContext = {
      tenantId: identity.tenantId,
      storeId: identity.storeId,
      userId: identity.userId,
      deviceId: identity.deviceId,
      secretKey: this.#signingKey.getSigningKey(),
    };

    const { ops } = await appendLocalOps({
      store: this.#store,
      drafts: handlerResult.ops,
      context: appendContext,
      crypto: this.#crypto,
      newId: this.#idSource,
      // One stamp for the whole command (§5.2): a constant, not a clock read per draft.
      now: () => timestamp,
      location,
      applyProjection: this.#applyProjection,
      ...(this.#checkOp !== undefined ? { checkOp: this.#checkOp } : {}),
      ...(options.withinAppend === undefined ? {} : { withinAppend: options.withinAppend }),
    });

    await this.#afterAppend?.();

    // Step 7 — schedule sync (debounced; task 15 owns the loop). AFTER the transaction committed,
    // and never inside it: a locally durable op is already a successful command, and sync
    // scheduling must not be able to fail one. A throw here would roll back nothing (the
    // transaction is closed) but would report a failure to a caller whose write DID land.
    this.#syncScheduler.schedule();

    return { ops, result: handlerResult.result, timestamp };
  }

  /**
   * Append one of the six sanctioned runtime emissions (04 §5.1) — no command, no permission
   * check, by design (02 §4; see runtime-emissions.ts for why each of the six is exempt).
   *
   * @throws {RuntimeEmissionError} when `type` is not sanctioned — before anything is appended.
   */
  async emitRuntimeOp(
    draft: RuntimeEmissionDraft,
    options: { readonly withinAppend?: (ops: readonly AppendedOp[]) => Promise<void> } = {},
  ): Promise<readonly AppendedOp[]> {
    return this.#emitSanctioned(draft, options.withinAppend);
  }

  /**
   * Emit + throw a HANDLER-DECLARED §5.4 restriction denial (02 §7), for the offline PIN command
   * handlers (02 §5.4.6) whose targeting / privileged-target restrictions need the directory and are
   * therefore decided OUTSIDE a pure handler (in the orchestrators, pin-flows.ts). They DECLARE the
   * denial and the runtime EMITS it, through the ONE `DenialEmitter` — so `auth.permission_denied`
   * stays a single-path sanctioned emission (04 §5.1) with the §7 throttle, never a parallel channel
   * (CLAUDE.md §2.8). This routes through the SAME enforcement point step 2 uses; the emit is awaited
   * before the throw and the throw is unconditional on it (see `PermissionEnforcementPoint`).
   *
   * @throws {DomainError} always `PERMISSION_DENIED`, reason `restriction_violated`.
   */
  denyRestriction(
    userId: string,
    permissionId: string,
    target: string,
    detail: string,
    invocation?: Partial<InvocationMeta>,
  ): Promise<never> {
    return this.#enforcement.denyRestriction(
      this.#identityFor(userId),
      permissionId,
      target,
      'command',
      { ...defaultInvocation(), ...invocation },
      detail,
    );
  }

  async #emitSanctioned(
    draft: RuntimeEmissionDraft,
    withinAppend?: (ops: readonly AppendedOp[]) => Promise<void>,
  ): Promise<readonly AppendedOp[]> {
    // Deny by default, BEFORE any store work: a rejected type leaves the log untouched.
    assertSanctionedEmission(draft.type);

    const timestamp = this.#clock.now();
    const location = this.#location.getBestFix();
    const { ops } = await appendLocalOps({
      store: this.#store,
      drafts: [
        {
          type: draft.type,
          entityType: draft.entityType,
          entityId: draft.entityId,
          schemaVersion: sanctionedSchemaVersion(draft.type),
          payload: draft.payload,
          source: draft.source ?? 'system',
          agentInitiated: draft.agentInitiated ?? false,
          agentConversationId: draft.agentConversationId ?? null,
        },
      ],
      context: {
        tenantId: this.#device.tenantId,
        // The runtime's own records (sign-in, denials) are the device's store's, on a visit too.
        storeId: this.#homeStoreId,
        userId: draft.userId,
        deviceId: this.#device.deviceId,
        secretKey: this.#signingKey.getSigningKey(),
      },
      crypto: this.#crypto,
      newId: this.#idSource,
      now: () => timestamp,
      location,
      applyProjection: this.#applyProjection,
      ...(this.#checkOp !== undefined ? { checkOp: this.#checkOp } : {}),
      ...(withinAppend === undefined ? {} : { withinAppend }),
    });
    this.#syncScheduler.schedule();
    return ops;
  }

  /**
   * The single enforcement point (02 §4) — called by step 2 and by `ctx.requirePermission` alike.
   *
   * Delegates to `PermissionEnforcementPoint`, which is the ONE implementation and is shared with
   * the query runtime (runtime/enforce.ts explains why it is shared rather than duplicated). This
   * method stays as the runtime's internal entry point so step 2's call site reads as the §5.1
   * sequence it implements.
   */
  #requirePermission(
    identity: CommandIdentity,
    permissionId: string,
    target: string,
    surface: DenialSurface,
    invocation: InvocationMeta,
  ): Promise<void> {
    return this.#enforcement.requirePermission(identity, permissionId, target, surface, invocation);
  }
}

/** The 05 §2.1 `source` values. Local to the narrowing below; @bolusi/schemas owns the schema. */
const OP_SOURCES: readonly string[] = ['ui', 'agent', 'api', 'system'];

/**
 * Narrow task 09's `DenialEmissionContext.source` (typed `string`) to an `OpSource`.
 *
 * It is always a real `OpSource` in practice — the runtime supplies it from `InvocationMeta` — so
 * this is a boundary assertion, not a conversion. It falls back to `"system"` rather than
 * throwing: a malformed source must not be able to suppress a denial op (02 §7 — the denial log
 * must not be deniable), and an attribution of "system" is a visibly wrong answer rather than a
 * missing record.
 */
function asOpSource(source: string): OpSource {
  return (OP_SOURCES.includes(source) ? source : 'system') as OpSource;
}

/**
 * A handler-DECLARED §5.4 restriction denial: a `PERMISSION_DENIED` DomainError carrying
 * `reason: 'restriction_violated'` (02 §7).
 *
 * The evaluator NEVER produces this reason (authz/evaluate.ts — `restriction_violated` is the §5.4
 * handler-level reason, asserted by evaluate.test.ts), so matching it re-emits ONLY handler-declared
 * restriction denials, never an evaluator denial (which step 2 already emitted). That is what keeps
 * the audit from being double-written: an evaluator denial thrown from step 2 is outside this catch,
 * and a handler's own `ctx.requirePermission` denial carries an evaluator reason, not this one.
 */
function isRestrictionDenial(cause: unknown): cause is DomainError {
  return (
    cause instanceof DomainError &&
    cause.code === 'PERMISSION_DENIED' &&
    (cause.details as { reason?: unknown } | undefined)?.reason === 'restriction_violated'
  );
}
