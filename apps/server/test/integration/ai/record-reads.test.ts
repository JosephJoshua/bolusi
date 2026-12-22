// The change history and the customers in Tanya AI (docs/ai.md, "What it can look up"): what
// "Riwayat perubahan" and Pelanggan show, for whom they open, and never a customer's name to a model.
import { afterEach, beforeEach, expect, test } from 'vitest';

import { CHANGES, seedChanges } from '../../../eval/changes.js';
import { uuidv7 } from '../../../src/uuidv7.js';
import { grantRole } from '../oplog/helpers.js';
import { makeIdentityHarness, seedUser, type IdentityHarness } from '../../helpers/identity-app.js';
import {
  askIn,
  askShop,
  NOV30,
  scriptedAi,
  seedServisan,
  toolResults,
  type ScriptedAi,
} from './asking.js';

const LCD = 'LCD Samsung A15';
const DAY_MS = 86_400_000;

let h: IdentityHarness;
let model: ScriptedAi;
let shop: Awaited<ReturnType<typeof askShop>>;
let andi: string;

beforeEach(async () => {
  model = scriptedAi();
  h = await makeIdentityHarness({ deps: () => ({ ai: model.ai }) });
  h.clock.set(NOV30);
  shop = await askShop(h);
  andi = await shop.person('Andi', 'technician');
  const itemId = uuidv7();
  await h.idb.db
    .insertInto('inventoryItems')
    .values({
      id: itemId,
      tenantId: shop.tenantId,
      name: LCD,
      nameAuto: 0,
      archived: 0,
      fieldValues: '{}',
      createdBy: shop.owner,
      createdAt: String(NOV30),
      updatedBy: shop.owner,
      updatedAt: String(NOV30),
    })
    .execute();
  const servisan = (number: string, customer: string, phone: string, back: number) =>
    seedServisan(h, {
      tenantId: shop.tenantId,
      storeId: shop.storeA,
      by: shop.owner,
      number,
      customer,
      phone,
      createdAt: NOV30 - back * DAY_MS,
    });
  const { ticketId, customerId } = await servisan('S1A-0001', 'Yosua Wenda', '081234567890', 2);
  await servisan('S1A-0002', 'Maria Kambu', '081399988877', 120);
  await seedChanges(h.idb.db, {
    tenantId: shop.tenantId,
    storeId: shop.storeA,
    deviceId: shop.device.deviceId,
    owner: shop.owner,
    manager: shop.manager,
    technician: andi,
    ticket: { id: ticketId, customerId, customer: 'Yosua Wenda' },
    itemId,
    now: NOV30,
  });
});
afterEach(async () => {
  await h.close();
});

interface Read {
  readonly error?: string;
  readonly found: number;
  readonly rows: Record<string, unknown>[];
  readonly [more: string]: unknown;
}

async function asked(userId: string, tool: string, args: object) {
  model.script.push([[tool, args]]);
  const { status, body } = await askIn(h, shop.device.token, userId, 'x');
  expect(status).toBe(200);
  return { read: toolResults(model.calls.at(-1)!).at(-1) as Read, body };
}
const reads = async (userId: string, tool: string, args: object): Promise<Read> =>
  (await asked(userId, tool, args)).read;
const changes = (args: object, userId = shop.owner) => reads(userId, 'find_changes', args);

test('an owner reads who changed a price, from what to what', async () => {
  const read = await changes({ record: 'lcd a15', done: 'harga' });
  expect(read.rows.map((row) => row['title'])).toEqual([
    `Harga jual diatur: ${LCD}`,
    `Harga jual diatur: ${LCD}`,
    `Harga jual diatur: ${LCD}`,
  ]);
  const [refused, last] = read.rows;
  expect(refused!['status']).toBe('Ditolak');
  expect(String(refused!['facts'])).toMatch(/izin/);
  // A price of a servisan is one too, and neither hides the other.
  const all = await changes({ done: 'ubah harga' });
  expect(all['byChange']).toMatchObject({ 'Harga jual diatur': 3 });
  expect(all.found).toBe(4);
  expect((await changes({ done: 'ubah gaji' })).found).toBe(2);
  expect(last).toMatchObject({
    at: '2026-11-28 10:00',
    title: `Harga jual diatur: ${LCD}`,
    facts: ['Oleh O'],
  });
  expect(String(last!['lines'])).toMatch(/450\.000 → Rp\s475\.000/);
  expect(read).toMatchObject({
    record: `item ${LCD}`,
    byPerson: [
      { name: 'O', times: 2 },
      { name: 'Andi', times: 1 },
    ],
  });
});

test('a change to pay says whose, and a servisan is found by its number', async () => {
  const pay = await changes({ area: 'pay', from: '2026-11-01' });
  expect(pay.rows).toHaveLength(1);
  expect(pay.rows[0]!['title']).toMatch(/: Andi$/);
  expect(pay.rows[0]!['facts']).toEqual(['Oleh O']);
  expect(String(pay.rows[0]!['lines'])).toMatch(/3\.200\.000 → Rp\s3\.500\.000/);
  const cancelled = await changes({ record: 's1a-0001', by_person: 'M', done: 'batal' });
  expect(cancelled.rows).toEqual([
    expect.objectContaining({
      title: 'Servisan dibatalkan: S1A-0001',
      facts: ['Oleh M', `Catatan: [[P1]] ${CHANGES.reason}`],
    }),
  ]);
});

test('only refused, only by one person, and staff changes with what they were', async () => {
  const refused = await changes({ show: 'refused' });
  expect(refused.rows).toHaveLength(1);
  expect(refused.rows[0]!['title']).toBe(`Harga jual diatur: ${LCD}`);
  expect(refused.rows[0]!['facts']).toEqual(['Oleh Andi', expect.stringMatching(/izin/)]);
  const staff = await changes({ area: 'auth', done: 'karyawan', record: 'andi' });
  expect(staff.rows).toEqual([
    expect.objectContaining({ title: 'Data karyawan diubah: Andi', lines: ['Nama: Andy → Andi'] }),
  ]);
  expect((await changes({ by_person: 'zulkifli' })).error).toMatch(/Nobody/);
  expect((await changes({ record: 'tidak ada ini' })).error).toMatch(/No record/);
});

test('several records of one name are asked apart, and only an item called so is meant', async () => {
  await h.idb.db
    .insertInto('inventoryItems')
    .values(
      ['LCD Samsung A15 5G', 'LCD Samsung A16 Lama'].map((name, archived) => ({
        id: uuidv7(),
        tenantId: shop.tenantId,
        name,
        nameAuto: 0,
        archived,
        fieldValues: '{}',
        createdBy: shop.owner,
        createdAt: String(NOV30),
        updatedBy: shop.owner,
        updatedAt: String(NOV30),
      })),
    )
    .execute();
  const several = await changes({ record: 'lcd a15' });
  expect(several.error).toMatch(/Several records/);
  const [, chosen] = /"([^"]+\|LCD Samsung A15)"/.exec(several.error!)!;
  expect((await changes({ record: chosen })).found).toBe(3);
  expect((await changes({ record: LCD })).found).toBe(3);
  // One that is only like it is never taken for it; one off the list is still found.
  expect((await changes({ record: 'lcd samsung a17' })).error).toMatch(/No record.*like it/);
  expect(await changes({ record: 'a16 lama' })).toMatchObject({
    found: 0,
    record: 'item LCD Samsung A16 Lama',
  });
  // A customer by part of the name, as a mark.
  expect((await changes({ record: 'pak yosua' }))['record']).toMatch(/^customer \[\[P\d\]\]$/);
});

test("a customer's name in the log and in Pelanggan is a mark to the model, a name to the person", async () => {
  const { read, body } = await asked(shop.owner, 'find_changes', { done: 'pelanggan' });
  expect(read.rows[0]).toMatchObject({ customer: '[[P1]]' });
  expect(JSON.stringify(model.calls)).not.toContain('Yosua');
  expect(JSON.stringify(body.sources)).toContain('Yosua Wenda');

  const { read: found, body: answer } = await asked(shop.owner, 'find_customers', {
    words: '0812-3456',
  });
  expect(found).toMatchObject({ found: 1 });
  expect(found.rows[0]).toMatchObject({ title: '[[P1]]', Servisan: 1, facts: ['[[P2]]'] });
  expect(JSON.stringify(model.calls)).not.toMatch(/Yosua|3456-?7890/);
  expect(JSON.stringify(answer.sources)).toMatch(/3456-?7890/);
});

test('the log is the owners’: a Manajer is refused, and a store’s owner reads only that store', async () => {
  expect((await changes({}, shop.manager)).error).toMatch(/not allowed/);
  const storeOwner = await seedUser(h, {
    tenantId: shop.tenantId,
    name: 'P',
    storeIds: [shop.storeA],
    roleKeys: ['manager'],
  });
  const roleId = uuidv7();
  await grantRole(h.idb.db, {
    tenantId: shop.tenantId,
    userId: storeOwner,
    roleId,
    roleName: 'Pemeriksa',
    permissionIds: ['auth.audit_view'],
  });
  await h.idb.db
    .updateTable('userRoles')
    .set({ storeId: shop.storeA })
    .where('roleId', '=', roleId)
    .execute();
  const own = await changes({}, storeOwner);
  expect(own.found).toBeGreaterThan(0);
  // A price of the whole business is the main owner's to read.
  expect(JSON.stringify(own.rows)).not.toContain('475.000');
  expect(own['notIncluded']).toMatch(/main owner/);
  // Nor whoever works only elsewhere.
  await seedUser(h, {
    tenantId: shop.tenantId,
    name: 'Zakarias',
    storeIds: [shop.storeB],
    roleKeys: ['cashier'],
  });
  expect((await changes({ record: 'zakarias' }, storeOwner)).error).toMatch(/No record/);
  expect((await changes({ storeIds: [shop.storeA] }))['notIncluded']).toMatch(/leave storeIds out/);
  expect((await changes({ storeIds: [shop.storeB] }, storeOwner)).error).toMatch(/not allowed/);
});

test('the log goes only to a model on a paid key', async () => {
  model.paid = false;
  expect((await changes({})).error).toMatch(/cannot be read/);
  expect((await reads(shop.owner, 'find_customers', {})).found).toBe(2);
});

test('customers: who has not come for long, and money only for who may read it', async () => {
  const away = await reads(shop.owner, 'find_customers', { away_days: 90, order: 'longest_away' });
  expect(away.rows).toHaveLength(1);
  expect(away.rows[0]).toMatchObject({ day: '2026-08-02' });
  await grantRole(h.idb.db, {
    tenantId: shop.tenantId,
    userId: andi,
    roleId: uuidv7(),
    roleName: 'Penanya',
    permissionIds: ['platform.ai_ask'],
  });
  const technician = await reads(andi, 'find_customers', {});
  expect(technician.found).toBe(2);
  expect(technician).not.toHaveProperty('totalOwedRp');
  expect(technician['owedAndDepositNotAllowedIn']).toEqual(['Sorong Kota']);
  const longest = await reads(andi, 'find_customers', { order: 'longest_away' });
  expect(longest.rows.map((row) => row['day'])).toEqual(['2026-08-02', '2026-11-28']);
  expect((await reads(andi, 'find_customers', { with_deposit: true })).error).toMatch(
    /not allowed/,
  );
  expect((await reads(shop.manager, 'find_customers', { storeIds: [shop.storeB] })).error).toMatch(
    /not allowed/,
  );
});

test("another business's log and customers are never found", async () => {
  const other = await askShop(h);
  const from = async (tool: string) => {
    model.script.push([[tool, {}]]);
    await askIn(h, other.device.token, other.owner, 'x');
    return JSON.stringify(toolResults(model.calls.at(-1)!).at(-1));
  };
  expect(await from('find_changes')).not.toMatch(/Harga jual|Andi/);
  expect(await from('find_customers')).toContain('"found":0');
});
