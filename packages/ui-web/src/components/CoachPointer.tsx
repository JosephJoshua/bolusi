// What a guided lesson points with on the PC: a ring round the control, a hand on it, and a bubble
// beside it that says what to do. It lies over everything, dialogs too, and only the bubble's own
// button takes a click.
import {
  covered,
  FLIGHT_MS,
  HAND_REACH,
  type HandBeside,
  handStand,
  LINGER_MS,
  nearestTurn,
  TAP,
} from '@bolusi/ui/coach-hand';
import { HAND } from '@bolusi/ui/lesson-scenes';
import { art } from '@bolusi/ui/tokens';
import { clsx } from 'clsx';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { desktopType } from '../theme.js';
import { LessonHand } from './LessonArt.js';
import { usePortalHost } from './PortalHost.js';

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
const WIDEST = 360;
const NARROWEST = 212;
const TAIL = 14;
/** How much of the control a bubble slid along it stays beside, for its tail. */
const HOLD = 3 * TAIL;
/** A field's name over it, with the room round it. */
const NAME = 24;
/** In the bubble beside its words: its edges and padding, the helper, and a control's picture. */
const AROUND = 88;
const PICTURE = 48;
const SAY_SIZE = desktopType.heading.size;
/** What shows under the bubble of a hand on its button. */
const HAND_HANGS = 56;
/** About as wide as one typed letter. */
const LETTER = 9;
/** The start of a field that counts as read, however little is typed in it. */
const TYPED = 120;
/** An overlap too small to hide a word. */
const SLIVER = 120;

const overlaps = (a: CoachRect, b: CoachRect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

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
  /** How far a hand on the bubble's own button reaches under it: over the control, from above. */
  hangs = 0,
): { readonly x: number; readonly y: number; readonly side: Side } {
  const taken = hand === null ? [at] : [at, hand];
  const across = (x: number): number => clamp(x, EDGE, window.width - EDGE - bubble.width);
  const down = (y: number): number => clamp(y, EDGE, window.height - EDGE - bubble.height);
  const middle = { x: at.x + at.width / 2, y: at.y + at.height / 2 };
  const x = across(middle.x - bubble.width / 2);
  const y = down(middle.y - bubble.height / 2);
  const right = { x: at.x + at.width + BUBBLE_GAP, y, side: 'right' } as const;
  const below = {
    x,
    y: Math.max(...taken.map((one) => one.y + one.height)) + BUBBLE_GAP,
    side: 'below',
  } as const;
  const above = {
    x,
    y: Math.min(...taken.map((one) => one.y)) - BUBBLE_GAP - hangs - bubble.height,
    side: 'above',
  } as const;
  const left = { x: at.x - BUBBLE_GAP - bubble.width, y, side: 'left' } as const;
  const past = {
    x: Math.max(...taken.map((one) => one.x + one.width)) + BUBBLE_GAP,
    y,
    side: 'right',
  } as const;
  const order: readonly { readonly x: number; readonly y: number; readonly side: Side }[] =
    at.width >= SMALL
      ? [right, past, below, left, above]
      : field
        ? [left, below, right, past, above]
        : [below, above, right, past, left];
  // Slid along the control where level with its middle hides more, as a field's own name over it.
  const slid = order.flatMap((place) =>
    place.side === 'above' || place.side === 'below'
      ? [
          { ...place, x: across(at.x + at.width - HOLD) },
          { ...place, x: across(at.x + HOLD - bubble.width) },
        ]
      : [
          { ...place, y: down(at.y + at.height - HOLD) },
          { ...place, y: down(at.y + HOLD - bubble.height) },
        ],
  );
  // Or over that name, where sliding hides something else.
  const raised = field ? [{ ...above, y: above.y - NAME }] : [];
  const fitting = [...order, ...slid, ...raised]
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
function standingRound(at: CoachRect): readonly HandBeside[] {
  const near = {
    x: at.x - NEAR,
    y: at.y - NEAR,
    width: at.width + 2 * NEAR,
    height: at.height + 2 * NEAR,
  };
  const found: HandBeside[] = [];
  const add = (element: Element, { x, y, width, height }: DOMRect, plain = false): void => {
    const box = { x, y, width, height, plain };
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
    add(text.parentElement, range.getBoundingClientRect(), true);
  }
  // An empty field has nothing to hide.
  for (const control of document.querySelectorAll<
    HTMLInputElement | HTMLTextAreaElement | HTMLButtonElement
  >('input:not(:placeholder-shown), textarea:not(:placeholder-shown), button')) {
    if (!(control instanceof HTMLButtonElement) && control.value === '') continue;
    const { x, y, width, height } = control.getBoundingClientRect();
    // Of a field typed in from its start, only what stands there is read.
    const whole =
      control instanceof HTMLButtonElement || getComputedStyle(control).textAlign === 'right';
    const read = whole
      ? width
      : Math.min(width, Math.max(TYPED, 2 * EDGE + LETTER * control.value.length));
    add(control, new DOMRect(x, y, read, height));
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

const FADE_MS = 160;

interface HandOn {
  /** The control it is; the hand keeps its place on it for as long as it is the same one. */
  readonly id: string;
  readonly at: CoachRect;
  readonly field: boolean;
  readonly plain?: boolean | undefined;
}

/**
 * The hand, which flies from one control to the next and follows one that shifts. Where the page
 * takes longer to come to rest it goes out, and comes in again on the new control.
 */
function FlyingHand({
  id,
  tip,
  turn,
}: {
  /** Null while there is nothing to press. */
  readonly id: string | null;
  readonly tip: { readonly x: number; readonly y: number };
  readonly turn: number;
}): React.JSX.Element {
  const [shown, setShown] = useState(false);
  // Once in sight it moves; coming back into sight it is simply there.
  const [flies, setFlies] = useState(false);
  const last = useRef<{ readonly id: string | null; readonly turn: number }>({ id: null, turn });
  const facing = nearestTurn(last.current.turn, turn);
  const same = last.current.id === id;
  useEffect(() => {
    last.current = { id: id ?? last.current.id, turn: facing };
  }, [id, facing]);
  useEffect(() => {
    if (id === null) {
      const leaving = setTimeout(() => setShown(false), LINGER_MS);
      // Called back in on its way out, it still flies from where it is.
      const gone = setTimeout(() => setFlies(false), LINGER_MS + FADE_MS);
      return () => {
        clearTimeout(leaving);
        clearTimeout(gone);
      };
    }
    setShown(true);
    const placed = requestAnimationFrame(() => setFlies(true));
    return () => cancelAnimationFrame(placed);
  }, [id]);
  const flight = flies ? (same ? FLIGHT_MS / 2 : FLIGHT_MS) : 0;
  return (
    <div
      aria-hidden
      // A box with the fingertip in its middle, so every turn and press is about the tip.
      className="absolute motion-reduce:transition-none"
      style={{
        left: -HAND_REACH,
        top: -HAND_REACH,
        width: HAND_REACH * 2,
        height: HAND_REACH * 2,
        opacity: shown ? 1 : 0,
        transform: `translate(${String(tip.x)}px, ${String(tip.y)}px) rotate(${String(facing)}deg)`,
        transition: `transform ${String(flight)}ms cubic-bezier(0.45, 0, 0.2, 1), opacity ${String(FADE_MS)}ms ease-out`,
      }}
      data-testid="ui.coach.hand"
    >
      <span
        className="absolute animate-coach-ripple rounded-full"
        style={{
          inset: HAND_REACH - TAP.rippleSize / 2,
          backgroundColor: art.ring,
        }}
      />
      <div className="absolute inset-0 animate-coach-tap">
        <div
          className="absolute"
          style={{ left: HAND_REACH - HAND.tip.x, top: HAND_REACH - HAND.tip.y }}
        >
          <LessonHand />
        </div>
      </div>
      <span
        className="absolute left-1/2 top-1/2 size-0.5 -translate-1/2"
        data-testid="ui.coach.tip"
      />
    </div>
  );
}

export function CoachPointer({
  ring,
  plain = false,
  hand,
  say,
  setIn,
  helper,
  picture,
  action,
}: {
  /** The control, in the window; null while the page under it is still moving. */
  readonly ring: CoachRect | null;
  /** It is bare words, with no edge of its own, so the ring keeps clear of them. */
  readonly plain?: boolean | undefined;
  /** What to press; null for a choice, or for something only to be read. */
  readonly hand: HandOn | null;
  readonly say: string;
  /** Sets what is said in lines for a box this wide, at this text size. */
  readonly setIn: (say: string, width: number, fontSize: number) => string;
  /** Who says it, with their own speaker. */
  readonly helper: ReactNode;
  /** The control's own picture, where that is all it shows. */
  readonly picture?: ReactNode;
  /** The bubble's button, for something only to be read. */
  readonly action?: ReactNode;
}): React.JSX.Element {
  const bubble = useRef<HTMLDivElement | null>(null);
  const portalHost = usePortalHost();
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
  const { x = 0, y = 0, width = 0, height = 0 } = ring ?? {};
  const at = { x: x - gap, y: y - gap, width: width + 2 * gap, height: height + 2 * gap };
  // The bubble's own button stands in it, so the hand on that is no reason to move the bubble.
  const inBubble = action !== undefined;
  const beside = useMemo(
    () => (width === 0 ? [] : standingRound({ x, y, width, height })),
    [x, y, width, height, say],
  );
  // Where it last stood: kept while it goes out, and while it is on the same control.
  const stood = useRef<(ReturnType<typeof handStand> & { readonly id: string }) | null>(null);
  const finger =
    hand === null
      ? null
      : {
          ...handStand(
            hand,
            // From below even at the window's edge, as over the button it would hide the sentence.
            inBubble ? { ...view, height: Infinity } : view,
            inBubble ? [] : beside,
            stood.current?.id === hand.id ? stood.current : undefined,
          ),
          id: hand.id,
        };
  useEffect(() => {
    if (finger !== null) stood.current = finger;
  });
  const resting = finger ?? stood.current;
  const place = bubbleBeside(
    at,
    inBubble ? null : (finger?.box ?? null),
    size,
    view,
    hand?.field,
    beside,
    inBubble ? HAND_HANGS : 0,
  );
  const room = view.width - EDGE - BUBBLE_GAP - at.x - at.width;
  const widest = room >= NARROWEST ? Math.min(room, WIDEST) : WIDEST;
  return createPortal(
    // Said aloud as it changes, and so left reachable while a dialog hides the page behind it.
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-0 z-60"
      data-testid="ui.coach"
    >
      {ring === null ? null : (
        <>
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
              maxWidth: widest,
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
                {setIn(say, widest - AROUND - (picture === undefined ? 0 : PICTURE), SAY_SIZE)}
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
        </>
      )}
      <FlyingHand
        id={finger?.id ?? null}
        tip={resting?.tip ?? { x: 0, y: 0 }}
        turn={resting?.turn ?? 0}
      />
    </div>,
    portalHost ?? document.body,
  );
}
