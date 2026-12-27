// "Ringkasan kas": what a counted day says on paper, read through the same queries as Riwayat.
import { initI18n } from '@bolusi/i18n';
import { afterEach, beforeAll, expect, test } from 'vitest';

import { readDayRecords, WHOLE_DAY } from '../src/money/day-records.js';
import { canPrintDay, daySummaryDocument } from '../src/money/day-summary.js';
import { registerMoneyCatalog } from '../src/money/i18n.js';
import en from '../src/money/i18n/en.json' with { type: 'json' };
import id from '../src/money/i18n/id.json' with { type: 'json' };
import { dayStart, seesExpected } from '../src/money/kas.js';
import type { DrawerUntilCount } from '../src/money/queries.js';
import type { MoneyRuntime } from '../src/money/runtime.js';
import { REPAIR_DOCUMENT_KIND } from '../src/repair/index.js';
import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerMoneyCatalog({ id, en });
});

let h: RepairHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

const header = { name: 'Toko Sorong Kota', lines: [], logo: null };

/** The harness read as this person's Kas reads it; `blind`, as someone who only counts. */
function reader(harness: RepairHarness, userId: string, blind: boolean) {
  const rt = {
    query: (name: string, input: unknown) =>
      harness.moneyQuery(name as never, input as never, userId),
    hasPermission: () => !blind,
    limitOf: () => (blind ? 0 : null),
    partiesOf: () => Promise.resolve(new Map()),
  } as unknown as MoneyRuntime;
  return {
    records: (day: number) => readDayRecords(rt, day, WHOLE_DAY),
    drawerDays: async (day: number) => {
      const { rows } = await readDayRecords(rt, day, WHOLE_DAY);
      const parts = new Map<string, DrawerUntilCount>();
      for (const { id } of rows.filter((row) => row.kind === 'cash_counted')) {
        const [one] = (await rt.query('drawerUntilCount', { countId: id, from: day })).rows;
        if (one !== undefined) parts.set(id, one);
      }
      return parts;
    },
    seesDrawer: seesExpected(rt.hasPermission, rt.limitOf),
  };
}

async function countedDay(harness: RepairHarness): Promise<number> {
  const day = dayStart(harness.now());
  const { ticketId, ticketNumber } = (await harness.run(
    'openTicket',
    intake(harness),
    harness.cashierId,
  )) as { ticketId: string; ticketNumber: string };
  await harness.money(
    'moveCash',
    { kind: 'float', amount: 200_000, reason: 'Modal pagi' },
    harness.ownerId,
  );
  await harness.money(
    'receivePayments',
    {
      document: { kind: REPAIR_DOCUMENT_KIND, id: ticketId, label: ticketNumber },
      payments: [{ account: 'cash', amount: 50_000 }],
    },
    harness.cashierId,
  );
  return day;
}

test('a day can be printed once its drawer was counted, not before', async () => {
  h = await openRepairHarness(9301);
  const day = await countedDay(h);
  const owner = reader(h, h.ownerId, false);
  expect(canPrintDay((await owner.records(day)).rows)).toBe(false);
  await h.money('countCash', { counted: 250_000 }, h.ownerId);
  expect(canPrintDay((await owner.records(day)).rows)).toBe(true);
});

test('each count is named by what it did to the drawer, and opening it is nothing to print yet', async () => {
  h = await openRepairHarness(9305);
  const day = await countedDay(h);
  const owner = reader(h, h.ownerId, false);
  await h.money('countCash', { counted: 250_000, shift: 'open' }, h.ownerId);
  expect(canPrintDay((await owner.records(day)).rows)).toBe(false);
  await h.money('countCash', { counted: 250_000, shift: 'handover' }, h.ownerId);
  await h.money('countCash', { counted: 250_000, shift: 'close' }, h.ownerId);
  const records = await owner.records(day);
  expect(canPrintDay(records.rows)).toBe(true);
  const doc = daySummaryDocument(
    records,
    day,
    { seesDrawer: true, drawerDays: new Map(), printed: { at: h.now(), by: 'Rina' } },
    header,
  );
  const headings = doc.blocks.flatMap((block) => (block.kind === 'heading' ? [block.text] : []));
  expect(headings.slice(-3).map((text) => text.split(' · ')[0])).toEqual([
    'Buka kas',
    'Ganti kasir',
    'Tutup kas',
  ]);
});

test('the page says the takings, the moves and how far off the count was', async () => {
  h = await openRepairHarness(9302);
  const day = await countedDay(h);
  await h.money('countCash', { counted: 240_000, note: 'Uang kecil kurang' }, h.ownerId);
  const owner = reader(h, h.ownerId, false);
  const doc = daySummaryDocument(
    await owner.records(day),
    day,
    {
      seesDrawer: owner.seesDrawer,
      drawerDays: await owner.drawerDays(day),
      printed: { at: h.now(), by: 'Rina' },
    },
    header,
  );
  const text = JSON.stringify(doc.blocks).replaceAll('\u00a0', ' ');
  for (const said of [
    'Rp 50.000',
    'Modal pagi',
    'Rp 200.000',
    'Rp 240.000',
    'Rp 250.000',
    'Kurang Rp 10.000',
    'Uang kecil kurang',
  ]) {
    expect(text).toContain(said);
  }
  expect(JSON.stringify(doc.meta)).toContain('Rina');
  // The count's figure adds up on paper: nothing there before, all of it in since.
  expect([...(await owner.drawerDays(day)).values()]).toEqual([
    { before: 0, cashIn: 250_000, cashOut: 0 },
  ]);
  // The one who printed it signs, not the counter, who may count blind.
  expect(JSON.stringify(doc.closing)).toContain('Diperiksa oleh');
  expect(JSON.stringify(doc.closing)).not.toContain('Dihitung oleh');
});

test('whoever counts blind gets the count alone, with nothing to work the drawer out from', async () => {
  h = await openRepairHarness(9303);
  const day = await countedDay(h);
  await h.money('countCash', { counted: 240_000, note: 'Uang kecil kurang' }, h.ownerId);
  const blind = reader(h, h.cashierId, true);
  const doc = daySummaryDocument(
    await blind.records(day),
    day,
    {
      seesDrawer: blind.seesDrawer,
      drawerDays: await blind.drawerDays(day),
      printed: { at: h.now(), by: null },
    },
    header,
  );
  const text = JSON.stringify(doc).replaceAll('\u00a0', ' ');
  expect(text).toContain('Rp 240.000');
  for (const hidden of ['50.000', '200.000', '10.000', 'Kurang Rp', 'Seharusnya']) {
    expect(text).not.toContain(hidden);
  }
});

test('a payment cancelled after the count is told apart, and the count still adds up', async () => {
  h = await openRepairHarness(9304);
  const day = await countedDay(h);
  await h.money('countCash', { counted: 250_000 }, h.ownerId);
  const owner = reader(h, h.ownerId, false);
  const paid = (await owner.records(day)).rows.find((row) => row.kind === 'payment_received')!;
  await h.money('voidPayment', { entryId: paid.id, reason: 'Salah catat' }, h.ownerId);
  const records = await owner.records(day);
  const doc = daySummaryDocument(
    records,
    day,
    {
      seesDrawer: true,
      drawerDays: await owner.drawerDays(day),
      printed: { at: h.now(), by: 'Rina' },
    },
    header,
  );
  const text = JSON.stringify(doc.blocks).replaceAll('\u00a0', ' ');
  expect(text).toContain('Pembayaran dibatalkan');
  expect([...(await owner.drawerDays(day)).values()]).toEqual([
    { before: 0, cashIn: 250_000, cashOut: 0 },
  ]);
  expect(text).toContain('Pas');
});
