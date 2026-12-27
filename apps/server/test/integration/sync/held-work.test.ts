// Work by someone who has since left the store (owner decision 2026-12-09). The Kasir quits, the
// counter PC is offline, the owner deactivates her; when the PC syncs, her day's changes are refused
// as ever, but those made before she left wait in the owner's Perlu dicek. The owner takes them in
// (judged again in full, with her as she was at the store) or turns them down. Real Postgres, real
// routes.
import type {
  AuditPage,
  HeldWorkDecided,
  HeldWorkResponse,
  PullResponse,
  PushResponse,
  SignedOperation,
} from '@bolusi/schemas';
import { DECLINED_BY_OWNER_REASON, PERSON_SESSION_HEADER } from '@bolusi/schemas';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { mintPersonSession } from '../../../src/auth/person-sessions.js';
import { HELD_DECIDING_LEASE_MS } from '../../../src/routes/held-work.js';
import { createTenantQueue, type TenantQueue } from '../../../src/sync/tenant-queue.js';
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

async function push(dev: SeededDevice, ops: readonly SignedOperation[]): Promise<PushResponse> {
  const res = await h.push(dev.auth, dev.world.deviceId, ops);
  expect(res.status).toBe(200);
  return (await res.json()) as PushResponse;
}

const post = (auth: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  h.app.request(`http://srv.test${path}`, {
    method: 'POST',
    headers: { Authorization: auth, 'Content-Type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

async function heldFor(auth: string, headers: Record<string, string> = {}) {
  const res = await h.app.request('http://srv.test/v1/held-work', {
    headers: { Authorization: auth, ...headers },
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as HeldWorkResponse).groups;
}

async function logOf(auth: string) {
  const res = await h.app.request('http://srv.test/v1/audit', { headers: { Authorization: auth } });
  expect(res.status).toBe(200);
  return ((await res.json()) as AuditPage).entries;
}

/** A store with its counter PC, its owner, and its Kasir who wrote two notes there, then left. */
async function kasirLeft(seed: number, how: 'deactivate' | 'move' = 'deactivate') {
  const pc = await h.seedDevice(seed);
  const { tenantId, storeId, userId: ownerId } = pc.world;
  const kasir = await staffOf(tenantId);
  const owner = h.controlAuth(tenantId, ownerId);
  // Made offline in the morning: the genesis went through, her notes did not yet.
  expect((await push(pc, [pc.builder.genesis()])).results[0]!.status).toBe('accepted');
  const morning = [
    pc.builder.append(note('intake', { userId: kasir })),
    pc.builder.append(note('dp', { userId: kasir })),
  ];
  const left =
    how === 'deactivate'
      ? await post(owner, `/v1/users/${kasir}/deactivate`)
      : await h.app.request(`http://srv.test/v1/users/${kasir}`, {
          method: 'PATCH',
          headers: { Authorization: owner, 'Content-Type': 'application/json' },
          body: JSON.stringify({ storeIds: [await h.seedStore(tenantId, seed + 50)] }),
        });
  expect(left.status).toBe(200);
  return { pc, tenantId, storeId, ownerId, owner, kasir, morning };
}

describe('changes by someone who left, synced after they left', () => {
  test('are refused, wait for the owner, and once taken in are logged and pulled', async () => {
    const { pc, tenantId, storeId, owner, kasir, morning } = await kasirLeft(9201);

    const pushed = await push(pc, morning);
    expect(pushed.results.map((r) => r.status)).toEqual(['rejected', 'rejected']);

    const groups = await heldFor(owner);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      deviceId: pc.world.deviceId,
      userId: kasir,
      userName: 'staff',
      storeId,
    });
    expect(groups[0]!.changes.map((c) => c.id)).toEqual(morning.map((op) => op.id));
    expect(groups[0]!.leftAt).toBeGreaterThan(morning[1]!.timestamp);

    const res = await post(owner, '/v1/held-work/decide', {
      deviceId: pc.world.deviceId,
      userId: kasir,
      storeId: pc.world.storeId,
      decision: 'accept',
    });
    expect(res.status).toBe(200);
    expect((await res.json()) as HeldWorkDecided).toEqual({
      accepted: 2,
      declined: 0,
      refused: [],
    });

    // In the log, still hers and still signed by the PC.
    const logged = await h.db
      .selectFrom('operations')
      .select(['id', 'userId', 'deviceId', 'signature'])
      .where(
        'id',
        'in',
        morning.map((op) => op.id),
      )
      .orderBy('seq')
      .execute();
    expect(logged).toEqual(
      morning.map((op) => ({
        id: op.id,
        userId: kasir,
        deviceId: pc.world.deviceId,
        signature: op.signature,
      })),
    );
    // The PC's chain moved on as before; it sends what comes next.
    const next = pc.builder.append(note('later'));
    expect((await push(pc, [next])).results[0]!.status).toBe('accepted');
    // Another device of the store pulls them; the PC pulls them back too.
    const other = await h.seedDeviceIn(tenantId, storeId, 9202);
    const pulled = (await (
      await h.pull(other.auth, { cursor: 0, devicesDirectoryVersion: 0 })
    ).json()) as PullResponse;
    expect(pulled.ops.map((op) => op.id)).toEqual(
      expect.arrayContaining(morning.map((op) => op.id)),
    );
    // A re-push of them is a duplicate, and nothing waits any more.
    expect((await push(pc, morning)).results.map((r) => r.status)).toEqual([
      'duplicate',
      'duplicate',
    ]);
    expect(await heldFor(owner)).toEqual([]);

    // Riwayat says who took them in, and no longer that they were refused.
    const log = await logOf(owner);
    expect(log.find((e) => e.type === 'held_work.accepted')).toMatchObject({
      entityId: kasir,
      userId: pc.world.userId,
      changes: [{ field: 'heldAccepted', before: null, after: 2 }],
    });
    expect(log.filter((e) => morning.some((op) => op.id === e.id)).map((e) => e.kind)).toEqual([
      'work',
      'work',
    ]);
  });

  test('say what each change is about: servisan number, part and amount', async () => {
    const { pc, tenantId, ownerId, owner, morning } = await kasirLeft(9210);
    await push(pc, morning);
    const itemId = '0193a1b2-0000-7000-8000-00000000a1d0';
    await h.db
      .insertInto('inventoryItems')
      .values({
        id: itemId,
        tenantId,
        name: 'LCD Oppo A5s',
        nameAuto: 0,
        archived: 0,
        fieldValues: '{}',
        createdAt: '0',
        createdBy: ownerId,
        updatedAt: '0',
        updatedBy: ownerId,
      })
      .execute();
    // Rewritten as the modules write them: a payment for a servisan, a part used on one.
    const rewrite = async (id: string, payload: unknown, entityType = 'note') => {
      const op = { ...morning.find((o) => o.id === id)!, payload, entityType };
      await h.db
        .updateTable('heldOperations')
        .set({ op: JSON.stringify(op), entityType })
        .where('id', '=', id)
        .execute();
    };
    await rewrite(morning[0]!.id, {
      kind: 'payment',
      amount: 150_000,
      document: { kind: 'repair_ticket', id: 't1', label: 'SRV-0042' },
    });
    await rewrite(morning[1]!.id, {
      itemId,
      qty: 2,
      use: { kind: 'repair_ticket', id: 't1', label: 'SRV-0042' },
    });
    const [group] = await heldFor(owner);
    expect(
      group!.changes.map(({ subject, part, amount, kind }) => ({ subject, part, amount, kind })),
    ).toEqual([
      { subject: 'SRV-0042', part: null, amount: 150_000, kind: 'payment' },
      { subject: 'SRV-0042', part: { name: 'LCD Oppo A5s', qty: 2 }, amount: null, kind: null },
    ]);
  });

  test('of plain notes carry no details', async () => {
    const { pc, owner, morning } = await kasirLeft(9211);
    await push(pc, morning);
    const [group] = await heldFor(owner);
    expect(
      group!.changes.map(({ subject, part, amount, kind }) => ({ subject, part, amount, kind })),
    ).toEqual([
      { subject: null, part: null, amount: null, kind: null },
      { subject: null, part: null, amount: null, kind: null },
    ]);
  });

  test('made after they left are refused and never held', async () => {
    const { pc, owner, kasir, morning } = await kasirLeft(9203);
    h.clock.advance(60_000);
    const evening = pc.builder.append(note('after', { userId: kasir, timestamp: h.clock.now() }));
    const pushed = await push(pc, [...morning, evening]);
    expect(pushed.results.map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected']);
    const groups = await heldFor(owner);
    expect(groups[0]!.changes.map((c) => c.id)).toEqual(morning.map((op) => op.id));
  });

  test('of someone moved to another store are held the same way', async () => {
    const { pc, owner, kasir, morning } = await kasirLeft(9204, 'move');
    await push(pc, morning);
    const res = await post(owner, '/v1/held-work/decide', {
      deviceId: pc.world.deviceId,
      userId: kasir,
      storeId: pc.world.storeId,
      decision: 'accept',
    });
    expect(((await res.json()) as HeldWorkDecided).accepted).toBe(2);
  });

  test('turned down stay out of the log, and cannot be decided again', async () => {
    const { pc, owner, kasir, morning } = await kasirLeft(9205);
    await push(pc, morning);
    const body = {
      deviceId: pc.world.deviceId,
      userId: kasir,
      storeId: pc.world.storeId,
      decision: 'decline',
    };
    const res = await post(owner, '/v1/held-work/decide', body);
    expect((await res.json()) as HeldWorkDecided).toEqual({
      accepted: 0,
      declined: 2,
      refused: [],
    });
    const logged = await h.db
      .selectFrom('operations')
      .select('id')
      .where(
        'id',
        'in',
        morning.map((op) => op.id),
      )
      .execute();
    expect(logged).toEqual([]);
    expect(await heldFor(owner)).toEqual([]);
    expect(
      (await post(owner, '/v1/held-work/decide', { ...body, decision: 'accept' })).status,
    ).toBe(404);
    // The PC's own pull tells it, so the changes stop waiting for the owner there.
    const pulled = (await (
      await h.pull(pc.auth, { cursor: 0, devicesDirectoryVersion: 0 })
    ).json()) as PullResponse;
    expect(pulled.heldRefused).toHaveLength(morning.length);
    expect(pulled.heldRefused).toEqual(
      expect.arrayContaining(
        morning.map((op) => ({
          opId: op.id,
          code: 'PERMISSION_DENIED',
          reason: DECLINED_BY_OWNER_REASON,
        })),
      ),
    );
    // Another device of the store hears nothing of them.
    const other = await h.seedDeviceIn(pc.world.tenantId, pc.world.storeId, 9206);
    const elsewhere = (await (
      await h.pull(other.auth, { cursor: 0, devicesDirectoryVersion: 0 })
    ).json()) as PullResponse;
    expect(elsewhere.heldRefused).toBeUndefined();
    expect((await logOf(owner)).find((e) => e.type === 'held_work.declined')).toMatchObject({
      entityId: kasir,
      changes: [{ field: 'heldDeclined', before: null, after: 2 }],
    });
  });

  // Review 2026-12-09: taking work in judges it in the push queue, after the rows were read. A turn
  // down of the same group meanwhile must find nothing left to decide, or the log takes in what the
  // rows say was turned down.
  test('taken in and turned down at once: the second decision finds nothing, the rows say what the log holds', async () => {
    let entered = (): void => undefined;
    let hold: Promise<void> | null = null;
    const queue = createTenantQueue();
    const gated: TenantQueue = async (tenantId, task) => {
      const wait = hold;
      if (wait !== null) {
        hold = null;
        entered();
        await wait;
      }
      return queue(tenantId, task);
    };
    await h.close();
    h = await makeSyncHarness({ overrides: { tenantPushQueue: gated } });
    const { pc, owner, kasir, morning } = await kasirLeft(9212);
    await push(pc, morning);
    const body = { deviceId: pc.world.deviceId, userId: kasir, storeId: pc.world.storeId };

    let release = (): void => undefined;
    hold = new Promise<void>((resolve) => (release = resolve));
    const inQueue = new Promise<void>((resolve) => (entered = resolve));
    const accepting = post(owner, '/v1/held-work/decide', { ...body, decision: 'accept' });
    await inQueue;
    const declining = await post(owner, '/v1/held-work/decide', { ...body, decision: 'decline' });
    release();
    const accepted = await accepting;

    expect(declining.status).toBe(404);
    expect(accepted.status).toBe(200);
    expect(((await accepted.json()) as HeldWorkDecided).accepted).toBe(2);
    const rows = await h.db
      .selectFrom('heldOperations')
      .select('status')
      .where(
        'id',
        'in',
        morning.map((op) => op.id),
      )
      .execute();
    expect(rows.map((row) => row.status)).toEqual(['accepted', 'accepted']);
    const logged = await h.db
      .selectFrom('operations')
      .select('id')
      .where(
        'id',
        'in',
        morning.map((op) => op.id),
      )
      .execute();
    expect(logged).toHaveLength(2);
  });

  test('work whose judging failed waits for the owner again', async () => {
    let fail = false;
    const queue = createTenantQueue();
    const failing: TenantQueue = async (tenantId, task) => {
      if (fail) {
        fail = false;
        throw new Error('judging failed');
      }
      return queue(tenantId, task);
    };
    await h.close();
    h = await makeSyncHarness({ overrides: { tenantPushQueue: failing } });
    const { pc, owner, kasir, morning } = await kasirLeft(9213);
    await push(pc, morning);
    fail = true;
    const body = {
      deviceId: pc.world.deviceId,
      userId: kasir,
      storeId: pc.world.storeId,
      decision: 'accept',
    };

    expect((await post(owner, '/v1/held-work/decide', body)).status).toBe(500);
    expect((await heldFor(owner))[0]!.changes.map((c) => c.id)).toEqual(morning.map((op) => op.id));
    const retried = await post(owner, '/v1/held-work/decide', body);
    expect(((await retried.json()) as HeldWorkDecided).accepted).toBe(2);
  });

  test('work a decision claimed and never finished waits for the owner again once its lease ends', async () => {
    const { pc, owner, kasir, morning } = await kasirLeft(9214);
    await push(pc, morning);
    // A server stopped mid-decision leaves the rows claimed.
    const claim = (at: number) =>
      h.db
        .updateTable('heldOperations')
        .set({ status: 'deciding', decidedBy: kasir, decidedAt: String(at) })
        .where(
          'id',
          'in',
          morning.map((op) => op.id),
        )
        .execute();
    await claim(h.clock.now());
    const body = {
      deviceId: pc.world.deviceId,
      userId: kasir,
      storeId: pc.world.storeId,
      decision: 'accept',
    };
    // While the claim is fresh it is another decision's: nothing waits.
    expect(await heldFor(owner)).toEqual([]);
    expect((await post(owner, '/v1/held-work/decide', body)).status).toBe(404);
    h.clock.advance(HELD_DECIDING_LEASE_MS + 1);
    expect((await heldFor(owner))[0]!.changes.map((c) => c.id)).toEqual(morning.map((op) => op.id));
    const taken = await post(owner, '/v1/held-work/decide', body);
    expect(((await taken.json()) as HeldWorkDecided).accepted).toBe(2);
    expect(await heldFor(owner)).toEqual([]);
  });

  test('taken in are judged by what her role allowed when she left, not by an edit since', async () => {
    const { pc, tenantId, owner, kasir, morning } = await kasirLeft(9206);
    await push(pc, morning);
    const takeNotesAway = () =>
      h.db
        .deleteFrom('rolePermissions')
        .where('tenantId', '=', tenantId)
        .where('permissionId', '=', 'notes.create')
        .where('roleId', 'in', (eb) =>
          eb
            .selectFrom('roles')
            .select('id')
            .where('tenantId', '=', tenantId)
            .where('scopeType', '=', 'store'),
        )
        .execute();
    await takeNotesAway();
    const res = await post(owner, '/v1/held-work/decide', {
      deviceId: pc.world.deviceId,
      userId: kasir,
      storeId: pc.world.storeId,
      decision: 'accept',
    });
    expect(((await res.json()) as HeldWorkDecided).accepted).toBe(morning.length);
    expect(await heldFor(owner)).toEqual([]);
  });

  test('taken in still pass every permission: a departure kept without its rights reads them now', async () => {
    const { pc, tenantId, owner, kasir, morning } = await kasirLeft(9290);
    await push(pc, morning);
    // A departure recorded before rights were kept judges her roles as they are now.
    await h.db
      .updateTable('staffDepartures')
      .set({ rolePermissions: null })
      .where('userId', '=', kasir)
      .execute();
    await h.db
      .deleteFrom('rolePermissions')
      .where('tenantId', '=', tenantId)
      .where('permissionId', '=', 'notes.create')
      .where('roleId', 'in', (eb) =>
        eb
          .selectFrom('roles')
          .select('id')
          .where('tenantId', '=', tenantId)
          .where('scopeType', '=', 'store'),
      )
      .execute();
    const res = await post(owner, '/v1/held-work/decide', {
      deviceId: pc.world.deviceId,
      userId: kasir,
      storeId: pc.world.storeId,
      decision: 'accept',
    });
    const decided = (await res.json()) as HeldWorkDecided;
    expect(decided.accepted).toBe(0);
    expect(decided.refused.map((r) => r.id)).toEqual(morning.map((op) => op.id));
    expect(decided.refused[0]!.reason).toMatch(/notes\.create/);
    expect(await heldFor(owner)).toEqual([]);
    // The PC hears each refusal with its own code and reason.
    const pulled = (await (
      await h.pull(pc.auth, { cursor: 0, devicesDirectoryVersion: 0 })
    ).json()) as PullResponse;
    expect(pulled.heldRefused?.map((r) => r.opId).sort()).toEqual(
      morning.map((op) => op.id).sort(),
    );
    expect(pulled.heldRefused?.[0]?.code).toBe('PERMISSION_DENIED');
    expect(pulled.heldRefused?.[0]?.reason).toMatch(/notes\.create/);
  });
});

describe('who decides', () => {
  test('staff without the owner’s power neither see nor decide it', async () => {
    const { pc, tenantId, storeId, kasir, morning } = await kasirLeft(9207);
    await push(pc, morning);
    const colleague = await h.seedDeviceIn(tenantId, storeId, 9208);
    // The colleague holds only the staff role.
    await h.db.deleteFrom('userRoles').where('userId', '=', colleague.world.userId).execute();
    await h.db
      .insertInto('userRoles')
      .values({
        tenantId,
        userId: colleague.world.userId,
        roleId: `${tenantId.slice(0, 24)}5aff00000000`,
        storeId,
      })
      .execute();
    const auth = h.controlAuth(tenantId, colleague.world.userId);
    // Deciding nowhere, the list itself is refused, never shown empty.
    const list = await h.app.request('http://srv.test/v1/held-work', {
      headers: { Authorization: auth },
    });
    expect(list.status).toBe(403);
    const res = await post(auth, '/v1/held-work/decide', {
      deviceId: pc.world.deviceId,
      userId: kasir,
      storeId: pc.world.storeId,
      decision: 'accept',
    });
    expect(res.status).toBe(403);
  });

  test('another business sees nothing and decides nothing', async () => {
    const { pc, kasir, morning } = await kasirLeft(9209);
    await push(pc, morning);
    const stranger = await h.seedDevice(9210);
    const auth = h.controlAuth(stranger.world.tenantId, stranger.world.userId);
    expect(await heldFor(auth)).toEqual([]);
    const res = await post(auth, '/v1/held-work/decide', {
      deviceId: pc.world.deviceId,
      userId: kasir,
      storeId: pc.world.storeId,
      decision: 'accept',
    });
    expect(res.status).toBe(404);
  });

  test('on a shared device the owner decides with the approval PIN only', async () => {
    const { pc, tenantId, ownerId, kasir, morning } = await kasirLeft(9211);
    await push(pc, morning);
    const signIn = await h.forTenant(tenantId, (db) =>
      mintPersonSession(db, {
        tenantId,
        deviceId: pc.world.deviceId,
        userId: ownerId,
        now: h.clock.now(),
      }),
    );
    const headers = { 'X-Acting-User': ownerId, [PERSON_SESSION_HEADER]: signIn.token };
    expect(await heldFor(pc.auth, headers)).toHaveLength(1);
    const body = {
      deviceId: pc.world.deviceId,
      userId: kasir,
      storeId: pc.world.storeId,
      decision: 'accept',
    };
    const refused = await post(pc.auth, '/v1/held-work/decide', body, headers);
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
      'DECISION_PIN_REQUIRED',
    );
    const decision = await h.forTenant(tenantId, (db) =>
      mintPersonSession(db, {
        tenantId,
        deviceId: pc.world.deviceId,
        userId: ownerId,
        now: h.clock.now(),
        decision: { ttlMs: 60_000 },
      }),
    );
    const taken = await post(pc.auth, '/v1/held-work/decide', body, {
      ...headers,
      [PERSON_SESSION_HEADER]: decision.token,
    });
    expect(taken.status).toBe(200);
    expect(((await taken.json()) as HeldWorkDecided).accepted).toBe(2);
  });
});
