/** Latihan's drawings on the phone: the shared pictures, moved by the native driver. */
import { createContext, useContext, useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Circle, G, Path, Rect, Svg } from 'react-native-svg';

import { CONFETTI_MS, confettiPieces, RAYS, RAYS_MS } from '../confetti.js';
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

const PIECES = 130;

/** The paper of a finished lesson, thrown once; none under reduced motion. */
export function Confetti(): React.JSX.Element | null {
  const { width, height } = useWindowDimensions();
  const still = useReducedMotion();
  const play = useRef(new Animated.Value(0)).current;
  const pieces = useMemo(() => confettiPieces(PIECES, width, height), [width, height]);
  useEffect(() => {
    if (still) return undefined;
    const animation = Animated.timing(play, {
      toValue: 1,
      duration: CONFETTI_MS,
      easing: Easing.linear,
      useNativeDriver: NATIVE_DRIVER,
    });
    animation.start();
    return () => animation.stop();
  }, [play, still]);
  if (still) return null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {pieces.map(({ at, x, y, turn, face, opacity, ...piece }, index) => {
        const over = (outputRange: readonly number[]) =>
          play.interpolate({ inputRange: [...at], outputRange: [...outputRange] });
        return (
          <Animated.View
            key={index}
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              width: piece.width,
              height: piece.height,
              borderRadius: piece.round ? piece.width / 2 : 1,
              backgroundColor: piece.fill,
              opacity: over(opacity),
              transform: [
                { translateX: over(x) },
                { translateY: over(y) },
                {
                  rotate: play.interpolate({
                    inputRange: [...at],
                    outputRange: turn.map((degrees) => `${degrees}deg`),
                  }),
                },
                { scaleY: over(face) },
              ],
            }}
          />
        );
      })}
    </View>
  );
}

/** Drawn at this size and stretched, so a phone keeps no picture larger than its screen. */
const RAYS_SIZE = 400;

/** Light turning slowly behind the praise, past the edges of the page. */
export function LessonRays(): React.JSX.Element {
  const loop = useLoop(RAYS_MS);
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        width: RAYS_SIZE,
        height: RAYS_SIZE,
        transform: [
          { scale: 4 },
          { rotate: loop.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) },
        ],
      }}
    >
      <Svg width={RAYS_SIZE} height={RAYS_SIZE} viewBox="0 0 200 200">
        <Path d={RAYS} fill={art.ray} />
      </Svg>
    </Animated.View>
  );
}
