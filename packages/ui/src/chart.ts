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
 * count's steps whole (no 2,5 servisan). With a `min` below zero the steps go on down past it.
 */
export function niceTicks(max: number, count = 4, whole = false, min = 0): readonly number[] {
  if (!(max > 0) && min >= 0) return [0, 1];
  const rough = (Math.max(0, max) - Math.min(0, min)) / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const steps = whole ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10];
  const nice = (steps.find((m) => m * power >= rough) ?? 10) * power;
  const step = whole ? Math.max(1, Math.round(nice)) : nice;
  const ticks: number[] = [];
  const under = Math.ceil(Math.max(0, -min) / step - 0.001);
  for (let k = under; k > 0; k -= 1) ticks.push(round(-k * step));
  for (let tick = 0; tick < max + step * 0.001; tick += step) ticks.push(round(tick));
  if ((ticks[ticks.length - 1] ?? 0) < max) ticks.push(round((ticks.length - under) * step));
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

/** A value's height from the top of the drawing, between the axis's top and bottom ticks. */
export function yOf(value: number, top: number, box: PlotBox, bottom = 0): number {
  const share = top <= bottom ? 0 : Math.max(0, Math.min(1, (value - bottom) / (top - bottom)));
  return box.top + box.height * (1 - share);
}

/**
 * A straight line through the points: a day's figure is a figure, never a curve between days that
 * suggests takings nobody had. Round joins keep it soft to the eye.
 */
export function linePath(points: readonly (readonly [number, number])[]): string {
  return points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${fmt(x)} ${fmt(y)}`).join('');
}

/** The area under the line, down to `floor`. */
export function areaPath(points: readonly (readonly [number, number])[], floor: number): string {
  const line = linePath(points);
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
 * Which points carry their label under the axis: the last (today, or the period's end), then
 * every `step`th before it on an even rhythm (every 7th day), as many as `room` labels fit across.
 */
export function axisLabelIndices(count: number, room: number): readonly number[] {
  if (count <= 0) return [];
  const fit = Math.max(1, Math.floor(room));
  if (count <= fit) return Array.from({ length: count }, (_, i) => i);
  const step = Math.ceil(count / fit);
  const picked: number[] = [];
  for (let i = (count - 1) % step; i < count; i += step) picked.push(i);
  return picked;
}

/**
 * The room a label under the axis gets: `least`, or as wide as the longest label in tabular text of
 * `fontSize`, so a date that carries its year ("25 Jan 2027") neither wraps nor sticks out.
 */
export function axisLabelWidth(
  points: readonly TrendPoint[],
  fontSize: number,
  least: number,
): number {
  const longest = Math.max(0, ...points.map((point) => point.axisLabel.length));
  return Math.max(least, Math.ceil(longest * fontSize * AXIS_CHAR));
}

/** A little over the width of an average character, as a share of the font size. */
const AXIS_CHAR = 0.58;

/**
 * The labels whose boxes (each `width` wide, starting at `left(i)`) do not touch the next one kept,
 * walking back from the last: an edge label pulled in to stay inside drops its crowded neighbour.
 */
export function keepApart(
  indices: readonly number[],
  left: (index: number) => number,
  width: number,
): readonly number[] {
  const kept: number[] = [];
  let edge = Infinity;
  for (let k = indices.length - 1; k >= 0; k -= 1) {
    const i = indices[k] ?? 0;
    const at = left(i);
    if (at + width <= edge) {
      kept.unshift(i);
      edge = at;
    }
  }
  return kept;
}

/**
 * The labels under the axis: as many as fit without touching, each `width` wide and starting at
 * `left(i)`, on an even rhythm that ends on the last point.
 */
export function axisLabels(
  count: number,
  room: number,
  left: (index: number) => number,
  width: number,
): readonly number[] {
  // An edge label is pulled in to stay inside; fewer labels then leave it the room it needs.
  for (let fit = Math.floor(room / width); fit > 2; fit -= 1) {
    const indices = axisLabelIndices(count, fit);
    if (keepApart(indices, left, width).length === indices.length) return indices;
  }
  return keepApart(axisLabelIndices(count, Math.min(2, room / width)), left, width);
}

/** The highest value drawn, the comparison included. */
export function trendMax(points: readonly TrendPoint[]): number {
  return Math.max(0, ...points.map((p) => Math.max(p.value, p.compare ?? 0)));
}

/** The lowest value a line goes down to: zero, unless one is under it. */
export function trendMin(points: readonly TrendPoint[]): number {
  return Math.min(0, ...points.map((p) => p.value));
}

/** Where a readout of `width` sits over point `x` without leaving the drawing. */
export function tipLeft(x: number, width: number, room: number): number {
  return Math.max(0, Math.min(room - width, x - width / 2));
}

function fmt(n: number): string {
  return String(Math.round(n * 100) / 100);
}
