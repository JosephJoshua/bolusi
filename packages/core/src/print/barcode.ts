// A Code 128 barcode (code set B: letters, digits, dash), as dots for a thermal printer and as an SVG
// for the same page in HTML. Drawn here rather than by the printer, so every printer that prints a
// logo prints it, and both renderers carry the same bars.
import type { MonoBitmap } from './bitmap.js';

/** Bar and space widths of each symbol, values 0 to 105, in modules; every one is 11 wide. */
const SYMBOLS =
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232'.split(
    ' ',
  );
const START_B = 104;
const STOP = '2331112';

/** The bars as modules, true = dark, without a quiet zone; null for text code set B cannot carry. */
export function code128(text: string): readonly boolean[] | null {
  if (!/^[\x20-\x7e]+$/.test(text)) return null;
  const values = [...text].map((char) => char.charCodeAt(0) - 32);
  const check = values.reduce((sum, value, at) => sum + value * (at + 1), START_B) % 103;
  const widths = [START_B, ...values, check].map((value) => SYMBOLS[value]!).join('') + STOP;
  return [...widths].flatMap((width, at) => Array<boolean>(Number(width)).fill(at % 2 === 0));
}

/** White on each side a scanner needs, in modules. */
const QUIET = 10;

/**
 * The barcode at the widest whole number of dots a module takes (three at most) with its quiet zone
 * inside `maxDots`; null when even two do not fit, since a cheap scanner cannot read one-dot bars.
 */
export function barcodeBitmap(text: string, maxDots: number, height: number): MonoBitmap | null {
  const modules = code128(text);
  if (modules === null) return null;
  const dotsPer = Math.min(3, Math.floor(maxDots / (modules.length + 2 * QUIET)));
  if (dotsPer < 2) return null;
  const width = modules.length * dotsPer;
  const dots = new Uint8Array(width * height);
  for (let i = 0; i < dots.length; i += 1) {
    if (modules[Math.floor((i % width) / dotsPer)] === true) dots[i] = 1;
  }
  return { width, height, dots };
}

/** The same bars as an inline SVG one unit high, stretched to the size its class gives it. */
export function barcodeSvg(text: string): string | null {
  const modules = code128(text);
  if (modules === null) return null;
  const bars = modules.map((dark, x) => (dark ? `M${String(x + QUIET)} 0h1v1h-1z` : '')).join('');
  return `<svg class="barcode" viewBox="0 0 ${String(modules.length + 2 * QUIET)} 1" preserveAspectRatio="none" shape-rendering="crispEdges" aria-hidden="true"><path d="${bars}"/></svg>`;
}
