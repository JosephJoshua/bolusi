// A shared bank account's statement (money/statement-elsewhere.ts): what each store using it
// recorded into it, only for someone who may tick payments at every one of those stores.
import { MONEY_PERMISSION } from '@bolusi/modules/money';
import type { StatementElsewhereReq, StatementElsewhereRes } from '@bolusi/schemas';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { uuidv7 } from '../../src/uuidv7.js';
import {
  asPerson,
  makeIdentityHarness,
  provision,
  roleIdOf,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../helpers/identity-app.js';

let h: IdentityHarness;
beforeEach(async () => {
  h = await makeIdentityHarness();
});
afterEach(async () => {
  await h.close();
});

const DAY = 86_400_000;

async function setup() {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['Sorong Kota', 'Sentani', 'Abepura'],
    ownerName: 'O',
    ownerLogin: `o-${Math.random()}`,
  });
  const [storeA, storeB, storeC] = p.storeIds as [string, string, string];
  const now = h.clock.now();
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const account = async (
    kind: string,
    storeIds: readonly string[],
    storeId: string | null,
    paidInto: string | null = null,
  ) => {
    const id = uuidv7(now);
    await h.idb.db
      .insertInto('moneyAccounts')
      .values({
        id,
        tenantId: p.tenantId,
        storeId,
        kind,
        paidInto,
        name: kind,
        active: 1,
        storeIdsJson: storeId === null ? JSON.stringify(storeIds) : null,
        createdAt: BigInt(now),
        updatedBy: p.ownerUserId,
        updatedAt: BigInt(now),
      })
      .execute();
    return id;
  };
  const paid = async (
    storeId: string,
    accountId: string,
    amount: number,
    extra: { voided?: boolean; provider?: string } = {},
  ) => {
    const id = uuidv7(now);
    await h.idb.db
      .insertInto('moneyEntries')
      .values({
        id,
        tenantId: p.tenantId,
        storeId,
        kind: 'payment_received',
        account: `account:${accountId}`,
        amount,
        documentKind: 'repair.ticket',
        documentId: uuidv7(now),
        documentLabel: 'SOK-0001',
        createdBy: p.ownerUserId,
        createdAt: BigInt(now - DAY),
        ...(extra.voided === true ? { voidedAt: BigInt(now) } : {}),
        ...(extra.provider === undefined ? {} : { provider: extra.provider }),
      })
      .execute();
    return id;
  };
  const ask = async (userId: string, body: Partial<StatementElsewhereReq>) => {
    const res = await h.app.request('http://srv.test/v1/ai/statement/elsewhere', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${device.token}`,
        ...(await asPerson(h, device.token, userId)),
      },
      body: JSON.stringify({ qrisIds: [], from: now - 10 * DAY, before: now, ...body }),
    });
    return { status: res.status, body: (await res.json()) as StatementElsewhereRes };
  };
  const heard = (deviceId = device.deviceId, at: number) =>
    h.idb.db
      .updateTable('devices')
      .set({ lastSeenAt: BigInt(at), lastSyncAt: null })
      .where('id', '=', deviceId)
      .execute();
  return { p, storeA, storeB, storeC, now, account, paid, ask, heard };
}

test('each store using the account answers with amounts and times, and nothing else', async () => {
  const { p, storeA, storeB, now, account, paid, ask } = await setup();
  const bank = await account('transfer', [storeA, storeB], null);
  const qris = await account('qris', [storeA, storeB], null);
  const own = await account('transfer', [], storeB);
  const here = await paid(storeA, bank, 100_000);
  const there = await paid(storeB, bank, 250_000);
  const scanned = await paid(storeB, qris, 40_000);
  await paid(storeB, bank, 70_000, { voided: true });
  await paid(storeB, own, 90_000);
  const away = await seedDevice(h, { tenantId: p.tenantId, storeId: storeB });
  await h.idb.db
    .updateTable('devices')
    .set({ lastSeenAt: BigInt(now - 3 * DAY) })
    .where('id', '=', away.deviceId)
    .execute();

  const { status, body } = await ask(p.ownerUserId, { bankId: bank, qrisIds: [qris] });
  expect(status).toBe(200);
  const at = now - DAY;
  expect(body.stores).toEqual([
    {
      id: storeB,
      name: 'Sentani',
      reportedUntil: now - 3 * DAY,
      // Another store's device is not named.
      lateDevice: null,
      bank: [{ id: there, at, amount: 250_000 }],
      qris: [{ accountId: qris, claims: [{ id: scanned, at, amount: 40_000 }] }],
    },
    {
      id: storeA,
      name: 'Sorong Kota',
      // Its one device here has not reported yet.
      reportedUntil: null,
      lateDevice: null,
      bank: [{ id: here, at, amount: 100_000 }],
      qris: [{ accountId: qris, claims: [] }],
    },
  ]);
});

test('the account in the books of every store using it: what it holds, and what moved it', async () => {
  const { p, storeA, storeB, now, account, ask } = await setup();
  const bank = await account('transfer', [storeA, storeB], null);
  const other = await account('transfer', [storeA], null);
  const machine = await account('edc', [storeA], null);
  const moved = async (
    table: 'moneyLines' | 'moneyOwnerLines',
    storeId: string,
    accountId: string,
    amount: number,
    at: number,
  ) => {
    const entryId = uuidv7(now);
    await h.idb.db
      .insertInto(table)
      .values({
        id: `${entryId}:0`,
        entryId,
        tenantId: p.tenantId,
        storeId,
        account: `account:${accountId}`,
        debit: Math.max(amount, 0),
        credit: Math.max(-amount, 0),
        at: BigInt(at),
      })
      .execute();
    return entryId;
  };
  await moved('moneyLines', storeA, bank, 900_000, now - 60 * DAY);
  const here = await moved('moneyLines', storeA, bank, 100_000, now - DAY);
  const owners = await moved('moneyOwnerLines', storeB, bank, -40_000, now - 2 * DAY);
  await moved('moneyLines', storeA, other, 77_000, now - DAY);
  await moved('moneyLines', storeA, bank, 5_000, now + DAY);

  const swiped = await moved('moneyLines', storeA, machine, 25_000, now - DAY);

  // An app that kept card money apart names no machine, and is told of none.
  const { ledger } = (await ask(p.ownerUserId, { bankId: bank })).body;
  expect(ledger).toMatchObject({ started: false, balance: 960_000, qris: [], cards: [] });
  const whole = (await ask(p.ownerUserId, { bankId: bank, cardIds: [machine] })).body.ledger;
  expect(whole).toMatchObject({
    balance: 985_000,
    qris: [],
    cards: [{ id: swiped, at: now - DAY, amount: 25_000 }],
  });
  expect([...ledger.bank].sort((a, b) => a.amount - b.amount)).toEqual([
    { id: owners, at: now - 2 * DAY, amount: -40_000 },
    { id: here, at: now - DAY, amount: 100_000 },
  ]);
});

test('a store that no longer uses the account still answers for what it took', async () => {
  const { p, storeA, storeC, now, account, paid, ask } = await setup();
  const bank = await account('transfer', [storeA], null);
  const before = await paid(storeC, bank, 60_000);
  const { body } = await ask(p.ownerUserId, { bankId: bank });
  expect(body.stores.find(({ id }) => id === storeC)?.bank).toMatchObject([{ id: before }]);
  // Its money is in the balance whatever days the file covers, so its devices count as well.
  const later = await ask(p.ownerUserId, { bankId: bank, from: now - 1 });
  expect(later.body.stores.map(({ id }) => id)).toContain(storeC);
});

test('a device of the asking store that is out of reach counts too, but not the one asking', async () => {
  const { p, storeA, now, account, ask, heard } = await setup();
  const bank = await account('transfer', [], storeA);
  const until = async () =>
    (await ask(p.ownerUserId, { bankId: bank })).body.stores.map((store) => store.reportedUntil);
  await heard(undefined, now - 5 * DAY);
  expect(await until()).toEqual([null]);
  const counter = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  // An open app is noted every few minutes: one heard from just now is in touch.
  await heard(counter.deviceId, now - 6 * 60_000);
  expect(await until()).toEqual([null]);
  await heard(counter.deviceId, now - 3 * 3_600_000);
  expect(await until()).toEqual([now - 3 * 3_600_000]);
  // The one heard from least recently is named, for someone here to connect or block.
  const phone = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  await heard(phone.deviceId, now - 2 * DAY);
  await h.idb.db
    .updateTable('devices')
    .set({ name: 'HP Rina' })
    .where('id', '=', phone.deviceId)
    .execute();
  expect((await ask(p.ownerUserId, { bankId: bank })).body.stores).toMatchObject([
    { reportedUntil: now - 2 * DAY, lateDevice: 'HP Rina' },
  ]);
  await heard(phone.deviceId, now - 31 * DAY);
  await heard(counter.deviceId, now - 31 * DAY);
  expect(await until()).toEqual([null]);
});

test('what another store pays into the account counts, for an app that knows of links', async () => {
  const { p, storeA, storeB, account, paid, ask } = await setup();
  const bank = await account('transfer', [storeA, storeB], null);
  const theirs = await account('qris', [], storeB, bank);
  const id = await paid(storeB, theirs, 40_000);
  const known = await ask(p.ownerUserId, { bankId: bank, cardIds: [] });
  const qrisAt = (body: StatementElsewhereRes) =>
    body.stores.find((store) => store.id === storeB)!.qris;
  expect(qrisAt(known.body)).toMatchObject([{ accountId: theirs, claims: [{ id }] }]);
  expect(qrisAt((await ask(p.ownerUserId, { bankId: bank })).body)).toEqual([]);
});

test('an account of the asking store alone needs no right to read Kas', async () => {
  const { p, storeA, storeB, account, ask } = await setup();
  const checker = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'X',
    storeIds: [storeA, storeB],
    roleKeys: ['store_owner'],
  });
  // A role of their own that ticks payments without reading Kas.
  await h.idb.db
    .deleteFrom('rolePermissions')
    .where('roleId', '=', await roleIdOf(h, p.tenantId, 'store_owner'))
    .where('permissionId', '=', MONEY_PERMISSION.read)
    .execute();
  expect((await ask(checker, { bankId: await account('transfer', [], storeA) })).status).toBe(200);
  expect((await ask(checker, { bankId: await account('transfer', [], storeB) })).status).toBe(403);
});

test('refused to anyone who may not tick payments at every store using it', async () => {
  const { p, storeA, storeB, account, ask } = await setup();
  const shared = await account('transfer', [storeA, storeB], null);
  const everywhere = await account('transfer', [], null);
  const person = (roleKeys: string[], storeIds: string[]) =>
    seedUser(h, { tenantId: p.tenantId, name: 'X', storeIds, roleKeys });
  const cashier = await person(['cashier'], [storeA, storeB]);
  const owner = await person(['store_owner'], [storeA]);
  const both = await person(['store_owner'], [storeA, storeB]);
  expect((await ask(cashier, { bankId: shared })).status).toBe(403);
  expect((await ask(owner, { bankId: shared })).status).toBe(403);
  expect((await ask(both, { bankId: shared })).status).toBe(200);
  expect((await ask(both, { bankId: everywhere })).status).toBe(403);
  // Bank account money they may not see could be any line of the statement.
  await h.idb.db
    .deleteFrom('rolePermissions')
    .where('permissionId', '=', MONEY_PERMISSION.recordAccountMoney)
    .execute();
  expect((await ask(both, { bankId: shared })).status).toBe(403);
});

test('an account the business does not have is not found, and a backwards period is refused', async () => {
  const { p, storeA, now, account, ask } = await setup();
  const bank = await account('transfer', [storeA], null);
  expect((await ask(p.ownerUserId, { bankId: uuidv7(now) })).status).toBe(404);
  expect((await ask(p.ownerUserId, { bankId: bank, from: now, before: now })).status).toBe(422);
});
