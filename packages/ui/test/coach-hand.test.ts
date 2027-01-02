// Where a lesson's hand stands, on the phone and the PC (src/coach-hand.ts).
import { describe, expect, test } from 'vitest';

import { covered, handStand, nearestTurn, type HandRect } from '../src/coach-hand.js';

const window = { width: 360, height: 780 };
const holds = (box: HandRect, { x, y }: { readonly x: number; readonly y: number }): boolean =>
  x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;

describe('the fingertip', () => {
  test.each([
    ['a wide button', { x: 16, y: 300, width: 328, height: 48 }],
    ['a button at the bottom', { x: 16, y: 716, width: 328, height: 48 }],
    ['an icon in the top right corner', { x: 312, y: 8, width: 40, height: 40 }],
    ['the last place tab', { x: 288, y: 724, width: 72, height: 56 }],
    ['a photo tile', { x: 184, y: 400, width: 160, height: 140 }],
    ['a small button on the left', { x: 4, y: 500, width: 90, height: 36 }],
  ])('is on %s, with the whole hand in the window', (_, at) => {
    const { tip, box } = handStand({ at }, window);
    expect(holds(at, tip)).toBe(true);
    expect(holds({ x: 0, y: 0, ...window }, box)).toBe(true);
    expect(holds({ x: 0, y: 0, ...window }, { x: box.x + box.width, y: box.y + box.height })).toBe(
      true,
    );
  });
});

test('the hand keeps clear of the words of the next answer where another place is free', () => {
  const at = { x: 16, y: 300, width: 328, height: 48 };
  // Its words are at its start, and a tick or nothing at its end.
  const next = { x: 16, y: 352, width: 328, height: 48 };
  const words = { ...next, width: 197 };
  const field = { at, field: true };
  expect(covered(handStand(field, window).box, [words])).toBeGreaterThan(300);
  expect(covered(handStand(field, window, [next]).box, [words])).toBeLessThan(300);
});

test('on the same control it stays as it stood, and moves only as the control does', () => {
  const at = { x: 16, y: 300, width: 328, height: 48 };
  const before = handStand({ at }, window);
  // What is beside it changed: a suggestion opened under the field.
  const under = { x: 16, y: 352, width: 328, height: 200 };
  expect(handStand({ at }, window, [under], before)).toEqual(before);
  const scrolled = handStand({ at: { ...at, y: 240 } }, window, [under], before);
  expect(scrolled.turn).toBe(before.turn);
  expect(scrolled.tip).toEqual({ x: before.tip.x, y: before.tip.y - 60 });
});

test('it turns the short way round', () => {
  expect(nearestTurn(170, -134)).toBe(226);
  expect(nearestTurn(-10, 46)).toBe(46);
});

test.each([
  ['from below', 300],
  ['from above, at the bottom', 716],
])('the fingertip stops short of the words in a button, %s', (_, y) => {
  const at = { x: 16, y, width: 196, height: 48 };
  const { tip } = handStand({ at }, window);
  // One line of words, in the middle of it.
  expect(Math.abs(tip.y - (y + at.height / 2))).toBeGreaterThan(12);
});
