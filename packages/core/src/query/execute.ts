// The query runtime (04-module-contract §6) — typed reads, permission-checked identically to
// commands (02 §4), with data-gating inside the handler (02 §9, FR-1029).
//
// This is the real implementation behind the `QueryExecutorPort` seam task 10 declared. Task 10's
// note on that seam is the whole design brief: "queries are permission-checked identically to
// commands (02 §4), and that check is the EXECUTOR's job — routing a read through a seam does not
// authorize it."
//
// THE SEQUENCE, mirroring 04 §5.1 for reads:
//   1. input = query.input.parse(rawInput)         strict → VALIDATION_FAILED
//   2. requirePermission(query.permission)         fail closed → PERMISSION_DENIED + denial op
//                                                  (surface: 'query', target: the query name)
//   3. rows = query.handler(input, qctx)           gating happens HERE (02 §9), not in the UI
//
// WHY A DENIAL IS AN ERROR AND NEVER `{ rows: [] }`. FR-1036 / security-guide §2.2: an empty page
// leaks "the store exists and is quiet", and — worse — it is indistinguishable from the legitimate
// empty page (02 §9's own table lists both outcomes, and they must not collide). The check runs at
// the shared enforcement point, which throws; there is no code path here that converts a denial
// into a result.
//
// WHY THIS IS NOT ALSO THE GATING LAYER. It cannot be: which COLUMNS a caller may see is a fact
// about the module's rows, known only to the module (02 §9.1 — "the handler consults
// `qctx.hasPermission(...)` and shapes the row"). What this file owns is making the primitive
// available and making the entry check unskippable. Column gating that lived here would have to
// post-process rows the handler already built — i.e. fetch-then-hide, which is the exact thing
// §9.2 forbids ("a gated field is ABSENT from the row object — never null, never masked").
import { limitOfAllowance } from '../authz/limits.js';
import type { Kysely } from 'kysely';

import { describeParseFailure } from '../errors/describe-parse-failure.js';
import { DomainError } from '../errors/domain-error.js';
import type {
  CommandIdentity,
  InvocationMeta,
  QueryExecutorPort,
  QueryHandle,
} from '../runtime/ctx.js';
import { defaultInvocation } from '../runtime/ctx.js';
import type { PermissionEnforcementPoint } from '../runtime/enforce.js';
import type { SearchIndexCache } from '../search/live-index.js';
import { readPaidElsewhere } from '../sync/paid-elsewhere.js';
import { readOnlyDb, type QueryContext } from './qctx.js';
import { ReadNotHereError, ReadsHerePlugin } from './reads-here.js';

/**
 * A query as the runtime sees it: task 10's `QueryHandle` (permission + input + inference carrier)
 * plus the two things executing one actually needs — its NAME, for the denial op's `target` (02 §7),
 * and a handler typed against `qctx`.
 */
export interface ExecutableQuery<TInput, TOutput, DB> extends QueryHandle<TInput, TOutput> {
  /** The manifest key (04 §6: `queries: { listNotes: {...} }`). `defineModule` fills it in. */
  readonly name: string;
  readonly handler: (input: TInput, qctx: QueryContext<DB>) => TOutput | Promise<TOutput>;
}

export interface QueryRuntimeOptions<DB> {
  /**
   * The projection handle (04 §2). Wrapped read-only per query — the runtime holds the writable
   * handle so that appliers (which legitimately write) keep theirs, and hands handlers a guarded
   * view they cannot unwrap.
   */
  readonly db: Kysely<DB>;
  /** THE control (02 §4), shared with the command runtime. See runtime/enforce.ts. */
  readonly enforcement: PermissionEnforcementPoint;
  /** Live search indexes shared by every query (search/live-index.ts); devices pass one. */
  readonly search?: SearchIndexCache;
  /**
   * Which reads' data is on this device (least-privilege sync). Absent, everything is here, as on
   * the server. With `tableReads`, every statement a handler runs is checked against the read of
   * each table it touches (`ReadsHerePlugin`), on the server too, so a query that hides a read
   * fails in every test and not only on a device short of that data.
   */
  readonly dataHere?: DataHerePort;
  /** Each projection table's read (`projectionTableReads`; null: every device holds it). */
  readonly tableReads?: ReadonlyMap<string, string | null>;
  /** See `QueryContext.storeClosed`. */
  readonly storeClosed?: boolean;
}

/** Whether a read's data is on this device: the device's own, or the signed-in person's store. */
export interface DataHerePort {
  readHere(permissionId: string): boolean;
  /** `readHere` after a pull of the person's store that is under way has finished. */
  whenHere(permissionId: string): Promise<boolean>;
  /**
   * The server did not take the signed-in person's PIN, so what they read beyond the device cannot
   * come down until they sign in again: a missing read says so (`PIN_REFUSED`), not "Perlu internet".
   */
  pinRefused?(): boolean;
}

/**
 * The query runtime — one per device, alongside one `CommandRuntime`.
 *
 * Implements `QueryExecutorPort`, so `ctx.query(...)` inside a command handler (04 §5.2: "reads
 * only via ctx.query — the same query layer the UI uses") routes here and is permission-checked
 * exactly as a UI read is. That is the property that makes the V2 agent safe by construction
 * (FR-1028): it calls queries directly and never sees a button, and this is the layer that stops
 * it.
 */
export class QueryRuntime<DB> implements QueryExecutorPort {
  readonly #db: Kysely<DB>;
  /** Without the check of what a handler reads: for what no module's op folds into. */
  readonly #plain: Kysely<DB>;
  readonly #enforcement: PermissionEnforcementPoint;
  readonly #search: SearchIndexCache | undefined;
  readonly #dataHere: DataHerePort | undefined;
  readonly #storeClosed: boolean;

  constructor(options: QueryRuntimeOptions<DB>) {
    const dataHere = options.dataHere;
    this.#plain = options.db;
    // Handlers read through the check; appliers keep the plain handle.
    this.#db =
      options.tableReads === undefined
        ? options.db
        : options.db.withPlugin(
            new ReadsHerePlugin(options.tableReads, (read) => dataHere?.readHere(read) ?? true),
          );
    this.#enforcement = options.enforcement;
    this.#search = options.search;
    this.#dataHere = dataHere;
    this.#storeClosed = options.storeClosed === true;
  }

  /**
   * Execute a query (04 §6).
   *
   * @throws {DomainError} `VALIDATION_FAILED` (step 1, incl. a malformed cursor and `limit > 100`),
   *   `PERMISSION_DENIED` (step 2 — never an empty result), `NOT_ON_DEVICE` or `PIN_REFUSED` (step 3b), or whatever
   *   the handler throws.
   */
  async execute<TInput, TOutput>(
    query: QueryHandle<TInput, TOutput>,
    rawInput: TInput,
    identity: CommandIdentity,
    invocation: InvocationMeta = defaultInvocation(),
  ): Promise<TOutput> {
    const executable = query as ExecutableQuery<TInput, TOutput, DB>;
    // A query reaching the runtime without a name is a `defineModule` bug, not a caller error — but
    // it would silently produce a denial op whose `target` is `undefined`, i.e. an audit record
    // that cannot say what was attempted (02 §7). Name it loudly instead.
    const target = executable.name;
    if (typeof target !== 'string' || target.length === 0) {
      throw new DomainError(
        'VALIDATION_FAILED',
        { issue: 'query has no name' },
        'query has no name — defineModule fills it from the manifest key (04 §6); a denial op needs it for `target` (02 §7)',
      );
    }

    // Step 1 — strict parse. Rejects unknown keys, `limit > 100` (the schema's `.max(100)`,
    // 04 §6), and anything else the module declared. The handler is never reached.
    let input: TInput;
    try {
      input = executable.input.parse(rawInput);
    } catch (cause) {
      // A cursor the module's schema already rejected as a typed DomainError (query/cursor.ts
      // decodes inside handlers, but a module may also validate in its schema) must not be
      // re-wrapped into a less specific error.
      if (cause instanceof DomainError) throw cause;
      throw new DomainError(
        'VALIDATION_FAILED',
        { query: target, issue: describeParseFailure(cause) },
        `input rejected by ${target}.input (04 §6)`,
      );
    }

    // Step 2 — THE control (02 §4). Awaited, unconditional, ahead of the handler. A denial throws
    // and emits the denial op with `surface: 'query'` and `target` = this query's name (02 §7).
    await this.#enforcement.requirePermission(
      identity,
      executable.permission,
      target,
      'query',
      invocation,
    );

    // Step 3 — the handler, with the §6 qctx and nothing else. Step 3b — it touched a table whose
    // data the device does not hold right now (least-privilege sync: the person's extra has not come
    // down, or nobody here may read it): never an answer from the empty copy, which would read as
    // "nothing there" or "Rp 0". A pull of the person's store under way may bring it: run once more.
    const qctx = this.#contextFor(identity);
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await executable.handler(input, qctx);
      } catch (cause) {
        if (!(cause instanceof ReadNotHereError)) throw cause;
        if (attempt === 0 && (await this.#dataHere?.whenHere(cause.read)) === true) continue;
        throw new DomainError(
          this.#dataHere?.pinRefused?.() === true ? 'PIN_REFUSED' : 'NOT_ON_DEVICE',
          { query: target, permission: cause.read },
          `${target} reads ${cause.table}: ${cause.message}`,
        );
      }
    }
  }

  /** Build the §6 `qctx`: `{ db, tenantId, storeId, userId, hasPermission }`, plus `search` on a device. */
  #contextFor(identity: CommandIdentity): QueryContext<DB> {
    // FROZEN, like `ctx` (runtime/ctx.ts): a minted context is a statement of who is asking, and a
    // handler that reassigned `qctx.userId` and saw its gating still evaluated for the real user
    // would be a confusing bug report. In strict mode the assignment throws at the mistake instead.
    return Object.freeze({
      db: readOnlyDb(this.#db),
      tenantId: identity.tenantId,
      storeId: identity.storeId,
      userId: identity.userId,
      // Bound to the identity the RUNTIME established, never re-read off the qctx's own fields —
      // same rule as `execute`'s use of the ctx brand. A handler cannot ask "may SOMEBODY ELSE see
      // this?"; it can only ask about the caller.
      hasPermission: (permissionId: string): boolean =>
        this.#enforcement.hasPermission(identity, permissionId),
      limitOf: (permissionId: string): number | null =>
        limitOfAllowance(this.#enforcement.allowance(identity, permissionId)),
      rolesHeld: (): readonly string[] => this.#enforcement.rolesHeld(identity),
      paidElsewhere: (userId: string) => readPaidElsewhere(this.#plain, userId),
      ...(this.#search !== undefined ? { search: this.#search } : {}),
      ...(this.#storeClosed ? { storeClosed: true } : {}),
    });
  }
}
