// The business catalog over HTTP (docs/ai.md): figures only from named measures, counted by store
// day (WIT), and only over the stores where the person may both ask AI and read what is counted.
import type { AskRes, MeasureRes } from '@bolusi/schemas';
import { afterEach, beforeEach, expect, test } from 'vitest';

import type { AskPlan } from '../../../src/ai/ask.js';
import type { AiGateway, AiRequest } from '../../../src/ai/gateway.js';
import { uuidv7 } from '../../../src/uuidv7.js';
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
  plan = { queries: [], cannot: null };
  // The plan call asks for JSON; the answer call is plain text, worded from what it was given.
  const ai: AiGateway = {
    async run(_caller, feature, request) {
      expect(feature).toBe('assistant');
      calls.push(request as AiRequest<unknown>);
      const value = request.jsonSchema === undefined ? 'Jawaban.' : plan;
      return { value: value as never, model: 'qwen3.7-plus', costMilliRp: 500 };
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
  over: { technicianId?: string; returnedAt?: number; cancelledAt?: number } = {},
) {
  await h.idb.db
    .insertInto('repairTickets')
    .values({
      id: uuidv7(createdAt),
      tenantId,
      storeId,
      ticketNumber: `K-${String(Math.random()).slice(2, 8)}`,
      customerId: uuidv7(createdAt),
      deviceBrand: 'Samsung',
      deviceModel: 'A55',
      deviceColor: 'Hitam',
      complaint: 'LCD',
      intakeNotes: '',
      checklistJson: '[]',
      peripheralsJson: '[]',
      location: 'in_store',
      outcome: 'in_progress',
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

async function payment(tenantId: string, storeId: string, by: string, at: number, amount: number) {
  await h.idb.db
    .insertInto('moneyEntries')
    .values({
      id: uuidv7(at),
      tenantId,
      storeId,
      kind: 'payment_received',
      amount: String(amount),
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

test('payments add up without voided ones; the counter may not ask', async () => {
  const { p, storeA, device, manager, cashier } = await setup();
  await payment(p.tenantId, storeA, cashier, NOV30, 150_000);
  await payment(p.tenantId, storeA, cashier, NOV30 + HOUR, 50_000);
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
      },
      {
        measure: 'repair.received',
        from: '2026-11-30',
        to: '2026-11-30',
        by: 'total',
        storeIds: [storeB],
      },
      {
        measure: 'repair.received',
        from: 'kemarin',
        to: '2026-11-30',
        by: 'total',
        storeIds: null,
      },
    ],
    cannot: null,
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

test('a question no measure answers says so without a second call; the counter may not ask', async () => {
  const { device, manager, cashier } = await setup();
  plan = { queries: [], cannot: 'Stok belum bisa ditanyakan.' };
  const res = await ask(device.token, manager, 'Stok LCD berapa?');
  expect(res.body).toStrictEqual({ answer: 'Stok belum bisa ditanyakan.', results: [] });
  expect(calls).toHaveLength(1);
  expect((await ask(device.token, cashier, 'Berapa omzet?')).status).toBe(403);
});
