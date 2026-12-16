// "Riwayat perubahan" (owner decision 2026-12-16): owners read who changed what and when, live from
// the signed log, for the stores they audit. Real Postgres, real routes: changes pushed by a store's
// devices, ones the server refused, and staff changes made on the server, newest first.
import type { AuditPage, PushResponse, SignedOperation } from '@bolusi/schemas';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { grantRole, seedUser } from '../oplog/helpers.js';
import { makeSyncHarness, type SeededDevice, type SyncHarness } from './helpers.js';

let h: SyncHarness;
beforeEach(async () => {
  h = await makeSyncHarness();
});
afterEach(async () => {
  await h.close();
});

const note = (title: string, extra: { userId?: string; timestamp?: number } = {}) => ({
  type: 'notes.note_created',
  entityType: 'note',
  payload: { title, body: 'b' },
  ...extra,
});

async function push(dev: SeededDevice, ops: readonly SignedOperation[]): Promise<PushResponse> {
  const res = await h.push(dev.auth, dev.world.deviceId, ops);
  expect(res.status).toBe(200);
  return (await res.json()) as PushResponse;
}

async function read(auth: string, query: Record<string, string> = {}) {
  const res = await h.app.request(`http://srv.test/v1/audit?${new URLSearchParams(query)}`, {
    headers: { Authorization: auth },
  });
  return { status: res.status, body: (await res.json()) as AuditPage };
}

async function staffOf(tenantId: string): Promise<string> {
  return (
    await h.db
      .selectFrom('users')
      .select('id')
      .where('tenantId', '=', tenantId)
      .where('name', '=', 'staff')
      .executeTakeFirstOrThrow()
  ).id;
}

/** A store's counter PC that has pushed its genesis and two notes by its owner. */
async function storeWithNotes(seed: number) {
  const pc = await h.seedDevice(seed);
  const { tenantId, userId: ownerId } = pc.world;
  const owner = h.controlAuth(tenantId, ownerId);
  const first = pc.builder.genesis();
  const notes = [pc.builder.append(note('intake')), pc.builder.append(note('dp'))];
  const pushed = await push(pc, [first, ...notes]);
  expect(pushed.results.every((r) => r.status === 'accepted')).toBe(true);
  return { pc, tenantId, ownerId, owner, notes };
}

describe('the owner reads the log', () => {
  test('newest first, with who, where and on which device', async () => {
    const { pc, ownerId, owner, notes } = await storeWithNotes(9601);
    const { status, body } = await read(owner, { areas: 'notes' });
    expect(status).toBe(200);
    expect(body.entries.map((e) => e.id)).toEqual([notes[1]!.id, notes[0]!.id]);
    expect(body.entries[0]).toMatchObject({
      kind: 'work',
      type: 'notes.note_created',
      area: 'notes',
      at: notes[1]!.timestamp,
      storeId: pc.world.storeId,
      userId: ownerId,
      deviceId: pc.world.deviceId,
      entityType: 'note',
      refusal: null,
      byAssistant: false,
    });
    expect(body.entries[0]!.storeName).not.toBeNull();
    expect(body.entries[0]!.userName).not.toBeNull();
    expect(body.next).toBeNull();
    expect(body.stores.map((store) => store.id)).toEqual([pc.world.storeId]);
    expect(body.people.map((person) => person.id)).toContain(ownerId);
  });

  test('pages without repeating or skipping a line', async () => {
    const { owner, notes } = await storeWithNotes(9602);
    const first = await read(owner, { areas: 'notes', limit: '1' });
    expect(first.body.entries.map((e) => e.id)).toEqual([notes[1]!.id]);
    expect(first.body.next).not.toBeNull();
    const second = await read(owner, { areas: 'notes', limit: '1', before: first.body.next! });
    expect(second.body.entries.map((e) => e.id)).toEqual([notes[0]!.id]);
    const third = await read(owner, { areas: 'notes', limit: '1', before: second.body.next ?? '' });
    expect(second.body.next === null || third.body.entries.length === 0).toBe(true);
  });

  test('one record, one person, one time span', async () => {
    const { pc, ownerId, owner, notes } = await storeWithNotes(9603);
    const record = await read(owner, { entityId: notes[0]!.entityId });
    expect(record.body.entries.map((e) => e.id)).toEqual([notes[0]!.id]);
    const theirs = await read(owner, { userIds: ownerId, areas: 'notes' });
    expect(theirs.body.entries).toHaveLength(2);
    const span = await read(owner, {
      areas: 'notes',
      from: String(notes[1]!.timestamp),
      to: String(notes[1]!.timestamp + 1),
    });
    expect(span.body.entries.map((e) => e.id)).toEqual([notes[1]!.id]);
    const elsewhere = await read(owner, {
      areas: 'notes',
      storeIds: await h.seedStore(pc.world.tenantId, 9653),
    });
    expect(elsewhere.status).toBe(200);
    expect(elsewhere.body.entries).toEqual([]);
  });

  test('a change the server refused shows as refused, with why', async () => {
    const { pc, tenantId, owner } = await storeWithNotes(9604);
    const kasir = await staffOf(tenantId);
    expect(
      (
        await h.app.request(`http://srv.test/v1/users/${kasir}/deactivate`, {
          method: 'POST',
          headers: { Authorization: owner },
        })
      ).status,
    ).toBe(200);
    const late = pc.builder.append(note('after she left', { userId: kasir }));
    expect((await push(pc, [late])).results[0]!.status).toBe('rejected');

    const { body } = await read(owner, { userIds: kasir });
    const refused = body.entries.find((e) => e.id === late.id);
    expect(refused).toMatchObject({ kind: 'refused', type: 'notes.note_created', userId: kasir });
    expect(refused!.refusal?.code).toBeTruthy();

    // Staff changes on the server: her deactivation, with before and after.
    const admin = (await read(owner, { entityId: kasir })).body.entries;
    expect(admin.find((e) => e.type === 'user.deactivated')).toMatchObject({
      kind: 'admin',
      area: 'auth',
      changes: [{ field: 'status', before: 'active', after: 'deactivated' }],
    });

    const onlyWork = await read(owner, { userIds: kasir, kinds: 'work' });
    expect(onlyWork.body.entries.some((e) => e.id === late.id)).toBe(false);
  });
});

describe('who may read it', () => {
  test('someone without the right is refused, not shown an empty log', async () => {
    const { tenantId } = await storeWithNotes(9605);
    const clerk = '0190a000-0000-7000-8000-00000000c1e7';
    await seedUser(h.db, tenantId, clerk);
    await grantRole(h.db, {
      tenantId,
      userId: clerk,
      roleId: '0190a000-0000-7000-8000-0000000c1e70',
      roleName: 'clerk',
      permissionIds: ['notes.create'],
    });
    expect((await read(h.controlAuth(tenantId, clerk))).status).toBe(403);
  });

  test("a store's owner reads only their store, and nothing business-wide", async () => {
    const { pc, tenantId, owner, notes } = await storeWithNotes(9609);
    const kasir = await staffOf(tenantId);
    const deactivated = await h.app.request(`http://srv.test/v1/users/${kasir}/deactivate`, {
      method: 'POST',
      headers: { Authorization: owner },
    });
    expect(deactivated.status).toBe(200);
    const store2 = await h.seedStore(tenantId, 9659);
    const keeper = '0190a000-0000-7000-8000-0000000b0551';
    const roleId = '0190a000-0000-7000-8000-0000000b0552';
    await h.db
      .insertInto('users')
      .values({ id: keeper, tenantId, name: 'keeper', createdAt: 1_726_000_000_000n })
      .execute();
    await h.db
      .insertInto('userStores')
      .values({ userId: keeper, storeId: store2, tenantId })
      .execute();
    await h.db
      .insertInto('roles')
      .values({
        id: roleId,
        tenantId,
        name: 'store owner',
        scopeType: 'store',
        isSystemDefault: false,
        createdAt: 1_726_000_000_000n,
      })
      .execute();
    await h.db
      .insertInto('rolePermissions')
      .values({ roleId, permissionId: 'auth.audit_view', tenantId })
      .execute();
    await h.db
      .insertInto('userRoles')
      .values({ tenantId, userId: keeper, roleId, storeId: store2 })
      .execute();

    const theirs = await read(h.controlAuth(tenantId, keeper), {
      kinds: 'work,refused,admin,access',
    });
    expect(theirs.status).toBe(200);
    const ids = theirs.body.entries.map((e) => e.id);
    expect(ids).not.toContain(notes[0]!.id);
    expect(theirs.body.entries.some((e) => e.entityId === kasir)).toBe(false);
    expect(theirs.body.entries.every((e) => e.storeId === null || e.storeId === store2)).toBe(true);
    expect(theirs.body.stores.map((store) => store.id)).toEqual([store2]);
    expect(theirs.body.people.map((person) => person.id)).not.toContain(kasir);
    expect(
      (await read(h.controlAuth(tenantId, keeper), { storeIds: pc.world.storeId })).status,
    ).toBe(403);
  });

  test('another business never sees this one, and naming its store is refused', async () => {
    const { pc } = await storeWithNotes(9606);
    const other = await storeWithNotes(9607);
    const mine = await read(other.owner);
    expect(mine.body.entries.every((e) => e.storeId !== pc.world.storeId)).toBe(true);
    const asked = await read(other.owner, { storeIds: pc.world.storeId });
    expect(asked.status).toBe(403);
  });

  test('a bad filter is a validation error', async () => {
    const { owner } = await storeWithNotes(9608);
    expect((await read(owner, { kinds: 'work,nope' })).status).toBe(422);
    expect((await read(owner, { before: 'x' })).status).toBe(422);
  });
});
