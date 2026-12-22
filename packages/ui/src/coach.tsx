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
  Easing,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type PressableProps,
  type ViewProps,
} from 'react-native';
import { Svg } from 'react-native-svg';

import { LESSON_PENS } from './components/LessonArt.js';
import {
  FLIGHT_MS,
  HAND_REACH,
  handStand,
  type HandBeside,
  type HandTarget,
  LINGER_MS,
  nearestTurn,
  TAP,
} from './coach-hand.js';
import { HAND, HandDrawing, LessonPensProvider } from './lesson-scenes.js';
import { NATIVE_DRIVER, useLoop, useReducedMotion } from './motion.js';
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
const TYPED_REST_MS = 1_800;

/** For a field: answered once the person has left it or stopped typing, not at the first letter. */
export function useTypedAnswer(value: string, focused: boolean): boolean {
  const coached = useContext(CoachContext) !== null;
  // What was once answered stays so while it is added to, so the hand does not go back and forth.
  const [rested, setRested] = useState(value);
  useEffect(() => {
    if (!coached) return undefined;
    const timer = setTimeout(() => setRested(value), TYPED_REST_MS);
    return () => clearTimeout(timer);
  }, [coached, value]);
  return value !== '' && (!focused || rested !== '');
}

const RING_GAP = 5;
const RING_EDGE = 3;
/** Round bare words, which have no padding of their own. */
const RING_GAP_PLAIN = 10;

/** What the hand taps, in window coordinates. */
export interface CoachPoint {
  /** The control it is; the hand keeps its place on it for as long as it is the same one. */
  readonly id: string;
  readonly at: CoachRect;
  /** It is typed in, not pressed. */
  readonly field?: boolean | undefined;
  /** Only words, with no edge of its own. */
  readonly plain?: boolean | undefined;
}

const EASE = Easing.bezier(0.45, 0, 0.2, 1);

/**
 * The hand's place, moving. It flies from one control to the next, follows one that shifts, and
 * where the page takes longer to come to rest it goes out and comes in again on the new control.
 */
function useHand(
  target: (HandTarget & { readonly id: string }) | null,
  window: { readonly width: number; readonly height: number },
  beside: readonly HandBeside[],
): {
  readonly opacity: Animated.Value;
  readonly x: Animated.Value;
  readonly y: Animated.Value;
  readonly turn: Animated.Value;
} {
  const still = useReducedMotion();
  const [moved] = useState(() => ({
    opacity: new Animated.Value(0),
    x: new Animated.Value(0),
    y: new Animated.Value(0),
    turn: new Animated.Value(0),
  }));
  // Where it stands: on which control, how, and whether it is in sight.
  const stood = useRef<{
    readonly id: string;
    readonly share: number;
    readonly turn: number;
  } | null>(null);
  const seen = useRef(false);
  const place =
    target === null
      ? null
      : handStand(
          target,
          window,
          beside,
          stood.current?.id === target.id ? stood.current : undefined,
        );
  const [x, y, facing] = [place?.tip.x, place?.tip.y, place?.turn];
  const id = target?.id;
  useEffect(() => {
    const to = (value: Animated.Value, toValue: number, duration: number) =>
      Animated.timing(value, {
        toValue,
        duration: still ? 0 : duration,
        easing: EASE,
        useNativeDriver: NATIVE_DRIVER,
      });
    if (id === undefined || place === null) {
      const leaving = setTimeout(() => {
        // Called back in on its way out, it still flies from where it is.
        to(moved.opacity, 0, 140).start(({ finished }) => {
          if (finished) seen.current = false;
        });
      }, LINGER_MS);
      return () => clearTimeout(leaving);
    }
    const turn = nearestTurn(stood.current?.turn ?? place.turn, place.turn);
    const same = stood.current?.id === id;
    stood.current = { id, share: place.share, turn };
    const flying = seen.current && !still;
    if (!flying) {
      moved.x.setValue(place.tip.x);
      moved.y.setValue(place.tip.y);
      moved.turn.setValue(turn);
    }
    seen.current = true;
    const flight = Animated.parallel([
      to(moved.opacity, 1, 180),
      ...(flying
        ? [
            to(moved.x, place.tip.x, same ? FLIGHT_MS / 2 : FLIGHT_MS),
            to(moved.y, place.tip.y, same ? FLIGHT_MS / 2 : FLIGHT_MS),
            to(moved.turn, turn, same ? FLIGHT_MS / 2 : FLIGHT_MS),
          ]
        : []),
    ]);
    // Not stopped when the next one starts: that one takes over from where this has come to.
    flight.start();
    return undefined;
  }, [moved, still, id, x, y, facing]);
  return moved;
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
  readonly beside?: readonly HandBeside[] | undefined;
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
  const { opacity, x, y, turn } = useHand(
    hand === null ? null : { ...hand, at: inLayer(hand.at) },
    box,
    beside.map((one) => ({ ...inLayer(one), plain: one.plain })),
  );
  const pulse = useLoop(1_300);
  const tap = useLoop(TAP.ms);
  const tapped = (outputRange: readonly number[], inputRange: readonly number[] = TAP.at) =>
    tap.interpolate({ inputRange: [...inputRange], outputRange: [...outputRange] });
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
              opacity: pulse.interpolate({ inputRange: [0, 0.6, 1], outputRange: [1, 0.7, 1] }),
            },
          ]}
        />
      )}
      {/* A box with the fingertip in its middle, so every turn and press is about the tip. */}
      <Animated.View
        testID="ui.coach.hand"
        style={[
          styles.hand,
          {
            opacity,
            transform: [
              { translateX: x },
              { translateY: y },
              {
                rotate: turn.interpolate({
                  inputRange: [-360, 360],
                  outputRange: ['-360deg', '360deg'],
                }),
              },
            ],
          },
        ]}
      >
        <Animated.View
          style={[
            styles.ripple,
            {
              opacity: tapped(TAP.ripple.opacity, TAP.ripple.at),
              transform: [{ scale: tapped(TAP.ripple.scale, TAP.ripple.at) }],
            },
          ]}
        />
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            { transform: [{ translateY: tapped(TAP.away) }, { scale: tapped(TAP.scale) }] },
          ]}
        >
          <Svg
            style={styles.drawing}
            width={HAND.width}
            height={HAND.height}
            viewBox={`0 0 ${HAND.width} ${HAND.height}`}
          >
            <LessonPensProvider value={LESSON_PENS}>
              <HandDrawing />
            </LessonPensProvider>
          </Svg>
        </Animated.View>
        <View style={styles.tip} testID="ui.coach.tip" />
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
  hand: {
    position: 'absolute',
    left: -HAND_REACH,
    top: -HAND_REACH,
    width: HAND_REACH * 2,
    height: HAND_REACH * 2,
  },
  drawing: { position: 'absolute', left: HAND_REACH - HAND.tip.x, top: HAND_REACH - HAND.tip.y },
  ripple: {
    position: 'absolute',
    left: HAND_REACH - TAP.rippleSize / 2,
    top: HAND_REACH - TAP.rippleSize / 2,
    width: TAP.rippleSize,
    height: TAP.rippleSize,
    borderRadius: radius.full,
    backgroundColor: art.ring,
  },
  tip: { position: 'absolute', left: HAND_REACH - 1, top: HAND_REACH - 1, width: 2, height: 2 },
});
