// Chart geometry shared by the phone's and the PC's charts (`TrendChart`, `RankChart`), so both
// draw the same scale, the same curve and pick the same point under a finger or a mouse. Pure and
// node-safe: what a chart says (its labels, tooltips, amounts) comes in already worded.

/** One point of a trend: a day, a week or an hour, in order. */
export interface TrendPoint {
  readonly key: string;
  readonly value: number;
  /** The same point of the period it is compared with (last week's Tuesday), or null. */
  readonly compare: number | null;
  /** Under the axis when there is room: "1 Nov", "Sen", "14.00". */
  readonly axisLabel: string;
  /** What pointing at it says. */
  readonly tip: TrendTip;
}

/** The readout for one point: the value leads, the rest is quieter. */
export interface TrendTip {
  /** "Selasa, 1 Desember". */
  readonly title: string;
  /** "Rp 1.250.000". */
  readonly value: string;
  /** "Selasa lalu Rp 980.000", or null without a comparison. */
  readonly compare: string | null;
  /** "naik 28%", "turun 5%", "sama", or null. Always words, never a colour alone. */
  readonly change: string | null;
}

/** One row of a ranking: a store, a technician, a part. */
export interface RankRow {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  /** "Rp 4.200.000" or "12". */
  readonly valueText: string;
  /** Under the label, quieter: "38% dari semua", "naik 12% dari bulan lalu". */
  readonly detail?: string | null;
  /** The folded tail ("12 sparepart lain"): drawn quieter, and never opened. */
  readonly rest?: boolean;
}

/**
 * Round axis steps: the top tick at or above `max`, about `count` steps from zero. `whole` keeps a
 * count's steps whole (no 2,5 servisan).
 */
export function niceTicks(max: number, count = 4, whole = false): readonly number[] {
  if (!(max > 0)) return [0, 1];
  const rough = max / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const steps = whole ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10];
  const nice = (steps.find((m) => m * power >= rough) ?? 10) * power;
  const step = whole ? Math.max(1, Math.round(nice)) : nice;
  const ticks: number[] = [];
  for (let tick = 0; tick < max + step * 0.001; tick += step) ticks.push(round(tick));
  if ((ticks[ticks.length - 1] ?? 0) < max) ticks.push(round(ticks.length * step));
  return ticks;
}

function round(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/** The plot's box inside the drawing: room above the top line for its label. */
export interface PlotBox {
  readonly width: number;
  readonly height: number;
  readonly top: number;
}

/** Where point `index` of `count` sits across the width: the centre of its band. */
export function bandCentre(index: number, count: number, width: number): number {
  return count <= 0 ? 0 : ((index + 0.5) * width) / count;
}

/** Where a line point sits: first at the left edge, last at the right. */
export function lineX(index: number, count: number, width: number): number {
  return count <= 1 ? width / 2 : (index * width) / (count - 1);
}

/** The point nearest to `x` across the plot: what a finger or mouse is on. */
export function nearestIndex(
  x: number,
  count: number,
  width: number,
  kind: 'area' | 'columns',
): number {
  if (count <= 0 || width <= 0) return -1;
  const raw = kind === 'columns' ? (x / width) * count - 0.5 : (x / width) * (count - 1);
  return Math.min(count - 1, Math.max(0, Math.round(raw)));
}

/** A value's height from the top of the drawing, against the axis's top tick. */
export function yOf(value: number, top: number, box: PlotBox): number {
  const share = top <= 0 ? 0 : Math.max(0, Math.min(1, value / top));
  return box.top + box.height * (1 - share);
}

/**
 * A smooth line through the points that never swings past them (monotone cubic, Fritsch and
 * Carlson): a day with nothing stays on the floor instead of dipping under it.
 */
export function smoothPath(points: readonly (readonly [number, number])[]): string {
  const n = points.length;
  if (n === 0) return '';
  const at = (i: number): readonly [number, number] => points[i] ?? [0, 0];
  if (n === 1) return `M${fmt(at(0)[0])} ${fmt(at(0)[1])}`;
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    const dx = at(i + 1)[0] - at(i)[0];
    slopes.push(dx === 0 ? 0 : (at(i + 1)[1] - at(i)[1]) / dx);
  }
  const tangents: number[] = [slopes[0] ?? 0];
  for (let i = 1; i < n - 1; i += 1) {
    const a = slopes[i - 1] ?? 0;
    const b = slopes[i] ?? 0;
    tangents.push(a * b <= 0 ? 0 : (a + b) / 2);
  }
  tangents.push(slopes[n - 2] ?? 0);
  for (let i = 0; i < n - 1; i += 1) {
    const s = slopes[i] ?? 0;
    if (s === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
      continue;
    }
    const a = (tangents[i] ?? 0) / s;
    const b = (tangents[i + 1] ?? 0) / s;
    const h = a * a + b * b;
    if (h > 9) {
      const k = 3 / Math.sqrt(h);
      tangents[i] = k * a * s;
      tangents[i + 1] = k * b * s;
    }
  }
  let d = `M${fmt(at(0)[0])} ${fmt(at(0)[1])}`;
  for (let i = 0; i < n - 1; i += 1) {
    const [x0, y0] = at(i);
    const [x1, y1] = at(i + 1);
    const third = (x1 - x0) / 3;
    d += `C${fmt(x0 + third)} ${fmt(y0 + (tangents[i] ?? 0) * third)} ${fmt(x1 - third)} ${fmt(
      y1 - (tangents[i + 1] ?? 0) * third,
    )} ${fmt(x1)} ${fmt(y1)}`;
  }
  return d;
}

/** The area under a smooth line, down to `floor`. */
export function areaPath(points: readonly (readonly [number, number])[], floor: number): string {
  const line = smoothPath(points);
  const first = points[0];
  const last = points[points.length - 1];
  if (line === '' || first === undefined || last === undefined) return '';
  return `${line}L${fmt(last[0])} ${fmt(floor)}L${fmt(first[0])} ${fmt(floor)}Z`;
}

/** A column standing on `floor`, its top corners rounded and its foot square. */
export function columnPath(x: number, width: number, y: number, floor: number): string {
  const h = Math.max(0, floor - y);
  const r = Math.min(4, width / 2, h);
  if (h === 0) return '';
  return (
    `M${fmt(x)} ${fmt(floor)}V${fmt(y + r)}Q${fmt(x)} ${fmt(y)} ${fmt(x + r)} ${fmt(y)}` +
    `H${fmt(x + width - r)}Q${fmt(x + width)} ${fmt(y)} ${fmt(x + width)} ${fmt(y + r)}` +
    `V${fmt(floor)}Z`
  );
}

/** A column's width in its band: at most 24, with air either side. */
export function columnWidth(count: number, width: number): number {
  if (count <= 0) return 0;
  const band = width / count;
  return Math.max(2, Math.min(24, band * 0.64, band - 2));
}

/**
 * Which points carry their label under the axis: the first and last always, and as many evenly
 * spaced between as `room` labels fit across.
 */
export function axisLabelIndices(count: number, room: number): readonly number[] {
  if (count <= 0) return [];
  if (count === 1) return [0];
  const fit = Math.max(2, Math.floor(room));
  if (count <= fit) return Array.from({ length: count }, (_, i) => i);
  const gaps = fit - 1;
  // Whole steps, so the labels fall on a rhythm the eye can follow (every 7th day).
  const step = Math.ceil((count - 1) / gaps);
  const picked: number[] = [];
  for (let i = 0; i < count - 1; i += step) picked.push(i);
  // The last label replaces a neighbour closer than a whole step, which would touch it.
  const last = count - 1;
  if (picked.length > 1 && last - (picked[picked.length - 1] ?? 0) < step) picked.pop();
  picked.push(last);
  return picked;
}

/** The highest value drawn, the comparison included. */
export function trendMax(points: readonly TrendPoint[]): number {
  return Math.max(0, ...points.map((p) => Math.max(p.value, p.compare ?? 0)));
}

/** Where a readout of `width` sits over point `x` without leaving the drawing. */
export function tipLeft(x: number, width: number, room: number): number {
  return Math.max(0, Math.min(room - width, x - width / 2));
}

function fmt(n: number): string {
  return String(Math.round(n * 100) / 100);
}
