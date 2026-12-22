// What a guided lesson points with on the PC: a ring round the control, a hand on it, and a bubble
// beside it that says what to do. It lies over everything, dialogs too, and only the bubble's own
// button takes a click.
import { HAND } from '@bolusi/ui/lesson-scenes';
import { art } from '@bolusi/ui/tokens';
import { clsx } from 'clsx';
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { LessonHand } from './LessonArt.js';

export interface CoachRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

type Side = 'right' | 'below' | 'above' | 'left';

const RING_GAP = 4;
const RING_GAP_PLAIN = 8;
/** From the ring or the hand to the bubble, which has its tail there. */
const BUBBLE_GAP = 14;
const EDGE = 12;
/** Narrower than this, a control is one of a row. */
const SMALL = 130;
/** The bubble's widest, and its narrowest where only that fits beside the control. */
const WIDEST = 320;
const NARROWEST = 212;
const TAIL = 14;
/** An overlap too small to hide a word. */
const SLIVER = 120;

const overlaps = (a: CoachRect, b: CoachRect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** How much of what stands beside the control a box lies over. */
const covered = (box: CoachRect, beside: readonly CoachRect[]): number =>
  beside.reduce(
    (sum, one) =>
      overlaps(box, one)
        ? sum +
          (Math.min(box.x + box.width, one.x + one.width) - Math.max(box.x, one.x)) *
            (Math.min(box.y + box.height, one.y + one.height) - Math.max(box.y, one.y))
        : sum,
    0,
  );

/** The first of the places in order that lies over hardly more than the clearest of them. */
function clearest<P extends CoachRect>(
  places: readonly P[],
  beside: readonly CoachRect[],
): P | undefined {
  const over = places.map((place) => covered(place, beside));
  const least = Math.min(...over);
  return places.find((_, index) => over[index]! <= least + SLIVER);
}

const clamp = (value: number, least: number, most: number): number =>
  Math.max(least, Math.min(value, Math.max(least, most)));

/**
 * Where the hand stands: its finger on the control, from below unless the window ends there, and
 * where it hides least of what stands beside.
 */
export function handOn(
  at: CoachRect,
  field: boolean,
  window: { readonly width: number; readonly height: number },
  beside: readonly CoachRect[] = [],
): CoachRect & { readonly above: boolean; readonly left: boolean } {
  // A field is typed in from its start; a wide row or tile is pressed clear of its first words.
  const usual = at.x + (field ? Math.min(at.width * 0.3, 120) : Math.min(at.width * 0.6, 420));
  const reach = Math.min(at.height * 0.3, 18);
  const down = at.y + at.height - reach + HAND.height <= window.height;
  const up = at.y + reach - HAND.height >= 0;
  const standing = (tip: number, above: boolean, other: boolean) => {
    const left = other || tip - HAND.tip.x + HAND.width > window.width - EDGE;
    return {
      x: clamp(tip - (left ? HAND.width - HAND.tip.x : HAND.tip.x), 0, window.width - HAND.width),
      y: above ? at.y + reach - HAND.height : at.y + at.height - reach,
      width: HAND.width,
      height: HAND.height,
      above,
      left,
    };
  };
  const places = [...(down || !up ? [false] : []), ...(up ? [true] : [])].flatMap((above) =>
    [usual, at.x + at.width * 0.5, at.x + at.width * 0.84, at.x + at.width * 0.16].flatMap((tip) =>
      [false, true].map((other) => standing(tip, above, other)),
    ),
  );
  return clearest(places, beside)!;
}

/**
 * Beside the control: right of it, else under, left of or over it, and never on it or the hand. A
 * small answer has its fellows beside it, so the bubble goes under or over it; a small field is a
 * cell under its column's name, so the bubble goes left of it, over the row's empty middle. Of the
 * places with room, it takes one that hides least of what stands beside.
 */
export function bubbleBeside(
  at: CoachRect,
  hand: CoachRect | null,
  bubble: { readonly width: number; readonly height: number },
  window: { readonly width: number; readonly height: number },
  field = false,
  beside: readonly CoachRect[] = [],
): { readonly x: number; readonly y: number; readonly side: Side } {
  const taken = hand === null ? [at] : [at, hand];
  const middle = { x: at.x + at.width / 2, y: at.y + at.height / 2 };
  const x = clamp(middle.x - bubble.width / 2, EDGE, window.width - EDGE - bubble.width);
  const y = clamp(middle.y - bubble.height / 2, EDGE, window.height - EDGE - bubble.height);
  const right = { x: at.x + at.width + BUBBLE_GAP, y, side: 'right' } as const;
  const below = {
    x,
    y: Math.max(...taken.map((one) => one.y + one.height)) + BUBBLE_GAP,
    side: 'below',
  } as const;
  const above = {
    x,
    y: Math.min(...taken.map((one) => one.y)) - BUBBLE_GAP - bubble.height,
    side: 'above',
  } as const;
  const left = { x: at.x - BUBBLE_GAP - bubble.width, y, side: 'left' } as const;
  const past = {
    x: Math.max(...taken.map((one) => one.x + one.width)) + BUBBLE_GAP,
    y,
    side: 'right',
  } as const;
  const order =
    at.width >= SMALL
      ? [right, past, below, left, above]
      : field
        ? [left, below, right, past, above]
        : [below, above, right, past, left];
  const fitting = order
    .filter(
      (place) =>
        place.x >= EDGE &&
        place.y >= EDGE &&
        place.x + bubble.width <= window.width - EDGE &&
        place.y + bubble.height <= window.height - EDGE &&
        !taken.some((one) => overlaps({ ...place, ...bubble }, one)),
    )
    .map((place) => ({ ...place, ...bubble }));
  return clearest(fitting, beside) ?? { ...below, y: window.height - EDGE - bubble.height };
}

/** Beyond this nothing of the hand or the bubble reaches. */
const NEAR = 420;

/** The words and controls in sight round a control: what the hand and the bubble should not hide. */
function standingRound(at: CoachRect): readonly CoachRect[] {
  const near = {
    x: at.x - NEAR,
    y: at.y - NEAR,
    width: at.width + 2 * NEAR,
    height: at.height + 2 * NEAR,
  };
  const found: CoachRect[] = [];
  const add = (element: Element, { x, y, width, height }: DOMRect): void => {
    const box = { x, y, width, height };
    if (width === 0 || height === 0 || !overlaps(box, near)) return;
    const own =
      x >= at.x && y >= at.y && x + width <= at.x + at.width && y + height <= at.y + at.height;
    // A page behind a dialog is not being read, and what a scroller hides is not in sight.
    if (own || element.closest('[aria-hidden="true"], [inert], [data-testid="ui.coach"]') !== null)
      return;
    const top = document.elementFromPoint(x + width / 2, y + height / 2);
    if (top !== null && (element.contains(top) || top.contains(element))) found.push(box);
  };
  const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (words.nextNode() !== null) {
    const text = words.currentNode;
    if (text.parentElement === null || text.nodeValue?.trim() === '') continue;
    range.selectNodeContents(text);
    add(text.parentElement, range.getBoundingClientRect());
  }
  // An empty field has nothing to hide.
  for (const control of document.querySelectorAll('input:not(:placeholder-shown), button')) {
    if (control instanceof HTMLInputElement && control.value === '') continue;
    add(control, control.getBoundingClientRect());
  }
  return found;
}

const TAIL_SIDE: Readonly<Record<Side, string>> = {
  right: 'border-b-2 border-l-2',
  below: 'border-l-2 border-t-2',
  above: 'border-b-2 border-r-2',
  left: 'border-r-2 border-t-2',
};

/** The bubble's tail, on the edge that faces the control and level with its middle. */
function tailAt(
  side: Side,
  at: CoachRect,
  bubble: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  },
): React.CSSProperties {
  const level = (middle: number, start: number, length: number): number =>
    clamp(middle - start - TAIL / 2, TAIL, length - 2 * TAIL);
  if (side === 'right' || side === 'left') {
    return {
      top: level(at.y + at.height / 2, bubble.y, bubble.height),
      [side === 'right' ? 'left' : 'right']: -TAIL / 2 - 1,
    };
  }
  return {
    left: level(at.x + at.width / 2, bubble.x, bubble.width),
    [side === 'below' ? 'top' : 'bottom']: -TAIL / 2 - 1,
  };
}

export function CoachPointer({
  ring,
  plain = false,
  hand,
  say,
  helper,
  picture,
  action,
}: {
  /** The control, in the window. */
  readonly ring: CoachRect;
  /** It is bare words, with no edge of its own, so the ring keeps clear of them. */
  readonly plain?: boolean | undefined;
  /** What to press; null for a choice, or for something only to be read. */
  readonly hand: { readonly at: CoachRect; readonly field: boolean } | null;
  readonly say: string;
  /** Who says it, with their own speaker. */
  readonly helper: ReactNode;
  /** The control's own picture, where that is all it shows. */
  readonly picture?: ReactNode;
  /** The bubble's button, for something only to be read. */
  readonly action?: ReactNode;
}): React.JSX.Element {
  const bubble = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const box = bubble.current;
    if (box === null) return;
    setSize((before) =>
      before.width === box.offsetWidth && before.height === box.offsetHeight
        ? before
        : { width: box.offsetWidth, height: box.offsetHeight },
    );
  });
  const view = { width: window.innerWidth, height: window.innerHeight };
  const gap = plain ? RING_GAP_PLAIN : RING_GAP;
  const at = {
    x: ring.x - gap,
    y: ring.y - gap,
    width: ring.width + 2 * gap,
    height: ring.height + 2 * gap,
  };
  // The bubble's own button stands in it, so the hand on that is no reason to move the bubble.
  const inBubble = action !== undefined;
  const beside = useMemo(
    () => standingRound({ x: ring.x, y: ring.y, width: ring.width, height: ring.height }),
    [ring.x, ring.y, ring.width, ring.height, say],
  );
  const finger =
    hand === null
      ? null
      : inBubble
        ? // From below even at the window's edge, as over the button it would hide the sentence.
          handOn(hand.at, hand.field, { ...view, height: Infinity })
        : handOn(hand.at, hand.field, view, beside);
  const place = bubbleBeside(at, inBubble ? null : finger, size, view, hand?.field, beside);
  const room = view.width - EDGE - BUBBLE_GAP - at.x - at.width;
  return createPortal(
    // Said aloud as it changes, and so left reachable while a dialog hides the page behind it.
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-0 z-60"
      data-testid="ui.coach"
    >
      <div
        className="absolute animate-coach-ring rounded-md border-3"
        style={{
          left: at.x,
          top: at.y,
          width: at.width,
          height: at.height,
          borderColor: art.ring,
        }}
        data-testid="ui.coach.ring"
      />
      <div
        ref={bubble}
        key={say}
        className="absolute flex w-max animate-pop-in items-center gap-3 rounded-md border-2 bg-surface p-3 shadow-2xl"
        style={{
          left: place.x,
          top: place.y,
          maxWidth: room >= NARROWEST ? Math.min(room, WIDEST) : WIDEST,
          borderColor: art.ring,
        }}
        data-testid="ui.coach.bubble"
      >
        <span
          aria-hidden
          className={clsx('absolute rotate-45 bg-surface', TAIL_SIDE[place.side])}
          style={{
            width: TAIL,
            height: TAIL,
            borderColor: art.ring,
            ...tailAt(place.side, at, { ...place, ...size }),
          }}
        />
        {helper}
        {picture}
        <div className="flex min-w-0 flex-col items-start gap-2">
          <p
            className="whitespace-pre-line text-heading font-semibold text-text"
            data-testid="ui.coach.say"
          >
            {say}
          </p>
          {action === undefined ? null : (
            <span
              className="pointer-events-auto [-webkit-app-region:no-drag]"
              // Pressed without taking the focus, which a dialog would take straight back.
              onMouseDown={(event) => event.preventDefault()}
            >
              {action}
            </span>
          )}
        </div>
      </div>
      {finger === null ? null : (
        <div
          aria-hidden
          className="absolute left-0 top-0 transition-transform duration-500 ease-out"
          style={{ transform: `translate(${String(finger.x)}px, ${String(finger.y)}px)` }}
          data-testid="ui.coach.hand"
        >
          <div className={finger.above ? 'animate-coach-tap-down' : 'animate-coach-tap'}>
            <div
              style={{
                transform: `scale(${finger.left ? '-1' : '1'}, ${finger.above ? '-1' : '1'})`,
              }}
            >
              <LessonHand />
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
