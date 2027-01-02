/**
 * Where the hand of a guided lesson stands, the same on the phone and the PC. The fingertip is on
 * the control and never leaves it: the hand turns about the tip to keep clear of what is beside,
 * instead of being mirrored, so going from one place to the next is one smooth turn.
 */
import { HAND } from './lesson-scenes.js';

export interface HandRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** What stands beside it. */
export interface HandBeside extends HandRect {
  /** Only words: all of it is read, where a control has its words at its start. */
  readonly plain?: boolean | undefined;
}

/** What the finger points at. */
export interface HandTarget {
  readonly at: HandRect;
  /** It is typed in, not pressed. */
  readonly field?: boolean | undefined;
  /** Only words, with no edge of its own, so the finger stops short of them. */
  readonly plain?: boolean | undefined;
}

export interface HandStand {
  /** The fingertip. */
  readonly tip: { readonly x: number; readonly y: number };
  /** Clockwise about the fingertip, in degrees. At 0 it comes from below. */
  readonly turn: number;
  /** All the room the hand takes there. */
  readonly box: HandRect;
}

/** From below on the right, below on the left, above on the right, above on the left. */
const TURNS = [-10, 64, -134, 170] as const;
/** The room a turned hand needs round its fingertip, whichever way it is turned. */
export const HAND_REACH = 88;

/** Narrower than this, a hand on the end of a control would lie over its words. */
const NARROW = 180;
/** Narrower than this a control is only an icon. */
const ICON_ONLY = 64;
/** Taller than this, a narrow control is a tile with its name at the bottom. */
const TILE = 96;
/** The finger lands this far inside a control's edge, short of the words in its middle. */
const INSIDE = 14;
const INSIDE_SHARE = 0.15;
const PLAIN_GAP = 6;
const EDGE = 4;
const WORDY = 0.6;
/** An overlap too small to hide a word. */
const SLIVER = 300;

/** The drawing with its white edge, from the fingertip. */
const DRAWN = {
  left: 2 - HAND.tip.x,
  right: HAND.width - HAND.tip.x,
  top: -HAND.tip.y,
  bottom: HAND.height - HAND.tip.y,
};

function boxAt(tip: HandStand['tip'], turn: number): HandRect {
  const angle = (turn * Math.PI) / 180;
  const corners = [DRAWN.left, DRAWN.right].flatMap((x) =>
    [DRAWN.top, DRAWN.bottom].map((y) => ({
      x: tip.x + x * Math.cos(angle) - y * Math.sin(angle),
      y: tip.y + x * Math.sin(angle) + y * Math.cos(angle),
    })),
  );
  const x = Math.min(...corners.map((corner) => corner.x));
  const y = Math.min(...corners.map((corner) => corner.y));
  return {
    x,
    y,
    width: Math.max(...corners.map((corner) => corner.x)) - x,
    height: Math.max(...corners.map((corner) => corner.y)) - y,
  };
}

/** Where a wide answer has its words: at its start. The hand may lie over the rest. */
const wordsOf = (one: HandBeside): HandRect =>
  one.plain === true || one.width < NARROW ? one : { ...one, width: one.width * WORDY };

/** How much of the boxes one lies over. */
export const covered = (box: HandRect, others: readonly HandRect[]): number =>
  others.reduce((sum, one) => {
    const width = Math.min(box.x + box.width, one.x + one.width) - Math.max(box.x, one.x);
    const height = Math.min(box.y + box.height, one.y + one.height) - Math.max(box.y, one.y);
    return sum + Math.max(0, width) * Math.max(0, height);
  }, 0);

function stand({ at, plain = false }: HandTarget, share: number, turn: number): HandStand {
  const above = Math.abs(turn) > 90;
  const tile = at.width < NARROW && at.height > TILE;
  const inside = plain ? -PLAIN_GAP : Math.min(at.height * INSIDE_SHARE, INSIDE);
  const tip = {
    x: at.x + at.width * share,
    y: above ? at.y + inside : tile ? at.y + at.height * 0.2 : at.y + at.height - inside,
  };
  return { tip, turn, box: boxAt(tip, turn) };
}

/**
 * Where the hand stands for a control: whole in the window, and where it hides least of what is
 * beside. A hand that already stands on this control (`before`) stays as it is while it can, so it
 * only ever moves because the control did.
 */
export function handStand(
  target: HandTarget,
  window: { readonly width: number; readonly height: number },
  beside: readonly HandBeside[] = [],
  before?: { readonly share: number; readonly turn: number } | undefined,
): HandStand & { readonly share: number } {
  const { at, field = false } = target;
  // A field is typed in from its start; a wide control is pressed clear of its first words.
  const usual = field
    ? Math.min(0.25, 120 / at.width)
    : at.width < NARROW
      ? 0.5
      : Math.min(0.74, 420 / at.width);
  const shares = at.width < ICON_ONLY ? [0.5] : [usual, 0.5, 0.84, 0.16];
  const whole = ({ box }: HandStand): boolean =>
    box.x >= EDGE &&
    box.y >= EDGE &&
    box.x + box.width <= window.width - EDGE &&
    box.y + box.height <= window.height - EDGE;
  if (before !== undefined) {
    const same = { ...stand(target, before.share, before.turn), share: before.share };
    if (whole(same)) return same;
  }
  const places = TURNS.flatMap((turn) =>
    shares.map((share) => ({ ...stand(target, share, turn), share })),
  );
  const words = beside.map(wordsOf);
  const fitting = places.filter(whole);
  const hides = fitting.map(({ box }) => covered(box, words));
  const least = Math.min(...hides);
  return fitting.find((_, index) => hides[index]! <= least + SLIVER) ?? places[0]!;
}

/** The turn nearest to the one it has now, so it never goes the long way round. */
export const nearestTurn = (now: number, next: number): number =>
  next + 360 * Math.round((now - next) / 360);

/** One tap: the finger waits off the control, comes down on it, and lifts. */
export const TAP = {
  ms: 1_500,
  /** Parts of the round: waiting, down, still down, lifted. */
  at: [0, 0.28, 0.42, 0.7, 1],
  /** How far off along the finger, and how large. */
  away: [12, 0, 0, 12, 12],
  scale: [1, 0.94, 0.94, 1, 1],
  /** The ripple under the fingertip as it lands. */
  ripple: {
    at: [0, 0.26, 0.28, 0.75, 1],
    scale: [0.2, 0.2, 0.25, 1, 1],
    opacity: [0, 0, 0.55, 0, 0],
  },
  rippleSize: 64,
} as const;

/** From one control to the next. */
export const FLIGHT_MS = 520;
/** A page that comes to rest sooner than this keeps the hand in sight on its way. */
export const LINGER_MS = 260;
