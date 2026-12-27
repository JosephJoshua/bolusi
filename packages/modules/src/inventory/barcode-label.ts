// Barcode labels (product-scope.md, "Gudang"; owner decisions 2026-12-09 and 2026-12-11): printed at
// a Gudang, and at a store as shelf labels with the price, on a 40×30 mm thermal label printer that speaks TSPL (the Xprinter XP-365B and TSC printers).
// A part with a factory barcode gets a label of that code; one without gets the shop's own code,
// worked out from its id so two PCs printing it offline agree. The label is laid out here once:
// the PC sends it as TSPL text and the dialog draws the same layout as its preview.
import { toPrinterAscii } from '@bolusi/core';

/** The label roll: 40 × 30 mm, with a 2 mm gap between labels. */
export const LABEL_SIZE = { widthMm: 40, heightMm: 30, gapMm: 2 } as const;
/** 203 dpi heads print 8 dots a millimetre. */
const DOTS_PER_MM = 8;
const LABEL_W = LABEL_SIZE.widthMm * DOTS_PER_MM;
const LABEL_H = LABEL_SIZE.heightMm * DOTS_PER_MM;
/** Font "2" of a TSPL printer: 12 × 20 dots a character. */
const CHAR_W = 12;
const CHAR_H = 20;
const MARGIN = 12;
/** The part's name: up to three lines of 24 characters above the barcode. */
export const LABEL_NAME_COLUMNS = Math.floor((LABEL_W - 2 * MARGIN) / CHAR_W);
export const LABEL_NAME_LINES = 3;
const NAME_TOP = 10;
const BARCODE_TOP = NAME_TOP + LABEL_NAME_LINES * (CHAR_H + 2) + 12;
const BARCODE_HEIGHT = 96;
/** A shelf label: two lines of name, the price in font "4" (24 × 32 dots), a shorter barcode. */
const PRICED_NAME_LINES = 2;
const PRICE_CHAR_W = 24;
const PRICE_CHAR_H = 32;
/** A price too long for font "4" (Rp 10 juta and up) prints in font "3". */
const SMALL_PRICE_CHAR_W = 16;
const SMALL_PRICE_CHAR_H = 24;
const PRICE_TOP = NAME_TOP + PRICED_NAME_LINES * (CHAR_H + 2) + 8;
// 2 mm (16 dots) between the price and the bars, so the scanner sees a clear quiet zone.
const PRICED_BARCODE_TOP = PRICE_TOP + PRICE_CHAR_H + 16;
const PRICED_BARCODE_HEIGHT = 80;
/** A thin bar of 2 dots (0.25 mm) scans from any counter scanner; 1 dot only when nothing else fits. */
const WIDE_MODULE = 2;
const QUIET_DOTS = 10;
/** How many copies of one part a single print may ask for. */
export const MAX_LABEL_COPIES = 500;
/** How many parts one print may hold. */
export const MAX_LABEL_PARTS = 200;

/** The shop's own codes start with 20, the range kept for codes a business makes for itself. */
const SHOP_PREFIX = '20';
const SHOP_DIGITS = 14;
const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK_64 = (1n << 64n) - 1n;

/**
 * The shop's barcode for a part with none: `20` and 14 digits from the part's id. Any device works
 * out the same code, so a label printed offline matches the one the server records.
 */
export function shopBarcode(itemId: string): string {
  let hash = FNV_OFFSET;
  // Ids are ASCII, so each character is one byte of FNV-1a.
  for (let i = 0; i < itemId.length; i += 1) {
    hash ^= BigInt(itemId.charCodeAt(i));
    hash = (hash * FNV_PRIME) & MASK_64;
  }
  const digits = (hash % 10n ** BigInt(SHOP_DIGITS)).toString().padStart(SHOP_DIGITS, '0');
  return `${SHOP_PREFIX}${digits}`;
}

// Code 128 bar and space widths, by symbol value (0-105), and the stop symbol.
// prettier-ignore
const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212',
  '221213', '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221',
  '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221',
  '312212', '322112', '322211', '212123', '212321', '232121', '111323', '131123', '131321',
  '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131',
  '113123', '113321', '133121', '313121', '211331', '231131', '213113', '213311', '213131',
  '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111',
  '111224', '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114',
  '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111', '111242',
  '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311',
  '113141', '114131', '311141', '411131', '211412', '211214', '211232',
] as const;
const STOP = '2331112';
/** Goes on in subset B from subset C. */
const CODE_B = 100;
const START_B = 104;
const START_C = 105;

/** The code a label can carry: printable ASCII without the quote TSPL wraps it in. */
export function printableBarcode(code: string): boolean {
  return /^[\x20-\x21\x23-\x7e]+$/.test(code) && code.length > 0;
}

interface Encoded {
  /** Bar and space widths in modules, bar first. */
  readonly widths: readonly number[];
  /**
   * What the printer is told, in TSPL's manual Code 128 ("128M"): `!105` starts subset C, `!104`
   * subset B, and `!100` goes on in B.
   */
  readonly tspl: string;
  readonly modules: number;
}

/**
 * Code 128: digits two to a symbol (subset C), an odd last one in subset B; anything else in subset
 * B. A 13-digit factory code is then short enough for bars any counter scanner reads. Null when the
 * code cannot be printed.
 */
export function encodeCode128(code: string): Encoded | null {
  if (!printableBarcode(code)) return null;
  const odd = code.length % 2;
  // Up to three digits, changing subset costs as much as it saves.
  const digits = /^\d+$/.test(code) && (odd === 0 || code.length > 3);
  const paired = code.slice(0, code.length - odd);
  const values: number[] = [digits ? START_C : START_B];
  if (digits) {
    for (let i = 0; i < paired.length; i += 2) values.push(Number(paired.slice(i, i + 2)));
    if (odd === 1) values.push(CODE_B, code.charCodeAt(code.length - 1) - 32);
  } else {
    for (const char of code) values.push(char.charCodeAt(0) - 32);
  }
  const check = values.reduce((sum, value, i) => sum + value * Math.max(i, 1), 0) % 103;
  const symbols = [...values.map((v) => PATTERNS[v] ?? ''), PATTERNS[check] ?? '', STOP];
  const widths = symbols.flatMap((pattern) => [...pattern].map(Number));
  // A "!" in subset B data would read as a control: such a code goes in TSPL's automatic mode.
  const tspl = digits
    ? `!105${paired}${odd === 1 ? `!100${code.slice(-1)}` : ''}`
    : code.includes('!')
      ? code
      : `!104${code}`;
  return { widths, tspl, modules: widths.reduce((a, b) => a + b, 0) };
}

/** The name as label characters, as other paper prints it, less the quote TSPL wraps text in. */
function labelText(text: string): string {
  return toPrinterAscii(text).replace(/"/g, "'").replace(/\s+/g, ' ').trim();
}

/** The name in up to three lines of 24 (or `most`), broken between words; "..." where it runs on. */
export function labelNameLines(name: string, most: number = LABEL_NAME_LINES): readonly string[] {
  const words = labelText(name)
    .split(' ')
    .filter((word) => word.length > 0);
  const lines: string[] = [];
  let line = '';
  const push = (): void => {
    lines.push(line);
    line = '';
  };
  for (let word of words) {
    while (word.length > 0) {
      const room = LABEL_NAME_COLUMNS - (line === '' ? 0 : line.length + 1);
      if (word.length <= room) {
        line = line === '' ? word : `${line} ${word}`;
        word = '';
      } else if (line !== '' && word.length <= LABEL_NAME_COLUMNS) {
        push();
      } else {
        const cut = line === '' ? LABEL_NAME_COLUMNS : room;
        if (cut <= 0) {
          push();
          continue;
        }
        line = line === '' ? word.slice(0, cut) : `${line} ${word.slice(0, cut)}`;
        word = word.slice(cut);
        push();
      }
    }
  }
  if (line !== '') push();
  if (lines.length <= most) return lines;
  const kept = lines.slice(0, most);
  const last = kept[most - 1] ?? '';
  kept[most - 1] = `${last.slice(0, LABEL_NAME_COLUMNS - 3).trimEnd()}...`;
  return kept;
}

/** One part's labels: its name, the code its barcode carries, and how many to print. */
export interface LabelJob {
  readonly name: string;
  readonly barcode: string;
  readonly copies: number;
  /** A shelf label's price as it prints ("Rp 35.000"); null or absent for none. */
  readonly price?: string | null | undefined;
}

/** Where everything sits on a label, in printer dots: the preview draws this too. */
export interface LabelLayout {
  readonly width: number;
  readonly height: number;
  readonly charWidth: number;
  readonly charHeight: number;
  readonly lines: readonly { readonly x: number; readonly y: number; readonly text: string }[];
  /** A shelf label's price, centred in the larger font that fits; null without one. */
  readonly price: {
    readonly x: number;
    readonly y: number;
    readonly text: string;
    /** TSPL font "4", or "3" for a price too long for it. */
    readonly font: '3' | '4';
    readonly charWidth: number;
    readonly charHeight: number;
  } | null;
  readonly barcode: {
    readonly x: number;
    readonly y: number;
    readonly height: number;
    readonly module: number;
    readonly widths: readonly number[];
    readonly tspl: string;
    readonly text: string;
    readonly textY: number;
  };
}

/**
 * The price centred in font "4", or in font "3" (16 × 24 dots) when font "4" would run off the
 * label: a price is never cut short, which would print a tenth of it.
 */
function priceFont(text: string): {
  readonly x: number;
  readonly font: '3' | '4';
  readonly charWidth: number;
  readonly charHeight: number;
} {
  const big = text.length * PRICE_CHAR_W <= LABEL_W - 2 * MARGIN;
  const charWidth = big ? PRICE_CHAR_W : SMALL_PRICE_CHAR_W;
  return {
    x: Math.max(0, Math.floor((LABEL_W - text.length * charWidth) / 2)),
    font: big ? '4' : '3',
    charWidth,
    charHeight: big ? PRICE_CHAR_H : SMALL_PRICE_CHAR_H,
  };
}

/** A price as a label prints it: plain ASCII, the space after "Rp" an ordinary one. */
export function labelPriceText(text: string): string {
  return labelText(text);
}

/**
 * The label of one part, with its price when given (a shelf label); null when its code cannot be
 * printed or does not fit.
 */
export function labelLayout(
  name: string,
  barcode: string,
  price: string | null = null,
): LabelLayout | null {
  const encoded = encodeCode128(barcode);
  if (encoded === null) return null;
  const room = LABEL_W - 2 * QUIET_DOTS;
  const module = encoded.modules * WIDE_MODULE <= room ? WIDE_MODULE : 1;
  if (encoded.modules * module > room) return null;
  const width = encoded.modules * module;
  const priceText = price === null ? null : labelPriceText(price);
  const barTop = priceText === null ? BARCODE_TOP : PRICED_BARCODE_TOP;
  const barHeight = priceText === null ? BARCODE_HEIGHT : PRICED_BARCODE_HEIGHT;
  return {
    width: LABEL_W,
    height: LABEL_H,
    charWidth: CHAR_W,
    charHeight: CHAR_H,
    lines: labelNameLines(name, priceText === null ? LABEL_NAME_LINES : PRICED_NAME_LINES).map(
      (text, i) => ({ x: MARGIN, y: NAME_TOP + i * (CHAR_H + 2), text }),
    ),
    price:
      priceText === null
        ? null
        : {
            ...priceFont(priceText),
            y: PRICE_TOP,
            text: priceText,
          },
    barcode: {
      x: Math.floor((LABEL_W - width) / 2),
      y: barTop,
      height: barHeight,
      module,
      widths: encoded.widths,
      tspl: encoded.tspl,
      text: barcode,
      textY: barTop + barHeight + 6,
    },
  };
}

/**
 * The TSPL job for these labels: the roll's size and gap once, then each part's label printed as
 * many times as asked. The printer draws the bars and the digits under them itself.
 */
export function labelsTspl(jobs: readonly LabelJob[]): string {
  const out = [
    `SIZE ${String(LABEL_SIZE.widthMm)} mm,${String(LABEL_SIZE.heightMm)} mm`,
    `GAP ${String(LABEL_SIZE.gapMm)} mm,0 mm`,
    'DIRECTION 1',
    'REFERENCE 0,0',
  ];
  for (const job of jobs) {
    const layout = labelLayout(job.name, job.barcode, job.price ?? null);
    if (layout === null || job.copies < 1) continue;
    out.push('CLS');
    for (const line of layout.lines) {
      out.push(`TEXT ${String(line.x)},${String(line.y)},"2",0,1,1,"${line.text}"`);
    }
    if (layout.price !== null) {
      const price = layout.price;
      out.push(`TEXT ${String(price.x)},${String(price.y)},"${price.font}",0,1,1,"${price.text}"`);
    }
    const bar = layout.barcode;
    out.push(
      `BARCODE ${String(bar.x)},${String(bar.y)},"128M",${String(bar.height)},2,0,${String(bar.module)},${String(bar.module)},"${bar.tspl}"`,
    );
    out.push(`PRINT 1,${String(Math.min(job.copies, MAX_LABEL_COPIES))}`);
  }
  return `${out.join('\r\n')}\r\n`;
}

/** Text as it may stand inside SVG markup. */
function escapeMarkup(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * What a label draws, as SVG elements in printer dots (viewBox `0 0 width height`): the name, the
 * price, the bars and the code under them. The dialog's preview and the A4 sheet both draw this.
 */
export function labelSvgMarkup(layout: LabelLayout): string {
  const bar = layout.barcode;
  const parts: string[] = [];
  for (const line of layout.lines) {
    parts.push(
      `<text x="${String(line.x)}" y="${String(line.y + layout.charHeight - 4)}" textLength="${String(line.text.length * layout.charWidth)}" lengthAdjust="spacingAndGlyphs">${escapeMarkup(line.text)}</text>`,
    );
  }
  if (layout.price !== null) {
    const price = layout.price;
    parts.push(
      `<text x="${String(price.x)}" y="${String(price.y + price.charHeight - 5)}" textLength="${String(price.text.length * price.charWidth)}" lengthAdjust="spacingAndGlyphs" font-size="${String(price.charHeight)}" font-weight="700">${escapeMarkup(price.text)}</text>`,
    );
  }
  let x = bar.x;
  bar.widths.forEach((width, i) => {
    if (i % 2 === 0) {
      parts.push(
        `<rect x="${String(x)}" y="${String(bar.y)}" width="${String(width * bar.module)}" height="${String(bar.height)}"/>`,
      );
    }
    x += width * bar.module;
  });
  parts.push(
    `<text x="${String(layout.width / 2)}" y="${String(bar.textY + layout.charHeight - 4)}" text-anchor="middle" font-size="${String(layout.charHeight - 2)}">${escapeMarkup(bar.text)}</text>`,
  );
  return `<g fill="#000" font-family="ui-monospace, Consolas, monospace" font-size="${String(layout.charHeight)}" shape-rendering="crispEdges">${parts.join('')}</g>`;
}

/**
 * An A4 sheet of labels: 4 across and 9 down at the roll's 40 × 30 mm, cut along the grey lines.
 * Four across leaves 25 mm at the sides, well inside what any office printer reaches.
 */
export const LABEL_SHEET = {
  columns: 4,
  rows: 9,
  pageWidthMm: 210,
  pageHeightMm: 297,
} as const;
export const LABELS_PER_SHEET = LABEL_SHEET.columns * LABEL_SHEET.rows;

/** How many A4 sheets `count` labels take when the first `skip` places of the first sheet are used. */
export function sheetsFor(count: number, skip = 0): number {
  return count <= 0 ? 0 : Math.ceil((count + skip) / LABELS_PER_SHEET);
}

/**
 * The labels as an A4 page for the browser's print: each part's label drawn once and placed as many
 * times as asked, filling the sheet left to right and top to bottom after the first `skip` places
 * (those already peeled off a sticker sheet). Every label is the roll's own 40 × 30 mm.
 */
export function labelSheetHtml(
  jobs: readonly LabelJob[],
  options: { readonly skip?: number; readonly title: string },
): string {
  const skip = Math.max(0, Math.min(options.skip ?? 0, LABELS_PER_SHEET - 1));
  const symbols: string[] = [];
  const cells: string[] = Array.from({ length: skip }, () => '<div class="cell"></div>');
  jobs.forEach((job, i) => {
    const layout = labelLayout(job.name, job.barcode, job.price ?? null);
    if (layout === null || job.copies < 1) return;
    const viewBox = `0 0 ${String(layout.width)} ${String(layout.height)}`;
    symbols.push(
      `<symbol id="l${String(i)}" viewBox="${viewBox}">${labelSvgMarkup(layout)}</symbol>`,
    );
    const cell = `<div class="cell"><svg viewBox="${viewBox}"><use href="#l${String(i)}"/></svg></div>`;
    for (let n = 0; n < Math.min(job.copies, MAX_LABEL_COPIES); n += 1) cells.push(cell);
  });
  const sheets: string[] = [];
  for (let at = 0; at < cells.length; at += LABELS_PER_SHEET) {
    sheets.push(`<div class="sheet">${cells.slice(at, at + LABELS_PER_SHEET).join('')}</div>`);
  }
  const { columns, rows, pageWidthMm, pageHeightMm } = LABEL_SHEET;
  const sideMm = (pageWidthMm - columns * LABEL_SIZE.widthMm) / 2;
  const topMm = (pageHeightMm - rows * LABEL_SIZE.heightMm) / 2;
  const style = [
    '@page{size:A4;margin:0}',
    '*{box-sizing:border-box}',
    'html,body{margin:0;padding:0;background:#fff}',
    `.sheet{width:${String(pageWidthMm)}mm;height:${String(pageHeightMm)}mm;padding:${String(topMm)}mm ${String(sideMm)}mm;display:grid;grid-template-columns:repeat(${String(columns)},${String(LABEL_SIZE.widthMm)}mm);grid-auto-rows:${String(LABEL_SIZE.heightMm)}mm;align-content:start;break-after:page;overflow:hidden}`,
    '.sheet:last-child{break-after:auto}',
    '.cell{outline:0.1mm dashed #b4b4b4;outline-offset:-0.05mm}',
    '.cell svg{display:block;width:100%;height:100%}',
  ].join('');
  return [
    '<!DOCTYPE html><html><head><meta charset="utf-8">',
    `<title>${escapeMarkup(options.title)}</title><style>${style}</style></head><body>`,
    `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${symbols.join('')}</svg>`,
    sheets.join(''),
    '</body></html>',
  ].join('');
}
