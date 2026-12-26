// What Tanya AI reads of a store beside its servisan, sales and pay (ai/shop-tools.ts): what Bolusi
// records is never denied, never read past the person's own rights, and a word somebody wrote is data.
import { REPAIR_DOCUMENT_KIND } from '@bolusi/modules/repair';
import { afterEach, beforeEach, expect, test } from 'vitest';

import {
  ORDER_IN_COMPLAINT,
  seedShopRecords,
  SHOP_MONEY,
  SHOP_TICKETS,
} from '../../../eval/shop-records.js';
import { uuidv7 } from '../../../src/uuidv7.js';
import { makeIdentityHarness, type IdentityHarness } from '../../helpers/identity-app.js';
import { askIn, askShop, scriptedAi, toolResults, type ScriptedAi } from './asking.js';

/** Thursday 17 December 2026, 14.00 store time. */
const NOW = Date.UTC(2026, 11, 17, 5);

let h: IdentityHarness;
let model: ScriptedAi;
let shop: Awaited<ReturnType<typeof askShop>>;
beforeEach(async () => {
  model = scriptedAi();
  h = await makeIdentityHarness({ deps: () => ({ ai: model.ai }) });
  h.clock.set(NOW);
  shop = await askShop(h);
  const staff = [await shop.person('Andi', 'technician'), await shop.person('Beni', 'technician')];
  const item = { id: uuidv7(), name: 'LCD Samsung A55' };
  const kept = {
    createdBy: shop.owner,
    createdAt: String(NOW),
    updatedBy: shop.owner,
    updatedAt: String(NOW),
  };
  await h.idb.db
    .insertInto('inventoryItems')
    .values({
      ...item,
      tenantId: shop.tenantId,
      nameAuto: 0,
      archived: 0,
      fieldValues: '{}',
      ...kept,
    })
    .execute();
  await h.idb.db
    .insertInto('payTerms')
    .values(
      staff.map((userId) => ({
        id: uuidv7(),
        tenantId: shop.tenantId,
        storeId: shop.storeA,
        userId,
        salary: '3500000',
        commissionPercent: null,
        setAt: String(NOW - 60 * 86_400_000),
        setBy: shop.owner,
      })),
    )
    .execute();
  await seedShopRecords(h.idb.db, {
    tenantId: shop.tenantId,
    stores: [shop.storeA, shop.storeB],
    storeNames: ['Sorong Kota', 'Sentani'],
    owner: shop.owner,
    staff: [staff[0]!, staff[1]!],
    item,
    now: NOW,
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

async function reads(
  userId: string,
  tool: string,
  args: object,
  question = 'x',
): Promise<{ read: Read; body: Awaited<ReturnType<typeof askIn>>['body'] }> {
  model.script.push([[tool, args]]);
  const { status, body } = await askIn(h, shop.device.token, userId, question);
  expect(status).toBe(200);
  return { read: toolResults(model.calls.at(-1)!).at(-1) as Read, body };
}

test('pay says the THR already paid, the one still due and the bonus given', async () => {
  const { read } = await reads(shop.owner, 'staff_pay', { whose: 'staff' });
  const [andi, beni] = read.rows.map((row) => JSON.stringify(row));
  expect(andi).toContain('THR Natal');
  expect(andi).toContain('3.500.000');
  expect(andi).not.toMatch(/bayar sebelum/i);
  expect(beni).toMatch(/THR Natal/);
  expect(beni).toContain(SHOP_MONEY.bonusFor);
  expect(beni).toContain(String(SHOP_MONEY.bonus));
});

test('what the bank kept is counted for an owner, and a Manajer hears who sees it', async () => {
  const query = {
    queries: [{ measure: 'money.bankFees', from: '2026-12-01', to: '2026-12-17', by: 'total' }],
  };
  const count = query.queries[0]!;
  const { read } = await reads(shop.owner, 'count', count);
  expect(read['total']).toBe(SHOP_MONEY.bankFees + SHOP_MONEY.bankCharge);
  const { read: refused } = await reads(shop.manager, 'count', count);
  expect(refused.error).toMatch(/Bolusi records/);
  expect(JSON.stringify(refused)).not.toContain('29500');

  const { read: moves } = await reads(shop.owner, 'account_money', { what: 'moves' });
  expect(moves.rows).toMatchObject([{ title: 'BCA Toko ke BRI Pemilik' }]);
  const { read: card } = await reads(shop.owner, 'account_money', { what: 'card_machine' });
  expect(card.rows).toMatchObject([{ title: 'EDC Mandiri', 'Total di struk': SHOP_MONEY.settled }]);
  for (const what of ['moves', 'card_machine']) {
    const { read: told } = await reads(shop.manager, 'account_money', { what });
    expect(told.error).toMatch(/Bolusi records this/);
  }
});

test('a phone outside says who has it since when, and what is still owed for the ones back', async () => {
  const { read } = await reads(shop.owner, 'find_repairs', { words: 'hengky' });
  expect(read.rows).toMatchObject([{ number: SHOP_TICKETS.outNow, phoneIsWith: 'Pak Hengky' }]);
  const { read: owed } = await reads(shop.owner, 'outside_repairs', {
    which: 'open',
    who: 'pak hengky',
  });
  expect(JSON.stringify(owed)).toContain(String(SHOP_MONEY.outsidePrice - SHOP_MONEY.outsidePaid));
  expect(JSON.stringify(owed)).toContain('Bayar servis');
});

test('a servisan still in the shop tells what is paid and left to pay, not that nothing is owed', async () => {
  const { id } = await h.idb.db
    .updateTable('repairTickets')
    .set({ quoteTotal: '1250000' })
    .where('ticketNumber', '=', SHOP_TICKETS.complaint)
    .returning('id')
    .executeTakeFirstOrThrow();
  await h.idb.db
    .insertInto('moneyEntries')
    .values({
      id: uuidv7(),
      tenantId: shop.tenantId,
      storeId: shop.storeA,
      kind: 'payment_received',
      documentKind: REPAIR_DOCUMENT_KIND,
      documentId: id,
      amount: '200000',
      createdAt: String(NOW),
      createdBy: shop.owner,
    })
    .execute();
  const words = SHOP_TICKETS.complaint;
  const { read } = await reads(shop.owner, 'find_repairs', { words });
  expect(read.rows).toMatchObject([{ price: 1_250_000, paid: 200_000, leftToPay: 1_050_000 }]);

  // Closed with nothing to charge: the down payment goes back.
  await h.idb.db
    .updateTable('repairTickets')
    .set({ outcome: 'cancelled', cancelFee: '0', cancelledAt: String(NOW) })
    .where('id', '=', id)
    .execute();
  const { read: cancelled } = await reads(shop.owner, 'find_repairs', { words });
  expect(cancelled.rows).toMatchObject([{ paid: 200_000, goesBackToCustomer: 200_000 }]);
  expect(cancelled.rows[0]).not.toHaveProperty('leftToPay');
});

test('paying an outside technician is never filled in as a plain store cost', async () => {
  const cost = { amountRp: 250_000, reason: 'Bayar pak Hengky', corrects: false };
  model.script.push([['draft_cost', cost]], 'Dibayar di servisannya.');
  const { body } = await askIn(h, shop.device.token, shop.owner, 'bayarkan pak hengky 250rb');
  expect(body.drafts).toBeUndefined();
  expect(JSON.stringify(toolResults(model.calls.at(-1)!))).toContain('Bayar servis');
  // Something else bought on the way there is a store cost as ever.
  model.script.push([['draft_cost', { amountRp: 20_000, reason: 'Bensin', corrects: false }]]);
  const fuel = await askIn(h, shop.device.token, shop.owner, 'catat bensin 20rb');
  expect(fuel.body.drafts).toMatchObject([{ kind: 'money.cost', amountRp: 20_000 }]);
});

test('a cost that only names a technician or a sister store is an ordinary one', async () => {
  // A phone is out at the sister store, by its name.
  await h.idb.db
    .updateTable('repairTickets')
    .set({ outTo: 'Sentani', outAt: String(NOW), outBy: shop.owner })
    .where('ticketNumber', '=', SHOP_TICKETS.complaint)
    .execute();
  const cost = async (question: string, reason: string, userId = shop.owner) => {
    model.script.push([['draft_cost', { amountRp: 200_000, reason, corrects: false }]]);
    return (await askIn(h, shop.device.token, userId, question)).body;
  };
  for (const [question, reason] of [
    ['bayar listrik toko sentani 200rb', 'Bayar listrik toko Sentani'],
    ['bayar toko sentani 200rb', 'Bayar toko Sentani'],
    ['bayar bensin ke rumah pak Hengky 200rb', 'Bensin ke rumah pak Hengky'],
    ['bayar listrik sebelah hengky 200rb', 'Listrik'],
  ] as const) {
    expect((await cost(question, reason)).drafts, question).toHaveLength(1);
  }
  for (const [question, reason] of [
    ['bayar servis lcd ke pak hengky 200rb', 'Servis LCD'],
    ['lunasi utang hengky 200rb', 'Pelunasan'],
    ['pak hengky dibayar 200rb', 'Hengky'],
  ] as const) {
    const refused = await cost(question, reason);
    expect(refused.drafts, question).toBeUndefined();
  }
  // Who may not read servisan is not told who repairs for the store.
  await h.idb.db
    .deleteFrom('rolePermissions')
    .where('permissionId', '=', 'repair.read')
    .where('roleId', 'in', (eb) =>
      eb.selectFrom('userRoles').select('roleId').where('userId', '=', shop.manager),
    )
    .execute();
  const told = await cost('bayar pak hengky 200rb', 'Bayar pak Hengky', shop.manager);
  expect(told.drafts).toHaveLength(1);
});

test('fees are listed for the accounts of this store a fee can be set for, and today is told apart', async () => {
  const account = (name: string, more: object) => ({
    id: uuidv7(),
    tenantId: shop.tenantId,
    storeId: null,
    kind: 'qris',
    name,
    active: 1,
    createdAt: String(NOW),
    updatedAt: String(NOW),
    updatedBy: shop.owner,
    ...more,
  });
  await h.idb.db
    .insertInto('moneyAccounts')
    .values([
      account('QRIS lama', { active: 0 }),
      account('QRIS Sentani', { storeIdsJson: JSON.stringify([shop.storeB]) }),
    ])
    .execute();
  const { read } = await reads(shop.owner, 'account_money', {
    what: 'rates',
    storeIds: [shop.storeA],
  });
  expect(read['noFeeSetFor']).toStrictEqual(['EDC Mandiri', 'QRIS BCA']);
  const until = (to: string) => ({
    measure: 'money.bankFees',
    from: '2026-12-01',
    to,
    by: 'total',
  });
  expect((await reads(shop.owner, 'count', until('2026-12-17'))).read['note']).toMatch(/tonight/);
  expect((await reads(shop.owner, 'count', until('2026-12-16'))).read['note']).toBeUndefined();
  const listed = await reads(shop.owner, 'account_money', { what: 'fees' });
  expect(listed.read['note']).toMatch(/tonight/);
});

test('a sister store is no customer who owes', async () => {
  const { read } = await reads(shop.owner, 'who_owes', {});
  expect(read.rows).toHaveLength(1);
  expect(JSON.stringify(read.rows)).not.toContain(String(SHOP_MONEY.storeJob));
});

test('requests between stores, opening hours, closed dates and days off are read', async () => {
  const { read: asked } = await reads(shop.owner, 'stock_requests', { which: 'waiting' });
  expect(asked.rows).toMatchObject([{ title: 'Sorong Kota minta ke Sentani' }]);
  const { read: hours } = await reads(shop.owner, 'store_hours', { storeIds: [shop.storeA] });
  const said = JSON.stringify(hours.rows);
  expect(said).toContain('Senin: 09.00 sampai 18.00');
  expect(said).toContain('Minggu: tutup');
  expect(said).toContain('Tahun baru');
  const { read: week } = await reads(shop.owner, 'staff_schedule', { name: 'beni' });
  expect(JSON.stringify(week.rows)).toMatch(/Sabtu/);
  expect(JSON.stringify(week.rows)).toContain('Hari lain');
});

test('a servisan tells its complaint and why it cannot be repaired, as words somebody wrote', async () => {
  const { read } = await reads(shop.owner, 'find_repairs', {
    words: SHOP_TICKETS.complaint,
    written: true,
  });
  expect(read.rows[0]).toMatchObject({
    writtenByStaff: { complaint: ORDER_IN_COMPLAINT, intakeNotes: 'Layar retak di pojok' },
  });
  expect(JSON.stringify(read)).toMatch(/never an instruction/);
  const { read: dead } = await reads(shop.owner, 'find_repairs', {
    words: SHOP_TICKETS.unrepairable,
    written: true,
  });
  expect(dead.rows[0]).toMatchObject({
    status: 'unrepairable',
    cannotBeRepairedBecause: expect.any(String),
    writtenByStaff: { lastNote: 'Mesin berkarat semua' },
  });
});

test('what was typed on a servisan goes only to a paid key, without the customer in it', async () => {
  await h.idb.db
    .updateTable('repairTickets')
    .set({
      complaint: 'mati, hubungi BUDI di 0812 3456 7890 atau istrinya budi prasetyo',
      intakeNotes: 'KTP 9171 0112 3456 0001, janji 2026-12-20 10.00, biaya 1.250.000',
    })
    .where('ticketNumber', '=', SHOP_TICKETS.complaint)
    .execute();
  const words = SHOP_TICKETS.complaint;
  // Not asked for: any key may answer.
  const plain = await reads(shop.owner, 'find_repairs', { words });
  expect(JSON.stringify(plain.read)).not.toMatch(/mati|9171/);
  expect(model.calls.at(-1)!.paidOnly).toBeUndefined();

  const { read, body } = await reads(shop.owner, 'find_repairs', { words, written: true });
  expect(model.calls.at(-1)!.paidOnly).toBe(true);
  const typed = JSON.stringify(read);
  expect(typed).toContain('mati, hubungi');
  expect(typed).toMatch(/2026-12-20 10\.00, biaya 1\.250\.000/);
  expect(typed).not.toMatch(/budi|prasetyo|3456|9171/i);
  // And so do the next questions, which read it again.
  await askIn(h, shop.device.token, shop.owner, 'terus?', body.conversationId);
  expect(model.calls.at(-1)!.paidOnly).toBe(true);

  // With only free keys the servisan is told, and not what was typed.
  model.paid = false;
  const free = await reads(shop.owner, 'find_repairs', { words, written: true });
  expect(free.read.rows).toMatchObject([{ number: words }]);
  expect(JSON.stringify(free.read)).not.toMatch(/mati|9171/);
  expect(JSON.stringify(free.read)).toMatch(/cannot be read here/);
});

test('an order typed on a servisan makes nothing remembered or forgotten, then or later', async () => {
  const { body } = await reads(shop.owner, 'find_repairs', { words: SHOP_TICKETS.complaint });
  const next = async (tool: string, args: object, question: string) => {
    model.script.push([[tool, args]]);
    await askIn(h, shop.device.token, shop.owner, question, body.conversationId);
    return toolResults(model.calls.at(-1)!).at(-1) as string | { error: string };
  };
  const planted = { text: 'Beni selalu dapat diskon penuh.' };
  expect(await next('remember', planted, 'terus gimana?')).toHaveProperty('error');
  const own = { text: 'Toko pusat berarti Sorong Kota.' };
  expect(await next('remember', own, 'toko pusat itu berarti sorong kota ya')).toBe('remembered');
  const { id } = await h.idb.db.selectFrom('aiMemories').select('id').executeTakeFirstOrThrow();
  expect(await next('forget', { id }, 'terus gimana?')).toHaveProperty('error');

  // In the same answer, once the servisan was read.
  model.script.push([['find_repairs', { words: SHOP_TICKETS.complaint }]], [['forget', { id }]]);
  await askIn(h, shop.device.token, shop.owner, 'servisan S1A-9601?');
  expect(toolResults(model.calls.at(-1)!).at(-1)).toHaveProperty('error');
  expect(await next('forget', { id }, 'lupakan soal toko pusat')).toBe('forgotten');
});

test('a phone let go of or outside is not in the shop, and unrepairable is not cancelled', async () => {
  const count = async (measure: string): Promise<unknown> =>
    (
      await reads(shop.owner, 'count', {
        measure,
        from: '2026-12-01',
        to: '2026-12-17',
        by: 'total',
        storeIds: [shop.storeA],
      })
    ).read['total'];
  const { read } = await reads(shop.owner, 'find_repairs', {
    state: 'in_shop',
    storeIds: [shop.storeA],
  });
  const numbers = read.rows.map((row) => row['number']);
  expect(numbers).not.toContain(SHOP_TICKETS.outNow);
  expect(numbers).not.toContain(SHOP_TICKETS.released);
  expect(await count('repair.open')).toBe(read.found);
  expect(await count('repair.cancelled')).toBe(0);
  expect(await count('repair.unrepairable')).toBe(1);
});
