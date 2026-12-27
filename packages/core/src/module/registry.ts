// Module registration (04-module-contract §1/§3/§4; 02-permissions §3.2) — assembly, and the
// STARTUP FAILURES that are the point of it.
//
// ── ASSEMBLY IS A FAILURE SURFACE, NOT A WARNING SURFACE ──────────────────────────────────────
//
// 02 §3.2 says "startup failure (not a warning)" and means it. Every rule here is checked before
// the first command runs, because each defect degrades into something that looks like normal
// operation:
//
//   duplicate permission id     → two modules disagree about what one string means; the winner is
//                                 module-registration order, i.e. an import-order coincidence.
//   unresolvable permission     → the evaluator denies `unknown_permission` on every call forever
//                                 (02 §5.2 step 1). A permanent outage wearing an authorization
//                                 decision's clothes — the UI says "you don't have permission",
//                                 and nobody looks for a registry bug.
//   duplicate op type           → one applier silently shadows another; the loser's projection
//                                 never updates and its module looks broken at random.
//   duplicate module id         → re-registration would merge or shadow. Both are worse than a
//                                 crash, because both are silent.
//
// Failing the boot is the loud version of facts that are already true.
//
// ── WHAT THIS FILE DOES NOT RE-IMPLEMENT ──────────────────────────────────────────────────────
//
// The permission-registry rules (02 §3.2 rules 1–4) belong to `authz/registry.ts` (task 09) and are
// CALLED here, not restated. The op-type→applier maps belong to `projection/registry.ts` (task 08)
// and are likewise called. This file's own contribution is the operation registry (04 §3) and the
// composition — one module list feeding three registries that previously had no common entry point
// (CLAUDE.md §2.8).
import type { SignedOperation, StoreKind } from '@bolusi/schemas';

import {
  assemblePermissionRegistry,
  type ModulePermissionManifest,
  type PermissionDeclaration,
  type PermissionRegistry,
} from '../authz/registry.js';
import { ProjectionRegistry } from '../projection/registry.js';
import type {
  ModuleProjectionManifest,
  OperationConcerns,
  ProjectionApplier,
  ProjectionDb,
} from '../projection/manifest.js';
import type {
  AnyCommandDeclaration,
  AnyQueryDeclaration,
  ConflictDeclaration,
  ModuleProjections,
  OperationDeclaration,
  OperationScope,
} from './define-module.js';
import type { OpRule, OpRuleContext } from './op-rules.js';
import type { OperationUnit } from './op-units.js';

/** A registration defect (04 §1/§3; 02 §3.2). Thrown at assembly — before the first command. */
export class ModuleRegistryError extends Error {
  override readonly name = 'ModuleRegistryError';
  constructor(message: string) {
    super(message);
  }
}

/**
 * Any defined module, with its per-command/query types erased for storage in a list.
 *
 * Declared structurally rather than as `ModuleDefinition<DB, ModuleManifest<DB>>`: `DB` sits in a
 * contravariant position (`apply(db: Kysely<DB>, …)`), so the derived form makes two concrete
 * modules over the same `DB` mutually unassignable and a `readonly AnyModuleDefinition<DB>[]`
 * impossible to build. The shape below is what assembly actually reads, and every `defineModule`
 * result satisfies it structurally.
 */
export interface AnyModuleDefinition<DB> {
  readonly id: string;
  readonly operations: Readonly<Record<string, OperationDeclaration<DB>>>;
  readonly projections: ModuleProjections<DB>;
  readonly commands?: Readonly<Record<string, AnyCommandDeclaration & { readonly name: string }>>;
  readonly queries?: Readonly<Record<string, AnyQueryDeclaration & { readonly name: string }>>;
  readonly permissions?: Readonly<Record<string, PermissionDeclaration>>;
  readonly refusals?: readonly string[];
  readonly places?: readonly StoreKind[];
}

/** Whether `module` works in a store of `kind` (`ModuleManifest.places`): the shell shows it there. */
export function worksIn(
  module: { readonly places?: readonly StoreKind[] },
  kind: StoreKind,
): boolean {
  return module.places?.includes(kind) ?? true;
}

/**
 * The operation registry (04 §3) — op type → its declared `schemaVersion`.
 *
 * THIS IS THE RESOLUTION OF TASK 10's `ctx.op()` STOPGAP. Task 10 shipped `OpDraftInput` with an
 * optional `schemaVersion` defaulting to `1`, marked "LOCAL STOPGAP — task 11" and explicitly
 * instructed to be DELETED rather than kept alongside a second answer (CLAUDE.md §2.8). The field
 * is now gone from `OpDraftInput`: a handler cannot state a version, because the version is not the
 * handler's to state. 04 §3 says the REGISTRY declares the current `schemaVersion` per op type, and
 * a handler that could override it could emit an op claiming a shape it does not have — which the
 * applier would then mis-fold forever, since old ops never disappear (05 §7).
 */
export interface OperationRegistry {
  /** The declared version for an op type, or `undefined` when no module declares it. */
  schemaVersionFor(type: string): number | undefined;
  /**
   * The declared envelope scope for an op type (01 §6; 05 §2.1), or `undefined` when no module
   * declares the type. Declared types default to `'store'`.
   *
   * Same rationale as `schemaVersionFor`: the scope is a property of the TYPE, so the runtime
   * resolves it here rather than letting a handler state it per emission.
   */
  scopeFor(type: string): OperationScope | undefined;
  /**
   * The permission an op type's author must hold (`OperationDeclaration.permission`), `null` for a
   * type no command emits, or `undefined` when no module declares the type.
   */
  permissionFor(type: string): string | null | undefined;
  /**
   * The permission needed to see an op type's ops (`OperationDeclaration.read`), `null` when every
   * device of its scope receives them, or `undefined` when no module declares the type.
   */
  readPermissionFor(type: string): string | null | undefined;
  /**
   * The permission needed to open what an op type's ops name in media
   * (`OperationDeclaration.mediaRead`, else `read`), as `readPermissionFor` answers.
   */
  mediaReadPermissionFor(type: string): string | null | undefined;
  /** The declared entity type for an op type (`OperationDeclaration.entityType`), or `undefined`. */
  entityTypeFor(type: string): string | undefined;
  /**
   * The declared conflict rule for an op type (01 §8.1), or `undefined` when the type declares
   * none (⇒ it never produces a Conflict record). The server's Rule-1 detection reads this.
   */
  conflictFor(type: string): ConflictDeclaration | undefined;
  /** The unit an op type's ops are recorded in (`OperationDeclaration.unit`), if any. */
  unitFor(type: string): OperationUnit | undefined;
  /**
   * Whether a visit to a store, open or closed, may write an op type
   * (`OperationDeclaration.anyStore`).
   */
  anyStoreFor(type: string, closed: boolean): boolean;
  /** Whether an op type keeps the device's own clock (`OperationDeclaration.ownClock`). */
  ownClockFor(type: string): boolean;
  /**
   * Whether an op type is its author's decision (`OperationDeclaration.decision`), or its permission
   * is one: on a shared device it takes their approval PIN.
   */
  decisionFor(type: string): boolean;
  /**
   * Whether a permission only lets its holder write what a store visit never writes: it authors
   * ops or runs commands, none of them `anyStore`, and is no op type's read permission. A visit
   * offers none of its actions, so a visiting owner sees the store read-only and decides only what
   * may be decided there; at a `closed` store, what settles it too.
   */
  homeStoreOnly(permissionId: string, closed: boolean): boolean;
  /** Every registered op type, sorted. The T-14 denominator for any sweep over op types. */
  types(): readonly string[];
  readonly size: number;
}

/** The assembled registry set for a build's modules. */
export interface ModuleRegistry<DB> {
  readonly modules: readonly AnyModuleDefinition<DB>[];
  /** 02 §3 — the permission vocabulary (assembled by task 09's `assemblePermissionRegistry`). */
  readonly permissions: PermissionRegistry;
  /** 04 §4 — op type → applier, ready for `createProjectionEngine` (task 08). */
  readonly projections: ProjectionRegistry<DB>;
  /** 04 §3 — op type → declared schemaVersion. */
  readonly operations: OperationRegistry;
  /** A command by `<moduleId>.<name>`, or undefined. */
  command(qualifiedName: string): unknown;
  /** A query by `<moduleId>.<name>`, or undefined. */
  query(qualifiedName: string): unknown;
  /** Every `<moduleId>.<name>` command key, sorted — a sweep's denominator (T-14). */
  commandNames(): readonly string[];
  /** Every `<moduleId>.<name>` query key, sorted — a sweep's denominator (T-14). */
  queryNames(): readonly string[];
  /**
   * Run the op type's declared rule (op-rules.ts), if it has one. Throws the rule's `DomainError`
   * when the op must not be recorded. The one entry point both the device's append path and the
   * server's push ingestion call.
   */
  checkOpRule(op: SignedOperation, ctx: OpRuleContext<DB>): Promise<void>;
}

/**
 * Assemble the registries from a build's modules (04 §1; 02 §3.2).
 *
 * @throws {ModuleRegistryError} duplicate module id, duplicate op type across modules.
 * @throws {import('../authz/registry.js').PermissionRegistryError} 02 §3.2 rules 1–4 — duplicate
 *   permission id, unresolvable command/query permission, wrong id prefix.
 */
export function registerModules<DB>(
  modules: readonly AnyModuleDefinition<DB>[],
): ModuleRegistry<DB> {
  // Duplicate module id, checked FIRST and here rather than being left to the sub-registries.
  //
  // Both sub-registries would also catch it, but each would report it in its own vocabulary
  // ("module already registered" from whichever ran first), and — the real reason — a module with
  // no permissions and no appliers would be caught by NEITHER. Re-registration is an error, never
  // a silent merge (04 §1: module ids are unique).
  const seen = new Set<string>();
  for (const module of modules) {
    if (seen.has(module.id)) {
      throw new ModuleRegistryError(
        `module ${module.id} is registered twice — module ids are unique (04 §1). Re-registration is an error, not a merge: two manifests under one id would have their op types, permissions and tables silently combined in import order.`,
      );
    }
    seen.add(module.id);
  }

  // 02 §3.2 rules 1–4, by task 09's assembler. The manifests are handed over as the authz-facing
  // slice it declares — `permissions` plus the commands/queries whose `permission` must resolve.
  const permissionManifests: ModulePermissionManifest[] = modules.map((module) => ({
    id: module.id,
    ...(module.permissions === undefined ? {} : { permissions: module.permissions }),
    ...(module.commands === undefined ? {} : { commands: module.commands }),
    ...(module.queries === undefined ? {} : { queries: module.queries }),
    operations: module.operations,
  }));
  const permissions = assemblePermissionRegistry(permissionManifests);

  // 04 §4 — appliers into task 08's registry. It throws on a duplicate op type across modules
  // (04 §1: op types are module-prefixed and globally unique), which is why that rule is not
  // restated here.
  const projections = new ProjectionRegistry<DB>();
  for (const module of modules) {
    projections.register(toProjectionManifest(module));
  }

  // 04 §3 — the operation registry. One pass, three facts per type: they come from ONE
  // declaration, so they cannot disagree about which types exist (CLAUDE.md §2.8).
  const schemaVersions = new Map<string, number>();
  const scopes = new Map<string, OperationScope>();
  const conflicts = new Map<string, ConflictDeclaration>();
  const opPermissions = new Map<string, string | null>();
  const readPermissions = new Map<string, string | null>();
  const mediaReads = new Map<string, string>();
  const entityTypes = new Map<string, string>();
  const rules = new Map<string, OpRule<DB>>();
  const units = new Map<string, OperationUnit>();
  const anyStore = new Map<string, true | 'closed'>();
  const ownClock = new Set<string>();
  const decisions = new Set<string>();
  for (const module of modules) {
    for (const [type, declaration] of Object.entries(module.operations)) {
      schemaVersions.set(type, declaration.schemaVersion);
      if (declaration.rule !== null) rules.set(type, declaration.rule);
      opPermissions.set(type, declaration.permission);
      readPermissions.set(type, declaration.read);
      if (declaration.mediaRead !== undefined) mediaReads.set(type, declaration.mediaRead);
      entityTypes.set(type, declaration.entityType);
      // Default here, once, rather than at each reader: an absent `scope` means 'store' (01 §6),
      // and a reader that had to remember that is how the two answers drift apart.
      scopes.set(type, declaration.scope ?? 'store');
      if (declaration.conflict !== undefined) conflicts.set(type, declaration.conflict);
      if (declaration.unit !== undefined) units.set(type, declaration.unit);
      if (declaration.anyStore !== undefined) anyStore.set(type, declaration.anyStore);
      if (declaration.ownClock === true) ownClock.add(type);
      if (
        declaration.decision === true ||
        (declaration.permission !== null &&
          permissions.get(declaration.permission)?.decision === true)
      ) {
        decisions.add(type);
      }
    }
  }

  const commands = new Map<string, unknown>();
  const queries = new Map<string, unknown>();
  for (const module of modules) {
    for (const [name, declaration] of Object.entries(module.commands ?? {})) {
      commands.set(`${module.id}.${name}`, declaration);
    }
    for (const [name, declaration] of Object.entries(module.queries ?? {})) {
      queries.set(`${module.id}.${name}`, declaration);
    }
  }

  // A store visit's read-only view: permissions that write, those that write a visit's decisions,
  // and those that are a record's read permission. Screens show places by those, so one that also
  // writes stays offered; its writes are still refused on a visit (`HOME_STORE_ONLY`).
  const writes = new Set<string>();
  const visitWrites = new Set<string>();
  const closedWrites = new Set<string>();
  const reads = new Set<string>();
  for (const [type, permission] of opPermissions) {
    if (permission === null) continue;
    writes.add(permission);
    if (anyStore.has(type)) closedWrites.add(permission);
    if (anyStore.get(type) === true) visitWrites.add(permission);
  }
  for (const permission of readPermissions.values()) if (permission !== null) reads.add(permission);
  for (const module of modules) {
    for (const declaration of Object.values(module.commands ?? {})) {
      const permission = (declaration as { readonly permission?: unknown }).permission;
      if (typeof permission === 'string') writes.add(permission);
    }
  }

  // A device's read set holds only permissions some op type is read with, so any other would shut
  // the media to everyone.
  for (const [type, permission] of mediaReads) {
    if (!reads.has(permission)) {
      throw new ModuleRegistryError(
        `${type} names mediaRead ${permission}, which no op type is read with.`,
      );
    }
  }

  const operations: OperationRegistry = {
    schemaVersionFor: (type) => schemaVersions.get(type),
    // Keyed off `schemaVersions` membership, not off `scopes`, so an undeclared type answers
    // `undefined` (the caller's fail-closed signal) rather than the 'store' default.
    scopeFor: (type) => (schemaVersions.has(type) ? (scopes.get(type) ?? 'store') : undefined),
    conflictFor: (type) => conflicts.get(type),
    permissionFor: (type) => opPermissions.get(type),
    readPermissionFor: (type) => readPermissions.get(type),
    mediaReadPermissionFor: (type) => mediaReads.get(type) ?? readPermissions.get(type),
    entityTypeFor: (type) => entityTypes.get(type),
    unitFor: (type) => units.get(type),
    anyStoreFor: (type, closed) => anyStore.get(type) === true || (closed && anyStore.has(type)),
    ownClockFor: (type) => ownClock.has(type),
    decisionFor: (type) => decisions.has(type),
    homeStoreOnly: (permissionId, closed) =>
      writes.has(permissionId) &&
      !(closed ? closedWrites : visitWrites).has(permissionId) &&
      !reads.has(permissionId),
    types: () => [...schemaVersions.keys()].sort(),
    get size() {
      return schemaVersions.size;
    },
  };

  return {
    modules,
    permissions,
    projections,
    operations,
    command: (name) => commands.get(name),
    query: (name) => queries.get(name),
    commandNames: () => [...commands.keys()].sort(),
    queryNames: () => [...queries.keys()].sort(),
    checkOpRule: async (op, ctx) => {
      await rules.get(op.type)?.(op, ctx);
    },
  };
}

/** The projection-facing slice (04 §4) task 08's engine consumes: id, tables, type → applier. */
function toProjectionManifest<DB>(module: AnyModuleDefinition<DB>): ModuleProjectionManifest<DB> {
  const appliers: Record<string, ProjectionApplier<DB>> = {};
  const concerns: Record<string, OperationConcerns> = {};
  for (const [type, declaration] of Object.entries(module.operations)) {
    appliers[type] = declaration.apply;
    if (declaration.concerns !== undefined) concerns[type] = declaration.concerns;
  }
  return { id: module.id, tables: module.projections.tables, appliers, concerns };
}

/**
 * Run every module's declared projection migrations, in declaration order (04 §4.4).
 *
 * DELIBERATELY NOT A MIGRATION SYSTEM. There is no bookkeeping table, no "which ran already", no
 * resume — this brings a FRESH database up to the declared shape, which is what the test harnesses
 * and the applier conformance suite need. Real migration orchestration (ordering against the app's
 * own migrations, recording what ran, upgrade paths) belongs to `@bolusi/db-client` /
 * `@bolusi/db-server` (10-db §9), and a second one here would be a second source of truth about the
 * database's shape (CLAUDE.md §2.8). Run it against a database that already has these tables and it
 * will fail exactly as a duplicate `CREATE TABLE` should.
 */
export async function applyModuleMigrations<DB>(
  db: ProjectionDb<DB>,
  modules: readonly AnyModuleDefinition<DB>[],
): Promise<number> {
  let applied = 0;
  for (const module of modules) {
    for (const migration of module.projections.migrations ?? []) {
      await migration.up(db);
      applied += 1;
    }
  }
  return applied;
}
