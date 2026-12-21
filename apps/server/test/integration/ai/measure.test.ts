// The business catalog over HTTP (docs/ai.md): figures only from named measures, counted by store
// day (WIT), and only over the stores where the person may both ask AI and read what is counted.
import {
  AI_VOICE_MAX_BYTES,
  AskEvent,
  type AskRes,
  type ConversationRes,
  type MeasureRes,
  type OverviewRes,
  type ReportRes,
  type SummaryRes,
} from '@bolusi/schemas';
import { afterEach, beforeEach, expect, test } from 'vitest';

import type { AskPlan } from '../../../src/ai/ask.js';
import type { AiGateway, AiRequest } from '../../../src/ai/gateway.js';
import { runNightlyLook } from '../../../src/ai/look.js';
import { permissionRegistry } from '../../../src/identity/permissions.js';
import { uuidv7 } from '../../../src/uuidv7.js';
import { grantRole } from '../oplog/helpers.js';
import {
  asPerson,
  makeIdentityHarness,
  provision,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../../helpers/identity-app.js';

let h: IdentityHarness;
let calls: AiRequest<unknown>[];
let plan: AskPlan;
beforeEach(async () => {
  calls = [];
  plan = { queries: [], cannot: null, clarify: null, cost: null, order: null, message: null };
  // The plan call asks for JSON; the answer call is plain text, worded from what it was given.
  const ai: AiGateway = {
    async run(_caller, feature, request, options) {
      calls.push(request as AiRequest<unknown>);
      if (feature === 'voice') {
        return {
          value: request.parse('{"text":"  Berapa servisan   masuk hari ini? "}', []) as never,
          model: 'gemini-3.1-flash-lite',
          costMilliRp: 300,
        };
      }
      expect(feature).toBe('assistant');
      if (request.jsonSchema === undefined) {
        // The answer is written as text, the follow-ups after a line of dashes; it streams.
        const reply = 'Jawaban.\n---\n- Bagaimana dengan bulan lalu?';
        options?.onText?.('Jawa');
        options?.onText?.('Jawaban.\n--');
        options?.onText?.(reply);
        return {
          value: request.parse(reply, []) as never,
          model: 'qwen3.7-plus',
          costMilliRp: 500,
        };
      }
      return { value: plan as never, model: 'qwen3.7-plus', costMilliRp: 500 };
    },
  };
  h = await makeIdentityHarness({ deps: () => ({ ai }) });
});
afterEach(async () => {
  await h.close();
});

/** 30 Nov 2026, 10.00 WIT, and the store days either side of it. */
const NOV30 = Date.UTC(2026, 10, 30, 1);
const HOUR = 3_600_000;

async function setup() {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['Sorong Kota', 'Sentani'],
    ownerName: 'O',
    ownerLogin: `o-${Math.random()}`,
  });
  const [storeA, storeB] = p.storeIds as [string, string];
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const manager = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'M',
    storeIds: [storeA],
    roleKeys: ['manager'],
  });
  const cashier = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'K',
    storeIds: [storeA],
    roleKeys: ['cashier'],
  });
  return { p, storeA, storeB, device, manager, cashier };
}

async function ticket(
  tenantId: string,
  storeId: string,
  by: string,
  createdAt: number,
  over: {
    technicianId?: string;
    returnedAt?: number;
    cancelledAt?: number;
    deviceBrand?: string;
    outcome?: string;
  } = {},
) {
  await h.idb.db
    .insertInto('repairTickets')
    .values({
      id: uuidv7(createdAt),
      tenantId,
      storeId,
      ticketNumber: `K-${String(Math.random()).slice(2, 8)}`,
      customerId: uuidv7(createdAt),
      deviceBrand: over.deviceBrand ?? 'Samsung',
      deviceModel: 'A55',
      deviceColor: 'Hitam',
      complaint: 'LCD',
      intakeNotes: '',
      checklistJson: '[]',
      peripheralsJson: '[]',
      location: 'in_store',
      outcome: over.outcome ?? 'in_progress',
      quoteTotal: '0',
      createdAt: String(createdAt),
      createdBy: by,
      updatedAt: String(createdAt),
      technicianId: over.technicianId ?? null,
      returnedAt: over.returnedAt === undefined ? null : String(over.returnedAt),
      cancelledAt: over.cancelledAt === undefined ? null : String(over.cancelledAt),
    })
    .execute();
}

async function payment(
  tenantId: string,
  storeId: string,
  by: string,
  at: number,
  amount: number,
  account: string | null = null,
) {
  await h.idb.db
    .insertInto('moneyEntries')
    .values({
      id: uuidv7(at),
      tenantId,
      storeId,
      kind: 'payment_received',
      amount: String(amount),
      account,
      createdAt: String(at),
      createdBy: by,
    })
    .execute();
}

async function measure(token: string, userId: string, body: Record<string, unknown>) {
  const res = await h.app.request('http://srv.test/v1/ai/measure', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(await asPerson(h, token, userId)),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as MeasureRes };
}

test('servisan are counted by store day, in the stores the person may read', async () => {
  const { p, storeA, storeB, device, manager } = await setup();
  // 30 Nov at 10.00 and 23.30 WIT, 1 Dec at 00.30 WIT (still 30 Nov in UTC), and one in Sentani.
  await ticket(p.tenantId, storeA, manager, NOV30, { technicianId: manager });
  await ticket(p.tenantId, storeA, manager, NOV30 + 13.5 * HOUR);
  await ticket(p.tenantId, storeA, manager, NOV30 + 14.5 * HOUR, {
    returnedAt: NOV30 + 15 * HOUR,
  });
  await ticket(p.tenantId, storeB, p.ownerUserId, NOV30);

  const days = await measure(device.token, manager, {
    measure: 'repair.received',
    from: '2026-11-30',
    to: '2026-12-01',
    by: 'day',
  });
  expect(days.status).toBe(200);
  // The manager works in Sorong Kota only: Sentani's servisan are not theirs to count.
  expect(days.body.stores.map((store) => store.name)).toStrictEqual(['Sorong Kota']);
  expect(days.body.rows).toStrictEqual([
    { key: '2026-11-30', label: '2026-11-30', value: 2 },
    { key: '2026-12-01', label: '2026-12-01', value: 1 },
  ]);
  expect(days.body.total).toBe(3);

  const byTech = await measure(device.token, manager, {
    measure: 'repair.received',
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'technician',
  });
  expect(byTech.body.rows).toStrictEqual([
    { key: '', label: 'Belum ada teknisi', value: 1 },
    { key: manager, label: 'M', value: 1 },
  ]);

  // The owner reads both stores.
  const owner = await measure(device.token, p.ownerUserId, {
    measure: 'repair.received',
    from: '2026-11-30',
    to: '2026-12-01',
    by: 'store',
  });
  expect(owner.body.rows.map((row) => [row.label, row.value])).toStrictEqual([
    ['Sorong Kota', 3],
    ['Sentani', 1],
  ]);

  // Asking for a store the person may not read is refused, not quietly narrowed.
  const refused = await measure(device.token, manager, {
    measure: 'repair.received',
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'total',
    storeIds: [storeB],
  });
  expect(refused.status).toBe(403);
});

test('a Gudang keeps no servisan: its stock is counted, servisan figures leave it out', async () => {
  const { p, storeA, storeB, device } = await setup();
  await h.idb.db
    .updateTable('stores')
    .set({ kind: 'warehouse' })
    .where('id', '=', storeB)
    .execute();
  await ticket(p.tenantId, storeA, p.ownerUserId, NOV30);

  const servisan = await measure(device.token, p.ownerUserId, {
    measure: 'repair.received',
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'store',
  });
  expect(servisan.body.stores.map((store) => store.name)).toStrictEqual(['Sorong Kota']);
  // Asked for the Gudang alone, there is nothing to count rather than a zero.
  const atGudang = await measure(device.token, p.ownerUserId, {
    measure: 'repair.received',
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'total',
    storeIds: [storeB],
  });
  expect(atGudang.body).toMatchObject({ stores: [], total: 0 });

  const payments = await measure(device.token, p.ownerUserId, {
    measure: 'money.payments',
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'store',
  });
  expect(payments.body.stores.map((store) => store.name).sort()).toStrictEqual([
    'Sentani',
    'Sorong Kota',
  ]);
});

test('payments add up without voided ones; the counter may not ask', async () => {
  const { p, storeA, device, manager, cashier } = await setup();
  await payment(p.tenantId, storeA, cashier, NOV30, 150_000);
  await payment(p.tenantId, storeA, cashier, NOV30 + HOUR, 50_000);
  // A sale paid from a customer's Titipan brings no new money in.
  await payment(p.tenantId, storeA, cashier, NOV30 + HOUR, 85_000, 'customer_deposits');
  await h.idb.db
    .updateTable('moneyEntries')
    .set({ voidedAt: String(NOV30 + 2 * HOUR), voidedBy: p.ownerUserId })
    .where('amount', '=', '50000')
    .execute();

  const total = await measure(device.token, manager, {
    measure: 'money.payments',
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'total',
  });
  expect(total.body).toMatchObject({ unit: 'rupiah', total: 150_000 });
  expect(total.body.rows).toStrictEqual([{ key: '', label: 'Total', value: 150_000 }]);

  // Money has no technician; a range too long, or the counter without "Tanya AI", is refused.
  const bad = await measure(device.token, manager, {
    measure: 'money.payments',
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'technician',
  });
  expect(bad.status).toBe(422);
  const long = await measure(device.token, manager, {
    measure: 'money.payments',
    from: '2024-01-01',
    to: '2026-11-30',
    by: 'total',
  });
  expect(long.status).toBe(422);
  const counter = await measure(device.token, cashier, {
    measure: 'money.payments',
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'total',
  });
  expect(counter.status).toBe(403);
});

async function ask(token: string, userId: string, question: string) {
  const res = await h.app.request('http://srv.test/v1/ai/ask', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(await asPerson(h, token, userId)),
    },
    body: JSON.stringify({ question }),
  });
  return { status: res.status, body: (await res.json()) as AskRes };
}

test('a question is answered from the measures the server counted, as the person', async () => {
  const { p, storeA, storeB, device, manager } = await setup();
  await ticket(p.tenantId, storeA, manager, NOV30);
  await ticket(p.tenantId, storeB, p.ownerUserId, NOV30);
  // The model asks for both stores; the manager may count only their own.
  plan = {
    queries: [
      {
        measure: 'repair.received',
        from: '2026-11-30',
        to: '2026-11-30',
        by: 'store',
        storeIds: null,
        filter: null,
      },
      {
        measure: 'repair.received',
        from: '2026-11-30',
        to: '2026-11-30',
        by: 'total',
        storeIds: [storeB],
        filter: null,
      },
      {
        measure: 'repair.received',
        from: 'kemarin',
        to: '2026-11-30',
        by: 'total',
        storeIds: null,
        filter: null,
      },
    ],
    cannot: null,
    clarify: null,
    cost: null,
    order: null,
    message: null,
  };
  const res = await ask(device.token, manager, 'Berapa servisan masuk hari ini?');
  expect(res.status).toBe(200);
  expect(res.body.answer).toBe('Jawaban.');
  // Only the query the manager may ask, well formed, was counted.
  expect(res.body.results).toHaveLength(1);
  expect(res.body.results[0]).toMatchObject({ total: 1, stores: [{ name: 'Sorong Kota' }] });
  expect(calls).toHaveLength(2);
  // The plan saw only the manager's store; the answer saw only the counted figures.
  expect(calls[0]!.system).toContain('Sorong Kota');
  expect(calls[0]!.system).not.toContain('Sentani');
  expect(calls[1]!.system).toContain('"total":1');
});

test('a question asked for a stream tells each step, the answer as it is written, then all of it', async () => {
  const { p, storeA, device, manager } = await setup();
  await ticket(p.tenantId, storeA, manager, NOV30);
  plan = {
    queries: [
      {
        measure: 'repair.received',
        from: '2026-11-30',
        to: '2026-11-30',
        by: 'total',
        storeIds: null,
        filter: null,
      },
    ],
    cannot: null,
    clarify: null,
    cost: null,
    order: null,
    message: null,
  };
  const res = await h.app.request('http://srv.test/v1/ai/ask', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      Authorization: `Bearer ${device.token}`,
      ...(await asPerson(h, device.token, manager)),
    },
    body: JSON.stringify({ question: 'Berapa servisan masuk hari ini?' }),
  });
  expect(res.status).toBe(200);
  expect(res.headers.get('Content-Type')).toContain('text/event-stream');
  const events = (await res.text())
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => AskEvent.parse(JSON.parse(line.slice(5))));
  expect(events.slice(0, 3)).toStrictEqual([
    { type: 'step', step: { kind: 'planning' } },
    { type: 'step', step: { kind: 'counting', measures: ['repair.received'] } },
    { type: 'step', step: { kind: 'writing' } },
  ]);
  // Only the answer is shown as it comes: never the dashes, nor the follow-ups after them.
  expect(events.filter((event) => event.type === 'text')).toStrictEqual([
    { type: 'text', text: 'Jawa' },
    { type: 'text', text: 'Jawaban.' },
  ]);
  const done = events.at(-1);
  expect(done?.type).toBe('done');
  expect(done?.type === 'done' ? done.res : null).toMatchObject({
    answer: 'Jawaban.',
    followUps: ['Bagaimana dengan bulan lalu?'],
    results: [{ total: 1 }],
  });
});

test('a question no measure answers says so without a second call; the counter may not ask', async () => {
  const { device, manager, cashier } = await setup();
  plan = {
    queries: [],
    cannot: 'Stok belum bisa ditanyakan.',
    clarify: null,
    cost: null,
    order: null,
    message: null,
  };
  const res = await ask(device.token, manager, 'Stok LCD berapa?');
  expect(res.body).toStrictEqual({
    answer: 'Stok belum bisa ditanyakan.',
    results: [],
    today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    conversationId: expect.any(String),
    turnId: expect.any(String),
    followUps: [],
  });
  expect(calls).toHaveLength(1);
  expect((await ask(device.token, cashier, 'Berapa omzet?')).status).toBe(403);
});

async function cashMove(
  tenantId: string,
  storeId: string,
  by: string,
  at: number,
  amount: number,
  subKind: 'expense' | 'income',
  category: string | null,
  drawer: string | null = null,
) {
  await h.idb.db
    .insertInto('moneyEntries')
    .values({
      id: uuidv7(at),
      tenantId,
      storeId,
      kind: 'cash_moved',
      subKind,
      category,
      drawer,
      amount: String(amount),
      createdAt: String(at),
      createdBy: by,
    })
    .execute();
}

test('store costs and other income add up by category, named as Kas names them', async () => {
  const { p, storeA, device, manager, cashier } = await setup();
  await cashMove(p.tenantId, storeA, cashier, NOV30, 20_000, 'expense', 'transport');
  await cashMove(p.tenantId, storeA, cashier, NOV30 + HOUR, 30_000, 'expense', 'transport');
  await cashMove(p.tenantId, storeA, cashier, NOV30 + 2 * HOUR, 15_000, 'expense', null);
  await cashMove(p.tenantId, storeA, cashier, NOV30 + 3 * HOUR, 40_000, 'income', 'scrap');
  // The owner renamed one category: its rows read as the owner typed it.
  await h.idb.db
    .insertInto('moneyCategories')
    .values({
      tenantId: p.tenantId,
      kind: 'income',
      itemsJson: JSON.stringify([{ id: 'scrap', name: 'Jual LCD bekas', active: true }]),
      updatedAt: String(NOV30),
      updatedBy: p.ownerUserId,
    })
    .execute();

  const costs = await measure(device.token, manager, {
    measure: 'money.costs',
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'category',
  });
  expect(costs.status).toBe(200);
  expect(costs.body).toMatchObject({ unit: 'rupiah', total: 65_000 });
  expect(costs.body.rows).toStrictEqual([
    { key: 'transport', label: 'Bensin & transportasi', value: 50_000 },
    { key: '', label: 'Lainnya', value: 15_000 },
  ]);

  const income = await measure(device.token, manager, {
    measure: 'money.income',
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'category',
  });
  expect(income.body.rows).toStrictEqual([
    { key: 'scrap', label: 'Jual LCD bekas', value: 40_000 },
  ]);
  // Costs are not a customer's payment, nor the other way round.
  const payments = await measure(device.token, manager, {
    measure: 'money.payments',
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'total',
  });
  expect(payments.body.total).toBe(0);
});

test('a cost or income through a bank account counts only for those who may record one', async () => {
  const { p, storeA, device, manager, cashier } = await setup();
  await cashMove(p.tenantId, storeA, cashier, NOV30, 20_000, 'expense', 'transport', 'cash');
  await cashMove(
    p.tenantId,
    storeA,
    p.ownerUserId,
    NOV30 + HOUR,
    70_000,
    'expense',
    null,
    'account:bank-bca',
  );
  await cashMove(
    p.tenantId,
    storeA,
    p.ownerUserId,
    NOV30 + 2 * HOUR,
    9_000,
    'income',
    null,
    'account:bank-bca',
  );
  const body = { from: '2026-11-30', to: '2026-11-30', by: 'total' } as const;

  const managerCosts = await measure(device.token, manager, { measure: 'money.costs', ...body });
  expect(managerCosts.body.total).toBe(20_000);
  const managerIncome = await measure(device.token, manager, { measure: 'money.income', ...body });
  expect(managerIncome.body.total).toBe(0);

  const ownerCosts = await measure(device.token, p.ownerUserId, {
    measure: 'money.costs',
    ...body,
  });
  expect(ownerCosts.body.total).toBe(90_000);
  const ownerIncome = await measure(device.token, p.ownerUserId, {
    measure: 'money.income',
    ...body,
  });
  expect(ownerIncome.body.total).toBe(9_000);
});

test('parts used count what was taken less what came back, by part', async () => {
  const { p, storeA, device, manager, cashier } = await setup();
  const item = async (name: string) => {
    const id = uuidv7(NOV30 + Math.floor(Math.random() * 1000));
    await h.idb.db
      .insertInto('inventoryItems')
      .values({
        id,
        tenantId: p.tenantId,
        name,
        nameAuto: 0,
        archived: 0,
        fieldValues: '{}',
        createdAt: String(NOV30),
        createdBy: p.ownerUserId,
        updatedAt: String(NOV30),
        updatedBy: p.ownerUserId,
      })
      .execute();
    return id;
  };
  const lcd = await item('LCD iPhone 11');
  const battery = await item('Baterai Samsung A55');
  let n = 0;
  const move = (itemId: string, kind: string, qty: number) =>
    h.idb.db
      .insertInto('inventoryMovements')
      .values({
        id: uuidv7(NOV30 + (n += 1)),
        tenantId: p.tenantId,
        storeId: storeA,
        itemId,
        kind,
        qty,
        at: String(NOV30 + n * HOUR),
        userId: manager,
        useKind: kind === 'received' ? null : 'repair_ticket',
        useId: kind === 'received' ? null : uuidv7(NOV30),
        useLabel: kind === 'received' ? null : 'K-0001',
      })
      .execute();
  await move(lcd, 'taken', -2);
  await move(lcd, 'put_back', 1);
  await move(battery, 'taken', -3);
  // Stock coming in is not use; a part taken and put back is not used.
  await move(battery, 'received', 10);
  const pin = await item('Konektor cas Type-C');
  await move(pin, 'taken', -1);
  await move(pin, 'put_back', 1);

  const parts = await measure(device.token, manager, {
    measure: 'inventory.used',
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'item',
  });
  expect(parts.status).toBe(200);
  expect(parts.body).toMatchObject({ unit: 'count', total: 4 });
  expect(parts.body.rows).toStrictEqual([
    { key: battery, label: 'Baterai Samsung A55', value: 3 },
    { key: lcd, label: 'LCD iPhone 11', value: 1 },
  ]);
  // Parts have no category; the counter, without "Tanya AI", may not ask.
  expect(
    (
      await measure(device.token, manager, {
        measure: 'inventory.used',
        from: '2026-11-30',
        to: '2026-11-30',
        by: 'category',
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await measure(device.token, cashier, {
        measure: 'inventory.used',
        from: '2026-11-30',
        to: '2026-11-30',
        by: 'total',
      })
    ).status,
  ).toBe(403);
});

test('servisan by phone brand: one row however the counter spelled it', async () => {
  const { p, storeA, device, manager } = await setup();
  const brand = (deviceBrand: string, at: number) =>
    ticket(p.tenantId, storeA, manager, at, { deviceBrand });
  await brand('Samsung', NOV30);
  await brand('samsung ', NOV30 + HOUR);
  await brand('Samsung', NOV30 + 2 * HOUR);
  await brand('iPhone', NOV30 + 3 * HOUR);

  const brands = await measure(device.token, manager, {
    measure: 'repair.received',
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'brand',
  });
  expect(brands.body.rows).toStrictEqual([
    { key: 'samsung', label: 'Samsung', value: 3 },
    { key: 'iphone', label: 'iPhone', value: 1 },
  ]);
});

test('a planned breakdown its measure does not take is dropped, the rest still counted', async () => {
  const { p, storeA, device, manager, cashier } = await setup();
  await cashMove(p.tenantId, storeA, cashier, NOV30, 20_000, 'expense', 'meals');
  plan = {
    queries: [
      {
        measure: 'money.costs',
        from: '2026-11-30',
        to: '2026-11-30',
        by: 'technician',
        storeIds: null,
        filter: null,
      },
      {
        measure: 'money.costs',
        from: '2026-11-30',
        to: '2026-11-30',
        by: 'category',
        storeIds: null,
        filter: null,
      },
    ],
    cannot: null,
    clarify: null,
    cost: null,
    order: null,
    message: null,
  };
  const res = await ask(device.token, manager, 'Biaya toko hari ini untuk apa saja?');
  expect(res.status).toBe(200);
  expect(res.body.results).toHaveLength(1);
  expect(res.body.results[0]).toMatchObject({ by: 'category', rows: [{ label: 'Makan & minum' }] });
  // The planner was told which breakdowns each measure takes.
  expect(calls[0]!.system).toContain('money.costs');
  expect(calls[0]!.system).toContain('"category" (per cost or income category)');
});

test('a long list of brands keeps the largest and adds the rest into one row', async () => {
  const { p, storeA, device, manager } = await setup();
  const brands = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];
  let at = NOV30;
  for (const [n, name] of brands.entries()) {
    // Brand A has 12 servisan, B 11, … L 1.
    for (let k = 0; k < brands.length - n; k += 1) {
      await ticket(p.tenantId, storeA, manager, (at += 1000), { deviceBrand: `Merek ${name}` });
    }
  }
  const res = await measure(device.token, manager, {
    measure: 'repair.received',
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'brand',
  });
  expect(res.body.rows).toHaveLength(10);
  expect(res.body.rows[0]).toStrictEqual({ key: 'merek a', label: 'Merek A', value: 12 });
  // J, K and L: 3 + 2 + 1.
  expect(res.body.rows[9]).toStrictEqual({ key: '*', label: '3 merek lain', value: 6 });
  expect(res.body.total).toBe(78);
});

async function charts(token: string, userId: string, method = 'GET', body?: unknown, id = '') {
  const res = await h.app.request(`http://srv.test/v1/ai/charts${id === '' ? '' : `/${id}`}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(await asPerson(h, token, userId)),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return { status: res.status, body: (text === '' ? null : JSON.parse(text)) as never };
}

test('a saved chart is counted again each time it is opened, only for whoever saved it', async () => {
  h.clock.set(NOV30);
  const { p, storeA, device, manager, cashier } = await setup();
  await payment(p.tenantId, storeA, manager, NOV30, 100_000);

  const month = { measure: 'money.payments', by: 'day', period: { kind: 'month' } };
  const saved = await charts(device.token, manager, 'POST', month);
  expect(saved.status).toBe(201);
  const week = { measure: 'repair.received', by: 'store', period: { kind: 'week' } };
  expect((await charts(device.token, manager, 'POST', week)).status).toBe(201);

  const first = await charts(device.token, manager);
  expect(first.status).toBe(200);
  expect(first.body).toMatchObject({
    today: '2026-11-30',
    charts: [
      {
        id: (saved.body as { id: string }).id,
        spec: month,
        result: { from: '2026-11-01', to: '2026-11-30', total: 100_000 },
      },
      { spec: week, result: { from: '2026-11-30', to: '2026-11-30' } },
    ],
  });

  // A day later the same chart counts the new day too, with no model call.
  h.clock.set(NOV30 + 24 * HOUR);
  await payment(p.tenantId, storeA, manager, NOV30 + 24 * HOUR, 50_000);
  const next = await charts(device.token, manager);
  expect(next.body).toMatchObject({
    today: '2026-12-01',
    charts: [{ result: { from: '2026-12-01', to: '2026-12-01', total: 50_000 } }, {}],
  });
  expect(calls).toHaveLength(0);

  // The owner sees none of the manager's charts and cannot remove them; the counter may not ask.
  const id = (saved.body as { id: string }).id;
  expect((await charts(device.token, p.ownerUserId)).body).toMatchObject({ charts: [] });
  expect((await charts(device.token, p.ownerUserId, 'DELETE', undefined, id)).status).toBe(404);
  expect((await charts(device.token, cashier)).status).toBe(403);
  expect((await charts(device.token, cashier, 'POST', month)).status).toBe(403);

  // Removed, it is gone; a bad id is simply not found.
  expect((await charts(device.token, manager, 'DELETE', undefined, id)).status).toBe(204);
  expect((await charts(device.token, manager)).body).toMatchObject({ charts: [{ spec: week }] });
  expect((await charts(device.token, manager, 'DELETE', undefined, 'nope')).status).toBe(404);
});

test('a chart that could not be counted is not kept, and a person keeps at most twelve', async () => {
  h.clock.set(NOV30);
  const { device, manager } = await setup();
  const misfit = { measure: 'money.payments', by: 'technician', period: { kind: 'month' } };
  expect((await charts(device.token, manager, 'POST', misfit)).status).toBe(422);
  const long = { measure: 'money.payments', by: 'total', period: { kind: 'days', days: 401 } };
  expect((await charts(device.token, manager, 'POST', long)).status).toBe(422);

  const one = { measure: 'repair.received', by: 'total', period: { kind: 'days', days: 7 } };
  for (let i = 0; i < 12; i += 1) {
    expect((await charts(device.token, manager, 'POST', one)).status).toBe(201);
  }
  const full = await charts(device.token, manager, 'POST', one);
  expect(full).toMatchObject({
    status: 422,
    body: { error: { code: 'VALIDATION_FAILED', details: { reason: 'chartsFull', max: 12 } } },
  });
});

async function part(tenantId: string, by: string, name: string): Promise<string> {
  const id = uuidv7(NOV30 + Math.floor(Math.random() * 100_000));
  await h.idb.db
    .insertInto('inventoryItems')
    .values({
      id,
      tenantId,
      name,
      nameAuto: 0,
      archived: 0,
      fieldValues: '{}',
      createdAt: String(NOV30),
      createdBy: by,
      updatedAt: String(NOV30),
      updatedBy: by,
    })
    .execute();
  return id;
}

test('a figure narrowed by brand, model or technician counts only those; a filter it does not take is refused', async () => {
  const { p, storeA, device, manager } = await setup();
  await ticket(p.tenantId, storeA, manager, NOV30, { technicianId: manager });
  await ticket(p.tenantId, storeA, manager, NOV30, { deviceBrand: 'Xiaomi' });
  await ticket(p.tenantId, storeA, manager, NOV30, { deviceBrand: 'SAMSUNG' });
  const count = async (filter: Record<string, string>) =>
    measure(device.token, manager, {
      measure: 'repair.received',
      from: '2026-11-30',
      to: '2026-11-30',
      by: 'total',
      filter,
    });
  const samsung = await count({ brand: 'samsung' });
  expect(samsung.status).toBe(200);
  expect(samsung.body).toMatchObject({ total: 2, filter: { brand: 'samsung' } });
  expect((await count({ brand: 'samsung', model: 'a55' })).body.total).toBe(2);
  expect((await count({ model: 'a5' })).body.total).toBe(3);
  // The technician as the owner names them; a word's "%" matches only itself.
  expect((await count({ technician: 'm' })).body.total).toBe(1);
  expect((await count({ brand: '%' })).body.total).toBe(0);
  // Servisan have no supplier: refused, never counted as if unfiltered.
  expect((await count({ supplier: 'Jaya' })).status).toBe(422);
});

test('servisan still in the shop and stock on hand are read at the end of the last day', async () => {
  const { p, storeA, device, manager } = await setup();
  const DAY = 24 * HOUR;
  // In the shop on 30 Nov: one taken in before and still there, one handed back only on 1 Dec.
  await ticket(p.tenantId, storeA, manager, NOV30 - 3 * DAY);
  await ticket(p.tenantId, storeA, manager, NOV30 - DAY, { returnedAt: NOV30 + DAY });
  // Not in the shop: handed back on 29 Nov, cancelled on 30 Nov, taken in on 1 Dec.
  await ticket(p.tenantId, storeA, manager, NOV30 - 3 * DAY, { returnedAt: NOV30 - DAY });
  await ticket(p.tenantId, storeA, manager, NOV30 - 2 * DAY, { cancelledAt: NOV30 });
  await ticket(p.tenantId, storeA, manager, NOV30 + DAY);
  const open = await measure(device.token, manager, {
    measure: 'repair.open',
    from: '2026-11-01',
    to: '2026-11-30',
    by: 'total',
  });
  expect(open.status).toBe(200);
  expect(open.body).toMatchObject({
    total: 2,
    from: '2026-11-30',
    to: '2026-11-30',
    snapshot: true,
  });

  const lcd = await part(p.tenantId, manager, 'LCD iPhone 11');
  const battery = await part(p.tenantId, manager, 'Baterai Samsung A55');
  let n = 0;
  const move = (itemId: string, kind: string, qty: number, at: number, place = {}) =>
    h.idb.db
      .insertInto('inventoryMovements')
      .values({
        id: uuidv7(at + (n += 1)),
        tenantId: p.tenantId,
        storeId: storeA,
        itemId,
        kind,
        qty,
        at: String(at),
        userId: manager,
        ...place,
      })
      .execute();
  await move(lcd, 'received', 10, NOV30 - DAY);
  await move(lcd, 'taken', -3, NOV30);
  // Two set apart as "Rusak" leave the usable stock; what came on 1 Dec is not yet there.
  await move(lcd, 'moved', 2, NOV30, { place: 'rusak', fromPlace: 'stock' });
  await move(lcd, 'received', 4, NOV30 + DAY);
  await move(battery, 'received', 6, NOV30);
  const stock = await measure(device.token, manager, {
    measure: 'inventory.stock',
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'item',
  });
  expect(stock.status).toBe(200);
  expect(stock.body.rows).toStrictEqual([
    { key: battery, label: 'Baterai Samsung A55', value: 6 },
    { key: lcd, label: 'LCD iPhone 11', value: 5 },
  ]);
  const lcds = await measure(device.token, manager, {
    measure: 'inventory.stock',
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'total',
    filter: { part: 'lcd iphone' },
  });
  expect(lcds.body.total).toBe(5);
});

test("late servisan are unfinished in the shop past the store's own days, not waiting for a part", async () => {
  const { p, storeA, device, manager } = await setup();
  const DAY = 24 * HOUR;
  h.clock.set(NOV30 + 2 * DAY);
  // Sorong Kota counts a servisan late after 5 days instead of 3.
  await h.idb.db
    .insertInto('repairStoreLate')
    .values({
      storeId: storeA,
      tenantId: p.tenantId,
      days: 5,
      updatedBy: p.ownerUserId,
      updatedAt: String(NOV30),
    })
    .execute();
  await ticket(p.tenantId, storeA, manager, NOV30 - 6 * DAY, { outcome: 'received' });
  // Four days is late by the default, not by this store's five.
  await ticket(p.tenantId, storeA, manager, NOV30 - 4 * DAY, { outcome: 'in_repair' });
  // Waiting for a part, handed back, or taken in after the day is not late on 30 Nov.
  await ticket(p.tenantId, storeA, manager, NOV30 - 7 * DAY, { outcome: 'waiting_for_parts' });
  await ticket(p.tenantId, storeA, manager, NOV30 - 7 * DAY, {
    outcome: 'in_repair',
    returnedAt: NOV30 - DAY,
  });
  const late = await measure(device.token, manager, {
    measure: 'repair.late',
    from: '2026-11-01',
    to: '2026-11-30',
    by: 'total',
  });
  expect(late.status).toBe(200);
  expect(late.body).toMatchObject({ total: 1, from: '2026-11-30', snapshot: true });
  // A day later the four-day-old one is late too.
  const next = await measure(device.token, manager, {
    measure: 'repair.late',
    from: '2026-12-01',
    to: '2026-12-01',
    by: 'total',
  });
  expect(next.body.total).toBe(2);
});

test("parts run low below the store's minimum: the owner's number, else a week of the last 30 days' use", async () => {
  const { p, storeA, device, manager } = await setup();
  const DAY = 24 * HOUR;
  h.clock.set(NOV30 + 2 * DAY);
  const lcd = await part(p.tenantId, manager, 'LCD iPhone 11');
  const battery = await part(p.tenantId, manager, 'Baterai Samsung A55');
  const plug = await part(p.tenantId, manager, 'Konektor cas Type-C');
  const glass = await part(p.tenantId, manager, 'Tempered glass A15');
  const fan = await part(p.tenantId, manager, 'Kipas laptop');
  let n = 0;
  const move = (itemId: string, kind: string, qty: number, at: number) =>
    h.idb.db
      .insertInto('inventoryMovements')
      .values({
        id: uuidv7(at + (n += 1)),
        tenantId: p.tenantId,
        storeId: storeA,
        itemId,
        kind,
        qty,
        at: String(at),
        userId: manager,
        place: 'stock',
      })
      .execute();
  const minimum = (itemId: string, value: number) =>
    h.idb.db
      .insertInto('inventoryMinimums')
      .values({
        storeId: storeA,
        itemId,
        tenantId: p.tenantId,
        minimum: value,
        updatedBy: p.ownerUserId,
        updatedAt: String(NOV30),
      })
      .execute();
  // LCD: 9 used over its 40 days on the shelf; with 14 days to arrive and 3 safe, order at 4, so
  // the 1 left is to order.
  await move(lcd, 'received', 10, NOV30 - 40 * DAY);
  await move(lcd, 'taken', -8, NOV30 - 5 * DAY);
  await move(lcd, 'taken', -1, NOV30 - DAY);
  // Battery: the owner wants 10 kept, 6 is low. Glass: 2 wanted and never stocked here, low.
  await move(battery, 'received', 6, NOV30 - 3 * DAY);
  await minimum(battery, 10);
  await minimum(glass, 2);
  // Plug: used, but the owner said never to order it. Fan: used only before the last 60 days.
  await move(plug, 'received', 3, NOV30 - 40 * DAY);
  await move(plug, 'taken', -3, NOV30 - 3 * DAY);
  await minimum(plug, 0);
  await move(fan, 'received', 2, NOV30 - 80 * DAY);
  await move(fan, 'taken', -2, NOV30 - 70 * DAY);
  const low = await measure(device.token, manager, {
    measure: 'inventory.low',
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'item',
  });
  expect(low.status).toBe(200);
  expect(low.body).toMatchObject({ total: 3, snapshot: true });
  expect(low.body.rows.map((row) => row.label)).toStrictEqual([
    'Baterai Samsung A55',
    'LCD iPhone 11',
    'Tempered glass A15',
  ]);
  // A month earlier the LCD was not used yet, but the fan had just been: battery, glass and fan.
  const before = await measure(device.token, manager, {
    measure: 'inventory.low',
    from: '2026-10-30',
    to: '2026-10-30',
    by: 'item',
  });
  expect(before.body.rows.map((row) => row.label)).toStrictEqual([
    'Baterai Samsung A55',
    'Kipas laptop',
    'Tempered glass A15',
  ]);
});

test('a low part reads its stock from the latest count, and parts sold count as used, as Barang', async () => {
  const { p, storeA, device, manager } = await setup();
  const DAY = 24 * HOUR;
  h.clock.set(NOV30 + 2 * DAY);
  const lcd = await part(p.tenantId, manager, 'LCD Oppo A5');
  const case_ = await part(p.tenantId, manager, 'Case Vivo Y21');
  let n = 0;
  const move = (itemId: string, kind: string, qty: number, at: number, counted?: number) =>
    h.idb.db
      .insertInto('inventoryMovements')
      .values({
        id: uuidv7(at + (n += 1)),
        tenantId: p.tenantId,
        storeId: storeA,
        itemId,
        kind,
        qty,
        at: String(at),
        userId: manager,
        place: 'stock',
        counted: counted ?? null,
      })
      .execute();
  await h.idb.db
    .insertInto('inventoryMinimums')
    .values({
      storeId: storeA,
      itemId: lcd,
      tenantId: p.tenantId,
      minimum: 5,
      updatedBy: p.ownerUserId,
      updatedAt: String(NOV30),
    })
    .execute();
  // 6 in; a count found 5 (the counting phone expected 6). A take made before the count on another
  // phone synced after it: the count already holds it, so 5 stand, at the minimum, not below it.
  await move(lcd, 'received', 6, NOV30 - 10 * DAY);
  await move(lcd, 'counted', -1, NOV30 - 2 * DAY, 5);
  await move(lcd, 'taken', -1, NOV30 - 3 * DAY);
  // Cases only sell at the counter: 14 sold in 30 days suggests 4, and 2 are left.
  await move(case_, 'received', 16, NOV30 - 20 * DAY);
  await move(case_, 'sold', -14, NOV30 - 5 * DAY);
  const low = await measure(device.token, manager, {
    measure: 'inventory.low',
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'item',
  });
  expect(low.status).toBe(200);
  expect(low.body.rows.map((row) => row.label)).toStrictEqual(['Case Vivo Y21']);
});

test('slow items are parts on the shelf that nothing happened to for 90 days', async () => {
  const { p, storeA, device, manager } = await setup();
  const DAY = 24 * HOUR;
  h.clock.set(NOV30 + 2 * DAY);
  const part_ = (name: string) => part(p.tenantId, manager, name);
  const idle = await part_('Casing Nokia 105');
  const counted = await part_('Speaker Oppo A3s');
  const soldOut = await part_('LCD Vivo Y12');
  const restocked = await part_('Baterai Xiaomi 9A');
  const moving = await part_('Tempered glass A15');
  const fresh = await part_('Konektor cas Tipe C');
  let n = 0;
  const move = (itemId: string, kind: string, qty: number, at: number, counted_?: number) =>
    h.idb.db
      .insertInto('inventoryMovements')
      .values({
        id: uuidv7(at + (n += 1)),
        tenantId: p.tenantId,
        storeId: storeA,
        itemId,
        kind,
        qty,
        at: String(at),
        userId: manager,
        place: 'stock',
        counted: counted_ ?? null,
      })
      .execute();
  // On the shelf since exactly 90 days and a day before the end of 30 Nov, never touched.
  await move(idle, 'received', 4, NOV30 + DAY - 91 * DAY);
  // A count last week does not wake a part nobody took.
  await move(counted, 'received', 3, NOV30 - 120 * DAY);
  await move(counted, 'counted', -1, NOV30 - 7 * DAY, 2);
  // Sold out long ago: nothing is on the shelf.
  await move(soldOut, 'received', 2, NOV30 - 200 * DAY);
  await move(soldOut, 'taken', -2, NOV30 - 150 * DAY);
  // Unused for months, but more came in last month.
  await move(restocked, 'received', 2, NOV30 - 200 * DAY);
  await move(restocked, 'received', 5, NOV30 - 30 * DAY);
  await move(moving, 'received', 10, NOV30 - 200 * DAY);
  await move(moving, 'sold', -1, NOV30 - 10 * DAY);
  await move(fresh, 'received', 6, NOV30 - 20 * DAY);

  const slow = await measure(device.token, manager, {
    measure: 'inventory.slow',
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'item',
  });
  expect(slow.status).toBe(200);
  expect(slow.body).toMatchObject({ total: 2, snapshot: true });
  expect(slow.body.rows.map((row) => row.label)).toStrictEqual([
    'Casing Nokia 105',
    'Speaker Oppo A3s',
  ]);
  // The day before, the casing had 89 days on the shelf: only the speaker was slow.
  const before = await measure(device.token, manager, {
    measure: 'inventory.slow',
    from: '2026-11-29',
    to: '2026-11-29',
    by: 'item',
  });
  expect(before.body.rows.map((row) => row.label)).toStrictEqual(['Speaker Oppo A3s']);

  // The evening summary says it on the day there are more of them, and not the day after.
  const slowOn = async (day: string) =>
    (await summary(device.token, manager, day)).body.stores
      .find((store) => store.id === storeA)!
      .checks.find((check) => check.measure === 'inventory.slow');
  expect(await slowOn('2026-11-30')).toStrictEqual({ measure: 'inventory.slow', value: 2 });
  expect(await slowOn('2026-12-01')).toStrictEqual({ measure: 'inventory.slow', value: 0 });
});

test('supplier bills add up by supplier for the owner only, a part narrowing them to its lines', async () => {
  const { p, storeA, device, manager } = await setup();
  const owner = p.ownerUserId;
  const supplier = async (name: string) => {
    const id = uuidv7(NOV30 + Math.floor(Math.random() * 100_000));
    await h.idb.db
      .insertInto('purchasingSuppliers')
      .values({
        id,
        tenantId: p.tenantId,
        name,
        archived: 0,
        createdAt: String(NOV30),
        createdBy: owner,
        updatedAt: String(NOV30),
        updatedBy: owner,
      })
      .execute();
    return id;
  };
  const jaya = await supplier('Jaya Cell');
  const maju = await supplier('Maju Part');
  const lcd = await part(p.tenantId, owner, 'LCD iPhone 11');
  const battery = await part(p.tenantId, owner, 'Baterai Samsung A55');
  const bill = async (
    supplierId: string,
    billedOn: number,
    charges: number,
    lines: readonly [string, number, number][],
    status = 'open',
  ) => {
    const id = uuidv7(billedOn + Math.floor(Math.random() * 100_000));
    await h.idb.db
      .insertInto('purchasingBills')
      .values({
        id,
        tenantId: p.tenantId,
        storeId: storeA,
        supplierId,
        billNumber: `B-${String(Math.random()).slice(2, 6)}`,
        billedOn: String(billedOn),
        charges: String(charges),
        status,
        createdAt: String(billedOn),
        createdBy: owner,
        updatedAt: String(billedOn),
        updatedBy: owner,
      })
      .execute();
    let position = 0;
    for (const [itemId, qty, unitPrice] of lines) {
      await h.idb.db
        .insertInto('purchasingBillLines')
        .values({
          billId: id,
          tenantId: p.tenantId,
          itemId,
          itemName: 'x',
          position: (position += 1),
          qty,
          unitPrice: String(unitPrice),
        })
        .execute();
    }
  };
  // The bill's day, 30 Nov at 00.00 WIT, as a device records it.
  const day = Date.UTC(2026, 10, 29, 15);
  await bill(jaya, day, 20_000, [
    [lcd, 2, 300_000],
    [battery, 1, 150_000],
  ]);
  await bill(maju, day, 0, [[battery, 2, 140_000]]);
  // A void bill and one from 1 Dec are left out.
  await bill(maju, day, 0, [[lcd, 9, 1]], 'void');
  await bill(jaya, day + 24 * HOUR, 0, [[lcd, 1, 1]]);
  const ownerDevice = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const bought = (userId: string, token: string, body: Record<string, unknown>) =>
    measure(token, userId, {
      measure: 'purchasing.bought',
      from: '2026-11-30',
      to: '2026-11-30',
      ...body,
    });
  const bySupplier = await bought(owner, ownerDevice.token, { by: 'supplier' });
  expect(bySupplier.status).toBe(200);
  expect(bySupplier.body).toMatchObject({ unit: 'rupiah', total: 1_050_000 });
  expect(bySupplier.body.rows).toStrictEqual([
    { key: jaya, label: 'Jaya Cell', value: 770_000 },
    { key: maju, label: 'Maju Part', value: 280_000 },
  ]);
  // A part counts only its lines, without the bills' charges.
  expect(
    (await bought(owner, ownerDevice.token, { by: 'total', filter: { part: 'baterai' } })).body
      .total,
  ).toBe(430_000);
  expect(
    (await bought(owner, ownerDevice.token, { by: 'total', filter: { supplier: 'jaya' } })).body
      .total,
  ).toBe(770_000);
  // A Manajer does not read buy prices: no store is counted for them.
  const managerView = await bought(manager, device.token, { by: 'total' });
  expect(managerView.body).toMatchObject({ stores: [], total: 0 });
});

test('a planned filter narrows the figure; one its measure does not take drops that query', async () => {
  const { p, storeA, device, manager } = await setup();
  await ticket(p.tenantId, storeA, manager, NOV30);
  await ticket(p.tenantId, storeA, manager, NOV30, { deviceBrand: 'Xiaomi' });
  const none = { brand: null, model: null, technician: null, part: null, supplier: null };
  plan = {
    queries: [
      {
        measure: 'repair.received',
        from: '2026-11-30',
        to: '2026-11-30',
        by: 'total',
        storeIds: null,
        filter: { ...none, brand: 'xiaomi', model: ' ' },
      },
      {
        measure: 'repair.received',
        from: '2026-11-30',
        to: '2026-11-30',
        by: 'total',
        storeIds: null,
        filter: { ...none, part: 'LCD' },
      },
    ],
    cannot: null,
    clarify: null,
    cost: null,
    order: null,
    message: null,
  };
  const res = await ask(device.token, manager, 'Berapa HP Xiaomi masuk hari ini?');
  expect(res.status).toBe(200);
  expect(res.body.results).toHaveLength(1);
  expect(res.body.results[0]).toMatchObject({ total: 1, filter: { brand: 'xiaomi' } });
});

async function conversations(
  token: string,
  userId: string,
  path = '',
  method = 'GET',
  body?: unknown,
) {
  const res = await h.app.request(`http://srv.test/v1/ai/conversations${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(await asPerson(h, token, userId)),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: res.status === 204 ? null : ((await res.json()) as unknown) };
}

async function askIn(token: string, userId: string, question: string, conversationId?: string) {
  const res = await h.app.request('http://srv.test/v1/ai/ask', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(await asPerson(h, token, userId)),
    },
    body: JSON.stringify({ question, ...(conversationId === undefined ? {} : { conversationId }) }),
  });
  return { status: res.status, body: (await res.json()) as AskRes };
}

test('a follow-up reads its conversation, which only its person can open, rate or delete', async () => {
  const { p, storeA, device, manager } = await setup();
  await ticket(p.tenantId, storeA, manager, NOV30);
  const none = { brand: null, model: null, technician: null, part: null, supplier: null };
  const query = {
    measure: 'repair.received' as const,
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'total' as const,
    storeIds: null,
    filter: none,
  };
  plan = { queries: [query], cannot: null, clarify: null, cost: null, order: null, message: null };
  const first = await askIn(device.token, manager, 'Berapa servisan masuk hari ini?');
  expect(first.status).toBe(200);
  expect(first.body.followUps).toStrictEqual(['Bagaimana dengan bulan lalu?']);
  const conversationId = first.body.conversationId as string;

  // The follow-up's plan call reads the first question, what it counted and its answer.
  calls = [];
  plan = {
    queries: [{ ...query, by: 'store' }],
    cannot: null,
    clarify: null,
    cost: null,
    order: null,
    message: null,
  };
  const second = await askIn(device.token, manager, 'Per toko?', conversationId);
  expect(second.body.conversationId).toBe(conversationId);
  const history = calls[0]!.messages
    .flatMap((message) => message.parts.map((part) => ('text' in part ? part.text : '')))
    .join('\n');
  expect(history).toContain('Berapa servisan masuk hari ini?');
  expect(history).toContain('"by":"total"');
  expect(history).toContain('Jawaban.');

  // A question that reads two ways is asked back, its choices to tap; nothing is counted.
  calls = [];
  plan = {
    queries: [],
    cannot: null,
    clarify: { question: 'Bulan ini atau bulan lalu?', choices: ['Bulan ini', 'Bulan lalu'] },
    cost: null,
    order: null,
    message: null,
  };
  const back = await askIn(device.token, manager, 'Berapa biayanya?', conversationId);
  expect(back.body).toMatchObject({
    answer: 'Bulan ini atau bulan lalu?',
    results: [],
    followUps: ['Bulan ini', 'Bulan lalu'],
  });
  expect(calls).toHaveLength(1);

  const list = await conversations(device.token, manager);
  expect(list.body).toMatchObject({
    conversations: [{ id: conversationId, title: 'Berapa servisan masuk hari ini?' }],
  });
  const opened = await conversations(device.token, manager, `/${conversationId}`);
  expect(opened.status).toBe(200);
  const turns = (opened.body as { turns: { question: string; results: unknown[] }[] }).turns;
  expect(turns.map((turn) => turn.question)).toStrictEqual([
    'Berapa servisan masuk hari ini?',
    'Per toko?',
    'Berapa biayanya?',
  ]);
  expect(turns[0]!.results).toHaveLength(1);

  const turnId = first.body.turnId as string;
  expect(
    (
      await conversations(
        device.token,
        manager,
        `/${conversationId}/turns/${turnId}/feedback`,
        'PUT',
        { helpful: false },
      )
    ).status,
  ).toBe(204);

  // The owner, on the same device, finds none of it.
  const owner = p.ownerUserId;
  expect((await conversations(device.token, owner, `/${conversationId}`)).status).toBe(404);
  expect((await askIn(device.token, owner, 'Per toko?', conversationId)).status).toBe(404);
  expect(
    (
      await conversations(
        device.token,
        owner,
        `/${conversationId}/turns/${turnId}/feedback`,
        'PUT',
        { helpful: true },
      )
    ).status,
  ).toBe(404);
  expect((await conversations(device.token, owner, `/${conversationId}`, 'DELETE')).status).toBe(
    404,
  );
  expect((await conversations(device.token, owner)).body).toStrictEqual({ conversations: [] });

  expect((await conversations(device.token, manager, `/${conversationId}`, 'DELETE')).status).toBe(
    204,
  );
  expect((await conversations(device.token, manager)).body).toStrictEqual({ conversations: [] });
});

test('an answer from a figure the person may no longer read is not shown again', async () => {
  const { p, storeA, device, manager } = await setup();
  await ticket(p.tenantId, storeA, manager, NOV30);
  plan = {
    queries: [
      {
        measure: 'repair.received',
        from: '2026-11-30',
        to: '2026-11-30',
        by: 'total',
        storeIds: null,
        filter: null,
      },
    ],
    cannot: null,
    clarify: null,
    cost: null,
    order: null,
    message: null,
  };
  const asked = await askIn(device.token, manager, 'Berapa servisan masuk hari ini?');
  const conversationId = asked.body.conversationId as string;
  // The stored figure claims a store the manager may not read (as if moved off it since).
  await h.idb.db
    .updateTable('aiTurns')
    .set({
      results: JSON.stringify(
        asked.body.results.map((result) => ({
          ...result,
          stores: [...result.stores, { id: p.storeIds[1], name: 'Sentani' }],
        })),
      ),
    })
    .where('conversationId', '=', conversationId)
    .execute();
  const opened = await conversations(device.token, manager, `/${conversationId}`);
  expect((opened.body as { turns: unknown[] }).turns).toMatchObject([
    { question: 'Berapa servisan masuk hari ini?', answer: null, results: [], hidden: true },
  ]);
  // A follow-up does not send the hidden answer to the model either.
  calls = [];
  expect((await askIn(device.token, manager, 'Per toko?', conversationId)).status).toBe(200);
  const history = calls[0]!.messages
    .flatMap((message) => message.parts.map((part) => ('text' in part ? part.text : '')))
    .join('\n');
  expect(history).toContain('Berapa servisan masuk hari ini?');
  expect(history).not.toContain('Jawaban.');
});

async function transcribe(token: string, userId: string, body: Record<string, unknown>) {
  const res = await h.app.request('http://srv.test/v1/ai/transcribe', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(await asPerson(h, token, userId)),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as unknown };
}

test('a question asked out loud is written down for whoever may ask, and nothing else', async () => {
  const { device, manager, cashier } = await setup();
  const audio = Buffer.from('suara').toString('base64');
  const res = await transcribe(device.token, manager, { mimeType: 'audio/webm', audio });
  expect(res).toStrictEqual({ status: 200, body: { text: 'Berapa servisan masuk hari ini?' } });
  // The recording went to the model as speech, with no question answered.
  expect(calls).toHaveLength(1);
  expect(calls[0]!.messages[0]!.parts).toStrictEqual([
    { kind: 'audio', mimeType: 'audio/webm', base64: audio },
  ]);
  // Only someone who may ask Tanya AI; only recordings it takes, of at most a minute.
  expect((await transcribe(device.token, cashier, { mimeType: 'audio/webm', audio })).status).toBe(
    403,
  );
  expect((await transcribe(device.token, manager, { mimeType: 'video/mp4', audio })).status).toBe(
    422,
  );
  expect(
    (
      await transcribe(device.token, manager, {
        mimeType: 'audio/mp4',
        audio: 'A'.repeat(Math.ceil(AI_VOICE_MAX_BYTES / 3) * 4 + 4),
      })
    ).status,
  ).toBe(422);
  expect(calls).toHaveLength(1);
});

test('a store cost asked for is drafted as the Kas form to check, for whoever may take cash out', async () => {
  const { device, manager } = await setup();
  plan = {
    queries: [],
    cannot: null,
    clarify: null,
    cost: { amountRp: 350_000, reason: ' token listrik ', categoryId: 'utilities' },
    order: null,
    message: null,
  };
  const asked = await askIn(device.token, manager, 'Catat biaya token listrik 350 ribu');
  expect(asked.status).toBe(200);
  expect(asked.body.drafts).toStrictEqual([
    {
      kind: 'money.cost',
      amountRp: 350_000,
      reason: 'token listrik',
      categoryId: 'utilities',
      categoryName: expect.any(String),
    },
  ]);
  expect(asked.body.results).toStrictEqual([]);
  // One call: the form is filled, nothing is counted or worded.
  expect(calls).toHaveLength(1);
  // The planner was offered the business's cost categories.
  expect(calls[0]!.system).toContain('utilities');
  // A category the business does not have, and an amount past the cap, are left to the person.
  plan = {
    queries: [],
    cannot: null,
    clarify: null,
    cost: { amountRp: 5_000_000_000, reason: 'sewa', categoryId: 'made-up' },
    order: null,
    message: null,
  };
  const odd = await askIn(device.token, manager, 'Catat sewa', asked.body.conversationId);
  expect(odd.body.drafts).toStrictEqual([
    { kind: 'money.cost', amountRp: null, reason: 'sewa', categoryId: null, categoryName: null },
  ]);
  // The follow-up read the earlier draft.
  const history = calls
    .at(-1)!
    .messages.flatMap((message) => message.parts.map((part) => ('text' in part ? part.text : '')))
    .join('\n');
  expect(history).toContain('Drafted:');
  // Opened again, the draft is there to open again.
  const opened = await conversations(device.token, manager, `/${asked.body.conversationId!}`);
  expect((opened.body as { turns: { drafts?: unknown }[] }).turns[0]!.drafts).toStrictEqual(
    asked.body.drafts,
  );
});

async function summary(token: string, userId: string, day: string) {
  const res = await h.app.request(`http://srv.test/v1/ai/summary?day=${day}`, {
    headers: { Authorization: `Bearer ${token}`, ...(await asPerson(h, token, userId)) },
  });
  return { status: res.status, body: (await res.json()) as SummaryRes };
}

test('the evening summary sets each store day beside its usual day and says what stood out', async () => {
  const { p, storeA, device, manager, cashier } = await setup();
  // Twenty working days in Sorong Kota, each with ten servisan and Rp 1.000.000 paid; Sundays
  // closed. Then 30 Nov: one servisan, the usual payments, and a Rp 750.000 refund.
  for (let back = 1; back <= 24; back++) {
    const at = NOV30 - back * 24 * HOUR;
    if (new Date(at).getUTCDay() === 0) continue;
    for (let n = 0; n < 10; n++) await ticket(p.tenantId, storeA, manager, at + n);
    await payment(p.tenantId, storeA, manager, at, 1_000_000);
  }
  await ticket(p.tenantId, storeA, manager, NOV30);
  await payment(p.tenantId, storeA, manager, NOV30, 1_000_000);
  await h.idb.db
    .insertInto('moneyEntries')
    .values({
      id: uuidv7(NOV30 + 1),
      tenantId: p.tenantId,
      storeId: storeA,
      kind: 'refund_paid',
      amount: '750000',
      createdAt: String(NOV30 + 1),
      createdBy: manager,
    })
    .execute();

  // Read at 21.00 WIT on the day itself.
  h.clock.set(NOV30 + 11 * HOUR);
  const owner = await summary(device.token, p.ownerUserId, '2026-11-30');
  expect(owner.status).toBe(200);
  const sorong = owner.body.stores.find((store) => store.id === storeA)!;
  const figure = (measure: string) => sorong.figures.find((one) => one.measure === measure)!;
  // Closed Sundays are not counted as slow days: the usual day is ten servisan.
  expect(figure('repair.received')).toMatchObject({
    value: 1,
    usual: { median: 10 },
    stands: 'low',
  });
  expect(figure('money.payments')).toMatchObject({ value: 1_000_000, stands: null });
  expect(figure('money.refunds')).toMatchObject({ value: 750_000, stands: 'high' });
  expect(figure('repair.returned').stands).toBeNull();
  // The fixed checks stand beside the figures, counted the way the catalog counts them.
  expect(sorong.checks).toStrictEqual([
    { measure: 'repair.late', value: 0 },
    { measure: 'inventory.low', value: 0 },
    { measure: 'inventory.slow', value: 0 },
  ]);
  // Sentani has no history: its figures are shown with no usual day, nothing flagged.
  const sentani = owner.body.stores.find((store) => store.id !== storeA)!;
  expect(sentani.figures.every((one) => one.usual === null && one.stands === null)).toBe(true);

  // A Manajer sees only their store; whoever may not ask AI gets nothing.
  const theirs = await summary(device.token, manager, '2026-11-30');
  expect(theirs.body.stores.map((store) => store.id)).toStrictEqual([storeA]);
  expect((await summary(device.token, cashier, '2026-11-30')).status).toBe(403);
  // A day that does not exist is refused, never rolled into March; so is one still to come.
  expect((await summary(device.token, p.ownerUserId, '2026-02-31')).status).toBe(422);
  expect((await summary(device.token, p.ownerUserId, '2026-13-01')).status).toBe(422);
  expect((await summary(device.token, p.ownerUserId, '2026-12-01')).status).toBe(422);

  // Opened in Tanya AI, the summary is a conversation of the person's own, worded from the counts
  // with no model call; opened again the same day, it is the same conversation, counted again.
  const open = async (userId: string) => {
    const res = await h.app.request('http://srv.test/v1/ai/summary/open', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${device.token}`,
        ...(await asPerson(h, device.token, userId)),
      },
      body: JSON.stringify({ day: '2026-11-30' }),
    });
    return { status: res.status, body: (await res.json()) as ConversationRes };
  };
  const opened = await open(p.ownerUserId);
  expect(opened.status).toBe(200);
  expect(opened.body.title).toBe('Ringkasan 30\u00a0November\u00a02026');
  const [first] = opened.body.turns;
  expect(first!.answer).toContain('Sorong Kota: pengembalian dana Rp\u00a0750.000');
  expect(first!.summary?.stores.map((store) => store.id)).toContain(storeA);
  expect(calls).toHaveLength(0);
  const again = await open(p.ownerUserId);
  expect(again.body.id).toBe(opened.body.id);
  expect(again.body.turns).toHaveLength(1);
  // A follow-up reads the summary's words.
  plan = {
    queries: [],
    cannot: 'Tidak bisa.',
    clarify: null,
    cost: null,
    order: null,
    message: null,
  };
  await askIn(device.token, p.ownerUserId, 'Kenapa refund tinggi?', opened.body.id);
  const history = calls
    .at(-1)!
    .messages.flatMap((message) => message.parts.map((part) => ('text' in part ? part.text : '')))
    .join('\n');
  expect(history).toContain('pengembalian dana Rp\u00a0750.000');
  // The Manajer's own summary is theirs, of their store only.
  const theirsOpened = await open(manager);
  expect(theirsOpened.body.id).not.toBe(opened.body.id);
  expect(theirsOpened.body.turns[0]!.summary?.stores.map((store) => store.id)).toStrictEqual([
    storeA,
  ]);
});

test('cash is read from the drawers only, a drawer kept to some roles only for who manages accounts', async () => {
  const { p, storeA, device, manager } = await setup();
  const owner = p.ownerUserId;
  const DAY = 24 * HOUR;
  const account = async (kind: string, name: string, roleIds: readonly string[] = []) => {
    const id = uuidv7(NOV30 + Math.floor(Math.random() * 100_000));
    await h.idb.db
      .insertInto('moneyAccounts')
      .values({
        id,
        tenantId: p.tenantId,
        storeId: storeA,
        kind,
        name,
        active: 1,
        roleIdsJson: JSON.stringify(roleIds),
        createdAt: String(NOV30),
        updatedAt: String(NOV30),
        updatedBy: owner,
      })
      .execute();
    return `account:${id}`;
  };
  const back = await account('drawer', 'Laci belakang', ['some-role']);
  const bank = await account('bank', 'BCA');
  let n = 0;
  const line = (ref: string, at: number, debit: number, credit = 0) =>
    h.idb.db
      .insertInto('moneyLines')
      .values({
        id: uuidv7(at + (n += 1)),
        tenantId: p.tenantId,
        storeId: storeA,
        entryId: uuidv7(at + n),
        account: ref,
        at: String(at),
        debit: String(debit),
        credit: String(credit),
      })
      .execute();
  await line('cash', NOV30 - DAY, 500_000);
  await line('cash', NOV30, 0, 100_000);
  // Taken in on 1 Dec: not yet in the drawer at the end of 30 Nov.
  await line('cash', NOV30 + DAY, 77_000);
  await line(back, NOV30, 200_000);
  // A bank account has no balance Bolusi could state.
  await line(bank, NOV30, 1_000_000);
  const ownerDevice = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const cash = (userId: string, token: string, by: string) =>
    measure(token, userId, { measure: 'money.cash', from: '2026-11-30', to: '2026-11-30', by });
  const byDrawer = await cash(owner, ownerDevice.token, 'account');
  expect(byDrawer.status).toBe(200);
  expect(byDrawer.body).toMatchObject({ unit: 'rupiah', snapshot: true, total: 600_000 });
  expect(byDrawer.body.rows).toStrictEqual([
    { key: `${storeA}|cash`, label: 'Laci utama', value: 400_000 },
    { key: `${storeA}|${back}`, label: 'Laci belakang', value: 200_000 },
  ]);
  // A Manajer reads the store's cash, but not a drawer kept to roles they do not manage.
  const managerView = await cash(manager, device.token, 'total');
  expect(managerView.status).toBe(200);
  expect(managerView.body.total).toBe(400_000);
});

test('what is owed to suppliers is each bill less what paid it by then, and what is overdue', async () => {
  const { p, storeA, device, manager } = await setup();
  const owner = p.ownerUserId;
  const supplier = async (name: string) => {
    const id = uuidv7(NOV30 + Math.floor(Math.random() * 100_000));
    await h.idb.db
      .insertInto('purchasingSuppliers')
      .values({
        id,
        tenantId: p.tenantId,
        name,
        archived: 0,
        createdAt: String(NOV30),
        createdBy: owner,
        updatedAt: String(NOV30),
        updatedBy: owner,
      })
      .execute();
    return id;
  };
  const jaya = await supplier('Jaya Cell');
  const maju = await supplier('Maju Part');
  const bill = async (supplierId: string, billedOn: number, charges: number, dueOn?: number) => {
    const id = uuidv7(billedOn + Math.floor(Math.random() * 100_000));
    await h.idb.db
      .insertInto('purchasingBills')
      .values({
        id,
        tenantId: p.tenantId,
        storeId: storeA,
        supplierId,
        billNumber: `B-${String(Math.random()).slice(2, 6)}`,
        billedOn: String(billedOn),
        dueOn: dueOn === undefined ? null : String(dueOn),
        charges: String(charges),
        status: 'open',
        createdAt: String(billedOn),
        createdBy: owner,
        updatedAt: String(billedOn),
        updatedBy: owner,
      })
      .execute();
    return id;
  };
  const pay = (supplierId: string, billId: string | null, amount: number, at: number) =>
    h.idb.db
      .insertInto('purchasingPayments')
      .values({
        id: uuidv7(at + Math.floor(Math.random() * 100_000)),
        tenantId: p.tenantId,
        storeId: storeA,
        supplierId,
        billId,
        amount: String(amount),
        source: 'cash',
        createdAt: String(at),
        createdBy: owner,
      })
      .execute();
  // The store days, as a device records them: 00.00 WIT.
  const day = (d: number) => Date.UTC(2026, 10, d - 1, 15);
  // Jaya: 1.000.000 due 28 Nov, half paid; 300.000 due 5 Dec; and 100.000 paid ahead.
  const late = await bill(jaya, day(20), 1_000_000, day(28));
  await pay(jaya, late, 500_000, day(25));
  await bill(jaya, day(29), 300_000, day(35));
  await pay(jaya, null, 100_000, day(29));
  // Maju: 400.000 due on 30 Nov itself (not yet late that day), paid on 1 Dec.
  const today = await bill(maju, day(25), 400_000, day(30));
  await pay(maju, today, 400_000, day(31));
  // Billed on 1 Dec: owed only from then.
  await bill(maju, day(31), 250_000);
  const ownerDevice = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const ask = (measureName: string, by: string, userId = owner, token = ownerDevice.token) =>
    measure(token, userId, { measure: measureName, from: '2026-11-30', to: '2026-11-30', by });
  const owed = await ask('purchasing.owed', 'supplier');
  expect(owed.status).toBe(200);
  expect(owed.body).toMatchObject({ unit: 'rupiah', snapshot: true, total: 1_100_000 });
  expect(owed.body.rows).toStrictEqual([
    { key: jaya, label: 'Jaya Cell', value: 700_000 },
    { key: maju, label: 'Maju Part', value: 400_000 },
  ]);
  // Jaya's payment ahead paid the bill that fell due first: 400.000 of it is still overdue.
  const overdue = await ask('purchasing.overdue', 'total');
  expect(overdue.body.total).toBe(400_000);
  // The next day, Maju's bill is paid and the new one is owed.
  const later = await measure(ownerDevice.token, owner, {
    measure: 'purchasing.owed',
    from: '2026-12-01',
    to: '2026-12-01',
    by: 'total',
  });
  expect(later.body.total).toBe(950_000);
  // Supplier debts stay with the owner.
  const managerView = await ask('purchasing.owed', 'total', manager, device.token);
  expect(managerView.body).toMatchObject({ stores: [], total: 0 });
});

test('what each store owes the Gudang is its arrivals at harga kirim less what it paid, on Beranda when some', async () => {
  h.clock.set(NOV30);
  const { p, storeA, storeB, device, manager } = await setup();
  const owner = p.ownerUserId;
  const ownerDevice = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const overview = async () => {
    const res = await h.app.request('http://srv.test/v1/ai/overview', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerDevice.token}`,
        ...(await asPerson(h, ownerDevice.token, owner)),
      },
      body: JSON.stringify({ period: 'today' }),
    });
    return (await res.json()) as OverviewRes;
  };
  // No Gudang in the business: no card, nothing owed.
  expect((await overview()).cards.map((card) => card.id)).not.toContain('gudang');
  await h.idb.db
    .updateTable('stores')
    .set({ kind: 'warehouse' })
    .where('id', '=', storeB)
    .execute();
  const itemId = uuidv7(NOV30);
  await h.idb.db
    .insertInto('inventoryItems')
    .values({
      id: itemId,
      tenantId: p.tenantId,
      name: 'LCD iPhone 11',
      nameAuto: 0,
      archived: 0,
      fieldValues: '{}',
      createdAt: String(NOV30),
      createdBy: owner,
      updatedAt: String(NOV30),
      updatedBy: owner,
    })
    .execute();
  let n = 0;
  /** A Kiriman from the Gudang that came in at storeA: `priced` pieces at harga kirim, the rest not yet. */
  const arrival = async (at: number, qty: number, unitCost: number | null, voided = false) => {
    n += 1;
    const transferId = uuidv7(at + n);
    const arrivalId = uuidv7(at + n + 100);
    const movementId = uuidv7(at + n + 200);
    await h.idb.db
      .insertInto('inventoryTransfers')
      .values({
        id: transferId,
        tenantId: p.tenantId,
        storeId: storeB,
        toStoreId: storeA,
        transferNumber: `TR-G-000${String(n)}`,
        sentBy: owner,
        sentAt: String(at - HOUR),
      })
      .execute();
    await h.idb.db
      .insertInto('inventoryTransferArrivals')
      .values({
        id: arrivalId,
        tenantId: p.tenantId,
        storeId: storeA,
        transferId,
        userId: manager,
        at: String(at),
        voidedAt: voided ? String(at + HOUR) : null,
        voidedBy: voided ? owner : null,
      })
      .execute();
    await h.idb.db
      .insertInto('inventoryMovements')
      .values({
        id: movementId,
        tenantId: p.tenantId,
        storeId: storeA,
        itemId,
        kind: 'received',
        qty,
        at: String(at),
        userId: manager,
        useKind: 'transfer_arrival',
        useId: arrivalId,
      })
      .execute();
    if (unitCost !== null) {
      await h.idb.db
        .insertInto('inventoryCosts')
        .values({
          movementId,
          tenantId: p.tenantId,
          storeId: storeA,
          itemId,
          unitCost: String(unitCost),
          userId: owner,
          at: String(at),
        })
        .execute();
    }
  };
  const pay = (amount: number, at: number, voided = false, gudangId = storeB) =>
    h.idb.db
      .insertInto('purchasingGudangPayments')
      .values({
        id: uuidv7(at + (n += 1)),
        tenantId: p.tenantId,
        storeId: storeA,
        gudangId,
        amount: String(amount),
        source: 'owner',
        createdBy: owner,
        createdAt: String(at),
        voidedAt: voided ? String(at) : null,
        voidedBy: voided ? owner : null,
      })
      .execute();
  // 3 at Rp 200.000 and 2 not priced yet; a voided arrival and a cancelled payment count nothing.
  await arrival(NOV30 - 2 * 24 * HOUR, 3, 200_000);
  await arrival(NOV30 - 24 * HOUR, 2, null);
  await arrival(NOV30 - 24 * HOUR, 5, 100_000, true);
  await pay(250_000, NOV30 - 24 * HOUR);
  await pay(999_000, NOV30 - 24 * HOUR, true);
  // Came in after the day asked: not yet owed then.
  await arrival(NOV30 + 30 * 24 * HOUR, 1, 50_000);
  const ask = (by: string, userId = owner, token = ownerDevice.token) =>
    measure(token, userId, {
      measure: 'purchasing.gudangOwed',
      from: '2026-11-30',
      to: '2026-11-30',
      by,
    });
  const owed = await ask('store');
  expect(owed.status).toBe(200);
  expect(owed.body).toMatchObject({ unit: 'rupiah', snapshot: true, total: 350_000 });
  expect(owed.body.rows).toStrictEqual([{ key: storeA, label: 'Sorong Kota', value: 350_000 }]);
  // The Beranda card lists it by store; a Manajer does not read the stores' buying.
  const card = (await overview()).cards.find((one) => one.id === 'gudang');
  expect(card?.current.total).toBe(350_000);
  expect(card?.current.measure).toBe('purchasing.gudangOwed');
  expect((await ask('total', manager, device.token)).body).toMatchObject({ stores: [], total: 0 });

  // The Gudang's Manajer reads the same balance from the Gudang's side, by owing store, on the
  // same card; nothing of the Gudang's own cost goes with it.
  const gudangManager = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'GM',
    storeIds: [storeB],
    roleKeys: ['manager'],
  });
  const gudangDevice = await seedDevice(h, { tenantId: p.tenantId, storeId: storeB });
  const res = await h.app.request('http://srv.test/v1/ai/overview', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${gudangDevice.token}`,
      ...(await asPerson(h, gudangDevice.token, gudangManager)),
    },
    body: JSON.stringify({ period: 'today' }),
  });
  const atGudang = ((await res.json()) as OverviewRes).cards.find((one) => one.id === 'gudang');
  expect(atGudang?.current).toMatchObject({
    measure: 'inventory.owedToGudang',
    total: 350_000,
    rows: [{ key: storeA, label: 'Sorong Kota', value: 350_000 }],
  });
  // A shop's Manajer reads no Gudang's side: their store is owed nothing.
  const shopSide = await measure(device.token, manager, {
    measure: 'inventory.owedToGudang',
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'store',
  });
  expect(shopSide.body).toMatchObject({ rows: [], total: 0 });
  // Paid ahead to another Gudang: that credit is the other Gudang's, it does not lessen this debt.
  const other = uuidv7(NOV30 + 7);
  await h.idb.db
    .insertInto('stores')
    .values({
      id: other,
      tenantId: p.tenantId,
      name: 'Gudang Jayapura',
      kind: 'warehouse_only',
      createdAt: String(NOV30),
    })
    .execute();
  await pay(500_000, NOV30 - 24 * HOUR, false, other);
  expect((await ask('store')).body.rows).toStrictEqual([
    { key: storeA, label: 'Sorong Kota', value: 350_000 },
  ]);
  expect((await overview()).cards.find((one) => one.id === 'gudang')?.current.total).toBe(350_000);
  // A part sent back to the Gudang lowers the debt at the cost frozen as it left, once the Gudang
  // took it in; one still on its way, cancelled, taken in after the day asked or voided lowers nothing.
  const sendBack = async (
    at: number,
    unitCost: number,
    took: { at: number; voided?: boolean } | null,
    cancelled = false,
  ) => {
    n += 1;
    const transferId = uuidv7(at + n);
    const movementId = uuidv7(at + n + 200);
    await h.idb.db
      .insertInto('inventoryTransfers')
      .values({
        id: transferId,
        tenantId: p.tenantId,
        storeId: storeA,
        toStoreId: storeB,
        transferNumber: `TR-A-000${String(n)}`,
        sentBy: owner,
        sentAt: String(at),
        cancelledAt: cancelled ? String(at + HOUR) : null,
        cancelledBy: cancelled ? owner : null,
      })
      .execute();
    await h.idb.db
      .insertInto('inventoryMovements')
      .values({
        id: movementId,
        tenantId: p.tenantId,
        storeId: storeA,
        itemId,
        kind: 'sent',
        qty: -1,
        at: String(at),
        userId: manager,
        useKind: 'transfer',
        useId: transferId,
      })
      .execute();
    await h.idb.db
      .insertInto('inventoryCosts')
      .values({
        movementId,
        tenantId: p.tenantId,
        storeId: storeA,
        itemId,
        unitCost: String(unitCost),
        userId: owner,
        at: String(at),
      })
      .execute();
    if (took === null) return;
    const arrivalId = uuidv7(at + n + 300);
    await h.idb.db
      .insertInto('inventoryTransferArrivals')
      .values({
        id: arrivalId,
        tenantId: p.tenantId,
        storeId: storeB,
        transferId,
        userId: owner,
        at: String(took.at),
        voidedAt: took.voided === true ? String(took.at + HOUR) : null,
        voidedBy: took.voided === true ? owner : null,
      })
      .execute();
    await h.idb.db
      .insertInto('inventoryTransferArrivalLines')
      .values({ arrivalId, position: 0, tenantId: p.tenantId, transferId, itemId, qty: 1 })
      .execute();
  };
  await sendBack(NOV30 - 24 * HOUR, 200_000, { at: NOV30 - 20 * HOUR });
  await sendBack(NOV30 - 24 * HOUR, 200_000, null);
  await sendBack(NOV30 - 24 * HOUR, 200_000, null, true);
  await sendBack(NOV30 - 24 * HOUR, 200_000, { at: NOV30 + 30 * 24 * HOUR });
  await sendBack(NOV30 - 24 * HOUR, 200_000, { at: NOV30 - 20 * HOUR, voided: true });
  expect((await ask('store')).body.rows).toStrictEqual([
    { key: storeA, label: 'Sorong Kota', value: 150_000 },
  ]);
});

test('Beranda counts every card it may in one call, with the same weekday last week beside today', async () => {
  h.clock.set(NOV30);
  const { p, storeA, storeB, device, manager, cashier } = await setup();
  const DAY = 24 * HOUR;
  await payment(p.tenantId, storeA, manager, NOV30, 300_000);
  await payment(p.tenantId, storeB, manager, NOV30, 50_000);
  // Monday last week, and a Sunday that is no part of either day.
  await payment(p.tenantId, storeA, manager, NOV30 - 7 * DAY, 200_000);
  await payment(p.tenantId, storeA, manager, NOV30 - DAY, 999_000);
  await ticket(p.tenantId, storeA, manager, NOV30);
  await ticket(p.tenantId, storeA, manager, NOV30 - DAY, { returnedAt: NOV30 });
  const overview = async (userId: string, token: string, body: Record<string, unknown>) => {
    const res = await h.app.request('http://srv.test/v1/ai/overview', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(await asPerson(h, token, userId)),
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as OverviewRes };
  };
  const ownerDevice = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const today = await overview(p.ownerUserId, ownerDevice.token, { period: 'today' });
  expect(today.status).toBe(200);
  expect(today.body).toMatchObject({ today: '2026-11-30', from: '2026-11-30', to: '2026-11-30' });
  const ids = today.body.cards.map((card) => card.id);
  expect(ids).toStrictEqual([
    'payments',
    'open',
    'received',
    'cash',
    'costs',
    'used',
    'owed',
    'profit',
  ]);
  const payments = today.body.cards[0]!;
  expect(payments.current).toMatchObject({ by: 'store', total: 350_000 });
  expect(payments.previous).toMatchObject({ from: '2026-11-23', to: '2026-11-23', total: 200_000 });
  const received = today.body.cards.find((card) => card.id === 'received')!;
  expect(received.current.total).toBe(1);
  expect(received.aside).toMatchObject({ measure: 'repair.returned', total: 1 });
  // The month so far is compared with last month up to the same day, drawn per day.
  const month = await overview(p.ownerUserId, ownerDevice.token, {
    period: 'month',
    storeId: storeA,
  });
  expect(month.body.cards[0]!.current).toMatchObject({ by: 'day', total: 1_499_000, scoped: true });
  expect(month.body.cards[0]!.previous).toMatchObject({ from: '2026-10-01', to: '2026-10-30' });
  // A Manajer has no supplier debts, and a store they may not read gives no cards at all.
  const managerToday = await overview(manager, device.token, { period: 'today' });
  expect(managerToday.body.cards.map((card) => card.id)).not.toContain('owed');
  expect(managerToday.body.cards[0]!.current.total).toBe(300_000);
  const elsewhere = await overview(manager, device.token, { period: 'week', storeId: storeB });
  expect(elsewhere.body.cards).toStrictEqual([]);
  // The counter has no Beranda.
  expect((await overview(cashier, device.token, { period: 'today' })).status).toBe(403);
  // Beranda counts without AI: a Manajer whose AI switch is off keeps it (Joseph 2026-12-09).
  await h.idb.db
    .deleteFrom('rolePermissions')
    .where('tenantId', '=', p.tenantId)
    .where('permissionId', '=', 'platform.ai_ask')
    .execute();
  const withoutAi = await overview(manager, device.token, { period: 'today' });
  expect(withoutAi.status).toBe(200);
  expect(withoutAi.body.cards[0]!.current.total).toBe(300_000);
  const asked = await measure(device.token, manager, {
    measure: 'money.payments',
    from: '2026-11-30',
    to: '2026-11-30',
    by: 'total',
  });
  expect(asked.status).toBe(403);
});

test('Laba rugi counts each store from the ledger and its stock at average cost', async () => {
  h.clock.set(NOV30);
  const { p, storeA, storeB, device, manager } = await setup();
  const DAY = 24 * HOUR;
  const OCT = NOV30 - 40 * DAY;
  const owner = p.ownerUserId;
  let n = 0;
  const id = (at: number) => uuidv7(at + (n += 1));
  const line = (storeId: string, account: string, at: number, debit: number, credit = 0) =>
    h.idb.db
      .insertInto('moneyLines')
      .values({
        id: id(at),
        tenantId: p.tenantId,
        storeId,
        entryId: uuidv7(at + n),
        account,
        at: String(at),
        debit: String(debit),
        credit: String(credit),
      })
      .execute();
  // A servisan charged 1.000.000 and paid, 50.000 taken off it, and the month's costs.
  await line(storeA, 'receivable', NOV30, 1_000_000);
  await line(storeA, 'service_revenue', NOV30, 0, 1_000_000);
  await line(storeA, 'cash', NOV30, 1_000_000);
  await line(storeA, 'receivable', NOV30, 0, 1_000_000);
  await line(storeA, 'revenue_adjustment', NOV30, 50_000);
  await line(storeA, 'expense', NOV30 - DAY, 100_000);
  await line(storeA, 'salaries', NOV30 - 2 * DAY, 300_000);
  await line(storeA, 'cash_over_short', NOV30, 10_000);
  // October's revenue is last month's.
  await line(storeA, 'service_revenue', OCT, 0, 400_000);
  const item = async (name: string) => {
    const itemId = id(OCT);
    await h.idb.db
      .insertInto('inventoryItems')
      .values({
        id: itemId,
        tenantId: p.tenantId,
        name,
        nameAuto: 0,
        archived: 0,
        fieldValues: '{}',
        createdAt: String(OCT),
        createdBy: owner,
        updatedAt: String(OCT),
        updatedBy: owner,
      })
      .execute();
    return itemId;
  };
  const move = async (
    storeId: string,
    itemId: string,
    at: number,
    kind: string,
    qty: number,
    use: { kind: string; id: string } | null,
    unitCost?: number,
  ) => {
    const movementId = id(at);
    await h.idb.db
      .insertInto('inventoryMovements')
      .values({
        id: movementId,
        tenantId: p.tenantId,
        storeId,
        itemId,
        kind,
        qty,
        counted: kind === 'counted' ? 0 : null,
        at: String(at),
        userId: owner,
        useKind: use?.kind ?? null,
        useId: use?.id ?? null,
        useLabel: use === null ? null : 'X-1',
      })
      .execute();
    if (unitCost !== undefined) {
      await h.idb.db
        .insertInto('inventoryCosts')
        .values({
          movementId,
          tenantId: p.tenantId,
          storeId,
          itemId,
          unitCost,
          userId: owner,
          at: String(at),
        })
        .execute();
    }
    return movementId;
  };
  // An LCD bought at 100.000: one used on a servisan, the other written off by a count.
  const lcd = await item('LCD iPhone 11');
  await move(storeA, lcd, OCT, 'received', 2, { kind: 'purchase_receipt', id: id(OCT) }, 100_000);
  await move(storeA, lcd, NOV30, 'taken', -1, { kind: 'repair_ticket', id: id(NOV30) });
  await move(storeA, lcd, NOV30 + HOUR, 'counted', -1, null);
  // Batteries at 50.000 sent to Sentani: one counted in there at 60.000, one lost on the way.
  const battery = await item('Baterai Samsung A55');
  await move(
    storeA,
    battery,
    OCT,
    'received',
    4,
    { kind: 'purchase_receipt', id: id(OCT) },
    50_000,
  );
  const transferId = id(NOV30 - 3 * DAY);
  await h.idb.db
    .insertInto('inventoryTransfers')
    .values({
      id: transferId,
      tenantId: p.tenantId,
      storeId: storeA,
      toStoreId: storeB,
      transferNumber: 'TR-1',
      note: null,
      sentBy: owner,
      sentAt: String(NOV30 - 3 * DAY),
    })
    .execute();
  await move(storeA, battery, NOV30 - 3 * DAY, 'sent', -2, { kind: 'transfer', id: transferId });
  const arrivalId = id(NOV30 - 2 * DAY);
  await h.idb.db
    .insertInto('inventoryTransferArrivals')
    .values({
      id: arrivalId,
      tenantId: p.tenantId,
      storeId: storeB,
      transferId,
      note: null,
      userId: owner,
      at: String(NOV30 - 2 * DAY),
    })
    .execute();
  await move(
    storeB,
    battery,
    NOV30 - 2 * DAY,
    'received',
    1,
    { kind: 'transfer_arrival', id: arrivalId },
    60_000,
  );
  const settlementId = id(NOV30 - DAY);
  await h.idb.db
    .insertInto('inventoryTransferSettlements')
    .values({
      id: settlementId,
      tenantId: p.tenantId,
      storeId: storeA,
      transferId,
      reason: 'Hilang di kapal',
      userId: owner,
      at: String(NOV30 - DAY),
    })
    .execute();
  await h.idb.db
    .insertInto('inventoryTransferSettlementLines')
    .values({
      settlementId,
      position: 0,
      tenantId: p.tenantId,
      transferId,
      itemId: battery,
      outcome: 'lost',
      qty: 1,
    })
    .execute();
  // Two screens at 80.000 returned to a supplier, who gave 150.000 credit for them.
  const screen = await item('Touchscreen Redmi 9');
  await move(storeA, screen, OCT, 'received', 2, { kind: 'purchase_receipt', id: id(OCT) }, 80_000);
  const supplierId = id(OCT);
  await h.idb.db
    .insertInto('purchasingSuppliers')
    .values({
      id: supplierId,
      tenantId: p.tenantId,
      name: 'Jaya Cell',
      archived: 0,
      createdAt: String(OCT),
      createdBy: owner,
      updatedAt: String(OCT),
      updatedBy: owner,
    })
    .execute();
  const returnId = id(NOV30 - 6 * DAY);
  await h.idb.db
    .insertInto('purchasingReturns')
    .values({
      id: returnId,
      tenantId: p.tenantId,
      storeId: storeA,
      returnNumber: 'RT-1',
      supplierId,
      orderId: null,
      reason: 'Rusak',
      sentBy: owner,
      sentAt: String(NOV30 - 6 * DAY),
    })
    .execute();
  await move(storeA, screen, NOV30 - 6 * DAY, 'sent', -2, {
    kind: 'supplier_return',
    id: returnId,
  });
  const creditId = id(NOV30 - 5 * DAY);
  await h.idb.db
    .insertInto('purchasingReturnSettlements')
    .values({
      id: creditId,
      tenantId: p.tenantId,
      storeId: storeA,
      returnId,
      outcome: 'credited',
      note: null,
      userId: owner,
      at: String(NOV30 - 5 * DAY),
    })
    .execute();
  await h.idb.db
    .insertInto('purchasingReturnSettlementLines')
    .values({ settlementId: creditId, tenantId: p.tenantId, itemId: screen, qty: 2 })
    .execute();
  await h.idb.db
    .insertInto('purchasingCredits')
    .values({
      id: creditId,
      tenantId: p.tenantId,
      storeId: storeA,
      supplierId,
      billId: null,
      returnId,
      amount: 150_000,
      reference: null,
      note: null,
      createdBy: owner,
      createdAt: String(NOV30 - 5 * DAY),
    })
    .execute();
  // Sentani used a part nobody has priced: its cost is missing, never 0.
  const pin = await item('Konektor cas Type-C');
  await move(storeB, pin, NOV30 - 5 * DAY, 'received', 3, {
    kind: 'purchase_receipt',
    id: id(OCT),
  });
  await move(storeB, pin, NOV30 - 4 * DAY, 'taken', -1, { kind: 'repair_ticket', id: id(OCT) });
  // Two softcases sold at the counter for 70.000, bought at 20.000 each.
  const softcase = await item('Softcase Redmi 9');
  await move(
    storeA,
    softcase,
    OCT,
    'received',
    3,
    { kind: 'purchase_receipt', id: id(OCT) },
    20_000,
  );
  await move(storeA, softcase, NOV30 - DAY, 'sold', -2, { kind: 'sale', id: id(NOV30) });
  await line(storeA, 'cash', NOV30 - DAY, 70_000);
  await line(storeA, 'sales_revenue', NOV30 - DAY, 0, 70_000);

  const ownerDevice = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const ask = (by: string, storeIds?: string[], measureName = 'money.profit') =>
    measure(ownerDevice.token, owner, {
      measure: measureName,
      from: '2026-11-01',
      to: '2026-11-30',
      by,
      ...(storeIds === undefined ? {} : { storeIds }),
    });
  const lines = await ask('line', [storeA]);
  expect(lines.status).toBe(200);
  expect(lines.body.rows).toStrictEqual([
    { key: 'revenue', label: 'Pendapatan servis', value: 950_000 },
    { key: 'sales', label: 'Penjualan barang', value: 70_000 },
    { key: 'shipped', label: 'Selisih harga kirim', value: 10_000 },
    { key: 'parts', label: 'Modal sparepart', value: -100_000 },
    { key: 'goods', label: 'Modal barang terjual', value: -40_000 },
    { key: 'costs', label: 'Biaya toko', value: -100_000 },
    { key: 'salaries', label: 'Gaji dan komisi', value: -300_000 },
    // The count's LCD, the battery lost on the way, and 10.000 less credit than the screens cost.
    { key: 'stock', label: 'Selisih stok', value: -160_000 },
    { key: 'cash', label: 'Selisih kas', value: -10_000 },
  ]);
  expect(lines.body.total).toBe(320_000);
  const stores = await ask('store');
  expect(stores.body.rows).toStrictEqual([
    { key: storeA, label: 'Sorong Kota', value: 320_000 },
    { key: storeB, label: 'Sentani', value: 0 },
  ]);
  const unpriced = await ask('store', undefined, 'inventory.unpriced');
  expect(unpriced.body.rows).toStrictEqual([{ key: storeB, label: 'Sentani', value: 1 }]);
  // By part: the one Beranda offers to price.
  const unpricedParts = await ask('item', undefined, 'inventory.unpriced');
  expect(unpricedParts.body.rows).toStrictEqual([
    { key: pin, label: 'Konektor cas Type-C', value: 1 },
  ]);

  // Beranda: the month whatever the period, beside the whole of October.
  const res = await h.app.request('http://srv.test/v1/ai/overview', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ownerDevice.token}`,
      ...(await asPerson(h, ownerDevice.token, owner)),
    },
    body: JSON.stringify({ period: 'today', storeId: storeA }),
  });
  const card = ((await res.json()) as OverviewRes).cards.find((one) => one.id === 'profit')!;
  expect(card.current).toMatchObject({ by: 'line', from: '2026-11-01', total: 320_000 });
  expect(card.previous).toMatchObject({ from: '2026-10-01', to: '2026-10-31', total: 400_000 });
  expect(card.aside).toMatchObject({ measure: 'inventory.unpriced', total: 0 });
  expect(card.asideStoreIds).toBeUndefined();
  // Every store: the unpriced part is named with the store it is counted in.
  const everyRes = await h.app.request('http://srv.test/v1/ai/overview', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ownerDevice.token}`,
      ...(await asPerson(h, ownerDevice.token, owner)),
    },
    body: JSON.stringify({ period: 'today' }),
  });
  const everyCard = ((await everyRes.json()) as OverviewRes).cards.find(
    (one) => one.id === 'profit',
  )!;
  expect(everyCard.aside).toMatchObject({ by: 'item', total: 1 });
  expect(everyCard.asideStoreIds).toStrictEqual([storeB]);

  // Profit shows what parts cost: a Manajer reads none of it.
  const managerView = await measure(device.token, manager, {
    measure: 'money.profit',
    from: '2026-11-01',
    to: '2026-11-30',
    by: 'total',
  });
  expect(managerView.body).toMatchObject({ stores: [], total: 0 });

  // Laba rugi: Sentani used the battery Sorong Kota sent it at 60.000. As one business it cost what
  // Sorong Kota paid, and the 10.000 margin is no profit; Sentani alone counts the 60.000.
  await move(storeB, battery, NOV30 - DAY + 2 * HOUR, 'taken', -1, {
    kind: 'repair_ticket',
    id: id(NOV30 + 2 * HOUR),
  });
  const report = async (body: Record<string, unknown>) => {
    const reply = await h.app.request('http://srv.test/v1/ai/reports', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerDevice.token}`,
        ...(await asPerson(h, ownerDevice.token, owner)),
      },
      body: JSON.stringify({ report: 'profit', from: '2026-11-01', to: '2026-11-30', ...body }),
    });
    expect(reply.status).toBe(200);
    return ((await reply.json()) as ReportRes).tables;
  };
  const [business, waiting] = await report({});
  expect(business!.rows.map((row) => [row.key, row.values[0]])).toStrictEqual([
    ['revenue', 950_000],
    ['sales', 70_000],
    ['parts', -150_000],
    ['goods', -40_000],
    ['costs', -100_000],
    ['salaries', -300_000],
    ['stock', -160_000],
    ['cash', -10_000],
  ]);
  expect(business!.total).toMatchObject({ term: 'netProfit', values: [260_000] });
  expect(waiting!.rows.map((row) => [row.label, row.values])).toStrictEqual([
    ['Konektor cas Type-C', [1]],
  ]);
  const [sentani] = await report({ storeId: storeB });
  expect(sentani!.rows.map((row) => [row.key, row.values[0]])).toStrictEqual([['parts', -60_000]]);
  // A line opens what it counts: each part used, at the business's cost.
  const [parts] = await report({ open: { table: 'profit', column: 'amount', row: 'parts' } });
  expect(parts!.rows.map((row) => [row.label, row.values])).toStrictEqual([
    ['X-1', [NOV30, -100_000]],
    ['X-1', [NOV30 - DAY + 2 * HOUR, -50_000]],
  ]);
  const [all] = await report({ open: { table: 'profit', column: 'amount', row: '' } });
  expect(all!.total!.values).toStrictEqual([null, 260_000]);

  // Someone who reads buy prices but not Gaji: pay is counted in Biaya toko, never on its own.
  const bookkeeper = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'B',
    storeIds: [storeA, storeB],
    roleKeys: [],
  });
  await grantRole(h.idb.db, {
    tenantId: p.tenantId,
    userId: bookkeeper,
    roleId: `${p.tenantId.slice(0, 24)}${bookkeeper.slice(24)}`,
    roleName: 'test_books_no_pay',
    permissionIds: permissionRegistry.ids().filter((id) => !id.startsWith('pay.')),
  });
  const asBookkeeper = async (path: string, body: Record<string, unknown>) => {
    const reply = await h.app.request(`http://srv.test/v1/ai/${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerDevice.token}`,
        ...(await asPerson(h, ownerDevice.token, bookkeeper)),
      },
      body: JSON.stringify(body),
    });
    return { status: reply.status, body: (await reply.json()) as unknown };
  };
  const books = await asBookkeeper('measure', {
    measure: 'money.profit',
    from: '2026-11-01',
    to: '2026-11-30',
    by: 'line',
    storeIds: [storeA],
  });
  expect(books.status).toBe(200);
  const bookRows = (books.body as { rows: { key: string; value: number }[] }).rows;
  expect(bookRows.find((row) => row.key === 'salaries')).toBeUndefined();
  expect(bookRows.find((row) => row.key === 'costs')?.value).toBe(-400_000);
  const period = { report: 'profit', from: '2026-11-01', to: '2026-11-30' };
  const bookReport = await asBookkeeper('reports', period);
  expect(bookReport.status).toBe(200);
  const [bookProfit] = (bookReport.body as ReportRes).tables;
  expect(bookProfit!.rows.map((row) => [row.key, row.values[0]])).toStrictEqual([
    ['revenue', 950_000],
    ['sales', 70_000],
    ['parts', -150_000],
    ['goods', -40_000],
    ['costs', -400_000],
    ['stock', -160_000],
    ['cash', -10_000],
  ]);
  expect(bookProfit!.total).toMatchObject({ values: [260_000] });
  const payOpened = await asBookkeeper('reports', {
    ...period,
    open: { table: 'profit', column: 'amount', row: 'salaries' },
  });
  expect(payOpened.status).toBe(403);
  const costsOpened = await asBookkeeper('reports', {
    ...period,
    open: { table: 'profit', column: 'amount', row: 'costs' },
  });
  expect(costsOpened.status).toBe(200);
  expect((costsOpened.body as ReportRes).tables[0]!.rows.map((row) => row.values[1])).toStrictEqual(
    [-100_000],
  );
  for (const other of ['cashflow', 'accountant']) {
    const read = await asBookkeeper('reports', { ...period, report: other });
    expect(read.status).toBe(200);
    const terms = (read.body as ReportRes).tables.flatMap((table) =>
      table.rows.map((row) => row.term),
    );
    expect(terms).not.toContain('line.salaries');
    expect(terms).not.toContain('flow.salaries');
  }
});

test('the nightly look keeps findings that cite what was counted, shown only to who may read them', async () => {
  const { p, storeA, storeB, device, manager } = await setup();
  await ticket(p.tenantId, storeA, manager, NOV30, { technicianId: manager });
  await ticket(p.tenantId, storeB, p.ownerUserId, NOV30);
  await payment(p.tenantId, storeA, manager, NOV30, 500_000);

  const lookCalls: string[] = [];
  const findings = {
    findings: [
      // Sorong Kota's servisan: the Manajer may read it.
      { storeId: storeA, text: 'Servisan masuk Sorong Kota  turun;   perlu dicek.', cites: [0] },
      // Per technician: about staff, owners only.
      { storeId: storeA, text: 'Satu teknisi memegang semua servisan.', cites: [1] },
      // Cites nothing counted: dropped.
      { storeId: storeA, text: 'Tanpa sumber.', cites: [9] },
      // Not one of this business's stores: dropped.
      { storeId: uuidv7(1), text: 'Toko lain.', cites: [0] },
      // Both stores: the Manajer may not read Sentani.
      { storeId: null, text: 'Sentani lebih ramai dari Sorong Kota.', cites: [2] },
    ],
  };
  const lookAi: AiGateway = {
    async run(caller, feature, request) {
      expect(feature).toBe('nightlyLook');
      expect(caller).toEqual({ tenantId: p.tenantId, storeId: null, userId: null });
      lookCalls.push(request.system);
      const value =
        lookCalls.length === 1
          ? {
              queries: [
                {
                  measure: 'repair.received',
                  from: '2026-11-24',
                  to: '2026-11-30',
                  by: 'total',
                  storeIds: [storeA],
                  filter: null,
                },
                {
                  measure: 'repair.received',
                  from: '2026-11-24',
                  to: '2026-11-30',
                  by: 'technician',
                  storeIds: [storeA],
                  filter: null,
                },
                {
                  measure: 'repair.received',
                  from: '2026-11-24',
                  to: '2026-11-30',
                  by: 'store',
                  storeIds: null,
                  filter: null,
                },
              ],
            }
          : findings;
      return {
        value: request.parse(JSON.stringify(value), []),
        model: 'qwen3.7-plus',
        costMilliRp: 0,
      };
    },
  };
  const deps = {
    ai: lookAi,
    forTenant: h.idb.forTenant,
    now: () => NOV30 + 13 * HOUR,
    newId: () => uuidv7(),
  };
  expect(await runNightlyLook(deps, p.tenantId, '2026-11-30')).toBe(3);
  h.clock.set(NOV30 + 13 * HOUR);
  // The second call reads only what the server counted.
  expect(lookCalls[1]).toContain('"measure":"repair.received"');

  const owner = await summary(device.token, p.ownerUserId, '2026-11-30');
  expect(owner.body.findings?.map((finding) => [finding.text, finding.aboutStaff])).toStrictEqual([
    ['Servisan masuk Sorong Kota turun; perlu dicek.', false],
    ['Satu teknisi memegang semua servisan.', true],
    ['Sentani lebih ramai dari Sorong Kota.', false],
  ]);
  const theirs = await summary(device.token, manager, '2026-11-30');
  expect(theirs.body.findings?.map((finding) => finding.text)).toStrictEqual([
    'Servisan masuk Sorong Kota turun; perlu dicek.',
  ]);

  async function verdict(userId: string, id: string, value: string | null) {
    const res = await h.app.request(`http://srv.test/v1/ai/findings/${id}/verdict`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${device.token}`,
        ...(await asPerson(h, device.token, userId)),
      },
      body: JSON.stringify({ verdict: value }),
    });
    return res.status;
  }
  const [shared, staff] = owner.body.findings!;
  // A finding the Manajer may not see is not theirs to judge.
  expect(await verdict(manager, staff!.id, 'useful')).toBe(404);
  expect(await verdict(manager, shared!.id, 'bogus')).toBe(422);
  expect(await verdict(manager, shared!.id, 'notIssue')).toBe(204);
  const after = await summary(device.token, p.ownerUserId, '2026-11-30');
  expect(after.body.findings?.[0]?.verdict).toBe('notIssue');
  // Taken back, then given again: the latest word stands.
  expect(await verdict(manager, shared!.id, null)).toBe(204);
  expect(
    (await summary(device.token, p.ownerUserId, '2026-11-30')).body.findings?.[0]?.verdict,
  ).toBe(null);
  expect(await verdict(p.ownerUserId, shared!.id, 'notIssue')).toBe(204);

  // Another night, the same look is not raised again, and the model is told so.
  const before = (await summary(device.token, p.ownerUserId, '2026-11-30')).body.findings!.length;
  lookCalls.length = 0;
  findings.findings = [findings.findings[0]!];
  await ticket(p.tenantId, storeA, manager, NOV30 + 24 * HOUR);
  const nextDay = { ...deps, now: () => NOV30 + 37 * HOUR };
  expect(await runNightlyLook(nextDay, p.tenantId, '2026-12-01')).toBe(0);
  expect(lookCalls[0]).toContain('[not a problem] Servisan masuk Sorong Kota turun; perlu dicek.');
  expect((await summary(device.token, p.ownerUserId, '2026-11-30')).body.findings).toHaveLength(
    before,
  );
});

test('a day no store worked is not looked at', async () => {
  const { p } = await setup();
  const lookAi: AiGateway = {
    run() {
      throw new Error('no model call on a quiet day');
    },
  };
  const deps = {
    ai: lookAi,
    forTenant: h.idb.forTenant,
    now: () => NOV30 + 13 * HOUR,
    newId: () => uuidv7(),
  };
  expect(await runNightlyLook(deps, p.tenantId, '2026-11-30')).toBe(0);
});

test('a supplier order asked for is drafted with the parts of the list, for whoever may order', async () => {
  const { p, device, cashier } = await setup();
  const now = String(NOV30);
  const item = async (name: string, archived = 0) => {
    const id = uuidv7();
    await h.idb.db
      .insertInto('inventoryItems')
      .values({
        id,
        tenantId: p.tenantId,
        name,
        nameAuto: 0,
        archived,
        fieldValues: '{}',
        createdAt: now,
        createdBy: p.ownerUserId,
        updatedAt: now,
        updatedBy: p.ownerUserId,
      })
      .execute();
    return id;
  };
  const lcd = await item('LCD Samsung A55');
  await item('LCD Samsung A55 Original');
  await item('Baterai iPhone 11');
  await item('Baterai iPhone 11 Pro');
  await item('Kabel lama', 1);
  const supplierId = uuidv7();
  await h.idb.db
    .insertInto('purchasingSuppliers')
    .values({
      id: supplierId,
      tenantId: p.tenantId,
      name: 'Sumber Jaya',
      archived: 0,
      createdAt: now,
      createdBy: p.ownerUserId,
      updatedAt: now,
      updatedBy: p.ownerUserId,
    })
    .execute();
  plan = {
    queries: [],
    cannot: null,
    clarify: null,
    cost: null,
    order: {
      supplierId,
      lines: [
        // Its own name: that part, though a longer one holds the same words.
        { part: 'lcd samsung a55', qty: 5 },
        // Two parts hold these words equally: left for the person.
        { part: 'baterai iphone', qty: 2 },
        { part: 'Kabel lama', qty: 1 },
        { part: 'LCD Samsung A55', qty: 0 },
      ],
    },
    message: null,
  };
  const asked = await askIn(device.token, p.ownerUserId, 'Pesan 5 LCD A55 ke Sumber Jaya');
  expect(asked.status).toBe(200);
  expect(asked.body.answer).toContain('Pesan');
  expect(asked.body.drafts).toStrictEqual([
    {
      kind: 'purchasing.order',
      supplierId,
      supplierName: 'Sumber Jaya',
      // Named twice, one line; a quantity under one is one.
      lines: [{ itemId: lcd, name: 'LCD Samsung A55', qty: 6 }],
      unmatched: ['baterai iphone', 'Kabel lama'],
    },
  ]);
  expect(calls[0]!.system).toContain('Sumber Jaya');
  // A Kasir counts deliveries in but does not order: offered no suppliers, given no order.
  calls.length = 0;
  const theirs = await askIn(device.token, cashier, 'Pesan 5 LCD A55');
  if (theirs.status === 200) {
    expect(theirs.body.drafts).toBeUndefined();
    expect(calls[0]!.system).not.toContain('Sumber Jaya');
  }
});

test('a message to a customer is drafted for a servisan of this store, by its number or name', async () => {
  const { p, storeA, storeB, device, manager } = await setup();
  const technician = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'T',
    storeIds: [storeA],
    roleKeys: ['technician'],
  });
  const customer = async (storeId: string, name: string, phone: string | null) => {
    const id = uuidv7();
    await h.idb.db
      .insertInto('repairCustomers')
      .values({
        id,
        tenantId: p.tenantId,
        storeId,
        name,
        phone,
        createdAt: String(NOV30),
        createdBy: manager,
        updatedAt: String(NOV30),
        updatedBy: manager,
      })
      .execute();
    return id;
  };
  const servisan = async (
    storeId: string,
    ticketNumber: string,
    customerId: string,
    location = 'in_store',
  ) => {
    const id = uuidv7();
    await h.idb.db
      .insertInto('repairTickets')
      .values({
        id,
        tenantId: p.tenantId,
        storeId,
        ticketNumber,
        customerId,
        deviceBrand: 'Samsung ',
        deviceModel: 'A55',
        deviceColor: 'Hitam',
        complaint: 'LCD',
        intakeNotes: '',
        checklistJson: '[]',
        peripheralsJson: '[]',
        location,
        outcome: 'in_progress',
        quoteTotal: '0',
        createdAt: String(NOV30),
        createdBy: manager,
        updatedAt: String(NOV30),
      })
      .execute();
    return id;
  };
  const yakobus = await customer(storeA, 'Yakobus Mandowen', '0812 3456 7890');
  const theirs = await servisan(storeA, 'A3K-0012', yakobus);
  const maria = await customer(storeA, 'Maria Rumbewas', '081298765432');
  await servisan(storeA, 'A3K-0013', maria);
  await servisan(storeA, 'B7Q-0040', maria);
  await servisan(storeA, 'A3K-0014', await customer(storeA, 'Petrus', null));
  await servisan(storeB, 'C2X-0020', await customer(storeB, 'Sentani Orang', '0813111222'));
  const say = (ticket: string) => {
    plan = {
      queries: [],
      cannot: null,
      clarify: null,
      cost: null,
      order: null,
      message: { ticket, text: '  Sparepart LCD masih dalam pengiriman dari supplier.  ' },
    };
  };
  const expected = {
    kind: 'repair.message',
    ticketId: theirs,
    ticketNumber: 'A3K-0012',
    customerName: 'Yakobus Mandowen',
    device: 'Samsung A55',
    note: 'Sparepart LCD masih dalam pengiriman dari supplier.',
  };

  // By its whole number, any case; by its counter alone; by its customer's name.
  for (const named of ['a3k-0012', '12', 'Yakobus']) {
    say(named);
    const asked = await askIn(device.token, p.ownerUserId, `Kabari ${named} LCD masih dikirim`);
    expect(asked.status).toBe(200);
    expect(asked.body.drafts).toStrictEqual([expected]);
    expect(asked.body.answer).toContain('WhatsApp');
  }
  // The model is told it may write a message, and never reads the customer's number.
  expect(calls[0]!.system).toContain('"message"');
  expect(JSON.stringify(calls)).not.toContain('3456');

  // A follow-up reads what was drafted without the customer's name.
  say('Yakobus');
  const first = await askIn(device.token, p.ownerUserId, 'Kabari Yakobus LCD masih dikirim');
  calls.length = 0;
  await askIn(device.token, p.ownerUserId, 'tambahkan besok sore', first.body.conversationId!);
  expect(JSON.stringify(calls[0]!.messages)).toContain('A3K-0012');
  expect(JSON.stringify(calls[0]!.messages)).not.toContain('Mandowen');

  // Two servisan answer to a name; another store's; a number WhatsApp cannot take.
  const answers: Record<string, string> = {
    Maria: 'lebih dari satu',
    'C2X-0020': 'tidak saya temukan',
    'A3K-0014': 'A3K-0014',
  };
  for (const [named, answer] of Object.entries(answers)) {
    say(named);
    const asked = await askIn(device.token, p.ownerUserId, `Kabari ${named}`);
    expect(asked.status).toBe(200);
    expect(asked.body.drafts).toBeUndefined();
    expect(asked.body.answer).toContain(answer);
  }

  // Someone who does not talk to customers is not offered it, and gets no message.
  say('A3K-0012');
  calls.length = 0;
  const notTheirs = await askIn(device.token, technician, 'Kabari A3K-0012');
  if (notTheirs.status === 200) {
    expect(notTheirs.body.drafts).toBeUndefined();
    expect(calls[0]!.system).toContain('may not message customers');
  }
});
