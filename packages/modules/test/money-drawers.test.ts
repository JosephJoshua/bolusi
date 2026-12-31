// Several cash drawers in one store: each limited to some roles, counted and settled on its own,
// and cash moved between them only by someone who uses both. The rules judge every step, so a
// cashier of one drawer can neither take money into another nor push cash into it.
import { sql } from 'kysely';
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';

import { DEPOSIT_DOCUMENT_KIND } from '../src/money/constants.js';
import { REPAIR_DOCUMENT_KIND } from '../src/repair/index.js';
import { openRepairHarness, intake, type RepairHarness } from './support/repair-harness.js';

const CASHIER_ROLE = 'role-cashier';
const MANAGER_ROLE = 'role-manager';

let h: RepairHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

async function expectRefused(p: Promise<unknown>, refusal: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${refusal}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect(refusalKeyOf(err)).toBe(`money.refusal.${refusal}`);
}

/** An accessories drawer only the Manajer role uses. */
async function accessoriesDrawer(harness: RepairHarness): Promise<string> {
  const { drawer } = (await harness.money(
    'saveDrawer',
    { name: 'Laci aksesoris', roleIds: [MANAGER_ROLE] },
    harness.ownerId,
  )) as { drawer: string };
  return drawer;
}

async function drawer(harness: RepairHarness, ref: string, userId: string) {
  return (await harness.moneyQuery('cashDrawer', { drawer: ref }, userId)).rows[0] as
    | { expected: number; counts: { id: string; difference: number; expected: number }[] }
    | undefined;
}

async function ticket(harness: RepairHarness) {
  const { ticketId, ticketNumber } = (await harness.run(
    'openTicket',
    intake(harness),
    harness.cashierId,
  )) as { ticketId: string; ticketNumber: string };
  return { kind: REPAIR_DOCUMENT_KIND, id: ticketId, label: ticketNumber };
}

async function expectBalancedBooks(harness: RepairHarness): Promise<void> {
  const { rows } = await sql<{ entry: string; net: number }>`
    SELECT entry_id AS entry, SUM(debit) - SUM(credit) AS net FROM money_lines GROUP BY entry_id
  `.execute(harness.db);
  for (const row of rows) expect(Number(row.net), row.entry).toBe(0);
}

describe('drawers and who uses them', () => {
  test('each person sees which drawers are theirs; the main drawer is always listed first', async () => {
    h = await openRepairHarness(901);
    const accessories = await accessoriesDrawer(h);

    const forCashier = (await h.moneyQuery('drawers', {}, h.cashierId)).rows as {
      ref: string;
      main: boolean;
      usable: boolean;
      name: string | null;
    }[];
    expect(forCashier.map((row) => [row.ref, row.main, row.usable])).toEqual([
      ['cash', true, true],
      [accessories, false, false],
    ]);
    const forManager = (await h.moneyQuery('drawers', {}, h.managerId)).rows as {
      usable: boolean;
    }[];
    expect(forManager.map((row) => row.usable)).toEqual([true, true]);
    // Owners use every drawer.
    const forOwner = (await h.moneyQuery('drawers', {}, h.ownerId)).rows as { usable: boolean }[];
    expect(forOwner.every((row) => row.usable)).toBe(true);

    // A drawer is cash, not a way to pay: the payment methods leave it out.
    expect((await h.moneyQuery('paymentAccounts', {}, h.cashierId)).rows).toEqual([]);
  });

  test("a cashier can neither take a payment into, count nor read a drawer that isn't theirs", async () => {
    h = await openRepairHarness(902);
    const accessories = await accessoriesDrawer(h);
    const document = await ticket(h);

    await expectRefused(
      h.money(
        'receivePayments',
        { document, payments: [{ account: accessories, amount: 50_000 }] },
        h.cashierId,
      ),
      'drawerNotYours',
    );
    await expectRefused(
      h.money('countCash', { counted: 0, drawer: accessories }, h.cashierId),
      'drawerNotYours',
    );
    await expectRefused(
      h.money(
        'moveCash',
        { kind: 'float', amount: 10_000, reason: 'Modal', drawer: accessories },
        h.cashierId,
      ),
      'drawerNotYours',
    );
    expect(await drawer(h, accessories, h.cashierId)).toBeUndefined();

    // Their own drawer works as before.
    await h.money(
      'receivePayments',
      { document, payments: [{ account: 'cash', amount: 50_000, tendered: 100_000 }] },
      h.cashierId,
    );
    expect((await drawer(h, 'cash', h.cashierId))?.expected).toBe(50_000);
  });

  test('on a visit to a store that has closed no drawer takes cash; a bank account still does', async () => {
    h = await openRepairHarness(905);
    const document = await ticket(h);
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'transfer', name: 'BCA' },
      h.ownerId,
    )) as { accountId: string };
    const visit = await openRepairHarness(
      906,
      {
        tenantId: h.tenantId,
        storeId: h.storeId,
        users: [
          h.cashierId,
          h.technicianId,
          h.technician2Id,
          h.zeroUserId,
          h.ownerId,
          h.storeOwnerId,
        ],
      },
      { homeStoreId: '0191e000-0000-7000-8000-00000000b00b', visitClosed: true },
    );
    try {
      let arrival = 1;
      for (const op of await h.ownOps()) await visit.deliverPulled(op, arrival++);
      const drawers = (await visit.moneyQuery('drawers', {}, h.ownerId)).rows as {
        usable: boolean;
      }[];
      expect(drawers.map((row) => row.usable)).toEqual([false]);
      const paid = (await visit.money(
        'receiveDebts',
        {
          receipts: [{ document, payments: [{ account: `account:${accountId}`, amount: 50_000 }] }],
        },
        h.ownerId,
      )) as { entryIds: string[] };
      expect(paid.entryIds).toHaveLength(1);
      // The server's rule holds the same line for an app that did not know.
      const op = (await visit.ownOps()).at(-1)!;
      await expectRefused(
        h.checkRule(
          { ...op, entityId: document.id, payload: { ...op.payload, account: 'cash' } },
          undefined,
          { storeClosed: () => Promise.resolve(true) },
        ),
        'drawerStoreClosed',
      );
      // Nor does it take a customer's Titipan, by account either: it could not give it back.
      await expectRefused(
        h.checkRule(
          {
            ...op,
            entityId: document.id,
            payload: {
              ...op.payload,
              document: { ...document, kind: DEPOSIT_DOCUMENT_KIND },
            },
          },
          undefined,
          { storeClosed: () => Promise.resolve(true) },
        ),
        'depositStoreClosed',
      );
    } finally {
      await visit.close();
    }
  });

  test("another store saving under a store's id never keeps it from its own main drawer", async () => {
    h = await openRepairHarness(911);
    const a = h;
    const b = await openRepairHarness(912, {
      tenantId: a.tenantId,
      storeId: '0191e000-0000-7000-8000-00000000b0b0',
      users: [
        a.cashierId,
        a.technicianId,
        a.technician2Id,
        a.zeroUserId,
        a.ownerId,
        a.storeOwnerId,
      ],
    });
    try {
      // Store A's owner saves a "drawer" whose id is store B's: A's own records allow it.
      await a.money(
        'saveAccount',
        { accountId: b.storeId, kind: 'drawer', name: 'Bukan laci B', roleIds: [CASHIER_ROLE] },
        a.ownerId,
      );
      let arrival = 1;
      for (const op of await a.ownOps()) await b.deliverPulled(op, arrival++);
      // B names its main drawer anyway, and it is B's: open to every role, by B's name.
      await b.money('saveDrawer', { drawer: 'cash', name: 'Laci depan' }, b.ownerId);
      const main = (await b.moneyQuery('drawers', {}, b.managerId)).rows[0] as {
        name: string;
        usable: boolean;
      };
      expect(main).toMatchObject({ name: 'Laci depan', usable: true });
      // Folded in either order, B keeps it.
      const saved = (await b.ownOps()).at(-1)!;
      await expect(a.checkRule(saved)).resolves.toBeUndefined();
    } finally {
      await b.close();
    }
  });

  test('limiting the main drawer keeps another role out of it too', async () => {
    h = await openRepairHarness(903);
    await h.money(
      'saveDrawer',
      { drawer: 'cash', name: 'Laci servis', roleIds: [CASHIER_ROLE] },
      h.ownerId,
    );
    const document = await ticket(h);
    await expectRefused(
      h.money(
        'receivePayments',
        { document, payments: [{ account: 'cash', amount: 20_000 }] },
        h.managerId,
      ),
      'drawerNotYours',
    );
    await h.money(
      'receivePayments',
      { document, payments: [{ account: 'cash', amount: 20_000 }] },
      h.cashierId,
    );
    const main = (await h.moneyQuery('drawers', {}, h.cashierId)).rows[0] as { name: string };
    expect(main.name).toBe('Laci servis');
  });

  test("a manager cannot cancel a payment taken into a drawer that isn't theirs", async () => {
    h = await openRepairHarness(908);
    await h.money(
      'saveDrawer',
      { drawer: 'cash', name: 'Laci servis', roleIds: [CASHIER_ROLE] },
      h.ownerId,
    );
    const document = await ticket(h);
    await h.money(
      'receivePayments',
      { document, payments: [{ account: 'cash', amount: 10_000 }] },
      h.cashierId,
    );
    const paid = (await h.moneyQuery('moneyEntries', { from: 0, to: Date.now() + 1 }, h.ownerId))
      .rows as { id: string; kind: string }[];
    const payment = paid.find((row) => row.kind === 'payment_received')!;
    await expectRefused(
      h.money('voidPayment', { entryId: payment.id, reason: 'Salah' }, h.managerId),
      'drawerNotYours',
    );
  });

  test("records of a drawer someone doesn't use stay out of what they read", async () => {
    h = await openRepairHarness(909);
    const accessories = await accessoriesDrawer(h);
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'edc', name: 'EDC Mandiri' },
      h.ownerId,
    )) as { accountId: string };
    await h.money(
      'moveCash',
      { kind: 'float', amount: 40_000, reason: 'Modal', drawer: accessories },
      h.managerId,
    );
    await h.money('moveCash', { kind: 'float', amount: 30_000, reason: 'Modal' }, h.cashierId);
    await h.money(
      'moveCash',
      {
        kind: 'transfer',
        amount: 10_000,
        reason: 'Kembalian',
        drawer: accessories,
        account: 'cash',
      },
      h.managerId,
    );
    const read = async (userId: string) =>
      (
        (await h!.moneyQuery('moneyEntries', { from: 0, to: Date.now() + 1 }, userId)).rows as {
          reason: string | null;
          subKind: string | null;
        }[]
      ).map((row) => `${row.subKind ?? ''}:${row.reason ?? ''}`);
    // The cashier sees their own float and the cash that came into their drawer, not the
    // accessories float.
    expect((await read(h.cashierId)).sort()).toEqual(['float:Modal', 'transfer:Kembalian']);
    expect(await read(h.managerId)).toHaveLength(3);
    // A payment account is not a drawer: its balance is not read as one.
    expect(await drawer(h, `account:${accountId}`, h.ownerId)).toBeUndefined();
  });

  test('the main drawer stays a drawer and stays on', async () => {
    h = await openRepairHarness(904);
    await expectRefused(
      h.money('saveDrawer', { drawer: 'cash', name: 'Laci', active: false }, h.ownerId),
      'mainDrawerStays',
    );
  });
});

describe('each drawer has its own book', () => {
  test('moves, counts and settling stay within the drawer they name', async () => {
    h = await openRepairHarness(905);
    const accessories = await accessoriesDrawer(h);
    await h.money(
      'moveCash',
      { kind: 'float', amount: 100_000, reason: 'Modal aksesoris', drawer: accessories },
      h.managerId,
    );
    await h.money(
      'moveCash',
      { kind: 'float', amount: 30_000, reason: 'Modal servis' },
      h.cashierId,
    );
    expect((await drawer(h, accessories, h.managerId))?.expected).toBe(100_000);
    expect((await drawer(h, 'cash', h.managerId))?.expected).toBe(30_000);

    // Short Rp 5.000 in the accessories drawer; the main drawer counts right.
    await h.money('countCash', { counted: 95_000, drawer: accessories }, h.managerId);
    await h.money('countCash', { counted: 30_000 }, h.cashierId);
    const accessoryCount = (await drawer(h, accessories, h.ownerId))!.counts[0]!;
    expect(accessoryCount.difference).toBe(-5_000);
    expect((await drawer(h, 'cash', h.ownerId))!.counts[0]!.difference).toBe(0);

    // The main drawer's later count does not supersede the accessories count: the owner settles it.
    await h.money(
      'adjustCash',
      { amount: -5_000, countId: accessoryCount.id, reason: 'Kurang' },
      h.ownerId,
    );
    expect((await drawer(h, accessories, h.ownerId))?.expected).toBe(95_000);
    expect((await drawer(h, 'cash', h.ownerId))?.expected).toBe(30_000);
    await expectBalancedBooks(h);
  });

  test('Pindah kas needs both drawers, and moves the cash from one book to the other', async () => {
    h = await openRepairHarness(906);
    const accessories = await accessoriesDrawer(h);
    await h.money('moveCash', { kind: 'float', amount: 50_000, reason: 'Modal' }, h.cashierId);

    // The cashier does not use the accessories drawer, so cannot push cash into it.
    await expectRefused(
      h.money(
        'moveCash',
        { kind: 'transfer', amount: 20_000, reason: 'Kembalian', account: accessories },
        h.cashierId,
      ),
      'drawerNotYours',
    );
    await expectRefused(
      h.money(
        'moveCash',
        { kind: 'transfer', amount: 20_000, reason: 'Kembalian', account: 'cash' },
        h.managerId,
      ),
      'sameDrawer',
    );
    const { entryId } = (await h.money(
      'moveCash',
      { kind: 'transfer', amount: 20_000, reason: 'Kembalian', account: accessories },
      h.managerId,
    )) as { entryId: string };
    expect((await drawer(h, 'cash', h.managerId))?.expected).toBe(30_000);
    expect((await drawer(h, accessories, h.managerId))?.expected).toBe(20_000);
    await expectBalancedBooks(h);

    // Once a count of the drawer it went to is settled, the transfer stands.
    await h.money('countCash', { counted: 19_000, drawer: accessories }, h.managerId);
    const count = (await drawer(h, accessories, h.ownerId))!.counts[0]!;
    await h.money('adjustCash', { amount: -1_000, countId: count.id, reason: 'Kurang' }, h.ownerId);
    await expectRefused(
      h.money('voidCashMove', { entryId, reason: 'Salah ketik' }, h.ownerId),
      'laterCountSettled',
    );
  });

  test('a deposit goes to a payment account, never to a drawer', async () => {
    h = await openRepairHarness(907);
    const accessories = await accessoriesDrawer(h);
    await h.money('moveCash', { kind: 'float', amount: 50_000, reason: 'Modal' }, h.ownerId);
    await expectRefused(
      h.money(
        'moveCash',
        { kind: 'deposit', amount: 20_000, reason: 'Setor', account: accessories },
        h.ownerId,
      ),
      'accountNotUsable',
    );
  });
});

describe('Posisi kas: where the store’s money sits', () => {
  type Position = {
    ref: string;
    kind: string;
    name: string | null;
    balance: number | null;
    in: number;
    out: number;
  };
  const positions = async (harness: RepairHarness, userId: string, from = 0) =>
    (await harness.moneyQuery('moneyPositions', { from, to: Date.now() + 1 }, userId))
      .rows as Position[];

  test('a closed drawer stays listed while its book holds cash, and goes once it is empty', async () => {
    const shop = await openRepairHarness(925);
    h = shop;
    const accessories = await accessoriesDrawer(shop);
    const closed = { drawer: accessories, name: 'Laci aksesori', active: false };
    await shop.money(
      'moveCash',
      { kind: 'float', amount: 80_000, reason: 'Modal', drawer: accessories },
      shop.ownerId,
    );
    await shop.money('saveDrawer', closed, shop.ownerId);
    const listed = async () =>
      (await positions(shop, shop.ownerId)).find((row) => row.ref === accessories)?.balance;
    expect(await listed()).toBe(80_000);
    await shop.money('saveDrawer', { ...closed, active: true }, shop.ownerId);
    await shop.money(
      'moveCash',
      {
        kind: 'transfer',
        amount: 80_000,
        reason: 'Pindah',
        drawer: accessories,
        account: 'cash',
      },
      shop.ownerId,
    );
    await shop.money('saveDrawer', closed, shop.ownerId);
    expect(await listed()).toBeUndefined();
  });

  test('each drawer shows its cash now; each account what it holds too, for whoever keeps the books', async () => {
    h = await openRepairHarness(921);
    const accessories = await accessoriesDrawer(h);
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'qris', name: 'QRIS BCA' },
      h.ownerId,
    )) as { accountId: string };
    const qris = `account:${accountId}`;
    const document = await ticket(h);
    await h.money(
      'receivePayments',
      {
        document,
        payments: [
          { account: 'cash', amount: 50_000 },
          { account: qris, amount: 120_000 },
        ],
      },
      h.cashierId,
    );
    await h.money(
      'moveCash',
      { kind: 'float', amount: 40_000, reason: 'Modal', drawer: accessories },
      h.managerId,
    );
    await h.money(
      'moveCash',
      {
        kind: 'expense',
        amount: 5_000,
        reason: 'Lakban',
        drawer: accessories,
        receipt: h.photo(1),
      },
      h.managerId,
    );

    const rows = await positions(h, h.ownerId);
    expect(rows.map((row) => [row.ref, row.kind, row.balance, row.in, row.out])).toEqual([
      ['cash', 'drawer', 50_000, 50_000, 0],
      [accessories, 'drawer', 35_000, 40_000, 5_000],
      [qris, 'qris', 120_000, 120_000, 0],
    ]);
    // Without the owners' book an account's balance would be wrong, so none is given.
    const manager = await positions(h, h.managerId);
    expect(manager.find((row) => row.ref === qris)?.balance).toBeNull();
    await expectBalancedBooks(h);
  });

  test('a cancelled payment moved no money, and a drawer someone does not use is not theirs to read', async () => {
    h = await openRepairHarness(922);
    const accessories = await accessoriesDrawer(h);
    const document = await ticket(h);
    await h.money(
      'receivePayments',
      { document, payments: [{ account: 'cash', amount: 30_000 }] },
      h.cashierId,
    );
    const paid = (await h.moneyQuery('moneyEntries', { from: 0, to: Date.now() + 1 }, h.ownerId))
      .rows as { id: string; kind: string }[];
    await h.money(
      'voidPayment',
      { entryId: paid.find((row) => row.kind === 'payment_received')!.id, reason: 'Salah' },
      h.ownerId,
    );
    const owner = await positions(h, h.ownerId);
    expect(owner.find((row) => row.ref === 'cash')).toMatchObject({ balance: 0, in: 0, out: 0 });
    // The Manajer reads both; the owner's closed-off drawer below stays out of a cashier's.
    expect((await positions(h, h.managerId)).map((row) => row.ref)).toContain(accessories);
    expect((await positions(h, h.cashierId)).map((row) => row.ref)).not.toContain(accessories);
  });

  test('whoever counts blind reads the accounts, never what a drawer holds or took', async () => {
    h = await openRepairHarness(924, undefined, { managerLimits: { perRecord: 0, perDay: 0 } });
    const { accountId } = (await h.money(
      'saveAccount',
      { kind: 'transfer', name: 'BCA' },
      h.ownerId,
    )) as { accountId: string };
    await h.money('moveCash', { kind: 'float', amount: 90_000, reason: 'Modal' }, h.ownerId);
    // A Manajer whose store lets them cancel nothing counts blind too.
    for (const blind of [h.cashierId, h.managerId]) {
      expect((await positions(h, blind)).map((row) => row.ref)).toEqual([`account:${accountId}`]);
    }
    expect((await positions(h, h.ownerId)).map((row) => row.ref)).toEqual([
      'cash',
      `account:${accountId}`,
    ]);
  });

  test('a settled difference reads without its amount to whoever counts blind', async () => {
    h = await openRepairHarness(925, undefined, { managerLimits: { perRecord: 0, perDay: 0 } });
    await h.money('moveCash', { kind: 'float', amount: 90_000, reason: 'Modal' }, h.ownerId);
    await h.money('countCash', { counted: 80_000, note: 'Kurang' }, h.cashierId);
    const count = (await drawer(h, 'cash', h.ownerId))!.counts[0]!;
    await h.money(
      'adjustCash',
      { countId: count.id, amount: -10_000, reason: 'Hilang' },
      h.ownerId,
    );
    const read = async (userId: string) => {
      const rows = (await h!.moneyQuery('moneyEntries', { from: 0, to: Date.now() + 1 }, userId))
        .rows as {
        kind: string;
        amount: number;
        amountHidden: boolean;
        countDifference?: number;
      }[];
      const settled = rows.find((row) => row.kind === 'cash_adjusted')!;
      const counted = rows.find((row) => row.kind === 'cash_counted')!;
      return [settled.amount, settled.amountHidden, counted.countDifference];
    };
    expect(await read(h.ownerId)).toEqual([-10_000, false, -10_000]);
    expect(await read(h.cashierId)).toEqual([0, true, undefined]);
    expect(await read(h.managerId)).toEqual([0, true, undefined]);
  });

  test('a Manajer who counts blind is not told by a refusal what the drawer holds', async () => {
    h = await openRepairHarness(926, undefined, { managerLimits: { perRecord: 0, perDay: 0 } });
    await h.money('moveCash', { kind: 'float', amount: 90_000, reason: 'Modal' }, h.ownerId);
    const take = { kind: 'withdrawal', amount: 100_000, reason: 'Setor' };
    await h.money('moveCash', take, h.managerId);
    await h.close();
    h = await openRepairHarness(927);
    await h.money('moveCash', { kind: 'float', amount: 90_000, reason: 'Modal' }, h.ownerId);
    await expectRefused(h.money('moveCash', take, h.managerId), 'moveAboveDrawer');
  });

  test('money in and out is read over the period asked for', async () => {
    h = await openRepairHarness(923);
    await h.money('moveCash', { kind: 'float', amount: 20_000, reason: 'Modal' }, h.cashierId);
    const later = Date.now() + 1;
    const rows = await positions(h, h.ownerId, later);
    // Nothing moved in the period, yet the drawer still holds its cash.
    expect(rows[0]).toMatchObject({ ref: 'cash', balance: 20_000, in: 0, out: 0 });
  });
});

describe('an adjustment names the drawer that was counted', () => {
  test('one naming another drawer is refused, so it cannot correct a drawer nobody counted', async () => {
    h = await openRepairHarness(911);
    const accessories = await accessoriesDrawer(h);
    const float = { kind: 'float', amount: 1_000, reason: 'Modal', drawer: accessories };
    await h.money('moveCash', float, h.ownerId);
    await h.money('countCash', { counted: 20_000, drawer: accessories }, h.managerId);
    const count = (await drawer(h, accessories, h.ownerId))!.counts[0]!;
    await h.money('adjustCash', { amount: 19_000, countId: count.id, reason: 'Lebih' }, h.ownerId);
    const ops = await h.ownOps();
    const adjusted = ops.find((op) => op.type === 'money.cash_adjusted')!;
    expect(adjusted.payload).toMatchObject({ drawer: accessories });

    // Judged on records that have the count but not this adjustment yet.
    const judge = await openRepairHarness(912, {
      tenantId: h.tenantId,
      storeId: h.storeId,
      users: [
        h.cashierId,
        h.technicianId,
        h.technician2Id,
        h.zeroUserId,
        h.ownerId,
        h.storeOwnerId,
      ],
    });
    try {
      let arrival = 1;
      for (const op of ops) if (op !== adjusted) await judge.deliverPulled(op, arrival++);
      await judge.checkRule(adjusted);
      await expectRefused(
        judge.checkRule({ ...adjusted, payload: { ...adjusted.payload, drawer: 'cash' } }),
        'countNotFound',
      );
    } finally {
      await judge.close();
    }
  });
});

describe('money through a bank account', () => {
  async function bank(harness: RepairHarness): Promise<string> {
    const { accountId } = (await harness.money(
      'saveAccount',
      { kind: 'transfer', name: 'BCA Toko' },
      harness.ownerId,
    )) as { accountId: string };
    return `account:${accountId}`;
  }
  const entries = async (harness: RepairHarness, userId: string) =>
    (await harness.moneyQuery('moneyEntries', { from: 0, to: Date.now() + 1 }, userId)).rows as {
      id: string;
      kind: string;
      drawer: string | null;
    }[];

  test('an owner pays a cost from the bank: the account pays, no drawer does', async () => {
    h = await openRepairHarness(931);
    const bca = await bank(h);
    await h.money('moveCash', { kind: 'float', amount: 50_000, reason: 'Modal' }, h.ownerId);
    await h.money(
      'moveCash',
      {
        kind: 'expense',
        amount: 300_000,
        reason: 'Listrik',
        drawer: bca,
        category: null,
        receipt: h.photo(1),
      },
      h.ownerId,
    );
    await h.money(
      'moveCash',
      { kind: 'income', amount: 75_000, reason: 'Sewa etalase', drawer: bca, category: null },
      h.ownerId,
    );
    // More than the drawer holds, yet nothing left the drawer.
    expect((await drawer(h, 'cash', h.ownerId))?.expected).toBe(50_000);
    const rows = (await h.moneyQuery('moneyPositions', { from: 0, to: Date.now() + 1 }, h.ownerId))
      .rows as { ref: string; in: number; out: number }[];
    expect(rows.find((row) => row.ref === bca)).toMatchObject({ in: 75_000, out: 300_000 });
    await expectBalancedBooks(h);

    // An owner takes it back like any cash move.
    const cost = (await entries(h, h.ownerId)).find((row) => row.drawer === bca)!;
    await h.money('voidCashMove', { entryId: cost.id, reason: 'Salah catat' }, h.ownerId);
    await expectBalancedBooks(h);
  });

  test('the owner takes money from the bank and puts money in: no drawer moves, and it is no income', async () => {
    const harness = (h = await openRepairHarness(934));
    const bca = await bank(harness);
    const move = (kind: string, amount: number, reason: string, userId: string) =>
      harness.money('moveCash', { kind, amount, reason, drawer: bca }, userId);
    await move('float', 5_000_000, 'Tambah modal', h.ownerId);
    await move('withdrawal', 2_000_000, 'Untuk keluarga', h.ownerId);
    expect((await drawer(h, 'cash', h.ownerId))?.expected).toBe(0);
    const rows = (await h.moneyQuery('moneyPositions', { from: 0, to: Date.now() + 1 }, h.ownerId))
      .rows as { ref: string; in: number; out: number }[];
    expect(rows.find((row) => row.ref === bca)).toMatchObject({ in: 5_000_000, out: 2_000_000 });
    const lines = await h.db
      .selectFrom('moneyOwnerLines')
      .select(['account', 'debit', 'credit'])
      .where('account', 'like', 'owner_%')
      .orderBy('account')
      .execute();
    expect(lines).toEqual([
      { account: 'owner_capital', debit: 0, credit: 5_000_000 },
      { account: 'owner_draw', debit: 2_000_000, credit: 0 },
    ]);
    // The owners' book alone has it: no store device is sent a trace.
    expect(await h.db.selectFrom('moneyEntries').selectAll().execute()).toEqual([]);
    expect(await h.db.selectFrom('moneyLines').selectAll().execute()).toEqual([]);
    await expectBalancedBooks(h);
    // Only for those who keep the accounts.
    await expect(move('withdrawal', 10_000, 'Ambil', h.managerId)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });

  test('staff cannot record money through an account, nor read the owners’ records of it', async () => {
    h = await openRepairHarness(932);
    const bca = await bank(h);
    for (const userId of [h.cashierId, h.managerId]) {
      await expectRefused(
        h.money(
          'moveCash',
          { kind: 'expense', amount: 10_000, reason: 'Makan', drawer: bca, category: null },
          userId,
        ),
        'accountMoneyNotAllowed',
      );
    }
    await h.money(
      'moveCash',
      {
        kind: 'expense',
        amount: 300_000,
        reason: 'Gaji',
        drawer: bca,
        category: null,
        receipt: h.photo(1),
      },
      h.ownerId,
    );
    expect((await entries(h, h.ownerId)).some((row) => row.drawer === bca)).toBe(true);
    expect((await entries(h, h.managerId)).some((row) => row.drawer === bca)).toBe(false);
    // Nor does Posisi kas tell them that something left the account.
    const out = async (userId: string) =>
      (
        (await h!.moneyQuery('moneyPositions', { from: 0, to: Date.now() + 1 }, userId)).rows as {
          ref: string;
          out: number;
        }[]
      ).find((row) => row.ref === bca)?.out;
    expect(await out(h.ownerId)).toBe(300_000);
    expect(await out(h.managerId)).toBe(0);
    expect(await out(h.cashierId)).toBe(0);
  });

  test('money to the bank leaves a drawer, and only a bank account pays or takes in money', async () => {
    h = await openRepairHarness(933);
    const bca = await bank(h);
    await expectRefused(
      h.money(
        'moveCash',
        { kind: 'deposit', amount: 10_000, reason: 'Setor', drawer: bca },
        h.ownerId,
      ),
      'moveAboveDrawer',
    );
    // QRIS and card machines only take customers' payments: nothing is paid out of them.
    const { accountId: qrisId } = (await h.money(
      'saveAccount',
      { kind: 'qris', name: 'QRIS BCA' },
      h.ownerId,
    )) as { accountId: string };
    await expectRefused(
      h.money(
        'moveCash',
        {
          kind: 'expense',
          amount: 10_000,
          reason: 'Biaya MDR',
          drawer: `account:${qrisId}`,
          category: null,
        },
        h.ownerId,
      ),
      'accountNotUsable',
    );
    await expectRefused(
      h.money(
        'moveCash',
        {
          kind: 'expense',
          amount: 10_000,
          reason: 'Makan',
          drawer: 'account:00000000-0000-7000-8000-000000000000',
          category: null,
        },
        h.ownerId,
      ),
      'accountNotUsable',
    );
  });
});
