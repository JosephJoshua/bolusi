// The price list in a servisan's price: the lines an intake starts from, and the floor a priced
// servisan keeps to, which only a discount line goes below.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import {
  emptyIntakeDraft,
  listedAsDiscount,
  stepProblems,
  withoutLine,
  type QuoteLineDraft,
} from '../src/repair/flows.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { pickedRepairs } from '../src/repair/intake-prices.js';
import { changeBelowList, firstPriceBelowList } from '../src/repair/rules.js';
import { DEFAULT_INTAKE_OPTIONS } from '../src/repair/intake-options.js';
import {
  belowList,
  listFloor,
  listedLines,
  listedRow,
  withListedLines,
  withMarks,
} from '../src/repair/listed-quote.js';
import type { PriceRow } from '../src/repair/prices.queries.js';

import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idCatalog, en: enCatalog });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

async function expectRefusal(p: Promise<unknown>, reason: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${reason}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect(refusalKeyOf(err as DomainError)).toBe(`repair.refusal.${reason}`);
}

const row = (over: Partial<PriceRow>): PriceRow => ({
  id: 'p',
  repairType: 'screen',
  grade: null,
  models: [{ brand: 'Samsung', model: 'Galaxy A14' }],
  listAmount: 500_000,
  storeAmount: null,
  amount: 500_000,
  updatedAt: 0,
  ...over,
});

describe('which row prices a repair', () => {
  test("the grade's own row first, else the row for any grade, else none", () => {
    const rows = [
      row({ id: 'any', grade: null, amount: 400_000 }),
      row({ id: 'kw', grade: 'kw', amount: 300_000 }),
    ];
    expect(listedRow(rows, 'screen', 'kw')?.id).toBe('kw');
    expect(listedRow(rows, 'screen', 'original')?.id).toBe('any');
    expect(listedRow(rows, 'screen', null)?.id).toBe('any');
    expect(listedRow(rows, 'battery', null)).toBeNull();
    expect(listedRow([row({ grade: 'kw' })], 'screen', 'original')).toBeNull();
  });
});

describe('the lines an intake starts from', () => {
  const options = DEFAULT_INTAKE_OPTIONS;
  const rows = [
    row({ id: 'lcd', repairType: 'screen', grade: 'original', amount: 650_000 }),
    row({ id: 'bat', repairType: 'battery', grade: null, amount: 150_000 }),
  ];
  const draft = {
    ...emptyIntakeDraft(),
    repairTypes: ['screen', 'battery'],
    grades: { screen: 'original', battery: 'original' },
  };

  test('each picked repair the list prices gets its line, named as the servisan names it', () => {
    const listed = listedLines(rows, pickedRepairs(draft, options));
    expect(listed.map((l) => [l.key, l.kind, l.amount])).toEqual([
      ['screen|original', 'part', 650_000],
      ['battery|original', 'part', 150_000],
    ]);
    expect(listed[0]!.description).toBe('Ganti layar (Original)');
    expect(listFloor(listed)).toBe(800_000);
    // A warranty claim is free: the list stays out of it.
    const claim = {
      ...draft,
      claimOf: { ticketId: 't', ticketNumber: 'A-1', warrantyUntil: null, imei: '' },
    };
    expect(pickedRepairs(claim, options)).toEqual([]);
  });

  test("the counter's changes stay; repairs picked or dropped add or take their lines", () => {
    const listed = listedLines(rows, pickedRepairs(draft, options));
    const empty: QuoteLineDraft = { kind: 'part', description: '', amount: 0 };
    let lines = withListedLines([empty], listed);
    expect(lines.map((l) => l.listed)).toEqual(['screen|original', 'battery|original']);
    // Raised, and a line of the counter's own: both stay, the list's lines first.
    lines = [
      { ...lines[0]!, amount: 700_000 },
      lines[1]!,
      { kind: 'labour', description: 'Cek', amount: 20_000 },
    ];
    expect(withListedLines(lines, listed)).toEqual(lines);
    // Battery no longer picked: its line goes, the rest stays as it was.
    expect(withListedLines(lines, listed.slice(0, 1)).map((l) => l.amount)).toEqual([
      700_000, 20_000,
    ]);
  });

  test('a list line taken out is not filled in again', () => {
    const listed = listedLines(rows, pickedRepairs(draft, options));
    const filled = { ...draft, lines: withListedLines([], listed) };
    const taken = withoutLine(filled, 1);
    expect(taken.unlisted).toEqual(['battery|original']);
    const wanted = listed.filter((l) => !taken.unlisted.includes(l.key));
    expect(withListedLines(taken.lines, wanted)).toEqual(taken.lines);
  });

  test('lines known only by their words get their mark back, so the list adds none twice', () => {
    const listed = listedLines(rows, pickedRepairs(draft, options));
    const byKey = new Map(listed.map((line) => [line.key, line]));
    // The screen's price raised, the battery's line reworded: neither is charged a second time.
    const saved: QuoteLineDraft[] = [
      { kind: 'part', description: listed[0]!.description, amount: 900_000 },
      { kind: 'part', description: 'Baterai dari pelanggan', amount: 50_000 },
    ];
    const marked = withMarks(saved, [...byKey.keys()], byKey);
    expect(marked.unlisted).toEqual(['battery|original']);
    const wanted = listed.filter((line) => !marked.unlisted.includes(line.key));
    expect(withListedLines(marked.lines, wanted).map((line) => line.amount)).toEqual([
      900_000, 50_000,
    ]);
  });

  test('typed below the list, the line goes back to it with the difference as a discount', () => {
    const lines: QuoteLineDraft[] = [
      { kind: 'part', description: 'Ganti LCD', amount: 600_000, listed: 'screen|' },
    ];
    expect(listedAsDiscount(lines, 0, 650_000, 'Diskon')).toEqual([
      { kind: 'part', description: 'Ganti LCD', amount: 650_000, listed: 'screen|' },
      { kind: 'discount', description: 'Diskon', amount: 50_000 },
    ]);
  });

  test('the price step names a price below the list; Rp 0 waits for its price', () => {
    const at = (lines: QuoteLineDraft[]) =>
      stepProblems({ ...draft, lines }, 'price', options, [], 650_000);
    const lcd = (amount: number): QuoteLineDraft => ({ kind: 'part', description: 'LCD', amount });
    expect(at([lcd(600_000)])).toContain('belowList');
    expect(
      at([lcd(650_000), { kind: 'discount', description: 'Diskon', amount: 50_000 }]),
    ).not.toContain('belowList');
    expect(at([lcd(0)])).not.toContain('belowList');
    expect(belowList([700_000, -100_000], 650_000)).toBe(false);
  });
});

describe('the floor on the server', () => {
  async function priced(h: RepairHarness, amount = 650_000, priceId?: string): Promise<string> {
    const out = (await h.run(
      'savePrices',
      {
        rows: [
          {
            ...(priceId === undefined ? {} : { priceId }),
            repairType: 'screen',
            models: [{ brand: 'Samsung', model: 'Galaxy A14' }],
            grade: 'original',
            amount,
          },
        ],
      } as never,
      h.ownerId,
    )) as { priceIds: string[] };
    return out.priceIds[0]!;
  }
  const screen = (h: RepairHarness, quoteLines: object[]) =>
    intake(h, { repairTypes: ['screen'], quoteLines });

  test('an intake below the list is refused; a discount line takes it lower, by who may give one', async () => {
    const h = await harness(41);
    await priced(h);
    await expectRefusal(
      h.run(
        'openTicket',
        screen(h, [{ kind: 'part', description: 'LCD', amount: 600_000 }]),
        h.cashierId,
      ),
      'belowList',
    );
    const discounted = [
      { kind: 'part', description: 'LCD', amount: 650_000 },
      { kind: 'discount', description: 'Diskon', amount: -50_000 },
    ];
    await expectRefusal(
      h.run('openTicket', screen(h, discounted), h.cashierId),
      'discountOwnerOnly',
    );
    await h.run('openTicket', screen(h, discounted), h.ownerId);
    // Raising it is free, and a phone the list does not price keeps to nothing.
    await h.run(
      'openTicket',
      screen(h, [{ kind: 'part', description: 'LCD', amount: 700_000 }]),
      h.cashierId,
    );
    await h.run(
      'openTicket',
      intake(h, {
        repairTypes: ['screen'],
        device: { ...intake(h).device, brand: 'Oppo', model: 'A16' },
        quoteLines: [{ kind: 'part', description: 'LCD', amount: 100_000 }],
      }),
      h.cashierId,
    );
  });

  test('a row an owner changed after the counter priced offline is not held against it', async () => {
    const h = await harness(43);
    const priceId = await priced(h);
    await priced(h, 700_000, priceId);
    const lcd = [{ kind: 'part', description: 'LCD', amount: 650_000 }];
    await expectRefusal(h.run('openTicket', screen(h, lcd), h.cashierId), 'belowList');
    // Priced at 650.000 before the owner's raise to 700.000, and synced after it.
    h.advance(-60_000);
    await h.run('openTicket', screen(h, lcd), h.cashierId);
  });

  test("a Rp 0 servisan's first price below the list is flagged for an owner, not refused", async () => {
    const h = await harness(47);
    await priced(h);
    const open = async () =>
      (
        (await h.run(
          'openTicket',
          screen(h, [{ kind: 'part', description: 'Cek dulu', amount: 0 }]),
          h.cashierId,
        )) as { ticketId: string }
      ).ticketId;
    const price = async (ticketId: string, amount: number) => {
      await h.run(
        'changeQuote',
        {
          ticketId,
          kind: 'part',
          description: 'LCD',
          amount,
          reason: 'Sudah dicek',
          customerAgreed: true,
        },
        h.cashierId,
      );
      const ops = await h.ownOps();
      return firstPriceBelowList(h.db as never, ops[ops.length - 1]!);
    };
    const low = await open();
    expect(await price(low, 600_000)).toBe(true);
    // Only the first price: a second line on it is not flagged again.
    expect(await price(low, 30_000)).toBe(false);
    expect(await price(await open(), 650_000)).toBe(false);
    // A servisan priced at intake already kept to the list.
    const pricedAtIntake = (
      (await h.run(
        'openTicket',
        screen(h, [{ kind: 'part', description: 'LCD', amount: 650_000 }]),
        h.cashierId,
      )) as { ticketId: string }
    ).ticketId;
    expect(await price(pricedAtIntake, 10_000)).toBe(false);
  });

  test("a priced servisan's repairs changed to ones the list asks more for is flagged", async () => {
    const h = await harness(49);
    await priced(h);
    const open = async (amount: number) =>
      (
        (await h.run(
          'openTicket',
          intake(h, {
            repairTypes: ['battery'],
            quoteLines: [{ kind: 'part', description: 'Baterai', amount }],
          }),
          h.cashierId,
        )) as { ticketId: string }
      ).ticketId;
    const toScreen = async (ticketId: string) => {
      await h.run(
        'setRepairTypes',
        { ticketId, repairTypes: ['screen'], grades: { screen: 'original' } },
        h.cashierId,
      );
      const ops = await h.ownOps();
      return changeBelowList(h.db as never, ops[ops.length - 1]!);
    };
    // A battery job at 150.000 turned into an LCD the list prices at 650.000.
    expect(await toScreen(await open(150_000))).toBe(true);
    expect(await toScreen(await open(700_000))).toBe(false);
  });

  test('a price put right lower by someone allowed to is no price below the list', async () => {
    const h = await harness(50);
    await priced(h);
    const { ticketId } = (await h.run(
      'openTicket',
      intake(h, {
        repairTypes: ['battery'],
        quoteLines: [{ kind: 'part', description: 'LCD', amount: 650_000 }],
      }),
      h.cashierId,
    )) as { ticketId: string };
    const line = (await h.query('getTicket', { ticketId }, h.ownerId)).rows[0].quoteLines[0];
    await h.run(
      'correctPrice',
      {
        ticketId,
        lineId: line.id,
        was: 650_000,
        amount: 500_000,
        reason: 'Salah ketik',
        customerAgreed: false,
      },
      h.ownerId,
    );
    await h.run(
      'setRepairTypes',
      { ticketId, repairTypes: ['screen'], grades: { screen: 'original' } },
      h.cashierId,
    );
    const ops = await h.ownOps();
    expect(await changeBelowList(h.db as never, ops[ops.length - 1]!)).toBe(false);
  });
});
