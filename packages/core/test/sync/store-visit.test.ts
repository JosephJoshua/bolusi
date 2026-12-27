// Store visits on the device (owner decision 2026-12-09): someone who works at several stores reads
// another of them live, in memory, in place of the device's own store, and the decisions they make
// there fold only into that visit. The device's own records never take a visited store's rows, from
// a pull, a refold or a rebuild, while a visit shadows them or after it ends.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CamelCasePlugin, Kysely, sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createClientDialect, runClientMigrations, type ClientDatabase } from '@bolusi/db-client';
import type {
  PaidElsewhere,
  PullRequest,
  PullResponse,
  SignedOperation,
  VisitPerson,
} from '@bolusi/schemas';
import { openFileDriver } from '@bolusi/sqlite-test-driver';
import { noblePort } from '@bolusi/test-support';

import {
  makeDevice,
  makeSignedNoteOp,
  prngFor,
  seedDeviceRegistry,
  uuidV4,
  uuidV7,
  type TestDevice,
} from './_fixtures.js';
import { notesModule } from '../projection/notes-fixture.js';
import {
  computeEffectiveSet,
  createProjectionEngine,
  DeviceReads,
  insertOpLogRow,
  InvalidationBus,
  listSwitcherUsers,
  loadDirectorySnapshot,
  PersonStore,
  ProjectionRegistry,
  readPaidElsewhere,
  readPeopleNames,
  readVisitedPeople,
  replacePaidElsewhere,
  signedCoreJcsOf,
  TENANT_ID_META_KEY,
  type ProjectionEngine,
  type ReadScopeRegistry,
} from '../../src/index.js';
import { FakeClock } from './_fixtures.js';

const NOTES_READ = 'notes.read';

const scope: ReadScopeRegistry & { entityTypeFor: (type: string) => string | undefined } = {
  types: () => ['notes.note_created'],
  readPermissionFor: (type) => (type.startsWith('notes.') ? NOTES_READ : undefined),
  entityTypeFor: (type) => (type.startsWith('notes.') ? 'note' : undefined),
};

let dir: string;
let db: Kysely<ClientDatabase>;
let driver: ReturnType<typeof openFileDriver>;
let projections: ProjectionRegistry<ClientDatabase>;
let invalidation: InvalidationBus;
let engine: ProjectionEngine<ClientDatabase>;
let clock: FakeClock;
let prng: ReturnType<typeof prngFor>;
let other: TestDevice;
let own: TestDevice;
let tenantId: string;
let home: string;
let visited: string;
let userId: string;

const transaction = async <T>(fn: () => Promise<T>): Promise<T> => {
  await driver.begin();
  try {
    const result = await fn();
    await driver.commit();
    return result;
  } catch (error) {
    await driver.rollback();
    throw error;
  }
};

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'store-visit-'));
  driver = openFileDriver(join(dir, 'device.db'));
  await runClientMigrations(driver, { now: () => 1 });
  await driver.execute('PRAGMA temp_store = MEMORY');
  db = new Kysely<ClientDatabase>({
    dialect: createClientDialect(driver),
    plugins: [new CamelCasePlugin({ underscoreBetweenUppercaseLetters: true })],
  });
  projections = new ProjectionRegistry<ClientDatabase>();
  projections.register(notesModule);
  invalidation = new InvalidationBus();
  const reads = new DeviceReads(scope, [NOTES_READ]);
  engine = createProjectionEngine(db, projections, { invalidation, folds: reads.folds });
  clock = new FakeClock();
  prng = prngFor(9123);
  other = makeDevice(prng, 5);
  own = makeDevice(prng, 6);
  tenantId = uuidV4(prng);
  home = uuidV4(prng);
  visited = uuidV4(prng);
  userId = uuidV4(prng);
  await sql`INSERT INTO meta_kv (key, value) VALUES ('storeId', ${home})`.execute(db);
  await seedDeviceRegistry(
    db,
    [other, own].map((device) => ({
      id: device.id,
      storeId: device === own ? home : visited,
      kind: 'member' as const,
      signingKeyPublic: device.publicKeyBase64,
      status: 'active' as const,
      revokedAt: null,
    })),
  );
});

afterEach(async () => {
  await db.destroy().catch(() => undefined);
  rmSync(dir, { recursive: true, force: true });
});

let nextAt = 1_726_000_000_000;
function note(device: TestDevice, seq: number, storeId: string, entityId?: string) {
  nextAt += 1000;
  return makeSignedNoteOp({
    device,
    seq,
    timestamp: nextAt,
    tenantId,
    storeId,
    userId,
    entityId: entityId ?? uuidV7(prng, nextAt),
    payload: { title: storeId === home ? 'home' : 'visited', body: 'b' },
    prng,
  });
}

async function count(query: string): Promise<number> {
  const result = await sql<{ n: number }>`${sql.raw(query)}`.execute(db);
  return Number(result.rows[0]?.n ?? 0);
}

const titles = async (table: string): Promise<string[]> =>
  (
    await sql<{ title: string }>`SELECT title FROM ${sql.raw(table)} ORDER BY title`.execute(db)
  ).rows.map((row) => row.title);

/** One of this device's own changes, appended and folded where `fold` says. */
async function append(op: SignedOperation, fold: (op: SignedOperation) => Promise<unknown>) {
  await transaction(async () => {
    await insertOpLogRow(
      db,
      { op, signedCoreJcs: signedCoreJcsOf(op, noblePort) },
      { syncStatus: 'local', syncedAt: null, arrivalSeq: null },
    );
    await fold(op);
  });
}

/** A pulled op, folded by the device as its pull does. */
let arrival = 0;
async function pulled(op: SignedOperation) {
  arrival += 1;
  await transaction(async () => {
    await insertOpLogRow(
      db,
      { op, signedCoreJcs: signedCoreJcsOf(op, noblePort) },
      { syncStatus: 'synced', syncedAt: 1, arrivalSeq: arrival },
    );
    await engine.applyPulledOp(op);
  });
}

function visit(): Promise<PersonStore<ClientDatabase>> {
  return PersonStore.open(
    { db, transaction, crypto: noblePort, clock, projections, operations: scope, invalidation },
    [NOTES_READ],
    { visitStoreId: visited },
  );
}

function port(...replies: PullResponse[]) {
  const requests: PullRequest[] = [];
  return {
    requests,
    pull: (request: PullRequest) => {
      requests.push(request);
      const reply = replies.shift();
      if (reply === undefined) throw new Error('no scripted pull');
      return Promise.resolve(reply);
    },
  };
}

const page = (ops: SignedOperation[], readSet = [NOTES_READ]): PullResponse => ({
  ops,
  nextCursor: ops.length,
  hasMore: false,
  serverTime: 1_726_000_900_000,
  readSet,
});

describe('a store visit reads the store visited in place of the device’s own', () => {
  it('asks for that store, and shows its rows under the usual names while the device keeps its own', async () => {
    await pulled(note(other, 1, home));
    const store = await visit();
    const wire = port(page([note(other, 2, visited)]));
    expect(await store.pull(wire)).toEqual({ kind: 'current' });
    expect(wire.requests[0]).toMatchObject({ person: true, store: visited });
    expect(await titles('notes')).toEqual(['visited']);
    expect(await titles('main.notes')).toEqual(['home']);

    await store.close();
    expect(await titles('notes')).toEqual(['home']);
  });

  it('the device’s own pull during a visit folds into its own records, never the visit’s', async () => {
    const store = await visit();
    await store.pull(port(page([note(other, 2, visited)])));
    await pulled(note(other, 3, home));
    expect(await titles('notes')).toEqual(['visited']);
    expect(await titles('main.notes')).toEqual(['home']);
  });
});

const paid = (salary: number): PaidElsewhere => ({
  salary,
  ptkp: [],
  bpjs: [],
  thr: [],
  paid: [],
  openings: [],
  thrDays: [],
});

describe('what people were paid at the other stores', () => {
  it('is the visit’s while it lasts, and the device’s own again after', async () => {
    await replacePaidElsewhere(db, 'main', { [userId]: paid(1) });
    const store = await visit();
    // Nothing yet, never the device's own: it is about another store.
    expect(await readPaidElsewhere(db, userId)).toBeNull();
    await store.pull(port({ ...page([]), paidElsewhere: { [userId]: paid(2) } }));
    expect(await readPaidElsewhere(db, userId)).toEqual(paid(2));
    // The device's own pull meanwhile keeps to its own.
    expect(await replacePaidElsewhere(db, 'main', { [userId]: paid(3) })).toBe(true);
    expect(await replacePaidElsewhere(db, 'main', { [userId]: paid(3) })).toBe(false);
    expect(await readPaidElsewhere(db, userId)).toEqual(paid(2));
    await store.close();
    expect(await readPaidElsewhere(db, userId)).toEqual(paid(3));
  });

  it('is an owner’s on a shared device only once their own pull brings it', async () => {
    await replacePaidElsewhere(db, 'main', { [userId]: paid(1) });
    const store = await PersonStore.open(
      { db, transaction, crypto: noblePort, clock, projections, operations: scope, invalidation },
      [NOTES_READ],
    );
    await store.pull(port(page([])));
    expect(await readPaidElsewhere(db, userId)).toEqual(paid(1));
    await store.pull(port({ ...page([]), paidElsewhere: {} }));
    expect(await readPaidElsewhere(db, userId)).toBeNull();
    await store.close();
    expect(await readPaidElsewhere(db, userId)).toEqual(paid(1));
  });
});

describe('the people of the store visited', () => {
  const roleId = 'role-technician';
  const person = (id: string, name: string, extra: Partial<VisitPerson> = {}): VisitPerson => ({
    id,
    name,
    status: 'active',
    grants: [{ roleId, storeId: visited }],
    ...extra,
  });

  it('are named, and known for what they do there, while the visit lasts', async () => {
    await sql`INSERT INTO meta_kv (key, value) VALUES (${TENANT_ID_META_KEY}, ${tenantId})`.execute(
      db,
    );
    await sql`
      INSERT INTO roles_directory (id, name, scope_type, is_system_default, permission_ids, limits)
      VALUES (${roleId}, 'Teknisi', 'store', 0, '["notes.read"]', NULL)
    `.execute(db);
    const [here, moved, sari, left] = [1, 2, 3, 4].map(() => uuidV4(prng)) as [
      string,
      string,
      string,
      string,
    ];
    await sql`
      INSERT INTO users_directory (id, name, photo_media_id, status)
      VALUES (${here}, 'Budi', NULL, 'active'), (${moved}, 'Rina', NULL, 'deactivated')
    `.execute(db);
    const seen: string[] = [];
    const store = await PersonStore.open(
      {
        db,
        transaction,
        crypto: noblePort,
        clock,
        projections,
        operations: scope,
        invalidation,
        onPeople: async () => {
          seen.push(...(await readVisitedPeople(db)).map((one) => one.name));
        },
      },
      [NOTES_READ],
      { visitStoreId: visited },
    );
    const reply = {
      ...page([note(other, 2, visited)]),
      people: [
        person(sari, 'Sari'),
        person(moved, 'Rina'),
        person(left, 'Anton', { status: 'deactivated', grants: [], away: [] }),
        // Taken before the owner here took Budi's right to every store away.
        person(here, 'Budi', { grants: [{ roleId, storeId: null }] }),
      ],
    };
    await store.pull(port(reply));
    expect(seen).toEqual(['Anton', 'Budi', 'Rina', 'Sari']);
    expect(await readPeopleNames(db)).toEqual({
      [here]: 'Budi',
      [moved]: 'Rina',
      [sari]: 'Sari',
      [left]: 'Anton',
    });

    const directory = await loadDirectorySnapshot(db);
    const reads = (userId: string, storeId: string) =>
      computeEffectiveSet(directory, userId, storeId).storeScope.has(NOTES_READ);
    // Rina moved there from here: she works at that store, and still not at this one.
    expect([reads(sari, visited), reads(moved, visited)]).toEqual([true, true]);
    expect([reads(sari, home), reads(moved, home)]).toEqual([false, false]);
    expect(reads(here, home)).toBe(false);
    expect(directory.users.get(left)?.status).toBe('deactivated');
    // Who signs in here is the device's own directory, which a visit never touches.
    expect((await listSwitcherUsers(db)).map((user) => user.name)).toEqual(['Budi']);

    await store.close();
    expect(await readVisitedPeople(db)).toEqual([]);
    expect(await readPeopleNames(db)).toEqual({ [here]: 'Budi', [moved]: 'Rina' });
  });
});

describe('a decision made on a visit', () => {
  it('folds only into the visit, and the device’s refold and rebuild leave it out', async () => {
    const store = await visit();
    const decision = note(own, 1, visited);
    await append(decision, (op) => store.applyAppended(op));
    expect(await titles('notes')).toEqual(['visited']);
    expect(await count('SELECT COUNT(*) AS n FROM main.notes')).toBe(0);

    await transaction(() => engine.refoldEntityOf(decision));
    await store.close();
    expect(await count('SELECT COUNT(*) AS n FROM main.notes')).toBe(0);
    await engine.rebuild(notesModule.id);
    expect(await count('SELECT COUNT(*) AS n FROM main.notes')).toBe(0);
  });

  it('shows again when the store is visited again, and never in another store or a person’s extra', async () => {
    const store = await visit();
    await append(note(own, 1, visited), (op) => store.applyAppended(op));
    await store.close();

    expect(await titles('notes')).toEqual([]);
    const again = await visit();
    expect(await titles('notes')).toEqual(['visited']);
    await again.close();

    const elsewhere = await PersonStore.open(
      { db, transaction, crypto: noblePort, clock, projections, operations: scope, invalidation },
      [NOTES_READ],
      { visitStoreId: uuidV4(prng) },
    );
    expect(await count('SELECT COUNT(*) AS n FROM notes')).toBe(0);
    await elsewhere.close();

    const extra = await PersonStore.open(
      { db, transaction, crypto: noblePort, clock, projections, operations: scope, invalidation },
      [NOTES_READ],
    );
    expect(await count('SELECT COUNT(*) AS n FROM notes')).toBe(0);
    await extra.close();
  });

  it('a home change appended during a visit stays out of it', async () => {
    const store = await visit();
    await append(note(own, 1, home), async (op) => {
      await engine.applyAppendedOp(op);
      await store.applyAppended(op);
    });
    expect(await titles('notes')).toEqual([]);
    expect(await titles('main.notes')).toEqual(['home']);
  });
});
