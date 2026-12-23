// The `platform` module's commands + queries against the REAL command/query runtimes.
//
// ── WHY THIS FILE EXISTS (review-17, F1/F2) ───────────────────────────────────────────────────
//
// F1. The 01 §6 tenant-scope mechanism shipped with **zero test witnesses**. review-17 deleted it
// outright and ran the full suite: `tsc -b` EXIT=0, 187 files / 2633 passed, EXIT=0 — **not one of
// 2633 tests noticed**, and `git grep -lE "resolveScope|scopeFor|conflictFor" -- '**/*.test.ts'`
// returned zero files. Meanwhile it is live at `ctx.ts`, deciding every op's `storeId`.
//
// That is the same shape this task spent its whole length proving elsewhere: **`tsc` cannot see
// composition, only a test driving the real path can.** I proved a missing `SERVER_MODULES` entry
// is a well-typed empty list, then shipped a mechanism with no witness two files away. The failure
// it is waiting for is silent and specific: `setLocale` emits a STORE-scoped op, the preference
// reaches only the emitting store's devices, `user_prefs` never folds elsewhere, and task 21's
// notification falls back to the default — the exact trap task 17 exists to close, reintroduced one
// layer up. It cannot bite today only because no client calls `setLocale` yet.
//
// F2. §2.5: access control ships its adversarial tests IN the task, before review — "the review gate
// is the backstop, not the plan". My earlier claim that these needed a device DB was WRONG, and
// review-17's counter is exact: **denial is execute step 2, BEFORE the handler's read**, so the
// denial legs need no DB at all. The query-denial leg below goes further and hands the runtime a db
// that THROWS if touched — so "denied" cannot be confused with "ran and returned nothing".
//
// The one leg genuinely out of reach is `setLocale` END-TO-END (op → `user_prefs` row → a second
// device reading it), which needs the client runtime over a device DB — tasks 24/25/50. The op it
// emits is asserted here; the fold is asserted by the server registration suite and the T-8
// conformance suite.
import { DomainError } from '../../src/errors/domain-error.js';
import { authModule } from '../../src/auth/index.js';
import { registerModules, type AnyModuleDefinition } from '../../src/module/registry.js';
import { setLocaleInput } from '../../src/platform/commands.js';
import { platformModule } from '../../src/platform/index.js';
import { userLocaleChangedPayload } from '../../src/platform/operations.js';
import { QueryRuntime } from '../../src/query/execute.js';
import {
  createModuleRuntime,
  createUuidV7Generator,
  PermissionEvaluator,
  type CommandRuntime,
  type DirectoryGrant,
  type DirectoryRole,
  type DirectorySnapshot,
  type IdSource,
  type OpAppendStore,
} from '../../src/index.js';
import { listConflictsQuery } from '../../src/platform/queries.js';
import type { PlatformDatabase } from '../../src/platform/schema.js';
import {
  LOCALES,
  SELECTABLE_LOCALES,
  type Locale,
  type Location,
  type SignedOperation,
} from '@bolusi/schemas';
import { createClientDialect } from '@bolusi/db-client';
import { noblePort, mulberry32, randomBytes as prngBytes } from '@bolusi/test-support';
import { CamelCasePlugin, Kysely } from 'kysely';

import type { AppendedOp } from '../../src/oplog/append.js';
import { beforeEach, describe, expect, test } from 'vitest';

import { InMemoryOpStore, makeRuntimeFixture, type RuntimeFixture } from '../runtime/_fixtures.js';
import { openMemoryDriver } from '@bolusi/sqlite-test-driver';

/**
 * The REAL platform registry — `registerModules` over the shipped manifest.
 *
 * Not a hand-built map: `ctx.op()` reads `scopeFor` from this to decide `storeId`, so a fixture
 * registry would be asserting its own opinion of the manifest rather than the manifest (T-13).
 * Assembly also VALIDATES the manifest, so a malformed platform module fails here loudly.
 */
const platformRegistry = registerModules([
  platformModule as unknown as AnyModuleDefinition<never>,
  // Karyawan's permission, which starting someone's Latihan over needs.
  authModule as unknown as AnyModuleDefinition<never>,
]);

/** The signed op of an `appended` outcome. `AppendedOp` is a union (`appended` | `duplicate`), so
 *  the narrowing is real: a `duplicate` carries no op, and a test that assumed otherwise would be
 *  asserting against `undefined`. */
function appendedOp(outcome: { ops: readonly AppendedOp[] }, index = 0): SignedOperation {
  const entry = outcome.ops[index];
  if (entry === undefined || entry.status !== 'appended') {
    throw new Error(`expected an appended op at ${index}, got ${entry?.status ?? 'nothing'}`);
  }
  return entry.op;
}

/**
 * The device's ops, EXCLUDING the genesis enrolment — the assertion surface.
 *
 * Genesis is filtered because `enroll()` appends it as setup: 05 §9.5 requires the first op on a
 * device to be `auth.device_enrolled`, so every command below is necessarily preceded by one, and
 * counting it would make every "no op was emitted" assertion read `toHaveLength(1)`.
 */
function storedOps(): SignedOperation[] {
  return fixture.store
    .forDevice(fixture.deviceId)
    .map((row) => row.op)
    .filter((op) => op.type !== 'auth.device_enrolled');
}

/**
 * The conflict under test — a REAL UUIDv7, minted per test from the fixture's IdSource.
 *
 * Not a readable `'conflict-1'`: `entityId` is `zUuidV7` (05 §2.1), validated inside the hash path,
 * so a non-v7 id fails envelope parse and the test goes red for the wrong reason. `ChainBuilder`'s
 * header warns about exactly this; I walked into it anyway, and the two positive-control tests —
 * the ones that actually EMIT an op — are what caught it.
 */
let conflictId: string;

/** A conflict row shaped as `listConflicts` returns it — what `ctx.query` hands the handler. */
function conflictRow(overrides: Record<string, unknown> = {}) {
  return {
    id: conflictId,
    storeId: null,
    entityType: 'note',
    entityId: 'note-1',
    conflictKey: 'note.archived',
    severity: 'significant',
    status: 'surfaced',
    opAId: 'op-a',
    opBId: 'op-b',
    detectedAt: 1_726_000_000_000,
    acknowledgedBy: null,
    acknowledgedAt: null,
    acknowledgementOpId: null,
    ...overrides,
  };
}

let fixture: RuntimeFixture;

beforeEach(async () => {
  // The real platform registry drives the runtime — so `scopeFor` below is the manifest's answer.
  fixture = makeRuntimeFixture(1701, { operations: platformRegistry.operations });
  await fixture.prime();
  // 05 §9.5: the device's first op must be the genesis enrolment, so a platform command can never
  // be the chain's first. `enroll()` goes through `emitRuntimeOp`, which is a sanctioned runtime
  // emission and does not consult the operations registry — so the platform-only registry above
  // is enough to drive it.
  await fixture.enroll();
  conflictId = fixture.newId();
});

// ── F1: the 01 §6 envelope-scope mechanism ──────────────────────────────────────────────────────

describe('01 §6 envelope scope — the mechanism review-17 deleted and nothing noticed', () => {
  test('a TENANT-scoped op type records storeId: null', async () => {
    // 01 §6: `platform.user_locale_changed` is "Tenant-scoped (`storeId = null`): the preference
    // follows the user to every device." The device HAS a store (fixture.storeId), so `null` here
    // can only be the type's declared scope winning over the device identity — which is the whole
    // mechanism, and the assertion that goes red when it is deleted.
    const outcome = await fixture.runtime.execute(
      platformModule.commands.setLocale,
      { locale: 'en' },
      fixture.runtime.createContext(fixture.staffId), // staff HOLDS platform.set_locale (§12)
    );

    expect(outcome.ops).toHaveLength(1);
    const op = appendedOp(outcome);
    expect(op.type).toBe('platform.user_locale_changed');
    expect(op.storeId).toBeNull();
    // Self-only by construction (07-i18n §1.1): entityId IS the acting user; the input carries no
    // target, so there is no value a caller could supply to aim this at someone else.
    expect(op.entityId).toBe(fixture.staffId);
    expect(op.userId).toBe(fixture.staffId);
  });

  test('a STORE-scoped op type records the device’s store — the positive control (T-17)', async () => {
    // Without this, the test above passes against a runtime that nulls EVERY op's storeId — a
    // mechanism that is broken in the opposite direction and equally invisible. Same runtime, same
    // device, different declared scope: the only variable is the manifest's `scope`.
    fixture.queries.stub('platform.conflict_view', { rows: [conflictRow()], nextCursor: null });

    const outcome = await fixture.runtime.execute(
      platformModule.commands.acknowledgeConflict,
      { conflictId, note: null },
      fixture.runtime.createContext(fixture.ownerId),
    );

    const op = appendedOp(outcome);
    expect(op.type).toBe('platform.conflict_acknowledged');
    // `platform.conflict_acknowledged` declares no `scope`, so it defaults to 'store' (01 §6) and
    // records the device's store — NOT null.
    expect(op.storeId).toBe(fixture.storeId);
  });

  test('the manifest declares exactly the tenant-scoped types (the T-14 denominator)', () => {
    // The mechanism's whole footprint, asserted from the REAL registry. Six types examined, four
    // tenant-scoped — so "scopes resolve" is not vacuously true over an empty set, and a type
    // silently flipping scope is a red test rather than a shipped bug.
    const types = platformRegistry.operations
      .types()
      .filter((type) => type.startsWith('platform.'));
    expect(types).toHaveLength(6);
    const tenantWide = [
      'platform.user_locale_changed',
      'platform.search_words_changed',
      'platform.practice_marked',
      'platform.practice_restarted',
    ];
    const tenantScoped = types.filter((t) => platformRegistry.operations.scopeFor(t) === 'tenant');
    expect([...tenantScoped].sort()).toEqual([...tenantWide].sort());
    // … and the rest really are store-scoped (not `undefined` masquerading as "not tenant").
    for (const t of types.filter((x) => !tenantWide.includes(x))) {
      expect(platformRegistry.operations.scopeFor(t)).toBe('store');
    }
    // An UNDECLARED type answers undefined — the runtime's fail-closed signal, not the 'store'
    // default. (`#resolveScope` throws on it; defaulting would silently scope an unknown op.)
    expect(platformRegistry.operations.scopeFor('platform.nope')).toBeUndefined();
  });
});

// ── F2: the denial legs (§2.5 — adversarial tests ship IN the task) ─────────────────────────────

describe('acknowledgeConflict — permission denial (02 §12) and lifecycle (03 §7)', () => {
  test('staff (no platform.conflict_acknowledge) → PERMISSION_DENIED, denial op, no ack op', async () => {
    // 02 §12: staff holds `platform.set_locale` and NOT `platform.conflict_acknowledge`. The denial
    // is execute step 2 — before the handler — so the stubbed query is never even reached.
    const before = storedOps().length;

    await expect(
      fixture.runtime.execute(
        platformModule.commands.acknowledgeConflict,
        { conflictId, note: null },
        fixture.runtime.createContext(fixture.staffId),
      ),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });

    // 02 §7: the denial is RECORDED — a denied attempt is audit evidence, not silence.
    const appended = storedOps().slice(before);
    expect(appended.map((o) => o.type)).toEqual(['auth.permission_denied']);
    // … and no acknowledgment op exists. The handler never ran, so nothing was decided.
    expect(appended.some((o) => o.type === 'platform.conflict_acknowledged')).toBe(false);
    // The handler's read never happened either — step 2 precedes it (review-17's F2 point).
    expect(fixture.queries.calls).toHaveLength(0);
  });

  test('the owner CAN acknowledge — the positive control for the denial above (T-17)', async () => {
    // Without this, the denial test passes against a command that denies EVERYONE — including the
    // owner — which is a broken command and a green test.
    fixture.queries.stub('platform.conflict_view', { rows: [conflictRow()], nextCursor: null });
    const before = storedOps().length;

    const outcome = await fixture.runtime.execute(
      platformModule.commands.acknowledgeConflict,
      { conflictId, note: 'seen' },
      fixture.runtime.createContext(fixture.ownerId),
    );

    expect(outcome.result).toEqual({ conflictId });
    const appended = storedOps().slice(before);
    expect(appended.map((o) => o.type)).toEqual(['platform.conflict_acknowledged']);
    expect(appended[0]?.payload).toEqual({ note: 'seen' });
    // The conflict IS the entity (01 §6) — same entityType/entityId as its detection op, which is
    // what lets the §4.2 re-fold replay the pair together.
    expect(appended[0]?.entityType).toBe('conflict');
    expect(appended[0]?.entityId).toBe(conflictId);
  });

  test('acknowledging an auto_resolved conflict → INVALID_TRANSITION, no op (03 §7/§12) (I-7: acknowledged/auto_resolved are terminal; a decision is only ever a new op)', async () => {
    // 01 §8.3: `minor → auto_resolved` is TERMINAL. 03 §7's "Invalid (command-time)" row.
    fixture.queries.stub('platform.conflict_view', {
      rows: [conflictRow({ severity: 'minor', status: 'auto_resolved' })],
      nextCursor: null,
    });
    const before = storedOps().length;

    const error = await fixture.runtime
      .execute(
        platformModule.commands.acknowledgeConflict,
        { conflictId, note: null },
        fixture.runtime.createContext(fixture.ownerId),
      )
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).code).toBe('INVALID_TRANSITION');
    // 03 §12's details shape, exactly — `{machine, from, event, entityId}`.
    expect((error as DomainError).details).toEqual({
      machine: 'conflict',
      from: 'auto_resolved',
      event: 'platform.conflict_acknowledged',
      entityId: conflictId,
    });
    // NO op emitted. The applier would no-op this anyway, but emitting it would append a permanent,
    // signed, synced lie to an append-only log — every device replaying an acknowledgment that
    // acknowledged nothing, and the user told their click worked.
    expect(storedOps().slice(before)).toHaveLength(0);
  });

  test('acknowledging an ALREADY-acknowledged conflict → INVALID_TRANSITION (03 §7)', async () => {
    // The other terminal state. Two rows in 03 §7 reach it; both must refuse at command time.
    fixture.queries.stub('platform.conflict_view', {
      rows: [conflictRow({ status: 'acknowledged' })],
      nextCursor: null,
    });

    const error = await fixture.runtime
      .execute(
        platformModule.commands.acknowledgeConflict,
        { conflictId, note: null },
        fixture.runtime.createContext(fixture.ownerId),
      )
      .catch((e: unknown) => e);

    expect((error as DomainError).code).toBe('INVALID_TRANSITION');
    expect((error as DomainError).details).toMatchObject({ from: 'acknowledged' });
  });

  test('a conflict outside the caller’s scope → ENTITY_NOT_FOUND, no op', async () => {
    // The query layer scopes by tenant/store, so an out-of-scope conflict simply is not in the
    // page. The command must not treat "invisible" as "acknowledgeable".
    fixture.queries.stub('platform.conflict_view', { rows: [], nextCursor: null });
    const before = storedOps().length;

    const error = await fixture.runtime
      .execute(
        platformModule.commands.acknowledgeConflict,
        { conflictId: fixture.newId(), note: null },
        fixture.runtime.createContext(fixture.ownerId),
      )
      .catch((e: unknown) => e);

    expect((error as DomainError).code).toBe('ENTITY_NOT_FOUND');
    expect(storedOps().slice(before)).toHaveLength(0);
  });
});

describe('listConflicts — permission denial (02 §12, FR-1036)', () => {
  /**
   * A db that THROWS if touched.
   *
   * The point of the denial test, not scenery: 02 §9 / security-guide §2.2 require a denial to be
   * an ERROR, never an empty page — "an empty page leaks 'the store exists and is quiet', and is
   * indistinguishable from the legitimate empty page". A test asserting `rejects` against a real db
   * would pass whether the check ran BEFORE the read or after it discarded the rows. This handle
   * makes "denied" and "ran and returned nothing" different observable events: if the enforcement
   * point ever moved after the read, this throws the wrong error and the test fails.
   */
  const exploding = new Proxy({} as Kysely<never>, {
    get() {
      throw new Error('the query handler READ the database on a denied call (02 §4/§9)');
    },
  });

  test('staff (no platform.conflict_view) → PERMISSION_DENIED, never an empty page', async () => {
    // The REAL QueryRuntime over the REAL enforcement point — the same one `createModuleRuntime`
    // wires (module/runtime.ts), so this is production's check, not a re-implementation.
    const queries = new QueryRuntime<never>({
      db: exploding,
      enforcement: fixture.runtime.enforcementPoint,
    });

    const error = await queries
      .execute(
        platformModule.queries.listConflicts,
        { sort: 'detectedAt.desc', limit: 50 },
        {
          tenantId: fixture.tenantId,
          storeId: fixture.storeId,
          userId: fixture.staffId,
          deviceId: fixture.deviceId,
        },
      )
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).code).toBe('PERMISSION_DENIED');
    // Explicitly NOT an empty result — the FR-1036 rule. `rejects` already says this, but the
    // failure mode it guards is a future refactor "helpfully" returning `{rows: []}`.
    expect(error).not.toMatchObject({ rows: [] });
  });

  test('the owner’s call passes the gate and reaches the handler — positive control (T-17)', async () => {
    // Proves the denial above is the PERMISSION's doing, not a QueryRuntime that denies everyone
    // or an `exploding` db that fails every call. The owner gets past step 2 and hits the db — and
    // the db throws ITS distinctive error, which is how we know the handler was reached.
    const queries = new QueryRuntime<never>({
      db: exploding,
      enforcement: fixture.runtime.enforcementPoint,
    });

    const error = await queries
      .execute(
        platformModule.queries.listConflicts,
        { sort: 'detectedAt.desc', limit: 50 },
        {
          tenantId: fixture.tenantId,
          storeId: fixture.storeId,
          userId: fixture.ownerId,
          deviceId: fixture.deviceId,
        },
      )
      .catch((e: unknown) => e);

    expect((error as Error).message).toMatch(/READ the database/);
    expect(error).not.toBeInstanceOf(DomainError);
  });
});

// ── Task 77: the selectable-locale list is declared ONCE ─────────────────────────────────────────
//
// `SELECTABLE_LOCALES` (@bolusi/schemas) is the single source both the in-app toggle (@bolusi/i18n
// re-exports it) and these platform enums read. Before task 77, core carried its own `LOCALE_VALUES`
// copy and nothing compared the two — adding `zh` to one silently broke the other (07-i18n §1.1: the
// toggle offers a locale the payload rejects, or the payload accepts one no toggle offers). These
// tests pin `setLocale`'s accepted set TO that shared list, so a re-introduced copy that diverged —
// or the enum being widened to `LOCALES` — goes red instead of shipping the drift.
describe('setLocale / user_locale_changed accept EXACTLY SELECTABLE_LOCALES (task 77, §2.8)', () => {
  test('every selectable locale is accepted by BOTH the input and the payload — non-empty (T-14)', () => {
    // T-14 denominator: the list is not empty, so "all accepted" is not vacuously true over [].
    expect(SELECTABLE_LOCALES.length).toBeGreaterThan(0);
    for (const locale of SELECTABLE_LOCALES) {
      expect(setLocaleInput.safeParse({ locale }).success).toBe(true);
      expect(userLocaleChangedPayload.safeParse({ locale }).success).toBe(true);
    }
  });

  test('a scaffolded-but-not-selectable locale (zh) is REJECTED by both — the enum is the toggle list, not LOCALES', () => {
    // The complement is non-empty in v0 (`LOCALES` has `zh`, `SELECTABLE_LOCALES` does not), so this
    // is a real discrimination — not a set that happens to equal `LOCALES`. If the enum were widened
    // to `LOCALES`, or `zh` were added to only ONE of the two lists, this goes red. (In V2, when `zh`
    // joins `SELECTABLE_LOCALES`, this test is revisited — which is the conscious V2 gate.)
    const notSelectable = LOCALES.filter(
      (l) => !(SELECTABLE_LOCALES as readonly Locale[]).includes(l),
    );
    expect(notSelectable.length).toBeGreaterThan(0);
    expect(notSelectable).toContain('zh');
    for (const locale of notSelectable) {
      expect(setLocaleInput.safeParse({ locale }).success).toBe(false);
      expect(userLocaleChangedPayload.safeParse({ locale }).success).toBe(false);
    }
  });

  test('an unknown language code is rejected — the enum is closed', () => {
    expect(setLocaleInput.safeParse({ locale: 'fr' }).success).toBe(false);
    expect(userLocaleChangedPayload.safeParse({ locale: 'fr' }).success).toBe(false);
  });
});

// ── Task 108: acknowledgeConflict through the REAL query runtime (the stub blind-spot) ────────────
//
// WHY THIS TEST EXISTS. Every acknowledgeConflict test above STUBS the read
// (`fixture.queries.stub('platform.conflict_view', …)`), so `ctx.query(listConflictsQuery)` never
// reaches `QueryRuntime.execute` — and its name check (query/execute.ts) is exactly where a nameless
// query handle throws `VALIDATION_FAILED: query has no name`. `listConflictsQuery` shipped WITHOUT a
// `name`; `defineModule`'s `withNames` copies a name onto `platformModule.queries.listConflicts` but
// NOT onto the raw const the handler imports, so `acknowledgeConflict` was DEAD on every real
// invocation — and the stub hid it (CLAUDE.md §2.11 / testing-guide T-11/T-15: the oracle was
// interrogated, not the mechanism). CHAOS-07 reproduced it end-to-end; this is the same reproduction
// as a core unit test.
//
// It wires the REAL command + query runtimes (`createModuleRuntime`, the production knot) over a REAL
// SQLite `conflicts` projection, seeds a SURFACED conflict, and drives `acknowledgeConflict` end to
// end — so `ctx.query` routes through `QueryRuntime.execute` and its name check, unstubbed.
//
// FALSIFY (§2.11): delete `name: 'listConflicts'` from `listConflictsQuery` and this goes RED with
// `VALIDATION_FAILED: query has no name` (the dead-command bug); restore → green.
describe('acknowledgeConflict end-to-end through the REAL query runtime (task 108)', () => {
  const OWNER_ROLE = 'role-conflict-owner';

  interface AckHarness {
    readonly commands: CommandRuntime;
    readonly db: Kysely<PlatformDatabase>;
    readonly appended: SignedOperation[];
    readonly tenantId: string;
    readonly storeId: string;
    readonly ownerId: string;
    readonly deviceId: string;
    readonly newId: IdSource;
    seedConflict(
      conflictId: string,
      overrides?: Partial<PlatformDatabase['conflicts']>,
    ): Promise<void>;
    close(): Promise<void>;
  }

  /**
   * The REAL runtimes over a REAL SQLite `conflicts` table (T-7 — everything real except the I/O).
   *
   * The op-append store is the in-memory model (`InMemoryOpStore`); the `db` is a real SQLite handle
   * holding ONLY the `conflicts` projection the query reads — the two are different concerns
   * (`createModuleRuntime` wires the QueryRuntime over `db`, the CommandRuntime over the op store).
   */
  async function openAckHarness(seed: number): Promise<AckHarness> {
    const startMs = 1_726_000_000_000;
    const prng = mulberry32(seed);

    const driver = openMemoryDriver();
    const db = new Kysely<PlatformDatabase>({
      dialect: createClientDialect(driver),
      // `{ underscoreBetweenUppercaseLetters: true }` is MANDATORY: `opAId`/`opBId` map to
      // `op_a_id`/`op_b_id` only with it (10-db §11's live CamelCasePlugin trap), exactly as
      // production constructs it.
      plugins: [new CamelCasePlugin({ underscoreBetweenUppercaseLetters: true })],
    });

    // `conflicts` (10-db §8 / §9.6), snake_case columns — the query reads this via the CamelCasePlugin.
    await db.schema
      .createTable('conflicts')
      .addColumn('id', 'text', (c) => c.primaryKey())
      .addColumn('tenant_id', 'text', (c) => c.notNull())
      .addColumn('store_id', 'text')
      .addColumn('entity_type', 'text', (c) => c.notNull())
      .addColumn('entity_id', 'text', (c) => c.notNull())
      .addColumn('conflict_key', 'text', (c) => c.notNull())
      .addColumn('severity', 'text', (c) => c.notNull())
      .addColumn('status', 'text', (c) => c.notNull())
      .addColumn('op_a_id', 'text', (c) => c.notNull())
      .addColumn('op_b_id', 'text', (c) => c.notNull())
      .addColumn('detected_at', 'bigint', (c) => c.notNull())
      .addColumn('acknowledged_by', 'text')
      .addColumn('acknowledged_at', 'bigint')
      .addColumn('acknowledgement_op_id', 'text')
      .addColumn('authors_json', 'text')
      .addColumn('nota_json', 'text')
      .addColumn('device_synced_at', 'bigint')
      .execute();

    // Stable identities, minted before the clock moves (UUIDs — `zSignedCore` types them so).
    const identityGen = createUuidV7Generator({
      now: () => startMs,
      randomBytes: (n) => prngBytes(prng, n),
    });
    const tenantId = identityGen();
    const storeId = identityGen();
    const ownerId = identityGen();
    const deviceId = identityGen();

    const keypair = noblePort.ed25519Keygen(prngBytes(prng, 32));
    const newId: IdSource = createUuidV7Generator({
      now: () => startMs,
      randomBytes: (n) => prngBytes(prng, n),
    });

    // The REAL platform registry drives operations AND the query-name resolution.
    const registry = registerModules<PlatformDatabase>([
      platformModule as unknown as AnyModuleDefinition<PlatformDatabase>,
      authModule as unknown as AnyModuleDefinition<PlatformDatabase>,
    ]);

    // The owner holds BOTH platform.conflict_view (the internal read) and platform.conflict_acknowledge
    // (the command) — 02 §12's arithmetic (every role with acknowledge also has view).
    const snapshot: DirectorySnapshot = {
      tenantId,
      users: new Map<string, { status: string }>([[ownerId, { status: 'active' }]]),
      roles: new Map<string, DirectoryRole>([
        [
          OWNER_ROLE,
          {
            scopeType: 'tenant',
            permissionIdsJson: JSON.stringify([
              'platform.conflict_view',
              'platform.conflict_acknowledge',
            ]),
          },
        ],
      ]),
      grantsByUser: new Map<string, readonly DirectoryGrant[]>([
        [ownerId, [{ roleId: OWNER_ROLE, storeId: null }]],
      ]),
    };

    const evaluator = new PermissionEvaluator(registry.permissions, {
      load: () => Promise.resolve(snapshot),
    });
    await evaluator.prime();

    const store: OpAppendStore = new InMemoryOpStore();
    const appended: SignedOperation[] = [];

    const runtime = createModuleRuntime<PlatformDatabase>(registry, db, {
      device: { tenantId, storeId, deviceId },
      evaluator,
      store,
      crypto: noblePort,
      clock: { now: () => startMs },
      idSource: newId,
      location: { getBestFix: (): Location | null => null },
      signingKey: { getSigningKey: () => keypair.secretKey },
      applyProjection: (op: SignedOperation) => {
        appended.push(op);
      },
      syncScheduler: { schedule: () => undefined },
    });

    // 05 §9.5: the device's first op must be the genesis enrolment. Cleared so each assertion counts
    // ITS ops, not the enrolment.
    await runtime.commands.emitRuntimeOp({
      type: 'auth.device_enrolled',
      entityType: 'device',
      entityId: deviceId,
      payload: { enrolledDeviceId: deviceId },
      userId: ownerId,
    });
    appended.length = 0;

    return {
      commands: runtime.commands,
      db,
      appended,
      tenantId,
      storeId,
      ownerId,
      deviceId,
      newId,
      async seedConflict(conflictId, overrides = {}) {
        await db
          .insertInto('conflicts')
          .values({
            id: conflictId,
            tenantId,
            // The conflicted entity's store — matches the device's store so the §6 scope filter
            // (`storeId = qctx.storeId OR storeId IS NULL`) returns it.
            storeId,
            entityType: 'note',
            entityId: 'note-1',
            conflictKey: 'note.archived',
            severity: 'significant',
            status: 'surfaced',
            opAId: 'op-a',
            opBId: 'op-b',
            detectedAt: startMs,
            acknowledgedBy: null,
            acknowledgedAt: null,
            acknowledgementOpId: null,
            ...overrides,
          })
          .execute();
      },
      async close() {
        await db.destroy();
        await driver.close();
      },
    };
  }

  test('a surfaced conflict is acknowledged — the read runs through QueryRuntime, unstubbed', async () => {
    const h = await openAckHarness(2108);
    try {
      // A REAL UUIDv7: `acknowledgeConflict` re-emits an op with `entityId = conflictId`, validated
      // as `zUuidV7` in the hash path — a readable id would fail envelope parse, not the name check.
      const conflictId = h.newId();
      await h.seedConflict(conflictId);

      // The whole point: this call routes `ctx.query(listConflictsQuery)` through the REAL
      // `QueryRuntime.execute`, whose name check rejects a nameless handle BEFORE the read. With the
      // name absent it throws `VALIDATION_FAILED: query has no name` here and the command is dead;
      // the stubbed tests above could never see that.
      const outcome = await h.commands.execute(
        platformModule.commands.acknowledgeConflict,
        { conflictId, note: 'seen' },
        h.commands.createContext(h.ownerId),
      );

      expect(outcome.result).toEqual({ conflictId });
      // Exactly one op, and it is the acknowledgment of THIS conflict — proof the handler actually
      // read the surfaced row through the runtime (a nameless query would have thrown before this).
      expect(h.appended).toHaveLength(1);
      const op = h.appended[0];
      expect(op?.type).toBe('platform.conflict_acknowledged');
      expect(op?.entityType).toBe('conflict');
      expect(op?.entityId).toBe(conflictId);
      expect(op?.payload).toEqual({ note: 'seen' });
      // Store-scoped op (01 §6 default) records the device's store — NOT null.
      expect(op?.storeId).toBe(h.storeId);
    } finally {
      await h.close();
    }
  });

  test('the listConflicts handle handed to ctx.query self-carries its name (the fix, T-16)', () => {
    // A mention is not a producer (T-16): assert the actual object the command reads through, not a
    // grep for the string. This is the raw const `acknowledgeConflict` imports — NOT the
    // `withNames`-copied `platformModule.queries.listConflicts` — so it pins the SELF-carried name
    // whose absence made the command dead.
    expect(listConflictsQuery.name).toBe('listConflicts');
    // And `defineModule` re-derives the SAME name from the manifest key, so the two agree.
    expect(platformModule.queries.listConflicts.name).toBe('listConflicts');
  });
});
