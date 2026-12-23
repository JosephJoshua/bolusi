/** Walks a lesson over the real screens, on the phone and the PC: what to do next, and where it is. */
import { useEffect, useState } from 'react';

import type { RepairKey } from './i18n.js';
import { nextStep, type LessonControl, type LessonScreen, type LessonStep } from './lesson.js';

/** A box in the window. */
export interface LessonRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A control as each platform hands it over: also where it is, and how to bring it into sight. */
export interface WalkControl extends LessonControl {
  /** It is typed in, not pressed. */
  readonly field: boolean;
  /** Only words, with no edge of its own. */
  readonly plain: boolean;
  readonly measure: () => Promise<LessonRect | null>;
  readonly reveal: () => void;
}

const LOOK_MS = 250;
/** Between looks while the page moves, until it has come to rest. */
const SETTLE_MS = 90;

/** The button in the strip that says something has been read. */
export const LESSON_READ_ID = 'repair.practice.read';

/** How often a new target is scrolled to: a page just opened may still be laying itself out. */
const REVEALS = 3;

export interface LessonSaid {
  readonly say: RepairKey;
  /** For a step only to be read: the person has. */
  readonly onRead?: (() => void) | undefined;
}

/** What to point at. */
export interface LessonPointing {
  readonly id: string;
  /** Null while the page is still moving under it. */
  readonly ring: LessonRect | null;
  readonly plain: boolean;
  /** Null where the choice is the person's, and until a new target is at rest: never on the last one. */
  readonly hand: {
    readonly id: string;
    readonly at: LessonRect;
    readonly field: boolean;
    readonly plain: boolean;
  } | null;
  /** The other controls in sight, which the hand keeps clear of where it can. */
  readonly beside: readonly (LessonRect & { readonly plain: boolean })[];
}

const sameRect = (a: LessonRect | null, b: LessonRect | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height);

const same = (a: LessonPointing | null, b: LessonPointing | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.id === b.id &&
    a.hand?.id === b.hand?.id &&
    sameRect(a.ring, b.ring) &&
    sameRect(a.hand?.at ?? null, b.hand?.at ?? null));

/** Whether one box lies within the other, as a row's button does in its row. */
const inside = (inner: LessonRect, outer: LessonRect): boolean =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

/** The box round both. */
function around(a: LessonRect, b: LessonRect | null | undefined): LessonRect {
  if (b === null || b === undefined) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

export function useLessonWalk(
  screens: readonly LessonScreen[],
  controls: () => readonly WalkControl[],
  onSay: (said: LessonSaid) => void,
  onRead?: (say: RepairKey) => void,
): LessonPointing | null {
  const [pointing, setPointing] = useState<LessonPointing | null>(null);
  useEffect(() => {
    let left = false;
    let shown: {
      readonly id: string;
      readonly at: LessonRect;
      readonly pressed: LessonRect | null;
    } | null = null;
    let looks = 0;
    const seen = new Set<LessonStep>();
    let timer: ReturnType<typeof setTimeout>;
    const look = async (): Promise<void> => {
      // Places stay mounted behind the one shown, so only what is drawn counts.
      const drawn = (
        await Promise.all(
          controls().map(async (control) => ({ ...control, at: await control.measure() })),
        )
      ).filter((control) => control.at !== null);
      if (left) return;
      const next = nextStep(screens, drawn, seen);
      if (next === null) {
        shown = null;
        setPointing(null);
        timer = setTimeout(() => void look(), LOOK_MS);
        return;
      }
      const { step, control } = next;
      const at = around(control.at!, drawn.find(({ id }) => id === step.or)?.at);
      // Something only to be read is ringed, and the hand is on the button that says it was.
      const pressed =
        step.look === true ? (drawn.find(({ id }) => id === LESSON_READ_ID) ?? null) : control;
      const moving = control.id !== shown?.id || !sameRect(at, shown.at);
      const reaching = moving || !sameRect(pressed?.at ?? null, shown?.pressed ?? null);
      looks = control.id === shown?.id ? looks + 1 : 0;
      shown = { id: control.id, at, pressed: pressed?.at ?? null };
      if (looks < REVEALS) control.reveal();
      onSay({
        say: step.say,
        onRead:
          step.look === true
            ? () => {
                seen.add(step);
                onRead?.(step.say);
              }
            : undefined,
      });
      const beside = drawn.flatMap((other) =>
        other === control || other === pressed || inside(other.at!, at) || inside(at, other.at!)
          ? []
          : [{ ...other.at!, plain: other.plain }],
      );
      setPointing((before) => {
        const now: LessonPointing = {
          id: control.id,
          ring: moving ? null : at,
          plain: control.plain,
          hand:
            step.or !== undefined || pressed === null
              ? null
              : reaching
                ? before?.id === control.id
                  ? before.hand
                  : null
                : {
                    id: pressed.id,
                    at: pressed.at!,
                    field: pressed.field,
                    plain: pressed.plain,
                  },
          beside,
        };
        return same(before, now) ? before : now;
      });
      timer = setTimeout(() => void look(), reaching ? SETTLE_MS : LOOK_MS);
    };
    void look();
    return () => {
      left = true;
      clearTimeout(timer);
    };
  }, [screens, controls, onSay]);
  return pointing;
}
