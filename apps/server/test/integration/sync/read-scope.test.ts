// Permission-scoped pull (owner decisions 2026-10-31, least privilege 2026-11-01): a shared store
// device is sent only what the store's active staff may read, the response says which read
// permissions it was filtered by, and
// a catch-up pull returns only the newly readable types up to where the device's normal pull was.
// Real Postgres, real routes, the production op registry's read permissions.
import type { PullResponse, SignedOperation } from '@bolusi/schemas';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { serverOpRegistry } from '../../../src/deps.js';
import { makeSyncHarness, type SeededDevice, type SyncHarness } from './helpers.js';

let h: SyncHarness;
beforeEach(async () => {
  h = await makeSyncHarness();
});
afterEach(async () => {
  await h.close();
});

const NOTES_READ = 'notes.read';
const note = (title: string) => ({
  type: 'notes.note_created',
  entityType: 'note',
  payload: { title, body: 'b' },
});

async function pullJson(res: Response): Promise<PullResponse> {
  expect(res.status).toBe(200);
  return (await res.json()) as PullResponse;
}

/** Push a genesis and `count` notes from `dev`; returns them. */
async function pushNotes(dev: SeededDevice, count: number): Promise<SignedOperation[]> {
  const ops = [
    dev.builder.genesis(),
    ...Array.from({ length: count }, (_, i) => dev.builder.append(note(`t${String(i)}`))),
  ];
  const res = await h.push(dev.auth, dev.world.deviceId, ops);
  expect(res.status).toBe(200);
  return ops;
}

/** Take `permission` away from every staff role of the tenant (an owner editing roles). */
async function revokeFromStaff(tenantId: string, permission: string): Promise<void> {
  await h.db
    .deleteFrom('rolePermissions')
    .where('tenantId', '=', tenantId)
    .where('permissionId', '=', permission)
    .where('roleId', 'in', (eb) =>
      eb
        .selectFrom('roles')
        .select('id')
        .where('tenantId', '=', tenantId)
        .where('scopeType', '=', 'store'),
    )
    .execute();
}

const typesOf = (body: PullResponse): string[] => body.ops.map((op) => op.type);

/** The seeded staff person of the tenant (oplog helpers `seedStaffMember`). */
async function staffOf(tenantId: string): Promise<string> {
  const row = await h.db
    .selectFrom('users')
    .select('id')
    .where('tenantId', '=', tenantId)
    .where('name', '=', 'staff')
    .executeTakeFirstOrThrow();
  return row.id;
}

describe('a shared store device is sent what its store’s active staff may read', () => {
  test('staff roles read notes: the notes come, and the read set says so', async () => {
    const writer = await h.seedDevice(9101);
    const reader = await h.seedDeviceIn(writer.world.tenantId, writer.world.storeId, 9102);
    await pushNotes(writer, 2);

    const body = await pullJson(
      await h.pull(reader.auth, { cursor: 0, devicesDirectoryVersion: 0 }),
    );
    expect(typesOf(body).filter((type) => type === 'notes.note_created')).toHaveLength(2);
    expect(body.readSet).toContain(NOTES_READ);
  });

  test('a permission only owner roles hold is never sent, but sign-in records still are', async () => {
    const writer = await h.seedDevice(9103);
    const reader = await h.seedDeviceIn(writer.world.tenantId, writer.world.storeId, 9104);
    await pushNotes(writer, 2);
    // Every user holds an owner role with every permission; only the staff role loses it.
    await revokeFromStaff(writer.world.tenantId, NOTES_READ);

    const body = await pullJson(
      await h.pull(reader.auth, { cursor: 0, devicesDirectoryVersion: 0 }),
    );
    expect(typesOf(body)).not.toContain('notes.note_created');
    expect(typesOf(body)).toContain('auth.device_enrolled');
    expect(body.readSet).not.toContain(NOTES_READ);
  });

  test('a store whose only staff person is deactivated keeps their reads, not the owners’', async () => {
    const writer = await h.seedDevice(9109);
    const reader = await h.seedDeviceIn(writer.world.tenantId, writer.world.storeId, 9110);
    await pushNotes(writer, 1);
    // Only owner roles read notes now, and the store's only staff person is deactivated.
    await revokeFromStaff(writer.world.tenantId, NOTES_READ);
    const staffId = await staffOf(writer.world.tenantId);
    const owner = h.controlAuth(writer.world.tenantId, writer.world.userId);
    const deactivated = await h.app.request(`http://srv.test/v1/users/${staffId}/deactivate`, {
      method: 'POST',
      headers: { Authorization: owner },
    });
    expect(deactivated.status).toBe(200);

    const alone = await pullJson(
      await h.pull(reader.auth, { cursor: 0, devicesDirectoryVersion: 0 }),
    );
    expect(typesOf(alone)).not.toContain('notes.note_created');
    expect(alone.readSet).not.toContain(NOTES_READ);
    // What the staff role still reads stays on the device.
    expect(alone.readSet?.length).toBeGreaterThan(0);

    // Back again: the same, from the active person.
    const back = await h.app.request(`http://srv.test/v1/users/${staffId}/reactivate`, {
      method: 'POST',
      headers: { Authorization: owner },
    });
    expect(back.status).toBe(200);
    const staffed = await pullJson(
      await h.pull(reader.auth, { cursor: 0, devicesDirectoryVersion: 0 }),
    );
    expect(staffed.readSet).toEqual(alone.readSet);
  });

  test('a store whose only staff person moved to another store keeps their reads', async () => {
    const writer = await h.seedDevice(9113);
    const reader = await h.seedDeviceIn(writer.world.tenantId, writer.world.storeId, 9114);
    const other = await h.seedStore(writer.world.tenantId, 9115);
    await pushNotes(writer, 1);
    await revokeFromStaff(writer.world.tenantId, NOTES_READ);
    const staffId = await staffOf(writer.world.tenantId);
    const moved = await h.app.request(`http://srv.test/v1/users/${staffId}`, {
      method: 'PATCH',
      headers: {
        Authorization: h.controlAuth(writer.world.tenantId, writer.world.userId),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ storeIds: [other] }),
    });
    expect(moved.status).toBe(200);

    const body = await pullJson(
      await h.pull(reader.auth, { cursor: 0, devicesDirectoryVersion: 0 }),
    );
    expect(typesOf(body)).not.toContain('notes.note_created');
    expect(body.readSet).not.toContain(NOTES_READ);
  });

  test('someone’s own phone gets nothing new from a store they left, and may still send', async () => {
    const writer = await h.seedDevice(9731);
    const { tenantId, storeId } = writer.world;
    const staff = await staffOf(tenantId);
    await pushNotes(writer, 1);
    const phone = await h.seedDeviceIn(tenantId, storeId, 9732);
    await h.db
      .updateTable('devices')
      .set({ personalUserId: staff })
      .where('id', '=', phone.world.deviceId)
      .execute();
    const pull = async () =>
      pullJson(await h.pull(phone.auth, { cursor: 0, devicesDirectoryVersion: 0 }));
    const listed = async () => {
      const res = await h.app.request('http://srv.test/v1/devices/me/bundle', {
        headers: { Authorization: phone.auth },
      });
      const { bundle } = (await res.json()) as { bundle: { users: { id: string }[] } };
      return bundle.users.map((user) => user.id);
    };
    expect((await pull()).ops.length).toBeGreaterThan(0);
    expect((await listed()).length).toBeGreaterThan(1);

    await h.db.deleteFrom('userRoles').where('userId', '=', staff).execute();
    await h.db.deleteFrom('userStores').where('userId', '=', staff).execute();
    expect(await pull()).toMatchObject({ ops: [], nextCursor: 0, hasMore: false, readSet: [] });
    expect(await listed()).toEqual([staff]);
    const sent = await h.push(phone.auth, phone.world.deviceId, [phone.builder.genesis()]);
    expect(sent.status).toBe(200);
  });

  test('a store that never had staff counts its owners', async () => {
    const writer = await h.seedDevice(9116);
    const reader = await h.seedDeviceIn(writer.world.tenantId, writer.world.storeId, 9117);
    await pushNotes(writer, 1);
    await revokeFromStaff(writer.world.tenantId, NOTES_READ);
    // The seeded staff person was never at this store: only its owners are.
    const staffId = await staffOf(writer.world.tenantId);
    await h.db.deleteFrom('userRoles').where('userId', '=', staffId).execute();
    await h.db.deleteFrom('userStores').where('userId', '=', staffId).execute();

    const body = await pullJson(
      await h.pull(reader.auth, { cursor: 0, devicesDirectoryVersion: 0 }),
    );
    expect(typesOf(body)).toContain('notes.note_created');
    expect(body.readSet).toContain(NOTES_READ);
  });

  test('a store with nobody active gets only what every device reads', async () => {
    const writer = await h.seedDevice(9111);
    const reader = await h.seedDeviceIn(writer.world.tenantId, writer.world.storeId, 9112);
    await pushNotes(writer, 1);
    await h.db
      .updateTable('users')
      .set({ status: 'deactivated' })
      .where('tenantId', '=', writer.world.tenantId)
      .execute();

    const body = await pullJson(
      await h.pull(reader.auth, { cursor: 0, devicesDirectoryVersion: 0 }),
    );
    expect(typesOf(body)).not.toContain('notes.note_created');
    expect(typesOf(body)).toContain('auth.device_enrolled');
    expect(body.readSet).not.toContain(NOTES_READ);
  });
});

describe('a catch-up pull', () => {
  test('returns only the asked-for types, from its cursor through the given point', async () => {
    const writer = await h.seedDevice(9105);
    const reader = await h.seedDeviceIn(writer.world.tenantId, writer.world.storeId, 9106);
    await pushNotes(writer, 3);
    const all = await pullJson(
      await h.pull(reader.auth, { cursor: 0, devicesDirectoryVersion: 0 }),
    );
    const notes = all.ops.filter((op) => op.type === 'notes.note_created');
    // Where the normal pull stood when the read set grew: just after the second note.
    const through = all.nextCursor - 1;

    const catchUp = await pullJson(
      await h.pull(reader.auth, {
        cursor: 0,
        devicesDirectoryVersion: 0,
        backfill: { reads: [NOTES_READ], through },
      }),
    );
    expect(catchUp.ops.map((op) => op.id)).toEqual(notes.slice(0, 2).map((op) => op.id));
    expect(catchUp.hasMore).toBe(false);
  });

  test('returns nothing for a permission the device may not read now', async () => {
    const writer = await h.seedDevice(9107);
    const reader = await h.seedDeviceIn(writer.world.tenantId, writer.world.storeId, 9108);
    await pushNotes(writer, 2);
    await revokeFromStaff(writer.world.tenantId, NOTES_READ);

    const catchUp = await pullJson(
      await h.pull(reader.auth, {
        cursor: 0,
        devicesDirectoryVersion: 0,
        backfill: { reads: [NOTES_READ], through: 1_000 },
      }),
    );
    expect(catchUp.ops).toEqual([]);
    expect(catchUp.hasMore).toBe(false);
  });
});

describe('a request for leave says who is ill', () => {
  beforeEach(async () => {
    await h.close();
    h = await makeSyncHarness({ registry: serverOpRegistry });
  });

  test('a colleague’s own phone is not sent it, nor its answer, until they may read Absensi', async () => {
    const writer = await h.seedDevice(9741);
    const { tenantId, storeId, userId } = writer.world;
    const staff = await staffOf(tenantId);
    const requestId = '01920000-0000-7000-8000-0000000a7f01';
    const asked = {
      userId,
      kind: 'sakit',
      fromDay: '2026-12-14',
      days: 1,
      note: 'Demam',
      fromMinutes: null,
      toMinutes: null,
    };
    const on = { entityType: 'approval_request', entityId: requestId };
    const sent = await h.push(writer.auth, writer.world.deviceId, [
      writer.builder.genesis(),
      writer.builder.append({
        ...on,
        type: 'approvals.request_made',
        payload: {
          kind: 'pay.leave',
          target: { entityType: 'pay_employee', entityId: userId },
          input: asked,
          amount: 0,
          basis: `${userId}|2026-12-14|1||`,
          reason: 'Demam',
        },
      }),
      writer.builder.append({ ...on, type: 'approvals.request_withdrawn', payload: {} }),
    ]);
    const { results } = (await sent.json()) as { results: { status: string; reason?: string }[] };
    expect(results.map((one) => one.reason ?? one.status)).toEqual([
      'accepted',
      'accepted',
      'accepted',
    ]);

    const own = async (seed: number, personalUserId: string | null) => {
      const device = await h.seedDeviceIn(tenantId, storeId, seed);
      await h.db
        .updateTable('devices')
        .set({ personalUserId })
        .where('id', '=', device.world.deviceId)
        .execute();
      return async (backfill?: { reads: string[]; through: number }) => {
        const body = await pullJson(
          await h.pull(device.auth, {
            cursor: 0,
            devicesDirectoryVersion: 0,
            ...(backfill === undefined ? {} : { backfill }),
          }),
        );
        return typesOf(body).filter((type) => type.startsWith('approvals.'));
      };
    };
    const both = ['approvals.request_made', 'approvals.request_withdrawn'];
    const colleague = await own(9742, staff);
    const asker = await own(9743, userId);
    const shared = await own(9744, null);
    const catchUp = { reads: ['pay.attendance'], through: 1_000 };
    // Whoever keeps Absensi reads it as before.
    expect(await colleague()).toEqual(both);
    expect(await colleague(catchUp)).toEqual(both);

    await revokeFromStaff(tenantId, 'pay.attendance');
    expect(await colleague()).toEqual([]);
    expect(await colleague(catchUp)).toEqual([]);
    expect(await asker()).toEqual(both);
    // An owner may answer it at the counter, whose lists show it to nobody else.
    expect(await shared()).toEqual(both);
  });
});
