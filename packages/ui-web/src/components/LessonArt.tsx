// Latihan's drawings on the PC and the web: the shared pictures, moved by the browser's animations.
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
import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react';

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

const PIECES = 60;
const FALL_MS = 3_800;

/** Paper pieces falling once down what holds it; none for a person who asked for no motion. */
export function Confetti(): React.JSX.Element | null {
  const none = useMemo(still, []);
  const holder = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const height = holder.current?.clientHeight ?? 0;
    const falls = [...(holder.current?.children ?? [])].map((piece, index) =>
      piece.animate(
        [
          { transform: 'translateY(0) rotate(0deg)' },
          {
            transform: `translateY(${String(height + 40)}px) rotate(${String(360 + ((index * 97) % 360))}deg)`,
          },
        ],
        {
          duration: FALL_MS / 2,
          // Fixed spreads rather than chance, so a screenshot is the same every time.
          delay: (((index * 7) % PIECES) / PIECES) * (FALL_MS / 2),
          fill: 'both',
        },
      ),
    );
    return () => falls.forEach((fall) => fall.cancel());
  }, []);
  if (none) return null;
  return (
    <div ref={holder} aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {Array.from({ length: PIECES }, (_, index) => (
        <span
          key={index}
          className="absolute -top-5 h-4 w-2.5"
          style={{
            left: `${String(((index + 0.5) / PIECES) * 100)}%`,
            backgroundColor: art.confetti[index % art.confetti.length],
          }}
        />
      ))}
    </div>
  );
}
