/**
 * What a guided lesson points at. While a lesson runs, a `CoachProvider` stands above the screens
 * and every control with a testID says where it is, whether it is answered, and whether it can be
 * pressed. Without one (all real work) nothing is registered and nothing is measured.
 */
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type PressableProps,
  type ViewProps,
} from 'react-native';
import { Svg } from 'react-native-svg';

import { LESSON_PENS } from './components/LessonArt.js';
import { HAND, HandDrawing, LessonPensProvider } from './lesson-scenes.js';
import { easeEnter, NATIVE_DRIVER, useLoop, useReducedMotion } from './motion.js';
import { useRevealBox, useScroller } from './shell/keyboard.js';
import { art, border, radius, size } from './tokens.js';

export interface CoachRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface CoachControl {
  readonly id: string;
  /** Holds an answer: typed, picked, photographed. A button never does. */
  readonly filled: boolean;
  /** What it holds, as shown; null for what is only pressed. */
  readonly value: string | null;
  /** It is typed in, not pressed. */
  readonly field: boolean;
  /** Only words, with no edge of its own. */
  readonly plain: boolean;
  /** Can be pressed or typed in now. */
  readonly ready: boolean;
  /** Where it is in the window; null while it is not drawn. */
  readonly measure: () => Promise<CoachRect | null>;
  /** Scrolls it into sight. */
  readonly reveal: () => void;
}

/** The controls on screen now, by testID. Several places stay mounted, so one id can be there twice. */
export class CoachRegistry {
  readonly #controls = new Set<CoachControl>();

  add(control: CoachControl): () => void {
    this.#controls.add(control);
    return () => this.#controls.delete(control);
  }

  controls(): readonly CoachControl[] {
    return [...this.#controls];
  }
}

const CoachContext = createContext<CoachRegistry | null>(null);

export const CoachProvider = CoachContext.Provider;

/** Whether a lesson runs over the screens. */
export function useCoached(): boolean {
  return useContext(CoachContext) !== null;
}

function measured(view: View | null): Promise<CoachRect | null> {
  if (view === null) return Promise.resolve(null);
  return new Promise((resolve) => {
    view.measureInWindow((x, y, width, height) => {
      resolve(width > 0 && height > 0 ? { x, y, width, height } : null);
    });
  });
}

/** What of a control is in sight, or all of it while none is: it is still to be scrolled to. */
export function inSight(at: CoachRect | null, area: CoachRect | null): CoachRect | null {
  if (at === null || area === null) return at;
  const top = Math.max(at.y, area.y);
  const bottom = Math.min(at.y + at.height, area.y + area.height);
  return bottom <= top ? at : { ...at, y: top, height: bottom - top };
}

/** For a control: the ref of its box, which a running lesson can then point at. */
export function useCoachTarget(
  id: string | undefined,
  {
    filled = false,
    value = null,
    ready = true,
    field = false,
    plain = false,
    revealAcross,
  }: {
    readonly filled?: boolean | undefined;
    readonly value?: string | null | undefined;
    readonly ready?: boolean | undefined;
    readonly field?: boolean | undefined;
    readonly plain?: boolean | undefined;
    /** Brings it into sight in a row that scrolls sideways. Kept the same between renders. */
    readonly revealAcross?: (() => void) | undefined;
  } = {},
): RefObject<View | null> {
  const registry = useContext(CoachContext);
  const reveal = useRevealBox();
  const scroller = useScroller();
  const ref = useRef<View | null>(null);
  const control = useMemo<CoachControl | null>(
    () =>
      registry === null || id === undefined
        ? null
        : {
            id,
            filled,
            value,
            field,
            plain,
            ready,
            measure: async () =>
              inSight(...(await Promise.all([measured(ref.current), measured(scroller())]))),
            reveal: () => {
              if (ref.current !== null) reveal(ref.current);
              revealAcross?.();
            },
          },
    [registry, id, filled, value, field, plain, ready, reveal, revealAcross, scroller],
  );
  useEffect(
    () => (registry === null || control === null ? undefined : registry.add(control)),
    [registry, control],
  );
  return ref;
}

/** Something to read on the screen, which a lesson can point at. */
export function CoachedView({
  children,
  ...props
}: ViewProps & { readonly testID: string }): React.JSX.Element {
  const ref = useCoachTarget(props.testID, { plain: true });
  return (
    <View ref={ref} collapsable={false} {...props}>
      {children}
    </View>
  );
}

/** A pressable drawn by a screen itself, which a lesson can point at. */
export function CoachedPressable({
  filled,
  value,
  ...props
}: PressableProps & {
  /** It is picked, or what it stands for is done. */
  readonly filled?: boolean | undefined;
  /** What it changes, as shown. */
  readonly value?: string | undefined;
}): React.JSX.Element {
  const ref = useCoachTarget(props.testID, { filled, value, ready: props.disabled !== true });
  return <Pressable ref={ref} {...props} />;
}

/** How long a typed answer rests before the lesson moves on from it. */
const TYPED_REST_MS = 1_200;

/** For a field: answered once the person has left it or stopped typing, not at the first letter. */
export function useTypedAnswer(value: string, focused: boolean): boolean {
  const coached = useContext(CoachContext) !== null;
  const [rested, setRested] = useState(value);
  useEffect(() => {
    if (!coached) return undefined;
    const timer = setTimeout(() => setRested(value), TYPED_REST_MS);
    return () => clearTimeout(timer);
  }, [coached, value]);
  return value !== '' && (!focused || rested === value);
}

const RING_GAP = 5;
const RING_EDGE = 3;
/** Round bare words, which have no padding of their own. */
const RING_GAP_PLAIN = 10;

/** What the hand taps, in window coordinates. */
export interface CoachPoint {
  readonly at: CoachRect;
  /** It is typed in, not pressed. */
  readonly field?: boolean | undefined;
}

/** Narrower than this, a hand on the end of a control would lie over its words. */
const NARROW = 180;
/** Narrower than this a control is only an icon, and the finger comes to it from right below. */
const ICON_ONLY = 64;

interface HandPlace {
  readonly x: number;
  readonly y: number;
  readonly above: boolean;
  readonly left: boolean;
}

/** How much of the other controls a hand standing here lies over. */
const covers = ({ x, y }: HandPlace, beside: readonly CoachRect[]): number =>
  beside.reduce((sum, one) => {
    const width = Math.min(x + HAND.width, one.x + one.width) - Math.max(x, one.x);
    const height = Math.min(y + HAND.height, one.y + one.height) - Math.max(y, one.y);
    return sum + Math.max(0, width) * Math.max(0, height);
  }, 0);

/**
 * Where the hand stands for a control: beside or below its words, whole on the screen, and where it
 * lies least over the other controls.
 */
export function handAt(
  { at, field = false }: CoachPoint,
  layer: { readonly width: number; readonly height: number },
  plain: boolean,
  beside: readonly CoachRect[] = [],
): HandPlace {
  const icon = at.width < ICON_ONLY;
  const narrow = at.width < NARROW && !field;
  const roomBelow = at.y + at.height + HAND.height <= layer.height;
  const tile = narrow && at.height > size.control * 2;
  // A narrow button low on the page is pointed at from above, clear of the tabs under it.
  const usualAbove = !roomBelow || (narrow && !tile && !icon && at.y > layer.height / 2);
  // A field is typed in from its start, so the finger comes in where the words will be.
  const usualShare = field ? 0.2 : narrow && !tile ? 0.5 : 0.84;
  const standing = (share: number, above: boolean, other: boolean): HandPlace => {
    const tip = at.x + at.width * share;
    // The other hand where this one would leave the screen.
    const left = other || tip - HAND.tip.x + HAND.width > layer.width;
    return {
      x: tip - (left ? HAND.width - HAND.tip.x : HAND.tip.x),
      y: above
        ? // Bare words have no edge to press on, so the finger stops short of them.
          at.y - HAND.height + (plain ? -4 : narrow ? 2 : 14)
        : // A photo tile has its name under it, so the hand stays up beside the camera.
          at.y +
          at.height *
            (tile
              ? 0.3
              : at.height <= size.control
                ? 1.1
                : narrow
                  ? 0.88
                  : at.height > 110
                    ? 0.84
                    : 0.66),
      above,
      left,
    };
  };
  const usual = standing(usualShare, usualAbove, false);
  const places = [usualAbove, !usualAbove].flatMap((above) =>
    [usualShare, 0.5, 0.84, 0.16].flatMap((share) =>
      [false, true].map((other) => standing(share, above, other)),
    ),
  );
  return places.reduce(
    (best, place) =>
      place.x >= 0 &&
      place.y >= 0 &&
      place.y + HAND.height <= layer.height &&
      covers(place, beside) < covers(best, beside)
        ? place
        : best,
    usual,
  );
}

/**
 * The hand that shows where to press: a ring round the control, and a finger tapping on it. It lies
 * over the whole screen, takes no touches, and glides from one control to the next.
 */
export function CoachPointer({
  ring: ringed,
  plain = false,
  hand,
  beside = [],
}: {
  /** The control, in window coordinates; null while the page under it is still moving. */
  readonly ring: CoachRect | null;
  /** The ring is round bare words. */
  readonly plain?: boolean | undefined;
  /** What to press, which for something only to be read is not what is ringed; null for a choice. */
  readonly hand: CoachPoint | null;
  /** The other controls in sight, in window coordinates, which it keeps clear of where it can. */
  readonly beside?: readonly CoachRect[] | undefined;
}): React.JSX.Element {
  // Where this layer itself is, which need not be the whole window.
  const layer = useRef<View | null>(null);
  const window = useWindowDimensions();
  const [box, setBox] = useState<CoachRect>({ x: 0, y: 0, ...window });
  const inLayer = (rect: CoachRect): CoachRect => ({
    ...rect,
    x: rect.x - box.x,
    y: rect.y - box.y,
  });
  const at = ringed === null ? null : inLayer(ringed);
  const gap = plain ? RING_GAP_PLAIN : RING_GAP;
  // A row that runs to the screen's edges is ringed inside them, all four sides in sight. One that
  // reaches a single edge (the last place tab) gives up as much on its other side, so the ring
  // stays in the middle of it.
  const across =
    at === null
      ? 0
      : Math.max(
          -RING_EDGE,
          Math.min(gap, at.x - RING_EDGE, box.width - RING_EDGE - (at.x + at.width)),
        );
  const start = at === null ? 0 : Math.max(RING_EDGE, at.x - across);
  const end = at === null ? 0 : Math.min(box.width - RING_EDGE, at.x + at.width + across);
  const still = useReducedMotion();
  const loop = useLoop(1_300);
  // It stays where it was while the choice is the person's, and is not drawn.
  const last = useRef<CoachPoint>({ at: { x: 0, y: 0, width: 0, height: 0 } });
  if (hand !== null) last.current = hand;
  const pressed = last.current;
  const { x, y, above, left } = handAt(
    { ...pressed, at: inLayer(pressed.at) },
    box,
    plain,
    beside.map(inLayer),
  );
  const place = useRef(new Animated.ValueXY({ x, y })).current;
  useEffect(() => {
    if (still) {
      place.setValue({ x, y });
      return undefined;
    }
    const glide = Animated.timing(place, {
      toValue: { x, y },
      duration: 560,
      easing: easeEnter,
      useNativeDriver: NATIVE_DRIVER,
    });
    glide.start();
    return () => glide.stop();
  }, [place, still, x, y]);
  const tap = loop.interpolate({ inputRange: [0, 0.3, 0.55, 1], outputRange: [0, 1, 0, 0] });
  return (
    <View
      ref={layer}
      onLayout={() =>
        layer.current?.measureInWindow((x, y, width, height) => setBox({ x, y, width, height }))
      }
      style={StyleSheet.absoluteFill}
      pointerEvents="none"
      testID="ui.coach"
    >
      {at === null ? null : (
        <Animated.View
          testID="ui.coach.ring"
          style={[
            styles.ring,
            {
              left: start,
              top: at.y - gap,
              width: end - start,
              height: at.height + 2 * gap,
              // A pill's ring is a pill.
              borderRadius: at.height === size.control ? radius.full : radius.md,
              opacity: loop.interpolate({ inputRange: [0, 0.6, 1], outputRange: [1, 0.7, 1] }),
            },
          ]}
        />
      )}
      <Animated.View
        testID="ui.coach.hand"
        style={[
          styles.hand,
          { transform: place.getTranslateTransform(), opacity: hand === null ? 0 : 1 },
        ]}
      >
        <Animated.View
          style={{
            transform: [
              {
                translateY: tap.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0, above ? 8 : -8],
                }),
              },
              { scale: tap.interpolate({ inputRange: [0, 1], outputRange: [1, 0.9] }) },
              { scaleX: left ? -1 : 1 },
              { scaleY: above ? -1 : 1 },
            ],
          }}
        >
          <Svg width={HAND.width} height={HAND.height} viewBox={`0 0 ${HAND.width} ${HAND.height}`}>
            <LessonPensProvider value={LESSON_PENS}>
              <HandDrawing />
            </LessonPensProvider>
          </Svg>
        </Animated.View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  ring: {
    position: 'absolute',
    borderWidth: border.coach,
    borderColor: art.ring,
  },
  hand: { position: 'absolute', left: 0, top: 0 },
});
