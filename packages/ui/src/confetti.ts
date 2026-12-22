/**
 * The paper of a finished lesson, one flight for the phone and the PC: two bursts from the lower
 * corners that cross high over the page, one more from the middle, then a slow fall in which every
 * piece turns over and drifts. Each piece is a list of places over one play, for transforms only.
 */
import { art } from './tokens.js';

export const CONFETTI_MS = 6_000;

export interface ConfettiPiece {
  readonly width: number;
  readonly height: number;
  readonly round: boolean;
  readonly fill: string;
  /** Parts of the play, and at each: where it is, its turn in degrees, and how much of its face shows. */
  readonly at: readonly number[];
  readonly x: readonly number[];
  readonly y: readonly number[];
  readonly turn: readonly number[];
  readonly face: readonly number[];
  readonly opacity: readonly number[];
}

/** Slips of paper, squares, dots and streamers. */
const CUTS = [
  { width: 12, height: 19, round: false },
  { width: 14, height: 14, round: false },
  { width: 13, height: 13, round: true },
  { width: 6, height: 32, round: false },
] as const;

const STEPS = 22;
const SECONDS = CONFETTI_MS / 1_000;
/** How fast the air stops a burst, per second. */
const DRAG = 3.2;

/** Spread evenly but without a pattern, and the same every time, so a screenshot is too. */
function spread(index: number, salt: number): number {
  const wild = Math.sin(index * 127.1 + salt * 311.7) * 43_758.5453;
  return wild - Math.floor(wild);
}

export function confettiPieces(
  count: number,
  width: number,
  height: number,
): readonly ConfettiPiece[] {
  return Array.from({ length: count }, (_, index) => {
    const any = (salt: number): number => spread(index + 1, salt);
    const burst = index % 5;
    // Two in five from each corner; the fifth from the middle, a little later.
    const side = burst === 4 ? 0 : burst % 2 === 0 ? -1 : 1;
    const start = {
      x: side === 0 ? width / 2 : side < 0 ? -12 : width + 12,
      y: side === 0 ? height * 0.3 : height * 0.94,
    };
    const leaves = side === 0 ? 0.35 + any(1) * 0.25 : any(1) * 0.3;
    // How far the burst itself carries it before it only falls.
    const reach =
      side === 0
        ? { x: (any(2) - 0.5) * width * 1.5, y: -height * (any(3) * 0.36 - 0.06) }
        : { x: -side * width * (0.06 + any(2) * 0.9), y: -height * (0.45 + any(3) * 0.65) };
    const fall = height * (0.15 + any(4) * 0.13);
    const sway = { by: 10 + any(5) * 22, speed: 1.6 + any(6) * 1.8, from: any(7) * Math.PI * 2 };
    const spin = (any(8) - 0.5) * 520;
    const flips = 1.2 + any(9) * 1.6;
    const at: number[] = [];
    const x: number[] = [];
    const y: number[] = [];
    const turn: number[] = [];
    const face: number[] = [];
    const opacity: number[] = [];
    for (let step = 0; step <= STEPS; step += 1) {
      // Closer together at the start, where it moves fastest.
      const part = (step / STEPS) ** 1.6;
      const time = Math.max(0, part * SECONDS - leaves);
      const carried = 1 - Math.exp(-DRAG * time);
      at.push(part);
      x.push(
        start.x +
          reach.x * carried +
          sway.by * carried * (Math.sin(sway.speed * time + sway.from) - Math.sin(sway.from)),
      );
      y.push(start.y + reach.y * carried + fall * Math.max(0, time - carried / DRAG));
      turn.push(any(10) * 360 + spin * time * 0.5);
      face.push(Math.cos(flips * Math.PI * time));
      opacity.push(time === 0 ? 0 : part > 0.97 ? 0 : 1);
    }
    return {
      ...CUTS[Math.floor(any(11) * CUTS.length)]!,
      fill: art.confetti[index % art.confetti.length]!,
      at,
      x,
      y,
      turn,
      face,
      opacity,
    };
  });
}

/** The light that turns slowly behind the praise: rays from the middle of a square of 200. */
export const RAYS = Array.from({ length: 12 }, (_, index) => {
  const from = (index * Math.PI) / 6;
  const to = from + Math.PI / 12;
  const edge = (angle: number): string =>
    `${(100 + 100 * Math.cos(angle)).toFixed(1)} ${(100 + 100 * Math.sin(angle)).toFixed(1)}`;
  return `M100 100L${edge(from)}L${edge(to)}Z`;
}).join('');
export const RAYS_MS = 40_000;
