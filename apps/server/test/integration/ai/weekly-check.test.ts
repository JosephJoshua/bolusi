// The weekly check end to end (docs/ai.md, "Weekly check"): a made-up year in the log, what the
// server finds in it, what the model is shown and may say, and who reads the result.
import type { ConversationRes, SummaryRes } from '@bolusi/schemas';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { runDueWeekChecks, visibleWeek, type WeeklyRunDeps } from '../../../src/ai/weekly.js';
import { ChatPacer } from '../../../src/push/chat-pace.js';
import { InMemorySyncCoalescer, NO_LIVE_CONNECTIONS } from '../../../src/push/fanout.js';
import { FakePushPort } from '../../../src/push/port.js';
import { END, idOf, madeUpYear, type MadeUpOp } from '../../../src/unusual/made-up-shop.js';
import { uuidv7 } from '../../../src/uuidv7.js';
import {
  asPerson,
  makeIdentityHarness,
  provision,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../../helpers/identity-app.js';
import { writeLog } from '../../helpers/made-up-log.js';
import { scriptedAi, toolResults, type ScriptedAi } from './asking.js';

const HOUR = 3_600_000;
const WEEK = 7 * 24 * HOUR;
const SUNDAY = '2026-12-27';

let h: IdentityHarness;
let model: ScriptedAi;
let port: FakePushPort;
let shop: Awaited<ReturnType<typeof openShop>>;

/** A business of two stores with a year behind it; in the last week copies were entered and cancelled. */
async function openShop() {
  const p = await provision(h, {
    tenantName: 'T',
    storeNames: ['Sorong Kota', 'Sentani'],
    ownerName: 'Ibu Tina',
    ownerLogin: 'tina',
  });
  const [storeA, storeB] = p.storeIds as [string, string];
  const person = (name: string, storeId: string, role: string) =>
    seedUser(h, { tenantId: p.tenantId, name, storeIds: [storeId], roleKeys: [role] });
  const manager = await person('Rudi', storeA, 'manager');
  const cashier = await person('Ani', storeA, 'cashier');
  const other = await person('Dewi', storeB, 'cashier');
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  const ownPhone = await seedDevice(h, { tenantId: p.tenantId, storeId: storeA });
  let extra = 50_000_000;
  const copied = (op: MadeUpOp, ago: number): MadeUpOp[] => {
    if (op.storeId !== storeA || op.type !== 'repair.ticket_opened') return [op];
    if (ago !== 5 && ago !== 6) return [op];
    const entityId = idOf((extra += 1));
    const at = op.at + 60_000;
    return [
      op,
      { ...op, entityId, at },
      {
        ...op,
        type: 'repair.ticket_cancelled',
        entityId,
        at: at + 200_000,
        payload: { reason: 'dobel, kata Pak Markus 0812-3456-7890', fee: 0 },
      },
    ];
  };
  const log = madeUpYear(2, copied, [
    { id: storeA, daily: 14, people: [cashier, manager] },
    { id: storeB, daily: 8, people: [other] },
  ]);
  await writeLog(h, { tenantId: p.tenantId, deviceId: device.deviceId }, log);
  return { ...p, storeA, storeB, manager, cashier, device, ownPhone };
}

beforeAll(async () => {
  model = scriptedAi('weeklyCheck');
  h = await makeIdentityHarness({ deps: () => ({ ai: model.ai }) });
  h.clock.set(END - 400 * 24 * HOUR);
  shop = await openShop();
  h.clock.set(END + 8 * HOUR);
  port = new FakePushPort();
});
afterAll(async () => {
  await h.close();
});

const deps = (tenantIds: readonly string[] = [shop.tenantId]): WeeklyRunDeps => ({
  authDirectory: { findEveningTenants: () => Promise.resolve(tenantIds) },
  ai: model.ai,
  forTenant: h.idb.forTenant,
  pushDelivery: {
    forTenant: h.idb.forTenant,
    pushPort: port,
    liveConnections: NO_LIVE_CONNECTIONS,
    coalescer: new InMemorySyncCoalescer(),
    chatPacer: new ChatPacer(),
    receiptScheduler: { schedule: () => undefined },
    now: () => h.clock.now(),
  },
  now: () => h.clock.now(),
});

async function request<T>(userId: string, method: string, path: string, body?: unknown) {
  const { token } = shop.device;
  const res = await h.app.request(`http://srv.test/v1/ai/${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(await asPerson(h, token, userId)),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (res.status === 204 ? null : await res.json()) as T };
}
const weekOf = async (userId: string) =>
  (await request<SummaryRes>(userId, 'GET', `summary?day=${SUNDAY}`)).body.week;

/** The cases the model was first shown. */
interface Shown {
  readonly case: number;
  readonly type: string;
  readonly store: string;
  readonly says?: readonly string[];
}
const shownIn = (at: number): Shown[] => {
  const part = model.calls[at]!.messages[0]!.parts[0]!;
  if (part.kind !== 'text') throw new Error('expected words');
  return part.text
    .split('\n')
    .slice(1)
    .map((line) => JSON.parse(line) as Shown);
};

const TITLE = 'Servisan dicatat dua kali';
const FOUND = 'Dalam dua hari banyak servisan dicatat dua kali lalu dibatalkan. Cek alasannya.';

test('it runs on Monday morning only, and finds the copies without being told of them', async () => {
  h.clock.set(END + 6 * HOUR);
  await runDueWeekChecks(deps());
  expect(model.calls).toHaveLength(0);

  h.clock.set(END + 8 * HOUR);
  await h.idb.db
    .updateTable('devices')
    .set({ personalUserId: shop.ownerUserId })
    .where('id', '=', shop.ownPhone.deviceId)
    .execute();
  await h.idb.db
    .insertInto('pushTokens')
    .values({
      id: uuidv7(),
      tenantId: shop.tenantId,
      deviceId: shop.ownPhone.deviceId,
      userId: shop.ownerUserId,
      expoPushToken: 'ExponentPushToken[owner]',
      updatedAt: 1,
    })
    .execute();
  // It reads the first case, then first says what it may not, then what stands.
  model.script.push(
    [
      ['read_case', { case: 1 }],
      ['read_case', { case: 99 }],
      ['draft_cost', {}],
    ],
    JSON.stringify({
      findings: [
        { cases: [1], title: TITLE, text: 'Kasir curang, rugi Rp 98.765.432.' },
        { cases: [1], title: TITLE, text: FOUND },
      ],
      explained: [],
    }),
    JSON.stringify({
      findings: [
        { cases: [1], title: TITLE, text: FOUND },
        // Told already, and one that is not there.
        { cases: [1], title: TITLE, text: 'Sekali lagi.' },
        { cases: [77], title: TITLE, text: 'Tidak ada kasusnya.' },
      ],
      explained: [{ case: 2, why: 'Bagian dari hal yang sama.' }],
    }),
  );
  await runDueWeekChecks(deps());

  const shown = shownIn(0);
  expect(shown.some((one) => one.type === 'repair.ticket_cancelled')).toBe(true);
  expect(shown.every((one) => one.store !== '')).toBe(true);
  // Everything goes to a paid key, and no tool that needs somebody there is offered.
  expect(model.calls.every((call) => call.paidOnly === true)).toBe(true);
  const offered = model.calls[0]!.tools!.list.map((tool) => tool.name);
  expect(offered).toContain('read_case');
  expect(offered).not.toContain('draft_cost');
  expect(offered).not.toContain('remember');
  // What people typed is read with every phone number as a mark.
  const [records, missing] = toolResults(model.calls[1]!) as [{ rows: unknown[] }, unknown];
  expect(records.rows.length).toBeGreaterThan(3);
  expect(missing).toEqual({ error: 'There is no such case.' });
  const sent = JSON.stringify(model.calls.map((call) => call.messages));
  expect(sent).toContain('dobel, kata Pak Markus');
  expect(sent).not.toContain('0812-3456-7890');

  expect(port.allSent.map((one) => one.push)).toEqual([
    expect.objectContaining({
      title: 'Pemeriksaan minggu lalu',
      body: 'Ada beberapa hal yang perlu Anda cek.',
      data: { category: 'summary', route: 'summary', params: { day: SUNDAY } },
    }),
  ]);
}, 60_000);

test('only the main owner reads it, with the records behind it, and says whether it helped', async () => {
  const week = await weekOf(shop.ownerUserId);
  expect(week).toMatchObject({ from: '2026-12-21', to: SUNDAY });
  expect(week?.findings.map((one) => one.text)).toEqual([FOUND]);
  const [finding] = week!.findings;
  expect(finding?.storeId).toBe(shop.storeA);
  const [source] = finding!.sources;
  if (source?.kind !== 'changes') throw new Error('expected the records');
  expect(source.rows.length).toBeGreaterThan(3);
  expect(source.rows[0]?.record?.kind).toBe('repair.ticket');
  const theirs = await request<SummaryRes>(shop.manager, 'GET', `summary?day=${SUNDAY}`);
  expect(theirs.status).toBe(200);
  expect(theirs.body.week).toBeUndefined();

  const judge = (userId: string, verdict: string) =>
    request(userId, 'PUT', `findings/${finding!.id}/verdict`, { verdict });
  expect((await judge(shop.manager, 'useful')).status).toBe(404);
  expect((await judge(shop.ownerUserId, 'notIssue')).status).toBe(204);

  // The summary of that Sunday says it, and says it again with the word it was given.
  const opened = await request<ConversationRes>(shop.ownerUserId, 'POST', 'summary/open', {
    day: SUNDAY,
  });
  expect(opened.body.turns[0]?.answer).toContain(`Sorong Kota: ${TITLE}. ${FOUND}`);
  expect(opened.body.turns[0]?.summary?.week?.findings[0]?.verdict).toBe('notIssue');
  const managers = await request<ConversationRes>(shop.manager, 'POST', 'summary/open', {
    day: SUNDAY,
  });
  expect(managers.body.turns[0]?.answer).not.toContain(FOUND);
});

test('a week is looked into once, and what is not a problem is not brought up again', async () => {
  const before = model.calls.length;
  await runDueWeekChecks(deps());
  expect(model.calls).toHaveLength(before);

  // A week later the copies still stand out in the quarter, and stay told.
  h.clock.set(END + WEEK + 8 * HOUR);
  // Asked once more of the cases it said nothing of.
  model.script.push('{"findings":[]}', '{"findings":[]}');
  await runDueWeekChecks(deps());
  const again = model.calls.length === before ? [] : shownIn(before);
  expect(again.flatMap((one) => one.says ?? []).join()).not.toMatch(/@same|dobel/);
  const week = await h.idb.db
    .selectFrom('aiWeekChecks')
    .select(['week', 'doneAt'])
    .where('week', '=', '2027-01-03')
    .executeTakeFirst();
  expect(week?.doneAt).toEqual(expect.anything());
}, 60_000);

test('a business with no usual yet is told nothing, and reads nothing of another', async () => {
  h.clock.set(END + 8 * HOUR);
  const fresh = await provision(h, {
    tenantName: 'New',
    storeNames: ['Baru'],
    ownerName: 'N',
    ownerLogin: 'new',
  });
  const before = { calls: model.calls.length, sent: port.allSent.length };
  await runDueWeekChecks(deps([fresh.tenantId]));
  expect(model.calls).toHaveLength(before.calls);
  expect(port.allSent).toHaveLength(before.sent);
  const row = await h.idb.db
    .selectFrom('aiWeekChecks')
    .select(['doneAt', 'findings'])
    .where('tenantId', '=', fresh.tenantId)
    .executeTakeFirstOrThrow();
  expect(row.doneAt).not.toBeNull();
  expect(row.findings).toBeNull();
});

/** Kinds of work that each went wrong in their own way last week: more than are looked into at once. */
const KINDS = [
  'repair.ticket_opened',
  'repair.ticket_cancelled',
  'repair.device_returned',
  'repair.diagnosis_recorded',
  'repair.quote_revised',
  'repair.note_added',
  'money.cash_counted',
  'money.cash_moved',
  'money.payment_received',
  'money.payment_refunded',
  'inventory.stock_adjusted',
  'inventory.stock_received',
  'inventory.item_archived',
  'sales.sale_recorded',
  'sales.sale_voided',
  'purchasing.order_placed',
];

test('nothing that stood out is lost: past the first few it is looked into, told, or counted', async () => {
  h.clock.set(END - 400 * 24 * HOUR);
  const p = await provision(h, {
    tenantName: 'Ramai',
    storeNames: ['Manokwari'],
    ownerName: 'Pak Yan',
    ownerLogin: 'yan',
  });
  const storeId = p.storeIds[0]!;
  const device = await seedDevice(h, { tenantId: p.tenantId, storeId });
  const log = KINDS.flatMap((type, kind) =>
    Array.from({ length: 300 }, (_, ago): MadeUpOp => {
      const n = 80_000_000 + kind * 1_000 + ago;
      return {
        type,
        at: END - ago * 24 * HOUR - (kind + 2) * HOUR,
        storeId,
        userId: p.ownerUserId,
        entityId: idOf(n + 500_000),
        payload: { how: ago < 7 ? 'ganjil' : 'biasa' },
      };
    }),
  );
  await writeLog(h, { tenantId: p.tenantId, deviceId: device.deviceId }, log, 80_000_000);
  h.clock.set(END + 8 * HOUR);

  const before = model.calls.length;
  const telling = (from: number, to: number): string =>
    JSON.stringify({
      findings: Array.from({ length: to - from + 1 }, (_, n) => ({
        cases: [from + n],
        title: 'Catatan ganjil',
        text: 'Cek catatannya.',
      })),
    });
  // Seven told and five forgotten, so it is asked of those; then the second look fails.
  model.script.push(telling(1, 7), telling(1, 7), 'maaf', 'maaf', 'maaf');
  await runDueWeekChecks(deps([p.tenantId]));

  expect(shownIn(before)).toHaveLength(12);
  const second = shownIn(before + 1);
  expect(second.length).toBeGreaterThan(0);
  const seen = await h.idb.forTenant(p.tenantId, (db) =>
    visibleWeek(db, SUNDAY, { tenantId: p.tenantId, userId: p.ownerUserId }),
  );
  expect(seen?.findings).toHaveLength(7);
  expect(seen?.unchecked).toBe(5 + second.length);

  // Every case looked into: the second look hears what the first told, and nothing is left over.
  await h.idb.db.deleteFrom('aiWeekChecks').where('tenantId', '=', p.tenantId).execute();
  model.script.length = 0;
  const again = model.calls.length;
  model.script.push(telling(1, 12), telling(13, 12 + second.length));
  await runDueWeekChecks(deps([p.tenantId]));
  expect(model.calls[again + 1]!.system).toContain('Catatan ganjil. Cek catatannya.');
  const all = await h.idb.forTenant(p.tenantId, (db) =>
    visibleWeek(db, SUNDAY, { tenantId: p.tenantId, userId: p.ownerUserId }),
  );
  expect(all?.findings).toHaveLength(12 + second.length);
  expect(all?.unchecked).toBe(0);
}, 60_000);
