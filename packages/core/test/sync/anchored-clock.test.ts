// The clock work is stamped with: the server's time carried forward while the device's two clocks
// agree, the wall clock otherwise.
import { describe, expect, test } from 'vitest';

import { ANCHOR_SLIP_MS, AnchoredClock } from '../../src/sync/anchored-clock.js';

const SERVER = 1_797_000_000_000;
const HOUR = 3_600_000;

/** A wall clock `offset` off the server's, and an elapsed clock, both moved by hand. */
function clocks(offset: number) {
  let wall = SERVER + offset;
  let elapsed = 50_000;
  const clock = new AnchoredClock({ now: () => wall }, { now: () => elapsed });
  return {
    clock,
    pass: (ms: number) => {
      wall += ms;
      elapsed += ms;
    },
    setWall: (ms: number) => {
      wall += ms;
    },
    sleep: (ms: number) => {
      wall += ms;
    },
  };
}

describe('AnchoredClock', () => {
  test('before any pull it is the wall clock', () => {
    const { clock } = clocks(-3 * HOUR);
    expect(clock.now()).toBe(SERVER - 3 * HOUR);
    expect(clock.anchored).toBe(false);
  });

  test('a phone three hours behind stamps the server’s time once it has pulled', () => {
    const { clock, pass } = clocks(-3 * HOUR);
    clock.anchor(SERVER);
    expect(clock.now()).toBe(SERVER);
    pass(2 * HOUR);
    expect(clock.now()).toBe(SERVER + 2 * HOUR);
    expect(clock.anchored).toBe(true);
  });

  test('a clock set after the pull is not followed: back to the wall clock until the next pull', () => {
    const { clock, pass, setWall } = clocks(-3 * HOUR);
    clock.anchor(SERVER);
    pass(60_000);
    // Someone fixes the clock: carrying the old correction on would put work three hours ahead.
    setWall(3 * HOUR);
    expect(clock.now()).toBe(SERVER + 60_000);
    expect(clock.anchored).toBe(false);
    // And it stays dropped even if the clocks happen to agree again.
    setWall(-3 * HOUR);
    expect(clock.anchored).toBe(false);
    clock.anchor(SERVER + 120_000);
    expect(clock.now()).toBe(SERVER + 120_000);
  });

  test('a sleep that paused the elapsed clock drops the note rather than guess', () => {
    const { clock, sleep } = clocks(-HOUR);
    clock.anchor(SERVER);
    sleep(ANCHOR_SLIP_MS);
    expect(clock.anchored).toBe(true);
    sleep(1);
    expect(clock.now()).toBe(SERVER - HOUR + ANCHOR_SLIP_MS + 1);
  });

  test('the next pull notes the server’s time again', () => {
    const { clock, pass } = clocks(HOUR / 2);
    clock.anchor(SERVER);
    pass(10 * 60_000);
    clock.anchor(SERVER + 10 * 60_000 + 300);
    expect(clock.now()).toBe(SERVER + 10 * 60_000 + 300);
  });

  test('a later pull a little behind never steps work back before what it followed', () => {
    const { clock, pass } = clocks(0);
    clock.anchor(SERVER);
    pass(1_000);
    const sold = clock.now();
    // The next pull's note is 40 ms late by its travel: time holds rather than running back.
    clock.anchor(SERVER + 1_000 - 40);
    expect(clock.now()).toBe(sold);
    pass(10);
    expect(clock.now()).toBe(sold);
    pass(31);
    expect(clock.now()).toBe(sold + 1);
  });

  test('a clock found far ahead is still corrected back', () => {
    const { clock } = clocks(HOUR);
    expect(clock.now()).toBe(SERVER + HOUR);
    clock.anchor(SERVER);
    expect(clock.now()).toBe(SERVER);
  });
});
