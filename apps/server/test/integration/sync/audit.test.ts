// "Riwayat perubahan" (owner decision 2026-12-16): owners read who changed what and when, live from
// the signed log, for the stores they audit. Real Postgres, real routes: changes pushed by a store's
// devices, ones the server refused, and staff changes made on the server, newest first.
import type { AuditPage, PushResponse, SignedOperation } from '@bolusi/schemas';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { serverOpRegistry } from '../../../src/deps.js';
import { opDetails } from '../../../src/oplog/op-details.js';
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

  test("the business's own system user never shows, though its records sit in the log", async () => {
    const { tenantId, owner } = await storeWithNotes(13);
    const staff = await staffOf(tenantId);
    const systemId = crypto.randomUUID();
    await h.db
      .insertInto('users')
      .values({
        id: systemId,
        tenantId,
        name: 'system',
        isSystem: true,
        status: 'active',
        createdAt: 1n,
      })
      .execute();
    const at = BigInt(Date.now());
    await h.db
      .insertInto('identityAudit')
      .values([
        {
          id: crypto.randomUUID(),
          tenantId,
          action: 'user.created',
          actorUserId: null,
          entityType: 'user',
          entityId: systemId,
          at,
          before: null,
          after: null,
        },
        {
          id: crypto.randomUUID(),
          tenantId,
          action: 'user.created',
          actorUserId: null,
          entityType: 'user',
          entityId: staff,
          at,
          before: null,
          after: null,
        },
      ])
      .execute();
    const log = await read(owner, { kinds: 'admin' });
    expect(log.status).toBe(200);
    const about = log.body.entries.map((entry) => entry.entityId);
    expect(about).toContain(staff);
    expect(about).not.toContain(systemId);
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

describe('before and after for synced changes', () => {
  beforeEach(async () => {
    await h.close();
    h = await makeSyncHarness({ registry: serverOpRegistry });
  });
  const PART = '01920000-0000-7000-8000-0000000e0100';
  const part = {
    type: 'inventory.item_added',
    entityType: 'inventory_item',
    entityId: PART,
    storeId: null,
    payload: {
      name: 'LCD Samsung Galaxy A14',
      nameAuto: false,
      code: null,
      barcode: null,
      categoryId: null,
      values: {},
      tags: [],
      fits: [],
    },
  };
  const minimum = (value: number | null) => ({
    type: 'inventory.minimum_set',
    entityType: 'inventory_minimum',
    entityId: PART,
    payload: { minimum: value },
  });

  test("an item's count, minimum and the value each replaced, on the item's own history", async () => {
    const { pc, owner } = await storeWithNotes(9605);
    const ops = [
      pc.builder.append(part),
      pc.builder.append(minimum(3)),
      pc.builder.append({
        type: 'inventory.stock_counted',
        entityType: 'inventory_movement',
        entityId: '01920000-0000-7000-8000-0000000e0101',
        payload: { itemId: PART, counted: 9, expected: 12, note: 'Pecah di etalase' },
      }),
      pc.builder.append(minimum(5)),
      pc.builder.append(minimum(5)),
    ];
    const pushed = await push(pc, ops);
    expect(pushed.results.map((r) => r.status)).toEqual(ops.map(() => 'accepted'));

    const { body } = await read(owner, { entityId: PART });
    const changesOf = (n: number) => body.entries.find((e) => e.id === ops[n]!.id)?.changes;
    // The first minimum is new, not a change; one set to what it was changes nothing.
    expect(changesOf(1)).toEqual([]);
    expect(changesOf(4)).toEqual([]);
    expect(changesOf(3)).toEqual([{ field: 'minimum', of: null, before: 3, after: 5 }]);
    // The count is the item's though it is a movement of its own, and reads the part it counted.
    expect(body.entries.find((e) => e.id === ops[2]!.id)).toMatchObject({
      subject: 'LCD Samsung Galaxy A14',
      changes: [{ field: 'stockCount', of: null, before: 12, after: 9 }],
    });
  });

  test('a kind of goods reads by its name', async () => {
    const { pc, owner } = await storeWithNotes(9607);
    const added = pc.builder.append({
      type: 'inventory.category_added',
      entityType: 'inventory_category',
      entityId: '01920000-0000-7000-8000-0000000e0107',
      storeId: null,
      payload: { name: 'LCD', isPart: true, fields: [], nameFormat: 'LCD' },
    });
    const pushed = await push(pc, [added]);
    expect(pushed.results[0]?.status).toBe('accepted');
    const { body } = await read(owner, { areas: 'inventory' });
    expect(body.entries[0]).toMatchObject({ id: added.id, subject: 'LCD' });
  });

  test("a colleague's pay reads the pay it replaced", async () => {
    const { pc, tenantId, ownerId, owner } = await storeWithNotes(9606);
    const kasir = await staffOf(tenantId);
    // Pay is the owner's decision: made on their own phone, which proves it without a PIN.
    await h.db
      .updateTable('devices')
      .set({ personalUserId: ownerId })
      .where('id', '=', pc.world.deviceId)
      .execute();
    const terms = (salary: number, commissionPercent: number | null) =>
      pc.builder.append({
        type: 'pay.terms_set',
        entityType: 'pay_employee',
        entityId: kasir,
        payload: { salary, commissionPercent },
      });
    const ops = [terms(3_000_000, null), terms(3_500_000, 5)];
    const pushed = await push(pc, ops);
    expect(pushed.results.map((r) => r.status)).toEqual(['accepted', 'accepted']);
    const { body } = await read(owner, { entityId: kasir, areas: 'pay' });
    expect(body.entries.find((e) => e.id === ops[1]!.id)?.changes).toEqual([
      { field: 'salary', of: null, before: 3_000_000, after: 3_500_000 },
      { field: 'commissionPercent', of: null, before: null, after: 5 },
    ]);
  });

  test('pay entered from before PPh 21 reads its amounts, each year against its own', async () => {
    const { pc, tenantId, ownerId, owner, notes } = await storeWithNotes(9607);
    await h.db
      .updateTable('devices')
      .set({ personalUserId: ownerId })
      .where('id', '=', pc.world.deviceId)
      .execute();
    const kasir = await staffOf(tenantId);
    const opening = (year: string, gross: number) =>
      pc.builder.append({
        type: 'pay.tax_opening_set',
        entityType: 'pay_employee',
        entityId: kasir,
        payload: { year, months: 3, gross, pension: 0, held: 1_000 },
      });
    const year = new Date(notes[0]!.timestamp).getUTCFullYear();
    const ops = [
      opening(String(year), 9_000_000),
      opening(String(year - 1), 5_000_000),
      opening(String(year), 9_500_000),
    ];
    const pushed = await push(pc, ops);
    expect(pushed.results.map((r) => r.status)).toEqual(['accepted', 'accepted', 'accepted']);
    const { body } = await read(owner, { entityId: kasir, areas: 'pay' });
    expect(body.entries.find((e) => e.id === ops[2]!.id)?.changes).toEqual([
      { field: 'taxOpeningGross', of: null, before: 9_000_000, after: 9_500_000 },
    ]);
  });
});

describe('a person’s own history', () => {
  beforeEach(async () => {
    await h.close();
    h = await makeSyncHarness({ registry: serverOpRegistry });
  });

  test('holds the leave recorded for them, though it is a record of its own', async () => {
    const { pc, tenantId, owner } = await storeWithNotes(9611);
    const kasir = await staffOf(tenantId);
    const leave = pc.builder.append({
      type: 'pay.leave_recorded',
      entityType: 'pay_leave',
      entityId: '01920000-0000-7000-8000-0000000e0200',
      payload: { userId: kasir, kind: 'sakit', fromDay: '2026-12-20', days: 1, note: null },
    });
    expect((await push(pc, [leave])).results.map((r) => r.status)).toEqual(['accepted']);
    const { body } = await read(owner, { entityId: kasir });
    expect(body.entries.find((e) => e.id === leave.id)).toMatchObject({
      subject: 'staff',
      variant: 'sakit',
    });
  });

  test('pay lines name the person and the amount, and say how a kasbon came off', async () => {
    const { tenantId } = await storeWithNotes(9612);
    const kasir = await staffOf(tenantId);
    const op = (id: string, type: string, payload: Record<string, unknown>) => ({
      id,
      type,
      entityType: type.startsWith('pay.') ? 'pay_payout' : 'money_entry',
      entityId: '01920000-0000-7000-8000-0000000e0300',
      payload,
    });
    const details = await opDetails(h.db as unknown as Parameters<typeof opDetails>[0], [
      op('paid', 'pay.salary_paid', { userId: kasir, paid: 2_500_000 }),
      op('back', 'pay.advance_settled', { userId: kasir, amount: 100_000, via: 'cash' }),
      op('cut', 'pay.advance_settled', { userId: kasir, amount: 100_000, via: 'salary' }),
      op('gone', 'pay.advance_settled', { userId: kasir, amount: 100_000, via: 'written_off' }),
      op('goneMoney', 'money.kasbon_settled', { amount: 100_000, account: 'expense' }),
      op('cutMoney', 'money.kasbon_settled', { amount: 100_000, account: 'salaries' }),
    ]);
    expect(details.get('paid')).toMatchObject({ subject: 'staff', amount: 2_500_000 });
    expect(
      ['back', 'cut', 'gone', 'goneMoney', 'cutMoney'].map((id) => details.get(id)!.variant),
    ).toEqual([null, 'fromPay', 'forgiven', 'forgiven', 'fromPay']);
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

  /** Someone who may read the log of one store only. */
  async function keeperOf(tenantId: string, storeId: string): Promise<string> {
    const keeper = '0190a000-0000-7000-8000-0000000b0561';
    const roleId = '0190a000-0000-7000-8000-0000000b0562';
    await h.db
      .insertInto('users')
      .values({ id: keeper, tenantId, name: 'keeper', createdAt: 1_726_000_000_000n })
      .execute();
    await h.db.insertInto('userStores').values({ userId: keeper, storeId, tenantId }).execute();
    await h.db
      .insertInto('roles')
      .values({
        id: roleId,
        tenantId,
        name: 'one store',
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
      .values({ tenantId, userId: keeper, roleId, storeId })
      .execute();
    return h.controlAuth(tenantId, keeper);
  }

  test('a move to another store shows at the store they left, with what changed', async () => {
    const { pc, tenantId, owner } = await storeWithNotes(9613);
    const kasir = await staffOf(tenantId);
    const store2 = await h.seedStore(tenantId, 9663);
    const patched = await h.app.request(`http://srv.test/v1/users/${kasir}`, {
      method: 'PATCH',
      headers: { Authorization: owner, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Rina', storeIds: [store2] }),
    });
    expect(patched.status).toBe(200);
    const storeName = async (id: string) =>
      (
        await h.db
          .selectFrom('stores')
          .select('name')
          .where('id', '=', id)
          .executeTakeFirstOrThrow()
      ).name;
    const theirs = await read(await keeperOf(tenantId, pc.world.storeId), { kinds: 'admin' });
    const line = theirs.body.entries.find((e) => e.type === 'user.updated');
    expect(line?.changes).toEqual(
      expect.arrayContaining([
        { field: 'name', of: null, before: 'staff', after: 'Rina' },
        {
          field: 'storeIds',
          of: null,
          before: await storeName(pc.world.storeId),
          after: await storeName(store2),
        },
      ]),
    );
  });

  test("a store's owner reads who decided a device request or held work there, not elsewhere", async () => {
    const { pc, tenantId } = await storeWithNotes(9614);
    const kasir = await staffOf(tenantId);
    const store2 = await h.seedStore(tenantId, 9664);
    const line = (action: string, entityType: string, entityId: string, storeId: string) => ({
      id: crypto.randomUUID(),
      tenantId,
      action,
      actorUserId: pc.world.userId,
      entityType,
      entityId,
      at: BigInt(Date.now()),
      before: null,
      after: JSON.stringify({ storeId, heldAccepted: 2 }),
    });
    const here = [
      line('device.request_approved', 'device_request', crypto.randomUUID(), pc.world.storeId),
      line('held_work.accepted', 'held_work', kasir, pc.world.storeId),
    ];
    const there = line('device.request_refused', 'device_request', crypto.randomUUID(), store2);
    await h.db
      .insertInto('identityAudit')
      .values([...here, there])
      .execute();
    const theirs = await read(await keeperOf(tenantId, pc.world.storeId), { kinds: 'admin' });
    const ids = theirs.body.entries.map((e) => e.id);
    expect(ids).toEqual(expect.arrayContaining(here.map((one) => one.id)));
    expect(ids).not.toContain(there.id);
    expect(theirs.body.entries.find((e) => e.id === here[1]!.id)).toMatchObject({
      subject: 'staff',
      changes: [{ field: 'heldAccepted', before: null, after: 2 }],
    });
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
