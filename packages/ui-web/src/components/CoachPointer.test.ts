// Where a lesson's hand and bubble stand (CoachPointer.tsx).
import { describe, expect, test } from 'vitest';

import { bubbleBeside, handOn, type CoachRect } from './CoachPointer.js';

const window = { width: 1024, height: 520 };
const bubble = { width: 320, height: 90 };
const apart = (a: CoachRect, b: CoachRect): boolean =>
  a.x >= b.x + b.width || b.x >= a.x + a.width || a.y >= b.y + b.height || b.y >= a.y + a.height;

describe('the bubble', () => {
  test.each([
    ['a tile at the top left', { x: 250, y: 120, width: 380, height: 88 }],
    ['a row as wide as the page', { x: 240, y: 260, width: 770, height: 56 }],
    ['a button in the top right corner', { x: 900, y: 90, width: 110, height: 36 }],
    ['a button in the bottom right corner', { x: 880, y: 470, width: 130, height: 36 }],
    ['one answer of a row', { x: 300, y: 300, width: 60, height: 32 }],
    ['a place in the sidebar', { x: 8, y: 200, width: 210, height: 40 }],
  ])('stands whole in the window, clear of %s and the hand', (_, at) => {
    const hand = handOn(at, false, window);
    const place = { ...bubbleBeside(at, hand, bubble, window), ...bubble };
    expect(place.x).toBeGreaterThanOrEqual(0);
    expect(place.y).toBeGreaterThanOrEqual(0);
    expect(place.x + place.width).toBeLessThanOrEqual(window.width);
    expect(place.y + place.height).toBeLessThanOrEqual(window.height);
    expect(apart(place, at)).toBe(true);
    expect(apart(place, hand)).toBe(true);
  });

  test('is not beside a small answer, where the other answers are', () => {
    const at = { x: 300, y: 200, width: 60, height: 32 };
    expect(bubbleBeside(at, null, bubble, window).side).toBe('below');
  });
});

test('the hand and the bubble take the place that hides least', () => {
  const at = { x: 300, y: 200, width: 60, height: 32 };
  const under = { x: 200, y: 236, width: 300, height: 90 };
  expect(handOn(at, false, window).above).toBe(false);
  expect(handOn(at, false, window, [under]).above).toBe(true);
  expect(bubbleBeside(at, null, bubble, window, false, [under]).side).toBe('above');
});

test('the hand turns over at the end of the window, and stays whole in it', () => {
  const low = handOn({ x: 300, y: 480, width: 200, height: 36 }, false, window);
  expect(low.above).toBe(true);
  expect(low.y).toBeGreaterThanOrEqual(0);
  const last = handOn({ x: 980, y: 100, width: 40, height: 36 }, false, window);
  expect(last.left).toBe(true);
  expect(last.x + last.width).toBeLessThanOrEqual(window.width);
});
