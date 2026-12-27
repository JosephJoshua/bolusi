import { initI18n } from '@bolusi/i18n';
import { beforeAll, describe, expect, test } from 'vitest';

import { repairAbilities, boardTabs, type BoardView } from '../src/repair/flows.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';
import repairEn from '../src/repair/i18n/en.json' with { type: 'json' };
import repairId from '../src/repair/i18n/id.json' with { type: 'json' };
import { REPAIR_PERMISSION } from '../src/repair/constants.js';
import { splitViews } from '../src/shared/split-views.js';

type View = 'all' | 'old' | 'lost' | 'late';
const VIEWS: readonly { readonly value: View; readonly count?: number }[] = [
  { value: 'all' },
  { value: 'old' },
  { value: 'lost' },
  { value: 'late' },
];
const names = (views: readonly { readonly value: string }[]): string[] =>
  views.map(({ value }) => value);

describe('the views under Lainnya', () => {
  test('the rare ones wait there, in the list’s own order', () => {
    const { shown, more } = splitViews(VIEWS, new Set<View>(['old', 'lost']), 'all');
    expect(names(shown)).toEqual(['all', 'late']);
    expect(names(more)).toEqual(['old', 'lost']);
  });

  test('one that is open, or counts something waiting, comes forward in its place', () => {
    const rare = new Set<View>(['old', 'lost', 'late']);
    expect(names(splitViews(VIEWS, rare, 'old').shown)).toEqual(['all', 'old']);
    const waiting = VIEWS.map((view) => (view.value === 'lost' ? { ...view, count: 2 } : view));
    expect(names(splitViews(waiting, rare, 'all').shown)).toEqual(['all', 'lost']);
    const none = VIEWS.map((view) => (view.value === 'lost' ? { ...view, count: 0 } : view));
    expect(names(splitViews(none, rare, 'all').shown)).toEqual(['all']);
  });

  test('one alone is shown: Lainnya never opens a single choice', () => {
    const { shown, more } = splitViews(VIEWS, new Set<View>(['old']), 'all');
    expect(names(shown)).toEqual(names(VIEWS));
    expect(more).toEqual([]);
  });
});

describe('the board’s lists', () => {
  beforeAll(() => {
    initI18n({ locale: 'id' });
    registerRepairCatalog({ id: repairId, en: repairEn });
  });

  const tabs = (held: readonly string[], view: BoardView = 'active') =>
    boardTabs(
      repairAbilities((id) => held.includes(id)),
      view,
      { pickup: 3, remind: null, late: null, unassigned: null },
    );

  test('a Kasir sees the day’s four, and every other list is still under Lainnya', () => {
    const { shown, more } = tabs([
      REPAIR_PERMISSION.read,
      REPAIR_PERMISSION.intake,
      REPAIR_PERMISSION.handover,
    ]);
    // Never "Tugas saya": nobody gives a servisan to someone who repairs nothing.
    expect(names(shown)).toEqual(['active', 'unassigned', 'late', 'pickup']);
    expect(names(more)).toEqual([
      'remind',
      'uncollected',
      'inStore',
      'outside',
      'missing',
      'returned',
    ]);
  });

  test('a Teknisi has their own work among them', () => {
    const { shown } = tabs([REPAIR_PERMISSION.read, REPAIR_PERMISSION.work], 'mine');
    expect(names(shown)).toEqual(['active', 'mine', 'unassigned', 'late', 'pickup']);
  });
});
