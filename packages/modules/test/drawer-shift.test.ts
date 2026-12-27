// Whether a drawer is open, closed or not opened yet, and what its page and the first cash of the
// day ask for (docs/product-scope.md, "Buka kas, Ganti kasir, Tutup kas").
import { describe, expect, test } from 'vitest';

import type { CountShift } from '../src/money/constants.js';
import {
  answersFor,
  asksToOpen,
  countBefore,
  drawerState,
  drawerTasks,
  type AnsweredCount,
  type ShiftCount,
} from '../src/money/drawer-shift.js';

// 28/10 12:00 WIT; its store day began at 27/10 15:00 UTC.
const NOW = Date.UTC(2026, 9, 28, 3, 0);
const HOUR = 60 * 60 * 1000;
const MORNING = NOW - 4 * HOUR;
const LAST_NIGHT = NOW - 16 * HOUR;

const count = (id: string, shift: CountShift | null, countedAt: number): ShiftCount => ({
  id,
  shift,
  countedBy: 'u',
  countedAt,
  checkedCount: null,
});
const closedLastNight = count('c', 'close', LAST_NIGHT);
const at = (counts: ShiftCount[], movedAt: number | null = LAST_NIGHT) => ({ counts, movedAt });

describe('the drawer today', () => {
  test('closed last night, it waits to be opened, and the first cash asks', () => {
    const drawer = at([closedLastNight]);
    expect(drawerState(drawer, NOW)).toEqual({ kind: 'unopened', cashMoved: false });
    expect(drawerTasks(drawerState(drawer, NOW))).toEqual({ lead: 'open', other: null });
    expect(asksToOpen(drawer, NOW)).toBe(true);
  });

  test('a count from before shifts closed the drawer', () => {
    expect(drawerState(at([count('c', null, LAST_NIGHT)]), NOW).kind).toBe('unopened');
    expect(drawerState(at([count('c', null, MORNING)]), NOW)).toEqual({
      kind: 'closed',
      at: MORNING,
    });
  });

  test('cash taken without opening: not asked again, and the day still ends with a count', () => {
    const drawer = at([closedLastNight], MORNING);
    expect(asksToOpen(drawer, NOW)).toBe(false);
    expect(drawerTasks(drawerState(drawer, NOW))).toEqual({ lead: 'close', other: 'open' });
  });

  test.each(['open', 'handover'] as const)('%s leaves it open for whoever counted', (shift) => {
    const drawer = at([count('o', shift, MORNING), closedLastNight]);
    expect(drawerState(drawer, NOW)).toEqual({ kind: 'open', by: 'u', at: MORNING, stale: false });
    expect(drawerTasks(drawerState(drawer, NOW))).toEqual({ lead: 'close', other: 'handover' });
    expect(asksToOpen(drawer, NOW)).toBe(false);
  });

  test('left open overnight, one count opens the new day', () => {
    const drawer = at([count('o', 'open', LAST_NIGHT)]);
    expect(drawerState(drawer, NOW)).toMatchObject({ kind: 'open', stale: true });
    expect(drawerTasks(drawerState(drawer, NOW))).toEqual({ lead: 'open', other: 'close' });
    expect(asksToOpen(drawer, NOW)).toBe(true);
    // Put off once: the cash that went in says so.
    expect(asksToOpen({ ...drawer, movedAt: MORNING }, NOW)).toBe(false);
  });

  test('closed today, cash after it asks nothing', () => {
    const drawer = at([count('t', 'close', MORNING)], MORNING);
    expect(drawerTasks(drawerState(drawer, NOW))).toEqual({ lead: 'close', other: 'open' });
    expect(asksToOpen(drawer, NOW)).toBe(false);
  });

  test('a store that never counted is asked to open', () => {
    expect(asksToOpen(at([], null), NOW)).toBe(true);
  });
});

test('the count before a count passes over the check it follows', () => {
  const opened = count('o', 'open', MORNING);
  const check = count('k', 'close', NOW - HOUR);
  const closed = { ...count('c', 'close', NOW), checkedCount: 'k' };
  expect(countBefore([closed, check, opened], closed)).toBe(opened);
  expect(countBefore([opened], opened)).toBeNull();
});

describe('whose shift a difference belongs to', () => {
  const by = (
    id: string,
    shift: CountShift | null,
    countedBy: string,
    difference = 0,
    settled = false,
  ): AnsweredCount => ({ ...count(id, shift, 0), countedBy, difference, settled });

  test('whoever opened, not whoever found it', () => {
    const counts = [by('c', 'close', 'rina', -20), by('o', 'open', 'siti')];
    expect(answersFor(counts, counts[0]!, -20)).toEqual([{ userId: 'siti', amount: -20 }]);
  });

  test('what was off at the opening goes to who closed before', () => {
    const counts = [
      by('c', 'close', 'siti', -30),
      by('o', 'open', 'siti', -10),
      by('n', 'close', 'andi'),
    ];
    expect(answersFor(counts, counts[0]!, -30)).toEqual([
      { userId: 'siti', amount: -20 },
      { userId: 'andi', amount: -10 },
    ]);
    // Settled at the opening already, the closing finds only its own.
    const settled = [counts[0]!, by('o', 'open', 'siti', -10, true), counts[2]!];
    expect(answersFor(settled, settled[0]!, -20)).toEqual([{ userId: 'siti', amount: -20 }]);
  });

  test('a handover ends one shift and starts the next', () => {
    const counts = [
      by('c', 'close', 'rina', -50),
      by('h', 'handover', 'rina', -50),
      by('o', 'open', 'siti'),
    ];
    expect(answersFor(counts, counts[0]!, -50)).toEqual([{ userId: 'siti', amount: -50 }]);
  });

  test('an opening miscounted the other way moves nothing', () => {
    const counts = [
      by('c', 'close', 'siti', -20),
      by('o', 'open', 'siti', 10),
      by('n', 'close', 'andi'),
    ];
    expect(answersFor(counts, counts[0]!, -20)).toEqual([{ userId: 'siti', amount: -20 }]);
  });

  test('not opened, or from before shifts: whoever counted', () => {
    const skipped = [by('c', 'close', 'siti', -20), by('n', 'close', 'andi')];
    expect(answersFor(skipped, skipped[0]!, -20)).toEqual([{ userId: 'siti', amount: -20 }]);
    const old = [by('c', null, 'siti', -20), by('o', 'open', 'andi')];
    expect(answersFor(old, old[0]!, -20)).toEqual([{ userId: 'siti', amount: -20 }]);
  });
});
