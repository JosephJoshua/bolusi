/** Latihan's drawings on the phone: the shared pictures, moved by the native driver. */
import { createContext, useContext, useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Circle, G, Path, Rect, Svg } from 'react-native-svg';

import {
  HELPER_BOX,
  HELPER_MS,
  HELPER_NOD,
  HelperFace,
  LessonPensProvider,
  LessonPicture,
  PICTURE_MS,
  SCENE,
  type LayerProps,
  type LessonPens,
  type LessonSceneKind,
  type Track,
} from '../lesson-scenes.js';
import { NATIVE_DRIVER, useLoop, useReducedMotion } from '../motion.js';
import { art } from '../tokens.js';

export type { LessonSceneKind } from '../lesson-scenes.js';

const EASE = {
  in: Easing.in(Easing.quad),
  out: Easing.out(Easing.quad),
  both: Easing.inOut(Easing.quad),
} as const;

/** The round a picture is in, and what one unit of its drawing measures here. */
const Playing = createContext<{ readonly loop: Animated.Value; readonly unit: number } | null>(
  null,
);

function Layer({ x, y, opacity, children }: LayerProps): React.JSX.Element {
  const { loop, unit } = useContext(Playing)!;
  const over = (track: Track, scale = 1) =>
    loop.interpolate({
      inputRange: [...track.at],
      outputRange: track.to.map((value) => value * scale),
      extrapolate: 'clamp',
      easing: track.ease === undefined ? Easing.linear : EASE[track.ease],
    });
  return (
    <Animated.View
      style={[
        StyleSheet.absoluteFill,
        opacity === undefined ? null : { opacity: over(opacity) },
        {
          transform: [
            ...(x === undefined ? [] : [{ translateX: over(x, unit) }]),
            ...(y === undefined ? [] : [{ translateY: over(y, unit) }]),
          ],
        },
      ]}
    >
      <Svg width="100%" height="100%" viewBox={`0 0 ${SCENE.width} ${SCENE.height}`}>
        {children}
      </Svg>
    </Animated.View>
  );
}

export const LESSON_PENS: LessonPens = {
  G: (look) => <G {...look} />,
  Path: (look) => <Path {...look} />,
  Rect: (look) => <Rect {...look} />,
  Circle: (look) => <Circle {...look} />,
  Layer,
};

export function LessonHelper({
  size,
  calm,
}: {
  readonly size: number;
  readonly calm?: boolean | undefined;
}): React.JSX.Element {
  const loop = useLoop(HELPER_MS);
  const nod = loop.interpolate({
    inputRange: [...HELPER_NOD.at],
    outputRange: HELPER_NOD.to.map((turn) => `${turn}deg`),
  });
  return (
    <Animated.View style={{ transform: [{ rotate: nod }] }}>
      <LessonPensProvider value={LESSON_PENS}>
        <Svg width={size} height={size} viewBox={HELPER_BOX}>
          <HelperFace calm={calm} />
        </Svg>
      </LessonPensProvider>
    </Animated.View>
  );
}

export function LessonScene({
  scene,
  width,
}: {
  readonly scene: LessonSceneKind;
  readonly width: number;
}): React.JSX.Element {
  const unit = width / SCENE.width;
  const loop = useLoop(PICTURE_MS);
  const playing = useMemo(() => ({ loop, unit }), [loop, unit]);
  return (
    <View style={{ width, height: SCENE.height * unit, overflow: 'hidden' }}>
      <Playing.Provider value={playing}>
        <LessonPensProvider value={LESSON_PENS}>
          <LessonPicture scene={scene} />
        </LessonPensProvider>
      </Playing.Provider>
    </View>
  );
}

const PIECES = 40;

/** Paper pieces falling once down the screen; none under reduced motion. */
export function Confetti(): React.JSX.Element | null {
  const { width, height } = useWindowDimensions();
  const still = useReducedMotion();
  const fall = useRef(new Animated.Value(0)).current;
  const pieces = useMemo(
    () =>
      Array.from({ length: PIECES }, (_, index) => ({
        left: ((index + 0.5) / PIECES) * width,
        // Fixed spreads rather than chance, so a screenshot is the same every time.
        delay: ((index * 7) % PIECES) / PIECES / 2,
        turn: `${360 + ((index * 97) % 360)}deg`,
        fill: art.confetti[index % art.confetti.length]!,
      })),
    [width],
  );
  useEffect(() => {
    if (still) return undefined;
    const animation = Animated.timing(fall, {
      toValue: 1,
      duration: 3_800,
      easing: Easing.linear,
      useNativeDriver: NATIVE_DRIVER,
    });
    animation.start();
    return () => animation.stop();
  }, [fall, still]);
  if (still) return null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {pieces.map((piece) => {
        const range = [piece.delay, piece.delay + 0.5];
        return (
          <Animated.View
            key={piece.left}
            style={{
              position: 'absolute',
              left: piece.left,
              top: -20,
              width: 10,
              height: 16,
              backgroundColor: piece.fill,
              transform: [
                {
                  translateY: fall.interpolate({
                    inputRange: range,
                    outputRange: [0, height + 40],
                    extrapolate: 'clamp',
                  }),
                },
                {
                  rotate: fall.interpolate({
                    inputRange: range,
                    outputRange: ['0deg', piece.turn],
                  }),
                },
              ],
            }}
          />
        );
      })}
    </View>
  );
}
