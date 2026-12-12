// @vitest-environment node
// Titipan (a customer's money left with the store) walked at random by two counter PCs, each the
// real offline core over a real server, each losing the internet in turns. Regulars leave money in
// cash, buy from it, take part of it back in cash, and bring back a piece they paid for from it, whose
// price goes back to their Titipan. Each PC offers only what it can see is left. Whatever the
// interleaving, once both are online and synced:
// - nothing either PC sent is refused (money handed over or goods gone are facts);
// - every PC reads each customer's Titipan, or what they owe once two PCs spent the same money,
//   as the walk handed it over;
// - the drawer holds the cash that came in less what went back, and the server's books balance.
// Env: TITIPAN_WALK_SEED (default 7101), TITIPAN_WALK_STEPS (default 40).
import { mulberry32 } from '@bolusi/test-support';
import { sql } from 'kysely';
import { afterAll, beforeAll, expect, test } from 'vitest';

import {
  act,
  approve,
  type Device,
  JourneyRig,
  OWNER_APPROVAL,
  read,
  settle,
  signIn,
  waitForPeople,
} from './journey-kit.js';

const SEED = Number(process.env['TITIPAN_WALK_SEED'] ?? 7101);
const STEPS = Number(process.env['TITIPAN_WALK_STEPS'] ?? 40);
const PRICE = 25_000;

const rig = new JourneyRig();

beforeAll(() => rig.start(), 120_000);
afterAll(() => rig.close());

interface Sold {
  readonly saleId: string;
  readonly saleNumber: string;
  readonly customerId: string;
  readonly device: Device;
  /** Pieces paid from Titipan not yet brought back. */
  left: number;
}

test('Titipan spent, taken back and returned on two PCs offline ends as the money handed over', async () => {
  const { lane, running } = rig;
  const owner = lane.ownerUserId;
  const prng = mulberry32(SEED);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(prng() * items.length)]!;

  const front = await rig.openDevice('PC Kasir');
  await signIn(front, owner, lane.pin);
  await settle(front);
  await front.call('approvalPin.set', owner, OWNER_APPROVAL, {
    kind: 'password',
    password: lane.oneTimePassword,
  });
  expect(await approve(front)).toBe('opened');
  const { itemId: glass } = (await act(front, 'inventory')('addItem', {
    name: 'Tempered glass 9D',
    code: null,
    fits: [],
  })) as { itemId: string };
  await act(front, 'inventory')('countStock', {
    counts: [{ itemId: glass, counted: 1000 }],
    note: null,
  });
  const categories = await read(front, 'sales', 'priceCategories', {});
  const umum = categories.find((row) => row['isUmum'] === true) ?? categories[0]!;
  await act(front, 'sales')('setPrices', {
    itemId: glass,
    prices: [{ categoryId: umum['id'], price: PRICE }],
  });
  const customers: string[] = [];
  for (const [name, phone] of [
    ['Yakobus Mandowen', '0813-4455-6677'],
    ['Ruth Wanma', '0812-9988-7766'],
  ] as const) {
    const { customerId } = (await act(front, 'sales')('addSaleCustomer', { name, phone })) as {
      customerId: string;
    };
    customers.push(customerId);
  }
  await settle(front);

  const back = await rig.openDevice('PC Belakang');
  await waitForPeople(back);
  await settle(back);
  await signIn(back, owner, lane.pin);
  await settle(back);
  // Giving money back is a decision: each PC opens the owner's approval PIN while online.
  expect(await approve(back)).toBe('opened');
  const devices = [front, back];
  const online = new Map(devices.map((device) => [device, true]));

  // What each customer has (below zero: owes), and the cash in the drawer, as handed over.
  const net = new Map(customers.map((id) => [id, 0]));
  let cash = 0;
  const sold: Sold[] = [];
  const path: string[] = [];
  const why = () => `seed ${SEED}: ${path.join(' > ')}`;
  const terms = async (device: Device, customerId: string) =>
    (await read(device, 'sales', 'customerTerms', { customerIds: [customerId] }))[0]!;
  const deposit = (id: string) => ({ kind: 'customer_deposit', id, label: 'Titipan' });

  /** The PC's own check refusing what changed under the screen (a pull landed between reading and
   *  saving): nothing was recorded, so nothing was handed over. */
  const shownStale = (error: unknown) => String(error).includes('money.refusal.aboveDeposit');
  for (let step = 0; step < STEPS; step += 1) {
    try {
      await walkStep();
    } catch (error) {
      throw new Error(`${why()} :: ${String(error)}`);
    }
  }
  async function walkStep() {
    const device = pick(devices);
    const customerId = pick(customers);
    const who = `${device.name === front.name ? 'F' : 'B'}${online.get(device) === true ? '' : '~'}`;
    const seen = Number((await terms(device, customerId))['deposit'] ?? 0);
    const roll = prng();
    if (roll < 0.25) {
      const amount = 10_000 * (1 + Math.floor(prng() * 20));
      await act(device, 'money')('receivePayments', {
        document: deposit(customerId),
        payments: [{ account: 'cash', amount, tendered: amount }],
      });
      net.set(customerId, net.get(customerId)! + amount);
      cash += amount;
      path.push(`${who} in ${amount}`);
    } else if (roll < 0.5) {
      const most = Math.floor(seen / PRICE);
      if (most === 0) return;
      const qty = 1 + Math.floor(prng() * Math.min(most, 3));
      const sale = (await act(device, 'sales')('recordSale', {
        customerId,
        lines: [{ itemId: glass, qty }],
        payments: [{ account: 'customer_deposits', amount: qty * PRICE, depositOf: customerId }],
      }).catch((error: unknown) => {
        if (shownStale(error)) return null;
        throw error;
      })) as { saleId: string; saleNumber: string } | null;
      if (sale === null) return void path.push(`${who} buy refused`);
      sold.push({ ...sale, customerId, device, left: qty });
      net.set(customerId, net.get(customerId)! - qty * PRICE);
      path.push(`${who} buy ${qty * PRICE}`);
    } else if (roll < 0.65) {
      if (seen < 5_000) return;
      const amount = 5_000 * (1 + Math.floor(prng() * Math.floor(seen / 5_000)));
      const given = await act(device, 'money')('refund', {
        document: deposit(customerId),
        account: 'cash',
        amount,
        reason: 'Diambil pelanggan',
        reference: null,
      }).then(
        () => true,
        (error: unknown) => {
          if (shownStale(error)) return false;
          throw error;
        },
      );
      if (!given) return void path.push(`${who} back refused`);
      net.set(customerId, net.get(customerId)! - amount);
      cash -= amount;
      path.push(`${who} back ${amount}`);
    } else if (roll < 0.75) {
      // A piece comes back to the PC that sold it, and its price goes back to the Titipan.
      const mine = sold.filter((sale) => sale.device === device && sale.left > 0);
      if (mine.length === 0) return;
      const sale = pick(mine);
      await act(device, 'sales')('returnSale', {
        saleId: sale.saleId,
        reason: 'Tidak cocok',
        lines: [{ itemId: glass, qty: 1, damaged: false }],
      });
      await act(device, 'money')('refund', {
        document: { kind: 'sales.sale', id: sale.saleId, label: sale.saleNumber },
        account: 'customer_deposits',
        amount: PRICE,
        reason: 'Retur barang',
        reference: null,
      });
      sale.left -= 1;
      net.set(sale.customerId, net.get(sale.customerId)! + PRICE);
      path.push(`${who} return ${sale.saleNumber}`);
    } else if (roll < 0.9) {
      const now = !online.get(device)!;
      await device.setOnline(now);
      online.set(device, now);
      path.push(`${who} ${now ? 'online' : 'offline'}`);
    } else {
      for (const each of devices) if (online.get(each) === true) await settle(each);
      path.push('sync');
    }
  }

  for (const device of devices) {
    await device.setOnline(true);
    online.set(device, true);
  }
  for (let round = 0; round < 2; round += 1) for (const device of devices) await settle(device);

  // ── Nothing was refused ─────────────────────────────────────────────────────────────────────
  const db = running.server.db;
  const refused = await sql<{ op: string; code: string; reason: string }>`
    SELECT type AS op, code, reason FROM refused_operations WHERE tenant_id = ${lane.tenantId}
  `.execute(db);
  expect(refused.rows, why()).toEqual([]);
  for (const device of devices) {
    const sync = (await device.state()).sync!;
    expect(
      { device: device.name, rejected: sync.rejected, quarantined: sync.quarantined },
      why(),
    ).toEqual({ device: device.name, rejected: [], quarantined: [] });
  }

  // Each PC's pulls are recorded, so what it could have known is judged by what it pulled.
  const cursors = await sql<{ cursor: string }>`
    SELECT last_pull_cursor::text AS cursor FROM devices
    WHERE tenant_id = ${lane.tenantId} AND kind = 'member'
  `.execute(db);
  expect(cursors.rows.length).toBeGreaterThanOrEqual(2);
  for (const row of cursors.rows) expect(Number(row.cursor)).toBeGreaterThan(0);

  // ── Every PC reads each Titipan, or what is owed, and the drawer as handed over ─────────────
  for (const device of devices) {
    for (const customerId of customers) {
      const left = net.get(customerId)!;
      expect(
        { device: device.name, customerId, ...(await terms(device, customerId)) },
        why(),
      ).toMatchObject({
        device: device.name,
        customerId,
        deposit: Math.max(0, left),
        bonOwed: Math.max(0, -left),
      });
    }
    expect(
      {
        device: device.name,
        drawer: (await read(device, 'money', 'cashDrawer', {}))[0]?.['expected'] ?? 0,
      },
      why(),
    ).toEqual({ device: device.name, drawer: cash });
  }

  // ── The server's books balance, with the drawer's cash and what customers have left ─────────
  const books = await sql<{ net: string; cash: string | null; deposit: string | null }>`
    SELECT sum(debit - credit)::text AS net,
           sum(debit - credit) FILTER (WHERE account = 'cash')::text AS cash,
           sum(credit - debit) FILTER (
             WHERE account = 'receivable' AND document_kind = 'customer_deposit'
           )::text AS deposit
    FROM money_lines WHERE tenant_id = ${lane.tenantId}
  `.execute(db);
  const held = [...net.values()].reduce((sum, value) => sum + value, 0);
  expect(
    {
      net: books.rows[0]!.net,
      cash: Number(books.rows[0]!.cash ?? 0),
      deposit: Number(books.rows[0]!.deposit ?? 0),
    },
    why(),
  ).toEqual({ net: '0', cash, deposit: held });
}, 900_000);
