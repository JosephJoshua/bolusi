// The clock work is stamped with: the server's time, carried forward on this device. A phone whose
// clock is set wrong (an hour off, the wrong zone) would otherwise stamp a sale before a stock count
// it came after, and the count would swallow it (inventory stock-sql.ts orders a part's movements
// by their stamps). The other guards catch a clock that is far off (clock-guard.ts); this one makes
// a clock that is a little off stamp the right time anyway.
//
// At each pull the device notes the server's time with its own wall clock and its elapsed clock
// (which only counts up). Until the next pull, now is that server time plus the time passed since.
// Time passed is read off the wall clock, so it stays right across a sleep; it is trusted only while
// the elapsed clock agrees with it. When the two part (the clock was set, or the phone slept and its
// elapsed clock paused), nothing says which one is right, so the note is dropped and the wall clock
// stands, as it does before the first pull and after a restart, until the next pull notes again.
//
// Each note is a little late by the pull's own travel, so notes and drops step the time back by a
// few ms to a few seconds: work stamped just after would read as before what it followed (a bon
// paid back reads as paid at the sale). A step back up to ANCHOR_SLIP_MS holds at the last time
// given instead; a larger one is a clock found wrong, and its correction stands.
import type { ClockPort } from '../runtime/ports.js';

/** A clock that only counts up from an arbitrary start, in ms (`performance.now()`). */
export interface ElapsedPort {
  now(): number;
}

/** How far the wall and elapsed clocks may part before the server's time is no longer carried. */
export const ANCHOR_SLIP_MS = 5_000;

interface Anchor {
  readonly server: number;
  readonly wall: number;
  readonly elapsed: number;
}

export class AnchoredClock implements ClockPort {
  readonly #wall: ClockPort;
  readonly #elapsed: ElapsedPort;
  #anchor: Anchor | null = null;
  #last = Number.NEGATIVE_INFINITY;

  constructor(wall: ClockPort, elapsed: ElapsedPort) {
    this.#wall = wall;
    this.#elapsed = elapsed;
  }

  /** The server's time, just received. */
  anchor(serverTime: number): void {
    this.#anchor = { server: serverTime, wall: this.#wall.now(), elapsed: this.#elapsed.now() };
  }

  /** Whether now is the server's time carried forward, rather than the wall clock. */
  get anchored(): boolean {
    return this.#carried() !== null;
  }

  now(): number {
    const now = this.#carried() ?? this.#wall.now();
    const held = now < this.#last && this.#last - now <= ANCHOR_SLIP_MS ? this.#last : now;
    this.#last = held;
    return held;
  }

  #carried(): number | null {
    const anchor = this.#anchor;
    if (anchor === null) return null;
    const byWall = this.#wall.now() - anchor.wall;
    const byElapsed = this.#elapsed.now() - anchor.elapsed;
    if (Math.abs(byWall - byElapsed) > ANCHOR_SLIP_MS) {
      this.#anchor = null;
      return null;
    }
    return Math.round(anchor.server + byWall);
  }
}
