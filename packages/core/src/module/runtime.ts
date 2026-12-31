// Wiring a build's modules into a running pair of runtimes (04-module-contract §1/§5/§6).
//
// WHY THIS FACTORY EXISTS RATHER THAN LETTING EACH CALLER COMPOSE. The command and query runtimes
// are mutually dependent, and the dependency is not symmetric:
//
//   CommandRuntime needs a QueryExecutorPort   — 04 §5.2: handlers read via `ctx.query`.
//   QueryRuntime   needs the enforcement point — 02 §4: ONE control, and the CommandRuntime owns
//                                                the op-emission channel the denial op rides on.
//
// Every consumer (the app, the harness, every test) would otherwise solve that knot the same way,
// and one of them would eventually solve it by giving the query runtime its OWN evaluator — which
// type-checks, passes its tests, and quietly creates a second enforcement point (runtime/enforce.ts
// explains what that costs). Composing it once here is CLAUDE.md §2.8 applied to wiring.
import { readBooksOpenFrom, readStores } from '../auth/repo.js';
import { allowanceCovers, roomOfAllowance } from '../authz/limits.js';
import { CommandRuntime, type CommandRuntimeOptions } from '../runtime/execute.js';
import type { CommandIdentity, QueryExecutorPort, QueryHandle } from '../runtime/ctx.js';
import { QueryRuntime, type DataHerePort } from '../query/execute.js';
import type { DecisionPrompt } from './port.js';
import { projectionTableReads } from '../sync/person-store.js';
import { readLimitUses, recordLimitUse, usesOfDay } from '../sync/limit-uses.js';
import { readPaidElsewhere } from '../sync/paid-elsewhere.js';
import type { ProjectionDb } from '../projection/manifest.js';
import type { SearchIndexCache } from '../search/live-index.js';
import { PLATFORM_REFUSALS } from '../platform/rules.js';
import type { ModuleRegistry } from './registry.js';

/**
 * Everything `createModuleRuntime` needs beyond the modules: the CommandRuntime's ports, minus the
 * two things this factory derives from the module list (`operations`) or builds itself
 * (`queryExecutor`).
 */
export type ModuleRuntimeOptions = Omit<
  CommandRuntimeOptions,
  'operations' | 'queryExecutor' | 'checkOp' | 'afterAppend'
> & {
  /** Live search indexes for every query (search/live-index.ts). Devices pass one. */
  readonly search?: SearchIndexCache;
  /** Which reads' data is on this device (`QueryRuntimeOptions.dataHere`). Devices pass one. */
  readonly dataHere?: DataHerePort;
  /**
   * Whether `userId` can prove an owner's or manager's decision from this device now: always on
   * their own phone; on a shared device only with a decision session the server opened after
   * checking their approval PIN (device person-access.ts). The server refuses a decision from a
   * shared device without one (server oplog/steps/decision.ts), so the device refuses it before
   * saving, and `askDecision` asks for the approval PIN. Absent: no check here (tests, tools).
   */
  readonly decisionProven?: (userId: string) => boolean;
  /**
   * Asks `userId` for their approval PIN when a decision was refused for want of one, and resolves
   * whether a decision session opened: the command then runs once more (`bindModulePort`). Read at
   * call time, since the app's prompt mounts after the runtime is built. Absent or null: the
   * refusal reaches the caller.
   */
  readonly askDecision?: () => DecisionPrompt | null;
};

/** A wired build: the registries plus the two runtimes, sharing one enforcement point. */
export interface ModuleRuntime<DB> {
  readonly registry: ModuleRegistry<DB>;
  readonly commands: CommandRuntime;
  readonly queries: QueryRuntime<DB>;
  /** `ModuleRuntimeOptions.askDecision`, for the ports bound over this runtime. */
  readonly askDecision?: () => DecisionPrompt | null;
}

/**
 * Wire the runtimes over an ALREADY-ASSEMBLED registry (04 §1).
 *
 * WHY IT TAKES A REGISTRY AND NOT A MODULE LIST. The permission evaluator (task 09) is constructed
 * FROM the assembled permission registry and is an input here — so the caller must assemble first
 * regardless. Taking the module list would mean assembling twice, and the second assembly's
 * registry (the one the runtime enforces against) would be a DIFFERENT object from the one the
 * evaluator resolves ids in. They would agree today, being pure functions of the same list, and
 * "these two registries agree" is not a property anything checks. Passing the registry makes them
 * the same object by construction.
 *
 * Assembly has therefore already thrown on any 02 §3.2 / 04 §1 defect by the time this runs: a
 * `ModuleRuntime` that exists is one whose modules all resolved.
 */
export function createModuleRuntime<DB>(
  registry: ModuleRegistry<DB>,
  db: ProjectionDb<DB>,
  options: ModuleRuntimeOptions,
): ModuleRuntime<DB> {
  // The knot, tied in one place. `queryRuntime` is assigned immediately below, and nothing can
  // execute a query in between: `createCommandContext` only ever calls this port from inside a
  // handler, which needs an `execute` call, which needs this function to have returned.
  //
  // The null check is not ceremony — it is what makes a future refactor that DOES manage to call
  // it early fail loudly instead of silently skipping the permission check. Fail closed: an
  // unwired query runtime denies, it does not pass through.
  let queryRuntime: QueryRuntime<DB> | null = null;
  const queryExecutor: QueryExecutorPort = {
    execute<TInput, TOutput>(
      query: QueryHandle<TInput, TOutput>,
      input: TInput,
      identity: CommandIdentity,
    ): Promise<TOutput> {
      if (queryRuntime === null) {
        throw new Error(
          'query runtime is not wired yet — a query ran before createModuleRuntime returned (04 §6)',
        );
      }
      return queryRuntime.execute(query, input, identity);
    },
  };

  const { search, dataHere, decisionProven, askDecision, ...commandOptions } = options;
  const homeStoreId =
    options.homeStoreId === undefined ? options.device.storeId : options.homeStoreId;
  const isDecision = (permissionId: string | null | undefined): boolean =>
    permissionId != null && registry.permissions.get(permissionId)?.decision === true;
  let limitUsed = false;
  const commands = new CommandRuntime({
    ...commandOptions,
    operations: registry.operations,
    queryExecutor,
    // What is left of someone's day is read again before the screen that spent it asks.
    afterAppend: async () => {
      if (!limitUsed) return;
      limitUsed = false;
      // Saved already: a failed read leaves what the screens knew, and the rules read the rows.
      await options.evaluator.onLimitUse().catch(() => undefined);
    },
    // Every op a command produces passes its type's rule before it is saved, judged against this
    // device's projection and directory: the same rule the server runs on push (op-rules.ts).
    // A decision (a permission declared `decision`) the author uses, as the op's own permission or
    // through its rule, needs their proof on a shared device: the same test the server makes.
    checkOp: async (op) => {
      const own = registry.operations.permissionFor(op.type);
      // An op written into another store (a store visit) needs its author's proof on a shared
      // device like a decision does: the server takes it only with their decision session.
      let usedDecision =
        registry.operations.decisionFor(op.type) ||
        (op.storeId !== null && op.storeId !== homeStoreId);
      // The decision the prompt names beside the op: one its rule used, with the amount a limit was
      // checked for (a discount's size), so the owner sees what they approve. The op's own
      // permission with no amount adds nothing to the op's name.
      const decided: { used: { permissionId: string; amount: number | null } | null } = {
        used: null,
      };
      const used = (
        userId: string,
        permissionId: string | null,
        held: boolean,
        amount: number | null = null,
      ): boolean => {
        if (held && userId === op.userId && permissionId !== null && isDecision(permissionId)) {
          usedDecision = true;
          // Nothing to name for a limit checked at Rp 0 (a cancel with no fee).
          const size = amount !== null && amount > 0 ? amount : null;
          const named = permissionId !== own || size !== null;
          const prior = decided.used;
          if (named && (prior === null || (prior.amount === null && size !== null))) {
            decided.used = { permissionId, amount: size };
          }
        }
        return held;
      };
      await registry.checkOpRule(op, {
        db,
        holdsPermission: (userId, permissionId, check) =>
          Promise.resolve(
            used(
              userId,
              check?.uses === false ? null : permissionId,
              options.evaluator.hasPermission({
                userId,
                tenantId: op.tenantId,
                storeId: op.storeId,
                permissionId,
              }).allowed,
            ),
          ),
        sha256: (data) => options.crypto.sha256(data),
        ...(dataHere !== undefined
          ? { readHere: (permissionId: string) => dataHere.readHere(permissionId) }
          : {}),
        rolesOf: (userId) =>
          Promise.resolve(
            options.evaluator.rolesHeld({ userId, tenantId: op.tenantId, storeId: op.storeId }),
          ),
        paidElsewhere: (userId) => readPaidElsewhere(db, userId),
        // What this device last heard: the server, which knows of a month closed since, judges again.
        monthOpen: async (month) => {
          const from = await readBooksOpenFrom(db);
          return from === null || month >= from;
        },
        storeKind: async (storeId) => {
          const store = (await readStores(db)).find((row) => row.id === storeId);
          return store === undefined ? null : (store.kind ?? 'store');
        },
        storeClosed: async (storeId) =>
          (await readStores(db)).some((row) => row.id === storeId && row.closed === true),
        withinLimit: async (userId, permissionId, amount, check) => {
          const allowance = options.evaluator.allowance({
            userId,
            tenantId: op.tenantId,
            storeId: op.storeId,
            permissionId,
          });
          if ('uses' in check) return allowanceCovers(allowance, amount);
          const { record } = check;
          const limited = allowance.allowed ? allowance.limit : null;
          if (limited === null || record === null || amount <= 0 || op.storeId === null) {
            return used(userId, permissionId, allowanceCovers(allowance, amount), amount);
          }
          const today = usesOfDay(
            await readLimitUses(db as never),
            op.storeId,
            userId,
            op.timestamp,
          );
          const within = amount <= (roomOfAllowance(allowance, today, record)?.amount ?? 0);
          // In the append's transaction: a rule that refuses after this takes it back with the op.
          if (within) {
            const use = {
              opId: op.id,
              storeId: op.storeId,
              userId,
              at: op.timestamp,
              record,
              use: limited.use,
              amount,
            };
            await recordLimitUse(db as never, use);
            limitUsed = true;
          }
          return used(userId, permissionId, within, amount);
        },
      });
      if (usedDecision && decisionProven !== undefined && !decisionProven(op.userId)) {
        // The op type rides along, so the PIN prompt can say what is being approved.
        throw PLATFORM_REFUSALS.refuse('decisionNeedsPin', {
          code: 'PERMISSION_DENIED',
          details: {
            opType: op.type,
            ...(decided.used === null
              ? {}
              : {
                  decisionPermissionId: decided.used.permissionId,
                  ...(decided.used.amount === null ? {} : { decisionAmount: decided.used.amount }),
                }),
          },
        });
      }
    },
  });

  queryRuntime = new QueryRuntime<DB>({
    db,
    enforcement: commands.enforcementPoint,
    ...(search !== undefined ? { search } : {}),
    ...(dataHere !== undefined ? { dataHere } : {}),
    tableReads: projectionTableReads(registry.projections, registry.operations),
    storeClosed: options.visitClosed === true,
  });

  return {
    registry,
    commands,
    queries: queryRuntime,
    ...(askDecision !== undefined ? { askDecision } : {}),
  };
}
