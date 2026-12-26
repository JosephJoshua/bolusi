/**
 * Perlu dicek as one list: what waits on the reader leads, oldest first; then possible losses, most
 * rupiah first; then the rest. No record a store has is left out of it.
 */
import { beforeAll, describe, expect, test } from 'vitest';

import { DEFAULT_SYNONYMS } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { storeTime } from '@bolusi/schemas';

import { registerPayCatalog } from '../src/pay/i18n.js';
import enPayCatalog from '../src/pay/i18n/en.json' with { type: 'json' };
import idPayCatalog from '../src/pay/i18n/id.json' with { type: 'json' };
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import {
  attentionGroups,
  readAttention,
  type AttentionGroup,
  type AttentionItem,
  type AttentionSection,
} from '../src/repair/attention.js';
import {
  RANKED_SEARCH,
  attentionLists,
  rankedAttention,
  rankedKinds,
  rankedRowId,
  type AttentionListRow,
  type RankedRow,
} from '../src/repair/attention-rank.js';
import { DEMO_NOW, demoRepairRuntime } from '../src/repair/demo.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { everyRow, tableView, viewRows } from '../src/screen-kit/table-view.js';

function group(
  section: AttentionSection,
  rows: readonly (readonly [id: string, stake: number | null, since: number])[],
): AttentionGroup {
  return {
    section,
    items: rows.map(
      ([id, stake, since]) => ({ section, id, stake, since }) as unknown as AttentionItem,
    ),
  };
}
const list = (id: AttentionListRow['id'], stake: number | null = null): AttentionListRow =>
  ({ section: 'list', id, stake }) as AttentionListRow;
const order = (groups: readonly AttentionGroup[], lists: readonly AttentionListRow[] = []) =>
  rankedAttention(groups, lists).map(({ band, rows }) => [band, rows.map((row) => row.id)]);

describe('one ranked list', () => {
  test('a request waits ahead of any loss, however large, the longest asked first', () => {
    expect(
      order([
        group('cash', [['big', 9_000_000, 1]]),
        group('requests', [
          ['new', null, 20],
          ['old', null, 10],
        ]),
      ]),
    ).toEqual([
      ['waiting', ['old', 'new']],
      ['loss', ['big']],
    ]);
  });

  test('losses of every kind mix by rupiah, then lists, then what has no figure', () => {
    expect(
      order(
        [
          group('stock', [
            ['no cost', null, 1],
            ['lcd', 430_000, 5],
          ]),
          group('bon', [['bon', 1_200_000, 9]]),
          group('cash', [
            ['later', 50_000, 8],
            ['earlier', 50_000, 3],
          ]),
        ],
        [list('missing'), list('kasDifference', 500_000)],
      ),
    ).toEqual([
      ['loss', ['bon', 'kasDifference', 'lcd', 'earlier', 'later', 'missing', 'no cost']],
    ]);
  });

  test('one kind read alone keeps the order it has among all', () => {
    const cash = group('cash', [
      ['old', 50_000, 1],
      ['large', 3_250_000, 9],
    ]);
    expect(rankedKinds([cash])[0]?.items.map((row) => row.id)).toEqual(['large', 'old']);
  });

  test('the rest comes last, oldest first, and an empty band is left out', () => {
    expect(
      order(
        [group('clock', [['clock', null, 5]]), group('accessory', [['case', null, 2]])],
        [list('uncollected')],
      ),
    ).toEqual([['other', ['case', 'clock', 'uncollected']]]);
    expect(order([])).toEqual([]);
  });
});

test('one servisan waiting for several things has a row of its own for each', () => {
  const flagged = (section: AttentionSection, conflictId: string): RankedRow =>
    ({ section, id: 't-1', flagged: { conflictId } }) as unknown as RankedRow;
  const rows = [
    ...group('requests', [['t-1', null, 1]]).items,
    ...group('wrongGrades', [['t-1', null, 1]]).items,
    flagged('cash', 'c-1'),
    flagged('cash', 'c-2'),
    list('missing'),
  ];
  expect(new Set(rows.map(rankedRowId)).size).toBe(rows.length);
});

describe('a store’s own records', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerRepairCatalog({ id: idCatalog, en: enCatalog });
    registerPayCatalog({ id: idPayCatalog, en: enPayCatalog });
  });

  test('the busy demo store is read in the first minutes of a day, to the millisecond', async () => {
    const justAfterMidnight = storeTime(2026, 12, 23) + 2 * 60_000;
    for (const now of [justAfterMidnight, justAfterMidnight + 1]) {
      const attention = await readAttention(
        demoRepairRuntime('owner', { now, busyAttention: true }),
        now,
      );
      expect(attentionGroups(attention, now).map((one) => one.section)).toContain('requests');
    }
  });

  test('whoever forgot to clock out is named once on their ask', async () => {
    const attention = await readAttention(
      demoRepairRuntime('owner', { busyAttention: true }),
      DEMO_NOW,
    );
    const asked = attentionGroups(attention, DEMO_NOW)
      .find((one) => one.section === 'requests')!
      .items.find((one) => one.line.note === 'Lupa, langsung pulang')!.line;
    expect(`${asked.on ?? ''} ${asked.meta}`.match(/Siti/g)).toHaveLength(1);
  });

  test('each is ranked once, and stock counted short carries what it cost', async () => {
    const attention = await readAttention(demoRepairRuntime('owner'), DEMO_NOW);
    const groups = attentionGroups(attention, DEMO_NOW);
    const lists = attentionLists(attention, 2);
    // A number says what it counts, except where it is rupiah.
    expect(lists.find((list) => list.id === 'refused')?.counted).toBe('2 perubahan');
    const rows = rankedAttention(groups, lists).flatMap((band) => band.rows);
    const name = (row: RankedRow): string => `${row.section}.${row.id}`;
    expect(rows.map(name).sort()).toEqual(
      [...groups.flatMap((one) => one.items), ...lists].map(name).sort(),
    );
    expect(lists.find((row) => row.id === 'refused')?.line.value).toBe('2');
    const short = rows.find((row) => row.section === 'stock');
    expect(short).toMatchObject({ stake: expect.any(Number) });
    expect(short?.line.on).toMatch(/^Dihitung 2 dari 3 · nilai Rp/);
  });

  test('searching an amount finds a record of that amount first', async () => {
    const attention = await readAttention(demoRepairRuntime('owner'), DEMO_NOW);
    const rows = rankedAttention(attentionGroups(attention, DEMO_NOW), []).flatMap(
      (band) => band.rows,
    );
    const amounts = [...new Set(rows.map((row) => row.line.value))].filter(
      (value) => value !== null && /^Rp\s[1-9][\d.]+$/.test(value),
    );
    expect(amounts.length).toBeGreaterThan(3);
    for (const amount of amounts) {
      const text = amount!.replace(/^Rp\s/, '');
      const [first] = viewRows(
        rows,
        everyRow(tableView({}, { text })),
        RANKED_SEARCH,
        DEFAULT_SYNONYMS,
      ).rows;
      expect(JSON.stringify(first?.line)).toContain(amount);
    }
  });
});
