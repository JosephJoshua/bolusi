// Store visits (owner decision 2026-12-09): someone who works at several stores reads another of
// them online from the device in front of them, and makes the decisions that live there. The visit's
// pull serves what they read in the store visited; their changes there are written into that store,
// judged by their grants there, and taken from a shared device only with their decision session.
// Real Postgres, real routes, the production op registry; a note stands in for a decision (the
// registry lets a visit write it), and one test checks the real registry refuses it.
import type { TenantDb } from '@bolusi/db-server';
import { storeClosing } from '../../../src/identity/store-closing.js';
import { buildPinVerifier, FLOOR_KDF_PARAMS, utf8ToBytes } from '@bolusi/core';
import { buildPinVerifierRow } from '@bolusi/db-server';
import { formatTicketNumber } from '@bolusi/modules/repair';
import {
  PERSON_SESSION_HEADER,
  type HeldWorkDecided,
  type HeldWorkResponse,
  type PersonSessionResponse,
  type PullResponse,
  type SignedOperation,
} from '@bolusi/schemas';
import type { OpSpec } from '@bolusi/test-support';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { storeApprovalPin } from '../../../src/auth/approval-pins.js';
import { serverOpRegistry } from '../../../src/deps.js';
import { serverCryptoPort } from '../../../src/oplog/index.js';
import type { OpRegistry } from '../../../src/oplog/types.js';
import { makeSyncHarness, type SeededDevice, type SyncHarness } from './helpers.js';

/** The production registry, letting a visit write a note too. */
const visitNotes: OpRegistry = {
  ...serverOpRegistry,
  anyStore: (type, closed) =>
    (type === 'notes.note_created' && !closed) || serverOpRegistry.anyStore(type, closed),
};

let h: SyncHarness;
let registry: OpRegistry = visitNotes;
beforeEach(async () => {
  h = await makeSyncHarness({ registry });
}, 120_000);
afterEach(async () => {
  await h.close();
});

const PIN = '482915';
const APPROVAL = '730264';
const NIL_DEVICE = '00000000-0000-0000-0000-000000000000';
const URL = 'http://srv.test';

interface PushResult {
  readonly id: string;
  readonly status: string;
  readonly code?: string;
  readonly reason?: string;
}

async function setPin(tenantId: string, userId: string): Promise<void> {
  const verifier = await buildPinVerifier(
    serverCryptoPort,
    utf8ToBytes(PIN),
    FLOOR_KDF_PARAMS,
    new Uint8Array(16).fill(7),
    { timestamp: 1, deviceId: NIL_DEVICE, seq: 0 },
  );
  await h.db
    .insertInto('userPinVerifiers')
    .values(buildPinVerifierRow(verifier, { userId, tenantId }))
    .execute();
}

async function session(dev: SeededDevice, userId: string): Promise<PersonSessionResponse> {
  const res = await h.app.request(`${URL}/v1/sync/person-session`, {
    method: 'POST',
    headers: { Authorization: dev.auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, pin: PIN }),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as PersonSessionResponse;
}

async function decisionSession(dev: SeededDevice, userId: string): Promise<string> {
  await h.forTenant(dev.world.tenantId, (db) =>
    storeApprovalPin(db, serverCryptoPort, {
      tenantId: dev.world.tenantId,
      userId,
      pin: APPROVAL,
      setBy: userId,
      now: h.clock.now(),
      salt: new Uint8Array(16).fill(3),
    }),
  );
  const res = await h.app.request(`${URL}/v1/sync/decision-session`, {
    method: 'POST',
    headers: { Authorization: dev.auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, approvalPin: APPROVAL }),
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { token: string }).token;
}

async function visitPull(
  dev: SeededDevice,
  token: string | undefined,
  store: string,
): Promise<Response> {
  return h.app.request(`${URL}/v1/sync/pull`, {
    method: 'POST',
    headers: {
      Authorization: dev.auth,
      'Content-Type': 'application/json',
      ...(token === undefined ? {} : { [PERSON_SESSION_HEADER]: token }),
    },
    body: JSON.stringify({
      cursor: 0,
      devicesDirectoryVersion: 0,
      ...(token === undefined ? {} : { person: true }),
      store,
    }),
  });
}

async function push(
  dev: SeededDevice,
  ops: readonly SignedOperation[],
  personSessions: readonly string[] = [],
): Promise<readonly PushResult[]> {
  const res = await h.app.request(`${URL}/v1/sync/push`, {
    method: 'POST',
    headers: { Authorization: dev.auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      deviceId: dev.world.deviceId,
      ops,
      ...(personSessions.length === 0 ? {} : { personSessions }),
    }),
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as { results: readonly PushResult[] }).results;
}

async function errorCode(res: Response): Promise<string> {
  return ((await res.json()) as { error: { code: string } }).error.code;
}

function note(dev: SeededDevice, title: string, at: { storeId: string; userId: string }) {
  return dev.builder.append({
    type: 'notes.note_created',
    entityType: 'note',
    schemaVersion: 3,
    payload: { title, body: 'b', mediaRef: null },
    storeId: at.storeId,
    userId: at.userId,
  });
}

async function noteStore(id: string): Promise<string | undefined> {
  const row = await h.db
    .selectFrom('notes')
    .select('storeId')
    .where('id', '=', id)
    .executeTakeFirst();
  return row?.storeId;
}

/**
 * Two stores of one business: a counter device at each, and an owner who works at both (the counter
 * at A's seeded person, made a member of B). Each store has a note of its own.
 */
async function world() {
  const counterA = await h.seedDevice(9501);
  const { tenantId, storeId: storeA, userId: owner } = counterA.world;
  const storeB = await h.seedStore(tenantId, 9502);
  const counterB = await h.seedDeviceIn(tenantId, storeB, 9503);
  await h.db
    .insertInto('userStores')
    .values({ userId: owner, storeId: storeB, tenantId })
    .execute();
  await setPin(tenantId, owner);
  const genesisA = counterA.builder.genesis();
  const noteA = note(counterA, 'a', { storeId: storeA, userId: owner });
  expect((await push(counterA, [genesisA, noteA])).map((r) => r.status)).toEqual([
    'accepted',
    'accepted',
  ]);
  const genesisB = counterB.builder.genesis();
  const noteB = note(counterB, 'b', { storeId: storeB, userId: counterB.world.userId });
  expect((await push(counterB, [genesisB, noteB])).map((r) => r.status)).toEqual([
    'accepted',
    'accepted',
  ]);
  return { tenantId, storeA, storeB, owner, counterA, counterB, noteA, noteB };
}

/** The owner's own phone, set up at store A. */
async function ownerPhone(w: Awaited<ReturnType<typeof world>>): Promise<SeededDevice> {
  const phone = await h.seedDeviceIn(w.tenantId, w.storeA, 9504);
  await h.db
    .updateTable('devices')
    .set({ personalUserId: w.owner })
    .where('id', '=', phone.world.deviceId)
    .execute();
  return phone;
}

describe("a visit's pull reads the other store", () => {
  test('what the person reads there, and nothing of the device’s own store', async () => {
    const w = await world();
    const signedIn = await session(w.counterA, w.owner);
    const res = await visitPull(w.counterA, signedIn.token, w.storeB);
    expect(res.status).toBe(200);
    const body = (await res.json()) as PullResponse;
    const ids = body.ops.map((op) => op.id);
    expect(ids).toContain(w.noteB.id);
    expect(ids).not.toContain(w.noteA.id);
    expect(body.ops.every((op) => op.storeId === w.storeB || op.storeId === null)).toBe(true);
    expect(body.readSet).toContain('notes.read');
    expect(body.devices).toBeUndefined();
  });

  test('what its people were paid at the other stores comes to whoever reads its pay, each way', async () => {
    const w = await world();
    const { tenantId, storeA, storeB, owner } = w;
    const staff = w.counterB.world.userId;
    await h.db
      .insertInto('userStores')
      .values({ userId: staff, storeId: storeA, tenantId })
      .execute();
    const at = h.clock.now() - 1_000;
    const term = { tenantId, userId: staff, setBy: owner, setAt: BigInt(at) };
    const ids = [1, 2, 3, 4, 5].map((n) => `0191e000-0000-7000-8000-0000000d000${String(n)}`);
    await h.db
      .insertInto('payTerms')
      .values([
        { ...term, id: ids[0]!, storeId: storeA, salary: 2_000_000, commissionTenths: null },
        { ...term, id: ids[1]!, storeId: storeB, salary: 1_500_000, commissionTenths: null },
      ])
      .execute();
    await h.db
      .insertInto('payThrTerms')
      .values({ ...term, id: ids[2]!, storeId: storeA, holiday: 'natal', startDay: '2024-01-08' })
      .execute();
    await h.db
      .insertInto('payTaxTerms')
      .values({ ...term, id: ids[3]!, storeId: storeB, ptkp: 'K/1' })
      .execute();
    const month = new Date(at).toISOString().slice(0, 7);
    await h.db
      .insertInto('payPayouts')
      .values({
        id: ids[4]!,
        tenantId,
        storeId: storeB,
        userId: staff,
        month,
        salary: 1_500_000,
        commission: 0,
        deduction: 0,
        repaymentId: null,
        paid: 1_400_000,
        account: 'cash',
        note: null,
        createdBy: owner,
        createdAt: BigInt(at),
        bpjs: 60_000,
        bpjsStore: 100_000,
        pph21: 40_000,
        taxGross: 1_560_000,
        taxPension: 45_000,
        bonus: 0,
        extrasJson: '[]',
      })
      .execute();
    // The owner's own phone at A holds A's pay, and is told what B paid.
    const phone = await ownerPhone(w);
    const pulled = async (body: object) =>
      (await (await h.pull(phone.auth, body as never)).json()) as PullResponse;
    const all = { cursor: 0, devicesDirectoryVersion: 0 };
    expect((await pulled({ ...all, limit: 1 })).paidElsewhere).toBeUndefined();
    expect((await pulled(all)).paidElsewhere).toEqual({
      [staff]: {
        salary: 1_500_000,
        ptkp: [{ ptkp: 'K/1', setAt: at }],
        bpjs: [],
        thr: [],
        paid: [
          { month, pay: true, wage: 1_500_000, gross: 1_560_000, pension: 45_000, held: 40_000 },
        ],
        openings: [],
        thrDays: [],
      },
    });
    // Visiting B, it is told A's part instead.
    const signedIn = await session(w.counterA, owner);
    const visit = (await (
      await visitPull(w.counterA, signedIn.token, storeB)
    ).json()) as PullResponse;
    expect(visit.paidElsewhere).toEqual({
      [staff]: {
        salary: 2_000_000,
        ptkp: [],
        bpjs: [],
        thr: [{ holiday: 'natal', startDay: '2024-01-08', setAt: at }],
        paid: [],
        openings: [],
        thrDays: [],
      },
    });
  });

  test('a device that does not read pay is told nothing of it', async () => {
    const w = await world();
    const staff = await h.seedDeviceIn(w.tenantId, w.storeA, 9508);
    const roleId = '0191e000-0000-7000-8000-0000000d0010';
    await h.db
      .insertInto('roles')
      .values({
        id: roleId,
        tenantId: w.tenantId,
        name: 'Teknisi',
        scopeType: 'store',
        isSystemDefault: false,
        createdAt: 1n,
      })
      .execute();
    await h.db
      .insertInto('rolePermissions')
      .values({ roleId, permissionId: 'pay.own', tenantId: w.tenantId })
      .execute();
    await h.db.deleteFrom('userRoles').where('userId', '=', staff.world.userId).execute();
    await h.db
      .insertInto('userRoles')
      .values({
        tenantId: w.tenantId,
        userId: staff.world.userId,
        roleId,
        storeId: w.storeA,
      })
      .execute();
    await h.db
      .updateTable('devices')
      .set({ personalUserId: staff.world.userId })
      .where('id', '=', staff.world.deviceId)
      .execute();
    const body = (await (
      await h.pull(staff.auth, { cursor: 0, devicesDirectoryVersion: 0 } as never)
    ).json()) as PullResponse;
    expect(body.readSet).not.toContain('pay.read');
    expect(body).not.toHaveProperty('paidElsewhere');
  });

  test('who works there, by name and role, never with their PIN, and only on the first page', async () => {
    const w = await world();
    await setPin(w.tenantId, w.counterB.world.userId);
    const staffA = await h.seedDeviceIn(w.tenantId, w.storeA, 9507);
    const signedIn = await session(w.counterA, w.owner);
    const res = await visitPull(w.counterA, signedIn.token, w.storeB);
    const text = await res.text();
    expect(text).not.toContain('salt');
    expect(text).not.toContain('pinVerifier');
    const { people, nextCursor } = JSON.parse(text) as PullResponse;
    expect(people?.map((person) => person.id)).toEqual(
      expect.arrayContaining([w.owner, w.counterB.world.userId]),
    );
    expect(people?.map((person) => person.id)).not.toContain(staffA.world.userId);
    const staff = people?.find((person) => person.id === w.counterB.world.userId);
    expect(staff).toMatchObject({ status: 'active', name: expect.any(String) });
    expect(staff?.grants.length).toBeGreaterThan(0);
    // What the owner holds at A is not B's to tell.
    const grants = people?.flatMap((person) => person.grants.map((grant) => grant.storeId)) ?? [];
    expect(grants).not.toContain(w.storeA);

    const next = await h.app.request(`${URL}/v1/sync/pull`, {
      method: 'POST',
      headers: {
        Authorization: w.counterA.auth,
        'Content-Type': 'application/json',
        [PERSON_SESSION_HEADER]: signedIn.token,
      },
      body: JSON.stringify({
        cursor: nextCursor,
        devicesDirectoryVersion: 0,
        person: true,
        store: w.storeB,
      }),
    });
    expect(((await next.json()) as PullResponse).people).toBeUndefined();
  });

  test('never without a person, for the device’s own store, or a store they do not work at', async () => {
    const w = await world();
    const signedIn = await session(w.counterA, w.owner);
    expect(await errorCode(await visitPull(w.counterA, undefined, w.storeB))).toBe(
      'PERMISSION_DENIED',
    );
    expect(await errorCode(await visitPull(w.counterA, signedIn.token, w.storeA))).toBe(
      'PERMISSION_DENIED',
    );
    const storeC = await h.seedStore(w.tenantId, 9505);
    expect(await errorCode(await visitPull(w.counterA, signedIn.token, storeC))).toBe(
      'PERMISSION_DENIED',
    );
    // Someone who works only at A cannot read B, whatever their grants.
    const staffA = await h.seedDeviceIn(w.tenantId, w.storeA, 9506);
    await setPin(w.tenantId, staffA.world.userId);
    const staff = await session(w.counterA, staffA.world.userId);
    expect(await errorCode(await visitPull(w.counterA, staff.token, w.storeB))).toBe(
      'PERMISSION_DENIED',
    );
  });
});

describe('a change written into the store visited', () => {
  test('from the person’s own phone it is taken, folds into that store, and reaches its devices', async () => {
    const w = await world();
    const phone = await ownerPhone(w);
    const genesis = phone.builder.genesis({ userId: w.owner });
    const visit = note(phone, 'from A', { storeId: w.storeB, userId: w.owner });
    const results = await push(phone, [genesis, visit]);
    expect(results.map((r) => r.status)).toEqual(['accepted', 'accepted']);
    expect(await noteStore(visit.entityId)).toBe(w.storeB);
    const atB = (await (
      await h.pull(w.counterB.auth, { cursor: 0, devicesDirectoryVersion: 0 })
    ).json()) as PullResponse;
    expect(atB.ops.map((op) => op.id)).toContain(visit.id);
    const atA = (await (
      await h.pull(w.counterA.auth, { cursor: 0, devicesDirectoryVersion: 0 })
    ).json()) as PullResponse;
    expect(atA.ops.map((op) => op.id)).not.toContain(visit.id);
  });

  test('from a shared device only with the author’s decision session', async () => {
    const w = await world();
    const without = note(w.counterA, 'no proof', { storeId: w.storeB, userId: w.owner });
    const refused = await push(w.counterA, [without]);
    expect(refused[0]).toMatchObject({ status: 'rejected', code: 'PERMISSION_DENIED' });
    expect(await noteStore(without.entityId)).toBeUndefined();

    // A sign-in session proves no decision.
    const signedIn = await session(w.counterA, w.owner);
    const signedOnly = note(w.counterA, 'sign-in only', { storeId: w.storeB, userId: w.owner });
    expect((await push(w.counterA, [signedOnly], [signedIn.token]))[0]).toMatchObject({
      status: 'rejected',
      code: 'PERMISSION_DENIED',
    });

    const decided = await decisionSession(w.counterA, w.owner);
    const proven = note(w.counterA, 'proven', { storeId: w.storeB, userId: w.owner });
    expect((await push(w.counterA, [proven], [decided]))[0]?.status).toBe('accepted');
    expect(await noteStore(proven.entityId)).toBe(w.storeB);
  });

  test('from a shared device pushed late, after its decision session ended, is still the author’s', async () => {
    const w = await world();
    const decided = await decisionSession(w.counterA, w.owner);
    // Made for store B inside the session; the connection drops until long after it ended.
    const made = note(w.counterA, 'late', { storeId: w.storeB, userId: w.owner });
    h.clock.advance(2 * 60 * 60 * 1000);
    const after = w.counterA.builder.append({
      type: 'notes.note_created',
      entityType: 'note',
      schemaVersion: 3,
      payload: { title: 'after it ended', body: 'b', mediaRef: null },
      storeId: w.storeB,
      userId: w.owner,
      timestamp: h.clock.now(),
    });
    const results = await push(w.counterA, [made, after], [decided]);
    expect(results[0]?.status).toBe('accepted');
    expect(await noteStore(made.entityId)).toBe(w.storeB);
    // The session proves nothing stamped after it ended.
    expect(results[1]).toMatchObject({ status: 'rejected', code: 'PERMISSION_DENIED' });
  });

  test('by someone since moved out of that store waits for its owner, apart from the device’s store', async () => {
    const w = await world();
    // Store A's staff person works at B too, and has a phone of their own set up at A.
    const staff = `${w.storeA.slice(0, 24)}57aff0000000`;
    await h.db
      .insertInto('userStores')
      .values({ userId: staff, storeId: w.storeB, tenantId: w.tenantId })
      .execute();
    await h.db
      .insertInto('userRoles')
      .values({
        tenantId: w.tenantId,
        userId: staff,
        roleId: `${w.tenantId.slice(0, 24)}5aff00000000`,
        storeId: w.storeB,
      })
      .execute();
    const phone = await h.seedDeviceIn(w.tenantId, w.storeA, 9508);
    await h.db
      .updateTable('devices')
      .set({ personalUserId: staff })
      .where('id', '=', phone.world.deviceId)
      .execute();
    const genesis = phone.builder.genesis({ userId: staff });
    expect((await push(phone, [genesis]))[0]?.status).toBe('accepted');
    const visit = note(phone, 'for B', { storeId: w.storeB, userId: staff });

    // The owner moves them back to A alone before the phone syncs.
    const owner = h.controlAuth(w.tenantId, w.owner);
    const moved = await h.app.request(`${URL}/v1/users/${staff}`, {
      method: 'PATCH',
      headers: { Authorization: owner, 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeIds: [w.storeA] }),
    });
    expect(moved.status).toBe(200);

    // Refused as theirs who left (not as tamper), and held for store B.
    expect((await push(phone, [visit]))[0]).toMatchObject({
      status: 'rejected',
      code: 'PERMISSION_DENIED',
    });
    const anomalies = await h.db
      .selectFrom('deviceAnomalies')
      .select('kind')
      .where('deviceId', '=', phone.world.deviceId)
      .execute();
    expect(anomalies).toEqual([]);
    const listed = await h.app.request(`${URL}/v1/held-work`, {
      headers: { Authorization: owner },
    });
    const { groups } = (await listed.json()) as HeldWorkResponse;
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      deviceId: phone.world.deviceId,
      userId: staff,
      storeId: w.storeB,
    });

    const decide = (storeId: string) =>
      h.app.request(`${URL}/v1/held-work/decide`, {
        method: 'POST',
        headers: { Authorization: owner, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: phone.world.deviceId,
          userId: staff,
          storeId,
          decision: 'accept',
        }),
      });
    // Nothing of theirs waits at the device's own store.
    expect((await decide(w.storeA)).status).toBe(404);
    const taken = await decide(w.storeB);
    expect(taken.status).toBe(200);
    expect(((await taken.json()) as HeldWorkDecided).accepted).toBe(1);
    expect(await noteStore(visit.entityId)).toBe(w.storeB);
  });

  test('from a shared device by someone since moved out is taken in on the owner’s own proof', async () => {
    const w = await world();
    // Store A's staff person works at B too, and wrote into B from A's shared counter.
    const staff = `${w.storeA.slice(0, 24)}57aff0000000`;
    await h.db
      .insertInto('userStores')
      .values({ userId: staff, storeId: w.storeB, tenantId: w.tenantId })
      .execute();
    await h.db
      .insertInto('userRoles')
      .values({
        tenantId: w.tenantId,
        userId: staff,
        roleId: `${w.tenantId.slice(0, 24)}5aff00000000`,
        storeId: w.storeB,
      })
      .execute();
    const visit = note(w.counterA, 'for B', { storeId: w.storeB, userId: staff });
    const owner = h.controlAuth(w.tenantId, w.owner);
    const moved = await h.app.request(`${URL}/v1/users/${staff}`, {
      method: 'PATCH',
      headers: { Authorization: owner, 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeIds: [w.storeA] }),
    });
    expect(moved.status).toBe(200);
    // Pushed with no decision session: it has none by the time anyone could take it in.
    expect((await push(w.counterA, [visit]))[0]).toMatchObject({
      status: 'rejected',
      code: 'PERMISSION_DENIED',
    });

    // The owner, who proved themselves to decide, vouches for it.
    const taken = await h.app.request(`${URL}/v1/held-work/decide`, {
      method: 'POST',
      headers: { Authorization: owner, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: w.counterA.world.deviceId,
        userId: staff,
        storeId: w.storeB,
        decision: 'accept',
      }),
    });
    expect(taken.status).toBe(200);
    expect(await taken.json()).toMatchObject({ accepted: 1, refused: [] });
    expect(await noteStore(visit.entityId)).toBe(w.storeB);
  });

  test('never by someone who does not work at that store', async () => {
    const w = await world();
    const staffPhone = await h.seedDeviceIn(w.tenantId, w.storeA, 9507);
    const staff = staffPhone.world.userId;
    await h.db
      .updateTable('devices')
      .set({ personalUserId: staff })
      .where('id', '=', staffPhone.world.deviceId)
      .execute();
    const genesis = staffPhone.builder.genesis();
    const op = note(staffPhone, 'elsewhere', { storeId: w.storeB, userId: staff });
    const results = await push(staffPhone, [genesis, op]);
    expect(results[1]).toMatchObject({ status: 'rejected', code: 'SCOPE_VIOLATION' });
    expect(await noteStore(op.entityId)).toBeUndefined();
  });

  test('judged by the author’s grants in that store, not in the device’s', async () => {
    const w = await world();
    const phone = await ownerPhone(w);
    // The owner's grants become store A's only: at B they hold nothing.
    const allRole = `${w.tenantId.slice(0, 24)}${w.owner.slice(24)}`;
    await h.db
      .updateTable('userRoles')
      .set({ storeId: w.storeA })
      .where('userId', '=', w.owner)
      .where('roleId', '=', allRole)
      .execute();
    await h.db.updateTable('roles').set({ scopeType: 'store' }).where('id', '=', allRole).execute();
    const genesis = phone.builder.genesis({ userId: w.owner });
    const op = note(phone, 'no grant there', { storeId: w.storeB, userId: w.owner });
    const results = await push(phone, [genesis, op]);
    expect(results[1]).toMatchObject({ status: 'rejected', code: 'PERMISSION_DENIED' });
  });
});

describe('with the production registry', () => {
  beforeAll(() => {
    registry = serverOpRegistry;
  });
  afterAll(() => {
    registry = visitNotes;
  });

  test('a change its type keeps to the store’s own devices is refused from another store', async () => {
    expect(serverOpRegistry.anyStore('notes.note_created', false)).toBe(false);
    expect(serverOpRegistry.anyStore('approvals.request_approved', false)).toBe(true);
    const w = await world();
    const phone = await ownerPhone(w);
    const genesis = phone.builder.genesis({ userId: w.owner });
    const op = note(phone, 'not a decision', { storeId: w.storeB, userId: w.owner });
    const results = await push(phone, [genesis, op]);
    expect(results[1]).toMatchObject({ status: 'rejected', code: 'SCOPE_VIOLATION' });
    expect(await noteStore(op.entityId)).toBeUndefined();
  });

  test('owner decisions on a record are written from a visit; hands-at-store work is not', async () => {
    for (const type of [
      'money.cash_adjusted',
      'money.cash_move_voided',
      'money.card_settlement_voided',
      'inventory.opname_approved',
      'inventory.opname_stock_adjusted',
      'inventory.transfer_settled',
    ]) {
      expect(serverOpRegistry.anyStore(type, false), type).toBe(true);
    }
    for (const type of [
      'money.cash_moved',
      'money.cash_counted',
      'money.drawer_opened',
      'money.card_settled',
      'money.card_settlement_corrected',
      'inventory.opname_counted',
    ]) {
      expect(serverOpRegistry.anyStore(type, false), type).toBe(false);
    }
  });

  test('the owner settles store B’s Selisih kas and cancels its cash move from their phone at A', async () => {
    const w = await world();
    const at = h.clock.now();
    const entry = (n: number) => `0198f400-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
    const moneyAtB = (
      dev: SeededDevice,
      type: string,
      id: string,
      schemaVersion: number,
      payload: Record<string, unknown>,
      userId: string,
      timestamp: number,
    ) =>
      dev.builder.append({
        type,
        entityType: 'money_entry',
        entityId: id,
        schemaVersion,
        payload,
        storeId: w.storeB,
        userId,
        timestamp,
      });
    const staffB = w.counterB.world.userId;
    const count = moneyAtB(
      w.counterB,
      'money.cash_counted',
      entry(2),
      3,
      { counted: 10_000, note: 'Dihitung', firstCounted: null, checkedCount: null },
      staffB,
      at - 3_000,
    );
    const move = moneyAtB(
      w.counterB,
      'money.cash_moved',
      entry(1),
      3,
      {
        kind: 'float',
        amount: 50_000,
        reason: 'Uang kembalian',
        account: null,
        category: null,
        receipt: null,
      },
      staffB,
      at - 2_000,
    );
    // Counted first; the float put in after it is the one typed wrong.
    expect((await push(w.counterB, [count, move])).map((r) => r.status)).toEqual([
      'accepted',
      'accepted',
    ]);

    const phone = await ownerPhone(w);
    const genesis = phone.builder.genesis({ userId: w.owner });
    const settle = moneyAtB(
      phone,
      'money.cash_adjusted',
      entry(3),
      3,
      { amount: 10_000, countId: entry(2), reason: 'Lebih', drawer: 'cash', countedAt: at - 3_000 },
      w.owner,
      at - 1_000,
    );
    const cancel = moneyAtB(
      phone,
      'money.cash_move_voided',
      entry(1),
      1,
      { reason: 'Salah catat' },
      w.owner,
      at - 500,
    );
    const results = await push(phone, [genesis, settle, cancel]);
    expect(results.map((r) => r.status)).toEqual(['accepted', 'accepted', 'accepted']);
    const rows = await h.db
      .selectFrom('moneyEntries')
      .select(['id', 'storeId', 'voidedAt'])
      .where('id', 'in', [entry(1), entry(3)])
      .orderBy('id')
      .execute();
    expect(rows.map((row) => [row.storeId, row.voidedAt === null])).toEqual([
      [w.storeB, false],
      [w.storeB, true],
    ]);
  });

  /**
   * A servisan at store B its counter asks an owner to cancel, and another owner of the business
   * with their own phone at B. `answer` is a phone's ops for one decision, all of one command.
   */
  async function askedAtB() {
    const w = await world();
    const phone = await ownerPhone(w);
    const other = await h.seedDeviceIn(w.tenantId, w.storeB, 9507);
    await h.db
      .updateTable('devices')
      .set({ personalUserId: other.world.userId })
      .where('id', '=', other.world.deviceId)
      .execute();
    const id = (n: number) => `0198f400-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
    const [customer, ticket, request] = [id(1), id(2), id(3)];
    const at = h.clock.now() - 60_000;
    const staff = w.counterB.world.userId;
    const op = (
      dev: SeededDevice,
      userId: string,
      timestamp: number,
      spec: Omit<OpSpec, 'userId' | 'storeId' | 'timestamp'>,
    ) => dev.builder.append({ ...spec, storeId: w.storeB, userId, timestamp });
    const photo = (n: number) => ({
      mediaId: id(0x100 + n),
      sha256: 'd'.repeat(64),
      mime: 'image/jpeg',
      type: 'image',
      sizeBytes: 50_000,
      capturedAt: at,
      location: null,
      userId: staff,
      deviceId: w.counterB.world.deviceId,
    });
    const setup = [
      op(w.counterB, staff, at, {
        type: 'repair.customer_registered',
        entityType: 'repair_customer',
        entityId: customer,
        payload: { name: 'Yohanis Wenda', phone: null },
      }),
      op(w.counterB, staff, at, {
        type: 'repair.ticket_opened',
        entityType: 'repair_ticket',
        entityId: ticket,
        schemaVersion: 5,
        payload: {
          repairTypes: [],
          claimOf: null,
          ownershipVideo: null,
          ticketNumber: formatTicketNumber(w.counterB.world.deviceId, 1),
          customerId: customer,
          device: { brand: 'Samsung', model: 'A14', color: 'Hitam', imei: null, passcode: null },
          complaint: 'Layar retak',
          intakeNotes: '',
          checklist: [{ item: 'screen', label: null, state: 'issue', note: '' }],
          peripherals: [{ item: 'charger', label: null }],
          estimatedReadyAt: null,
          quoteLines: [{ lineId: id(4), kind: 'part', description: 'LCD', amount: 650_000 }],
          photos: ['front', 'back', 'left', 'right', 'top', 'bottom'].map((slot, n) => ({
            slot,
            label: null,
            ref: photo(n),
          })),
        },
      }),
      op(w.counterB, staff, at + 1_000, {
        type: 'approvals.request_made',
        entityType: 'approval_request',
        entityId: request,
        payload: {
          kind: 'repair.cancel',
          target: { entityType: 'repair_ticket', entityId: ticket },
          input: { ticketId: ticket, reason: 'Batal', fee: 0 },
          amount: 0,
          reason: 'Batal',
          basis: `received|in_store|650000|1|${customer}`,
        },
      }),
    ];
    expect((await push(w.counterB, setup)).map((r) => [r.status, r.reason])).toEqual(
      setup.map(() => ['accepted', undefined]),
    );
    for (const [dev, userId] of [
      [phone, w.owner],
      [other, other.world.userId],
    ] as const) {
      const [first] = await push(dev, [dev.builder.genesis({ userId })]);
      expect(first?.status).toBe('accepted');
    }
    const approve = (dev: SeededDevice, userId: string, timestamp = at + 5_000) =>
      op(dev, userId, timestamp, {
        type: 'approvals.request_approved',
        entityType: 'approval_request',
        entityId: request,
        payload: { note: null },
      });
    const reject = (dev: SeededDevice, userId: string) =>
      op(dev, userId, at + 6_000, {
        type: 'approvals.request_rejected',
        entityType: 'approval_request',
        entityId: request,
        payload: { note: null },
      });
    const cancel = (dev: SeededDevice, userId: string, fee = 0, timestamp = at + 5_000) =>
      op(dev, userId, timestamp, {
        type: 'repair.ticket_cancelled',
        entityType: 'repair_ticket',
        entityId: ticket,
        schemaVersion: 2,
        payload: { reason: 'Batal', fee, standardFee: 0 },
      });
    const standing = async () => {
      const { outcome } = await h.db
        .selectFrom('repairTickets')
        .select('outcome')
        .where('id', '=', ticket)
        .executeTakeFirstOrThrow();
      const { status } = await h.db
        .selectFrom('approvalRequests')
        .select('status')
        .where('id', '=', request)
        .executeTakeFirstOrThrow();
      return { outcome, status };
    };
    return { ...w, phone, other, ticket, approve, reject, cancel, standing };
  }
  const asWaiting = { outcome: 'received', status: 'waiting' };

  test('an owner approves store B’s cancel from their phone at A, the cancel with it', async () => {
    const w = await askedAtB();
    const ops = [w.approve(w.phone, w.owner), w.cancel(w.phone, w.owner)];
    expect((await push(w.phone, ops)).map((r) => r.status)).toEqual(['accepted', 'accepted']);
    expect(await w.standing()).toEqual({ outcome: 'cancelled', status: 'approved' });
  });

  test('a store that has closed takes payments of what it is owed, not cash or other work', async () => {
    const w = await askedAtB();
    const at = h.clock.now();
    // What it still holds: the phone, and the cancel that waits for an owner.
    expect(
      await storeClosing(
        h.db as unknown as TenantDb,
        { tenantId: w.tenantId, userId: w.owner },
        w.storeB,
        at,
      ),
    ).toMatchObject({ servisan: 1, approvals: 1, held: 0, opnames: 0 });
    await h.db
      .updateTable('stores')
      .set({ closedAt: BigInt(at - 5_000), closedBy: w.owner })
      .where('id', '=', w.storeB)
      .execute();
    const entry = (n: number) =>
      `0198f400-0000-7000-8000-${(0x500 + n).toString(16).padStart(12, '0')}`;
    const pay = (n: number, account: string, timestamp = at - 1_000) =>
      w.phone.builder.append({
        type: 'money.payment_received',
        entityType: 'money_entry',
        entityId: entry(n),
        schemaVersion: 1,
        payload: {
          document: {
            kind: 'repair.ticket',
            id: w.ticket,
            label: formatTicketNumber(w.counterB.world.deviceId, 1),
          },
          account,
          amount: 50_000,
          reference: null,
          tendered: null,
        },
        storeId: w.storeB,
        userId: w.owner,
        timestamp,
      });
    const results = await push(w.phone, [
      note(w.phone, 'everyday work', { storeId: w.storeB, userId: w.owner }),
      pay(1, 'cash'),
      pay(2, `account:${entry(9)}`),
      // A clock set back before the closing does not reach the drawer either.
      pay(3, 'cash', at - 10_000),
    ]);
    // The store's everyday work stays its own, and no drawer there takes cash. A payment into a
    // bank account goes on to the ledger's own rules: here, that the account exists.
    expect(results.map((r) => [r.status, r.code, r.reason])).toEqual([
      ['rejected', 'SCOPE_VIOLATION', expect.any(String)],
      ['rejected', 'RULE_VIOLATED', 'money.refusal.drawerStoreClosed'],
      ['rejected', 'RULE_VIOLATED', 'money.refusal.accountNotUsable'],
      ['rejected', 'SCOPE_VIOLATION', expect.stringContaining('before the store closed')],
    ]);
    // Nothing about the phone is wrong: it only had not heard.
    const device = await h.db
      .selectFrom('devices')
      .select('status')
      .where('id', '=', w.phone.world.deviceId)
      .executeTakeFirstOrThrow();
    expect(device.status).toBe('active');
  });

  test('a cancel sent from A with no approval, or not the one asked for, is refused', async () => {
    const w = await askedAtB();
    expect(await push(w.phone, [w.cancel(w.phone, w.owner)])).toMatchObject([
      { status: 'rejected', code: 'SCOPE_VIOLATION' },
    ]);
    expect(await w.standing()).toEqual(asWaiting);
  });

  test.each([
    ['at another fee', 20_000, 5_000],
    ['in another command', 0, 5_001],
  ])('an approval from A with a cancel %s is refused with it', async (_what, fee, later) => {
    const w = await askedAtB();
    const approval = w.approve(w.phone, w.owner);
    const cancel = w.cancel(w.phone, w.owner, fee, approval.timestamp - 5_000 + later);
    const results = await push(w.phone, [approval, cancel]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(results[1]).toMatchObject({ code: 'SCOPE_VIOLATION' });
    expect(await w.standing()).toEqual(asWaiting);
  });

  test('a second change behind an approval is not taken with it', async () => {
    const w = await askedAtB();
    const approval = w.approve(w.phone, w.owner);
    const cancel = w.cancel(w.phone, w.owner);
    const more = w.phone.builder.append({
      type: 'notes.note_created',
      entityType: 'note',
      schemaVersion: 3,
      payload: { title: 'smuggled', body: 'b', mediaRef: null },
      storeId: w.storeB,
      userId: w.owner,
      timestamp: approval.timestamp,
    });
    expect((await push(w.phone, [approval, cancel, more])).map((r) => r.status)).toEqual([
      'accepted',
      'accepted',
      'rejected',
    ]);
  });

  test('one owner says no and another yes offline: whichever arrives first stands whole', async () => {
    const w = await askedAtB();
    const them = w.other.world.userId;
    const no = [w.reject(w.phone, w.owner)];
    const yes = [w.approve(w.other, them), w.cancel(w.other, them)];
    expect((await push(w.phone, no)).map((r) => r.status)).toEqual(['accepted']);
    expect((await push(w.other, yes)).map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(await w.standing()).toEqual({ outcome: 'received', status: 'rejected' });
  });

  test('and the other way round, the yes stands with its cancel', async () => {
    const w = await askedAtB();
    const them = w.other.world.userId;
    const no = [w.reject(w.phone, w.owner)];
    const yes = [w.approve(w.other, them), w.cancel(w.other, them)];
    expect((await push(w.other, yes)).map((r) => r.status)).toEqual(['accepted', 'accepted']);
    expect((await push(w.phone, no)).map((r) => r.status)).toEqual(['rejected']);
    expect(await w.standing()).toEqual({ outcome: 'cancelled', status: 'approved' });
  });

  test('an approval the server has already led nothing: its id is no way into another store', async () => {
    const w = await askedAtB();
    const no = w.reject(w.phone, w.owner);
    expect((await push(w.phone, [no])).map((r) => r.status)).toEqual(['accepted']);
    // The rejection's own id on an approval of the request, with the cancel behind it.
    const forged = w.phone.builder.append({
      id: no.id,
      type: 'approvals.request_approved',
      entityType: 'approval_request',
      entityId: no.entityId,
      payload: { note: null },
      storeId: w.storeB,
      userId: w.owner,
      timestamp: no.timestamp + 1_000,
    });
    const cancel = w.cancel(w.phone, w.owner, 0, forged.timestamp);
    expect((await push(w.phone, [forged, cancel])).map((r) => r.status)).toEqual([
      'rejected',
      'rejected',
    ]);
    expect(await w.standing()).toEqual({ outcome: 'received', status: 'rejected' });
    // Said again, it gets the same answer, and the phone's later changes still come in.
    expect((await push(w.phone, [forged, cancel])).map((r) => r.status)).toEqual([
      'rejected',
      'rejected',
    ]);
  });

  test('an approval sent again whole, its answer lost, is all duplicates, and the phone goes on', async () => {
    const w = await askedAtB();
    const ops = [w.approve(w.phone, w.owner), w.cancel(w.phone, w.owner)];
    await push(w.phone, ops);
    const next = w.phone.builder.append({
      type: 'auth.user_switched',
      entityType: 'auth_session',
      payload: { userId: w.owner },
      storeId: w.storeA,
      userId: w.owner,
    });
    expect((await push(w.phone, [...ops, next])).slice(0, 2).map((r) => r.status)).toEqual([
      'duplicate',
      'duplicate',
    ]);
    expect((await push(w.phone, ops.slice(1)))[0]?.status).toBe('duplicate');
    expect(await w.standing()).toEqual({ outcome: 'cancelled', status: 'approved' });
  });

  test('an approval sent again under its id takes no second decision along', async () => {
    const w = await askedAtB();
    const approval = w.approve(w.phone, w.owner);
    const cancel = w.cancel(w.phone, w.owner);
    await push(w.phone, [approval, cancel]);
    const { id, type, entityType, entityId, payload, timestamp } = approval;
    const again = w.phone.builder.append({
      ...{ id, type, entityType, entityId, payload, timestamp },
      storeId: w.storeB,
      userId: w.owner,
    });
    const second = w.cancel(w.phone, w.owner, 0, timestamp);
    expect(await push(w.phone, [again, second])).toMatchObject([
      { status: 'duplicate' },
      { status: 'rejected', code: 'SCOPE_VIOLATION' },
    ]);
  });
});
