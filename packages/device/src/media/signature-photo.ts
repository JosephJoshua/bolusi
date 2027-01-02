// Takes a signature out of a photo of the paper it was written on: the paper's colour, shadows,
// uneven light, ruled lines and small print go, and the pen's ink stays. Plain arithmetic on
// pixels, so the phone, the PC and the web app keep the same signature from the same photo.
//
// Ink is a thin dark mark on lighter paper. Closing the picture (the lightest value near each
// pixel, then the darkest of those) fills in everything thinner than the window and leaves the
// paper and the shadows on it as they are; how much darker the photo is than that is the ink. Each
// pixel is read as the darker of its red and green: every pen is dark in one of them on white,
// yellow and pink paper, and blue is the noisiest channel of a phone camera.
import {
  SIGNATURE_CANVAS_HEIGHT,
  SIGNATURE_CANVAS_WIDTH,
  type SignatureBitmap,
} from './signature-png.js';

/** A decoded picture, or a part of one. */
export interface PhotoPixels {
  readonly width: number;
  readonly height: number;
  /** Red, green, blue and, with 4, a fourth value that is not read. */
  readonly channels: 3 | 4;
  readonly data: Uint8Array | Uint8ClampedArray;
}

/** A part of a photo, each side as a fraction of the whole photo. */
export interface PhotoRegion {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** One connected mark on the paper. */
interface Mark extends Box {
  /** Its pixels; 0 for a mark that is no ink. */
  area: number;
  /** A level or upright dash, straight as print. */
  straight: boolean;
  readonly label: number;
}

interface Ink {
  readonly width: number;
  readonly height: number;
  /** How much darker than its paper each pixel is, 0 to 255. */
  readonly contrast: Uint8Array;
  /** The mark each pixel belongs to, from 1; 0 is paper. */
  readonly labels: Int32Array;
  readonly marks: readonly Mark[];
  /** The paper has ruled lines, now taken out. */
  readonly ruled: boolean;
}

/** The least contrast that can be a pen: fainter is the paper's own texture. */
const FAINTEST_INK = 24;
/** How far a ruled line may lean in a photo, in height over width. */
const LINE_LEAN = 0.12;
/** How much of the width a ruled line covers; a dotted one leaves gaps. */
const LINE_COVER = 0.5;

/** How light the picture is, each pixel the mean of its 3 x 3 neighbours: sensor noise evens out. */
function lightness(pixels: PhotoPixels): Uint8Array {
  const { width, height, channels, data } = pixels;
  const light = new Uint8Array(width * height);
  for (let i = 0, at = 0; i < light.length; i += 1, at += channels) {
    const red = data[at]!;
    const green = data[at + 1]!;
    light[i] = red < green ? red : green;
  }
  const rows = new Uint16Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const left = x === 0 ? 0 : x - 1;
      const right = x === width - 1 ? x : x + 1;
      rows[row + x] = light[row + left]! + light[row + x]! + light[row + right]!;
    }
  }
  for (let y = 0; y < height; y += 1) {
    const above = (y === 0 ? 0 : y - 1) * width;
    const row = y * width;
    const below = (y === height - 1 ? y : y + 1) * width;
    for (let x = 0; x < width; x += 1) {
      light[row + x] = (rows[above + x]! + rows[row + x]! + rows[below + x]!) / 9;
    }
  }
  return light;
}

/**
 * The lightest (`sign` 1) or darkest (-1) value within `radius` along each line of pixels, in three
 * comparisons a pixel whatever the radius (van Herk's method).
 */
function extremes(
  plane: Uint8Array,
  lines: number,
  length: number,
  lineStep: number,
  step: number,
  radius: number,
  sign: 1 | -1,
): void {
  const span = 2 * radius + 1;
  const padded = length + 2 * radius;
  const size = Math.ceil(padded / span) * span;
  const values = new Int16Array(size);
  const ahead = new Int16Array(size);
  const behind = new Int16Array(size);
  for (let line = 0; line < lines; line += 1) {
    const start = line * lineStep;
    values.fill(-256);
    for (let i = 0; i < length; i += 1) values[i + radius] = sign * plane[start + i * step]!;
    for (let block = 0; block < size; block += span) {
      let most = -256;
      for (let i = block; i < block + span; i += 1) {
        if (values[i]! > most) most = values[i]!;
        ahead[i] = most;
      }
      most = -256;
      for (let i = block + span - 1; i >= block; i -= 1) {
        if (values[i]! > most) most = values[i]!;
        behind[i] = most;
      }
    }
    for (let i = 0; i < length; i += 1) {
      const one = behind[i]!;
      const other = ahead[i + span - 1] ?? -256;
      plane[start + i * step] = sign * (one > other ? one : other);
    }
  }
}

/** How much darker than the paper around it each pixel is, as a share of the paper, 0 to 255. */
function contrastOf(pixels: PhotoPixels): Uint8Array {
  const { width, height } = pixels;
  // Wider than any pen stroke: the signature fills a good part of what is read.
  const radius = Math.max(6, Math.round(Math.max(width, height) / 50));
  const photo = lightness(pixels);
  const paper = photo.slice();
  extremes(paper, height, width, width, 1, radius, 1);
  extremes(paper, width, height, 1, width, radius, 1);
  extremes(paper, height, width, width, 1, radius, -1);
  extremes(paper, width, height, 1, width, radius, -1);
  const contrast = new Uint8Array(width * height);
  for (let i = 0; i < contrast.length; i += 1) {
    const light = paper[i]!;
    contrast[i] = ((light - photo[i]!) * 255) / (light < 24 ? 24 : light);
  }
  return contrast;
}

/** The value `share` of the way up `counts`, from 0 for the least. */
function percentile(counts: Uint32Array, share: number, from = 0): number {
  let total = 0;
  for (let value = from; value < counts.length; value += 1) total += counts[value]!;
  let seen = 0;
  for (let value = from; value < counts.length; value += 1) {
    seen += counts[value]!;
    if (seen > 0 && seen >= total * share) return value;
  }
  return counts.length - 1;
}

/** What is surely ink, and what is ink where it touches that, for this photo's noise and pen. */
function thresholds(contrast: Uint8Array): { readonly sure: number; readonly touching: number } {
  const counts = new Uint32Array(256);
  for (const value of contrast) counts[value]! += 1;
  const paper = percentile(counts, 0.5);
  const noise = Math.max(1.5, (percentile(counts, 0.75) - paper) / 0.67);
  const least = Math.max(FAINTEST_INK, paper + 5 * noise);
  const pen = percentile(counts, 0.8, Math.ceil(least));
  const sure = Math.max(least, pen * 0.4);
  return { sure, touching: Math.max(paper + 3 * noise, sure * 0.5) };
}

/**
 * Takes straight ruled lines out of `mask`, in place, leaving the strokes that cross them and a pen
 * clearly darker than the line. Reads the picture in columns: `step` from pixel to pixel down a
 * column, `across` from column to column.
 */
function removeLines(
  mask: Uint8Array,
  contrast: Uint8Array,
  columns: number,
  rows: number,
  across: number,
  step: number,
): boolean {
  const thickest = Math.max(4, Math.round(Math.max(columns, rows) / 130));
  // The thin runs of each column: a line is one in nearly every column, all along one slant.
  const runs: {
    readonly column: number;
    readonly from: number;
    readonly to: number;
    readonly dark: number;
  }[] = [];
  for (let column = 0; column < columns; column += 1) {
    let from = -1;
    let dark = 0;
    for (let row = 0; row <= rows; row += 1) {
      const at = column * across + row * step;
      if (row < rows && mask[at] !== 0) {
        if (from < 0) from = row;
        if (contrast[at]! > dark) dark = contrast[at]!;
      } else if (from >= 0) {
        if (row - from <= thickest * 2) runs.push({ column, from, to: row, dark });
        from = -1;
        dark = 0;
      }
    }
  }
  const middle = columns / 2;
  const slants = Math.ceil((LINE_LEAN * columns) / 3);
  const margin = Math.ceil((LINE_LEAN * columns) / 2) + 2;
  const votes = new Uint16Array(rows + 2 * margin);
  const lines: { readonly slope: number; readonly at: number; readonly covered: number }[] = [];
  for (let slant = -slants; slant <= slants; slant += 1) {
    const slope = (slant * 3) / columns;
    votes.fill(0);
    for (const { column, from, to } of runs) {
      if (to - from > thickest) continue;
      const at = Math.round((from + to) / 2 - slope * (column - middle)) + margin;
      if (at >= 0 && at < votes.length) votes[at]! += 1;
    }
    for (let at = 1; at < votes.length - 1; at += 1) {
      const covered = votes[at - 1]! + votes[at]! + votes[at + 1]!;
      if (covered >= LINE_COVER * columns) lines.push({ slope, at: at - margin, covered });
    }
  }
  if (lines.length === 0) return false;
  lines.sort((a, b) => b.covered - a.covered);
  const kept: typeof lines = [];
  for (const line of lines) {
    if (kept.every((other) => Math.abs(other.at - line.at) > thickest * 2)) kept.push(line);
  }
  for (const { slope, at } of kept) {
    const along = runs.filter(({ column, from, to }) => {
      const off = (from + to) / 2 - slope * (column - middle) - at;
      return Math.abs(off) <= thickest * 0.75 + 1;
    });
    const counts = new Uint32Array(256);
    const sizes = new Uint32Array(thickest * 2 + 1);
    for (const { from, to, dark } of along) {
      counts[dark]! += 1;
      sizes[to - from]! += 1;
    }
    const line = percentile(counts, 0.5);
    // A little over the line's own thickness, where it runs into a stroke.
    const most = percentile(sizes, 0.5) * 1.5 + 2;
    for (const { column, from, to, dark } of along) {
      if (dark > line * 1.6 || to - from > most) continue;
      for (let row = from; row < to; row += 1) mask[column * across + row * step] = 0;
    }
  }
  return true;
}

/** The connected marks of what may be ink, each holding some that surely is. */
function inkOf(pixels: PhotoPixels): Ink {
  const { width, height } = pixels;
  const contrast = contrastOf(pixels);
  const { sure, touching } = thresholds(contrast);
  const mask = new Uint8Array(contrast.length);
  for (let i = 0; i < mask.length; i += 1) mask[i] = contrast[i]! >= touching ? 1 : 0;
  const across = removeLines(mask, contrast, width, height, 1, width);
  const down = removeLines(mask, contrast, height, width, width, 1);

  const labels = new Int32Array(mask.length);
  const marks: Mark[] = [];
  const stack: number[] = [];
  const speck = Math.max(6, (width * height) / 40_000);
  const lines: { readonly mark: Mark; readonly thick: number; readonly dark: number }[] = [];
  /** The largest mark that is no line: what the signature is most surely drawn with. */
  let pen = { area: 0, label: 0, dark: Infinity };
  for (let start = 0; start < mask.length; start += 1) {
    if (mask[start] === 0 || labels[start] !== 0) continue;
    const label = marks.length + 1;
    const mark: Mark = { label, area: 0, straight: false, x0: width, y0: height, x1: 0, y1: 0 };
    let surely = 0;
    let darkness = 0;
    let sumX = 0;
    let sumY = 0;
    let sumXX = 0;
    let sumYY = 0;
    let sumXY = 0;
    labels[start] = label;
    stack.push(start);
    while (stack.length > 0) {
      const at = stack.pop()!;
      const x = at % width;
      const y = (at - x) / width;
      mark.area += 1;
      sumX += x;
      sumY += y;
      sumXX += x * x;
      sumYY += y * y;
      sumXY += x * y;
      darkness += contrast[at]!;
      if (contrast[at]! >= sure) surely += 1;
      if (x < mark.x0) mark.x0 = x;
      if (x >= mark.x1) mark.x1 = x + 1;
      if (y < mark.y0) mark.y0 = y;
      if (y >= mark.y1) mark.y1 = y + 1;
      for (let ny = y === 0 ? 0 : y - 1; ny <= y + 1 && ny < height; ny += 1) {
        for (let nx = x === 0 ? 0 : x - 1; nx <= x + 1 && nx < width; nx += 1) {
          const next = ny * width + nx;
          if (mask[next] === 0 || labels[next] !== 0) continue;
          labels[next] = label;
          stack.push(next);
        }
      }
    }
    // How far its pixels lie to the side of the straight line through them: a printed line has next
    // to none, and no hand draws one that straight.
    const meanX = sumX / mark.area;
    const meanY = sumY / mark.area;
    const xx = sumXX / mark.area - meanX * meanX;
    const yy = sumYY / mark.area - meanY * meanY;
    const xy = sumXY / mark.area - meanX * meanY;
    const aside = Math.sqrt(Math.max(0, (xx + yy - Math.hypot(xx - yy, 2 * xy)) / 2));
    const long = Math.max(widthOf(mark), heightOf(mark));
    const level = Math.min(widthOf(mark), heightOf(mark)) < long * LINE_LEAN * 1.5;
    const straight = level && aside < (mark.area / long) * 0.35 + 0.4;
    // Every mark keeps its number, so a label finds its mark.
    if (surely < mark.area * 0.2 || mark.area < speck) mark.area = 0;
    mark.straight = straight && long > speck;
    if (mark.area > 0 && mark.straight && long > Math.max(width, height) / 6) {
      lines.push({ mark, thick: mark.area / long, dark: darkness / mark.area });
    }
    if (mark.area > pen.area && !mark.straight) {
      pen = { area: mark.area, label, dark: darkness / mark.area };
    }
    marks.push(mark);
  }
  const ink: Ink = { width, height, contrast, labels, marks, ruled: across || down };
  if (lines.length > 0) {
    // One as thick and as dark as the signature is the stroke drawn under it, not a printed line.
    const keep = new Uint8Array(marks.length + 1);
    keep[pen.label] = 1;
    const thick = thicknessOf(ink, keep);
    for (const line of lines) {
      if (line.thick < thick * 0.75 || line.dark < pen.dark * 0.75) line.mark.area = 0;
    }
  }
  return ink;
}

const heightOf = (box: Box): number => box.y1 - box.y0;
const widthOf = (box: Box): number => box.x1 - box.x0;

/** The gap between two boxes, 0 when they touch or overlap. */
function gap(a: Box, b: Box): number {
  const dx = Math.max(0, a.x0 - b.x1, b.x0 - a.x1);
  const dy = Math.max(0, a.y0 - b.y1, b.y0 - a.y1);
  return Math.max(dx, dy);
}

/**
 * Printed words: small marks side by side in a long row, or a whole line of print run together,
 * each much lower than the largest mark and filling its own box as letters do. Handwriting next to
 * a signature is about as tall as it, and stays.
 */
function printed(marks: readonly Mark[], tallest: number): ReadonlySet<number> {
  const small = marks
    .filter(
      (mark) =>
        heightOf(mark) < tallest * 0.4 &&
        !mark.straight &&
        mark.area > widthOf(mark) * heightOf(mark) * 0.3,
    )
    .sort((a, b) => a.x0 - b.x0);
  const found = new Set<number>();
  for (const first of small) {
    if (found.has(first.label)) continue;
    const row = [first];
    let last = first;
    let tall = heightOf(first);
    for (const next of small) {
      if (next === last || next.x0 < last.x0) continue;
      const taller = Math.max(tall, heightOf(next));
      if (next.x0 - last.x1 > taller * 2) break;
      if (Math.abs(next.y0 + next.y1 - last.y0 - last.y1) / 2 > taller * 0.7) continue;
      row.push(next);
      last = next;
      tall = taller;
    }
    if (last.x1 - first.x0 > tall * 5) for (const mark of row) found.add(mark.label);
  }
  return found;
}

/** How thick a pen drew `marks`, in pixels: a stroke's area over half its outline. */
function thicknessOf(ink: Ink, keep: Uint8Array): number {
  const { width, height, labels } = ink;
  let area = 0;
  let outline = 0;
  for (let i = width; i < width * (height - 1); i += 1) {
    if (keep[labels[i]!] === 0) continue;
    area += 1;
    if (
      keep[labels[i - 1]!] === 0 ||
      keep[labels[i + 1]!] === 0 ||
      keep[labels[i - width]!] === 0 ||
      keep[labels[i + width]!] === 0
    ) {
      outline += 1;
    }
  }
  return outline === 0 ? 0 : (2 * area) / outline;
}

const touchesEdge = (mark: Box, { width, height }: Ink): boolean =>
  mark.x0 <= 1 || mark.y0 <= 1 || mark.x1 >= width - 1 || mark.y1 >= height - 1;

/** The marks of the signature: all but the small print, and bits of whatever the edge cuts off. */
function signatureMarks(ink: Ink): readonly Mark[] {
  const marks = ink.marks.filter((mark) => mark.area > 0);
  const tallest = Math.max(0, ...marks.map(heightOf));
  const print = printed(marks, tallest);
  const main = marks.reduce((most, mark) => Math.max(most, mark.area), 0);
  const least = Math.max(ink.width, ink.height) / 50;
  // Dashes left of a ruled line and dots alone are nobody's signature.
  if (tallest < least) return [];
  return marks.filter((mark) => {
    if (print.has(mark.label)) return false;
    if (ink.ruled && heightOf(mark) < least / 3 && widthOf(mark) > heightOf(mark) * 1.8)
      return false;
    return !touchesEdge(mark, ink) || mark.area >= main * 0.5;
  });
}

function around(marks: readonly Box[]): Box {
  const box = { x0: Infinity, y0: Infinity, x1: 0, y1: 0 };
  for (const mark of marks) {
    box.x0 = Math.min(box.x0, mark.x0);
    box.y0 = Math.min(box.y0, mark.y0);
    box.x1 = Math.max(box.x1, mark.x1);
    box.y1 = Math.max(box.y1, mark.y1);
  }
  return box;
}

/**
 * Words in print, such as the heading of a nota: many marks much of a height, none of them most of it. A
 * name signed in separate letters looks the same, and is left for the person to point at.
 */
function lettered(group: readonly Mark[]): boolean {
  const tallest = Math.max(...group.map(heightOf));
  const wordLong = (mark: Mark): boolean =>
    widthOf(mark) > heightOf(mark) * 2 && mark.area > widthOf(mark) * heightOf(mark) * 0.35;
  let area = 0;
  let print = 0;
  for (const mark of group) {
    area += mark.area;
    if (mark.straight || wordLong(mark)) print += mark.area;
  }
  if (print > area * 0.7) return true;
  const letters = group.filter((mark) => heightOf(mark) >= tallest * 0.45);
  const largest = Math.max(...group.map((mark) => mark.area));
  return letters.length >= 5 && largest < area * 0.45;
}

/** Where on a whole photo the signature seems to be, with room around it; null when nothing does. */
export function findSignature(pixels: PhotoPixels): PhotoRegion | null {
  const ink = inkOf(pixels);
  const { width, height } = ink;
  const near = Math.max(width, height) / 40;
  const marks = signatureMarks(ink);
  let best: { readonly box: Box; readonly score: number } | null = null;
  const taken = new Set<number>();
  for (const first of marks) {
    if (taken.has(first.label)) continue;
    taken.add(first.label);
    const group = [first];
    for (let i = 0; i < group.length; i += 1) {
      for (const mark of marks) {
        if (taken.has(mark.label) || gap(group[i]!, mark) > near) continue;
        taken.add(mark.label);
        group.push(mark);
      }
    }
    if (lettered(group)) continue;
    const box = around(group);
    const size = Math.sqrt(widthOf(box) * Math.max(heightOf(box), widthOf(box) / 6));
    // The one asked for is what the camera was pointed at.
    const off = Math.hypot((box.x0 + box.x1) / width - 1, (box.y0 + box.y1) / height - 1);
    const score = size * (1 - Math.min(0.7, off * 0.6));
    if (best === null || score > best.score) best = { box, score };
  }
  if (best === null) return null;
  const { box } = best;
  // A scrap this small is a speck or the edge of a shadow.
  if (Math.max(widthOf(box), heightOf(box)) < Math.max(width, height) / 16) return null;
  const room = Math.max(near / 2, widthOf(box) * 0.08, heightOf(box) * 0.08);
  const x0 = Math.max(0, box.x0 - room);
  const y0 = Math.max(0, box.y0 - room);
  return {
    x: x0 / width,
    y: y0 / height,
    width: (Math.min(width, box.x1 + room) - x0) / width,
    height: (Math.min(height, box.y1 + room) - y0) / height,
  };
}

/** Quarter turns to the right, for a photo that lies on its side. */
export type Turns = 0 | 1 | 2 | 3;

/** White left around the signature, in canvas pixels. */
const MARGIN = 24;

export interface TakenSignature {
  readonly signature: SignatureBitmap;
  /** A stroke runs off the edge of `pixels`: the box cuts through the signature. */
  readonly cut: boolean;
}

/**
 * The signature in `pixels`, black on the pad's white canvas, as large as fits; null when there is
 * no ink to keep.
 */
export function extractSignature(pixels: PhotoPixels, turns: Turns = 0): TakenSignature | null {
  const ink = inkOf(pixels);
  const marks = signatureMarks(ink);
  if (marks.length === 0) return null;
  const keep = new Uint8Array(ink.marks.length + 1);
  for (const mark of marks) keep[mark.label] = 1;
  // A hair-thin line between pixels would come out dotted.
  const enough = thicknessOf(ink, keep) < 3 ? 0.3 : 0.5;
  const box = around(marks);
  const wide = widthOf(box);
  const tall = heightOf(box);
  const sideways = turns % 2 === 1;
  const scale = Math.min(
    (SIGNATURE_CANVAS_WIDTH - 2 * MARGIN) / (sideways ? tall : wide),
    (SIGNATURE_CANVAS_HEIGHT - 2 * MARGIN) / (sideways ? wide : tall),
  );
  const drawn = new Uint8Array(SIGNATURE_CANVAS_WIDTH * SIGNATURE_CANVAS_HEIGHT);
  const centreX = (box.x0 + box.x1 - 1) / 2;
  const centreY = (box.y0 + box.y1 - 1) / 2;
  const at = (x: number, y: number): number =>
    x < 0 || y < 0 || x >= ink.width || y >= ink.height ? 0 : keep[ink.labels[y * ink.width + x]!]!;
  for (let row = 0; row < SIGNATURE_CANVAS_HEIGHT; row += 1) {
    for (let column = 0; column < SIGNATURE_CANVAS_WIDTH; column += 1) {
      const right = (column - (SIGNATURE_CANVAS_WIDTH - 1) / 2) / scale;
      const down = (row - (SIGNATURE_CANVAS_HEIGHT - 1) / 2) / scale;
      const x = centreX + (turns === 0 ? right : turns === 1 ? down : turns === 2 ? -right : -down);
      const y = centreY + (turns === 0 ? down : turns === 1 ? -right : turns === 2 ? -down : right);
      const left = Math.floor(x);
      const top = Math.floor(y);
      const fx = x - left;
      const fy = y - top;
      const share =
        (at(left, top) * (1 - fx) + at(left + 1, top) * fx) * (1 - fy) +
        (at(left, top + 1) * (1 - fx) + at(left + 1, top + 1) * fx) * fy;
      if (share >= enough) drawn[row * SIGNATURE_CANVAS_WIDTH + column] = 1;
    }
  }
  return {
    signature: { width: SIGNATURE_CANVAS_WIDTH, height: SIGNATURE_CANVAS_HEIGHT, ink: drawn },
    cut: marks.some((mark) => touchesEdge(mark, ink)),
  };
}
