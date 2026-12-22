// Latihan's drawings on the PC and the web: the shared pictures, moved by the browser's animations.
import { CONFETTI_MS, confettiPieces, RAYS, type ConfettiPiece } from '@bolusi/ui/confetti';
import {
  HAND,
  HandDrawing,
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
} from '@bolusi/ui/lesson-scenes';
import { art } from '@bolusi/ui/tokens';
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';

export type { LessonSceneKind } from '@bolusi/ui/lesson-scenes';

const EASE = {
  in: 'cubic-bezier(0.11, 0, 0.5, 0)',
  out: 'cubic-bezier(0.5, 1, 0.89, 1)',
  both: 'cubic-bezier(0.45, 0, 0.55, 1)',
} as const;

const still = (): boolean =>
  typeof window.matchMedia !== 'function' ||
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The frames of a track, from the round's start to its end, with nothing past either. */
function framesOf(track: Track, look: (value: number) => Keyframe): Keyframe[] {
  const easing = track.ease === undefined ? 'linear' : EASE[track.ease];
  const inside = track.at.flatMap((at, index) =>
    at > 1 ? [] : [{ offset: at, easing, ...look(track.to[index]!) }],
  );
  const first = look(track.to[0]!);
  const last = look(track.to[inside.length - 1]!);
  return [
    ...(track.at[0] === 0 ? [] : [{ offset: 0, ...first }]),
    ...inside,
    ...(track.at[inside.length - 1] === 1 ? [] : [{ offset: 1, ...last }]),
  ];
}

/** Plays a track over and over; a person who asked for no motion sees how it starts. */
function usePlayed<T extends Element>(
  track: Track | undefined,
  look: (value: number) => Keyframe,
  duration: number,
): RefObject<T | null> {
  const ref = useRef<T | null>(null);
  useLayoutEffect(() => {
    if (track === undefined || still() || ref.current === null) return undefined;
    const playing = ref.current.animate(framesOf(track, look), { duration, iterations: Infinity });
    return () => playing.cancel();
    // The drawings are constants, so a layer plays the same track for as long as it is shown.
  }, []);
  return ref;
}

const sideways = (value: number): { transform: string } => ({
  transform: `translateX(${(value / SCENE.width) * 100}%)`,
});
const down = (value: number): { transform: string } => ({
  transform: `translateY(${(value / SCENE.height) * 100}%)`,
});
const shown = (value: number): { opacity: number } => ({ opacity: value });

function Layer({ x, y, opacity, children }: LayerProps): React.JSX.Element {
  const across = usePlayed<HTMLDivElement>(x, sideways, PICTURE_MS);
  const along = usePlayed<HTMLDivElement>(y, down, PICTURE_MS);
  const drawing = usePlayed<SVGSVGElement>(opacity, shown, PICTURE_MS);
  return (
    <div
      ref={across}
      className="absolute inset-0"
      style={x === undefined ? undefined : sideways(x.to[0]!)}
    >
      <div ref={along} className="size-full" style={y === undefined ? undefined : down(y.to[0]!)}>
        <svg
          ref={drawing}
          className="block size-full"
          viewBox={`0 0 ${String(SCENE.width)} ${String(SCENE.height)}`}
          style={opacity === undefined ? undefined : shown(opacity.to[0]!)}
        >
          {children}
        </svg>
      </div>
    </div>
  );
}

const PENS: LessonPens = {
  G: (look) => <g {...look} />,
  Path: (look) => <path {...look} />,
  Rect: (look) => <rect {...look} />,
  Circle: (look) => <circle {...look} />,
  Layer,
};

const turned = (value: number): { transform: string } => ({ transform: `rotate(${value}deg)` });

/** The helper who says each sentence, nodding now and then. */
export function LessonHelper({
  size,
  calm,
}: {
  readonly size: number;
  readonly calm?: boolean | undefined;
}): React.JSX.Element {
  const nod = usePlayed<SVGSVGElement>(HELPER_NOD, turned, HELPER_MS);
  return (
    <svg ref={nod} width={size} height={size} viewBox={HELPER_BOX} aria-hidden className="shrink-0">
      <LessonPensProvider value={PENS}>
        <HelperFace calm={calm} />
      </LessonPensProvider>
    </svg>
  );
}

/** A lesson's picture, as wide as what holds it. */
export function LessonScene({ scene }: { readonly scene: LessonSceneKind }): React.JSX.Element {
  return (
    <div
      aria-hidden
      className="relative w-full overflow-hidden"
      style={{ aspectRatio: `${String(SCENE.width)} / ${String(SCENE.height)}` }}
    >
      <LessonPensProvider value={PENS}>
        <LessonPicture scene={scene} />
      </LessonPensProvider>
    </div>
  );
}

/** The hand that shows where to press. */
export function LessonHand(): React.JSX.Element {
  return (
    <svg
      width={HAND.width}
      height={HAND.height}
      viewBox={`0 0 ${String(HAND.width)} ${String(HAND.height)}`}
      className="block"
    >
      <LessonPensProvider value={PENS}>
        <HandDrawing />
      </LessonPensProvider>
    </svg>
  );
}

const PIECES = 240;

/** The paper of a finished lesson, thrown once over what holds it; none for a person who asked for no motion. */
export function Confetti(): React.JSX.Element | null {
  const none = useMemo(still, []);
  const holder = useRef<HTMLDivElement | null>(null);
  const [pieces, setPieces] = useState<readonly ConfettiPiece[]>([]);
  useLayoutEffect(() => {
    const { clientWidth, clientHeight } = holder.current ?? { clientWidth: 0, clientHeight: 0 };
    setPieces(confettiPieces(PIECES, clientWidth, clientHeight));
  }, []);
  useLayoutEffect(() => {
    const plays = pieces.map(({ at, x, y, turn, face, opacity }, index) =>
      holder.current!.children[index]!.animate(
        at.map((offset, step) => ({
          offset,
          opacity: opacity[step]!,
          transform: `translate(${String(x[step])}px, ${String(y[step])}px) rotate(${String(turn[step])}deg) scaleY(${String(face[step])})`,
        })),
        { duration: CONFETTI_MS, fill: 'both' },
      ),
    );
    return () => plays.forEach((play) => play.cancel());
  }, [pieces]);
  if (none) return null;
  return (
    <div ref={holder} aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {pieces.map(({ width, height, round, fill }, index) => (
        <span
          key={index}
          className="absolute left-0 top-0"
          style={{ width, height, borderRadius: round ? width / 2 : 1, backgroundColor: fill }}
        />
      ))}
    </div>
  );
}

/** Light turning slowly behind the praise. */
export function LessonRays({ size }: { readonly size: number }): React.JSX.Element {
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 200 200"
      className="pointer-events-none absolute left-1/2 top-1/2 -translate-1/2"
    >
      <g className="origin-center animate-lesson-rays">
        <path d={RAYS} fill={art.ray} />
      </g>
    </svg>
  );
}
