// A sale receipt on a thermal roll (58 or 80 mm), laid out once as fixed-width rows and rendered
// two ways: ESC/POS bytes for the receipt printer, and an HTML page of the same rows for the system
// print dialog, a PDF or a preview. The module builds the document with every string already in
// the reader's language; this file owns no copy and no business rules.
import { barcodeBitmap, barcodeSvg } from './barcode.js';
import type { MonoBitmap } from './bitmap.js';
import type { PrintAmountRow, PrintField, PrintImage } from './document.js';
import { center, padLeft, padRight, toPrinterAscii, wrapText } from './text.js';

/** Roll widths a receipt printer takes. */
export const RECEIPT_WIDTHS = [58, 80] as const;
export type ReceiptWidth = (typeof RECEIPT_WIDTHS)[number];

/**
 * Characters per line in the printer's standard font (12 x 24 dots at 203 dpi): 384 dots across a
 * 58 mm roll, 576 across an 80 mm one.
 */
export const RECEIPT_COLUMNS: Readonly<Record<ReceiptWidth, number>> = { 58: 32, 80: 48 };

/** Dots across the printable width, for a logo. */
export const RECEIPT_DOTS: Readonly<Record<ReceiptWidth, number>> = { 58: 384, 80: 576 };

/** Thermal printers print 203 dots per inch both ways. */
export const THERMAL_DPI = { x: 203, y: 203 } as const;

/** Printable width in millimetres, for the HTML page. */
const PRINTABLE_MM: Readonly<Record<ReceiptWidth, number>> = { 58: 48, 80: 72 };

/** A sold line: its name, how it was counted ("2 x Rp 380.000") and its amount. */
export interface ReceiptItem {
  readonly name: string;
  readonly detail: string;
  readonly amount: string;
  /** A line under it, such as how long its warranty lasts. */
  readonly note?: string | undefined;
}

export interface ReceiptDocument {
  /** Names the print job and the PDF, e.g. `Struk J-K7Q-0042`. */
  readonly jobName: string;
  /** The store: name, address and phone lines, and a logo whose `mono` is at `THERMAL_DPI`. */
  readonly header: {
    readonly name: string;
    readonly lines: readonly string[];
    readonly logo: PrintImage | null;
  };
  /** The sale number, date, cashier, customer. */
  readonly meta: readonly PrintField[];
  readonly items: readonly ReceiptItem[];
  /** Total, then each payment and the change; `strong` rows print bold. */
  readonly totals: readonly PrintAmountRow[];
  /** Thanks and the return terms, centred. */
  readonly footer: readonly string[];
  /** Printed last as a barcode, to scan the paper back to its record; left out when it has none. */
  readonly barcode?: string | undefined;
}

export type ReceiptRow =
  | { readonly kind: 'text'; readonly text: string; readonly bold: boolean; readonly tall: boolean }
  | { readonly kind: 'rule' }
  | { readonly kind: 'blank' }
  | { readonly kind: 'image'; readonly image: PrintImage }
  | { readonly kind: 'barcode'; readonly text: string };

const text = (value: string, bold = false, tall = false): ReceiptRow => ({
  kind: 'text',
  text: value,
  bold,
  tall,
});

/**
 * Label on the left, value on the right; a value that does not fit goes on its own lines. Every
 * line of the label keeps `indent`.
 */
function split(label: string, value: string, columns: number, indent = ''): string[] {
  if (indent.length + label.length + 1 + value.length <= columns) {
    return [padRight(indent + label, columns - value.length) + value];
  }
  return [
    ...wrapText(label, columns - indent.length).map((line) => padRight(indent + line, columns)),
    ...wrapText(value, columns).map((line) => padLeft(line, columns)),
  ];
}

/** The receipt as rows of exactly `columns` characters (text rows), printable ASCII only. */
export function receiptRows(doc: ReceiptDocument, width: ReceiptWidth): ReceiptRow[] {
  const columns = RECEIPT_COLUMNS[width];
  const ascii = (value: string): string => toPrinterAscii(value);
  const rows: ReceiptRow[] = [];
  const centred = (value: string, bold = false): void => {
    for (const line of wrapText(ascii(value), columns))
      rows.push(text(center(line, columns), bold));
  };
  if (doc.header.logo !== null) rows.push({ kind: 'image', image: doc.header.logo });
  // The shop's name stands out: bold and double height (the width stays), on as many lines as it takes.
  for (const line of wrapText(ascii(doc.header.name), columns))
    rows.push(text(center(line, columns), true, true));
  for (const line of doc.header.lines) centred(line);
  rows.push({ kind: 'blank' });
  for (const field of doc.meta) {
    for (const line of split(ascii(field.label), ascii(field.value), columns))
      rows.push(text(line));
  }
  rows.push({ kind: 'rule' });
  for (const item of doc.items) {
    for (const line of wrapText(ascii(item.name), columns))
      rows.push(text(padRight(line, columns)));
    for (const line of split(ascii(item.detail), ascii(item.amount), columns, '  ')) {
      rows.push(text(line));
    }
    if (item.note !== undefined) {
      for (const line of wrapText(ascii(item.note), columns - 2))
        rows.push(text(padRight(`  ${line}`, columns)));
    }
  }
  rows.push({ kind: 'rule' });
  for (const total of doc.totals) {
    const strong = total.strong === true;
    for (const line of split(ascii(total.label), ascii(total.amount), columns)) {
      rows.push(text(line, strong));
    }
  }
  if (doc.footer.length > 0) {
    rows.push({ kind: 'rule' });
    for (const line of doc.footer) centred(line);
  }
  if (doc.barcode !== undefined) {
    rows.push({ kind: 'blank' }, { kind: 'barcode', text: doc.barcode });
    // Under it as text too, to type where a worn paper no longer scans.
    centred(doc.barcode);
  }
  return rows;
}

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;
/** Lines fed after the last row so it clears the cutter. */
const FEED_BEFORE_CUT = 4;
/** A barcode's bars, 8 mm tall. */
const BARCODE_DOTS = 64;

function pushAscii(value: string, out: number[]): void {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    out.push(code >= 0x20 && code <= 0x7e ? code : 0x3f);
  }
}

/**
 * Opens a cash drawer wired to the printer: reset, then ESC p on pin 2, where drawers are wired,
 * for 50 ms with 500 ms before the next. A printer with no drawer prints nothing for it.
 */
export const DRAWER_PULSE: Uint8Array = Uint8Array.from([ESC, 0x40, ESC, 0x70, 0, 25, 250]);

/** GS v 0: a raster image, 8 dots per byte, top row first, centred by ESC a 1. */
function rasterBytes(bitmap: MonoBitmap, maxDots: number, out: number[]): void {
  const width = Math.min(bitmap.width, maxDots);
  const bytesWide = Math.ceil(width / 8);
  out.push(ESC, 0x61, 1);
  out.push(GS, 0x76, 0x30, 0, bytesWide & 0xff, bytesWide >> 8, bitmap.height & 0xff);
  out.push(bitmap.height >> 8);
  for (let y = 0; y < bitmap.height; y += 1) {
    for (let byte = 0; byte < bytesWide; byte += 1) {
      let value = 0;
      for (let bit = 0; bit < 8; bit += 1) {
        const x = byte * 8 + bit;
        if (x < width && bitmap.dots[y * bitmap.width + x] === 1) value |= 0x80 >> bit;
      }
      out.push(value);
    }
  }
  out.push(LF, ESC, 0x61, 0);
}

/**
 * The receipt as one ESC/POS job: reset, the rows in the standard font, a feed and a partial cut.
 * Only commands every ESC/POS clone takes: ESC @, ESC E (bold), GS ! (double height), ESC a
 * (alignment, for pictures), GS v 0 (raster image: the logo and the barcode) and GS V (cut).
 */
export function renderEscPos(doc: ReceiptDocument, width: ReceiptWidth): Uint8Array {
  const out: number[] = [ESC, 0x40];
  for (const row of receiptRows(doc, width)) {
    switch (row.kind) {
      case 'blank':
        out.push(LF);
        break;
      case 'rule':
        pushAscii('-'.repeat(RECEIPT_COLUMNS[width]), out);
        out.push(LF);
        break;
      case 'image':
        if (row.image.mono !== null) rasterBytes(row.image.mono, RECEIPT_DOTS[width], out);
        break;
      case 'barcode': {
        const bars = barcodeBitmap(row.text, RECEIPT_DOTS[width], BARCODE_DOTS);
        if (bars !== null) rasterBytes(bars, RECEIPT_DOTS[width], out);
        break;
      }
      case 'text':
        if (row.bold) out.push(ESC, 0x45, 1);
        if (row.tall) out.push(GS, 0x21, 0x01);
        pushAscii(row.text, out);
        if (row.tall) out.push(GS, 0x21, 0x00);
        if (row.bold) out.push(ESC, 0x45, 0);
        out.push(LF);
        break;
    }
  }
  for (let i = 0; i < FEED_BEFORE_CUT; i += 1) out.push(LF);
  out.push(GS, 0x56, 0x01);
  return Uint8Array.from(out);
}

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const SAFE_IMAGE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

const WIDEST_CHARACTER_EM = 0.62;
const LINE_HEIGHT_EM = 1.25;
/** The page's height is measured from its rows: room for the padding, and a little for rounding. */
const PAGE_MARGIN_MM = 12;
const LOGO_MM = 20;
const LOGO_GAP_MM = 2;
const BARCODE_MM = 8;

/**
 * The same rows as a page the width of the roll, in a monospaced font sized so a row fills the
 * printable width: what the receipt printer would print, for a print dialog, a PDF or a preview.
 */
export function renderReceiptHtml(doc: ReceiptDocument, width: ReceiptWidth): string {
  const columns = RECEIPT_COLUMNS[width];
  // A monospaced character is 0.6 em wide, a little more in some phones' fonts: sized for the wider
  // one, so the last figure of an amount is never cut at the paper's edge.
  const fontMm = (PRINTABLE_MM[width] / columns / WIDEST_CHARACTER_EM).toFixed(3);
  const rows = receiptRows(doc, width);
  // A page needs its height in figures: "auto" beside a width is not CSS, and prints on Letter.
  const lineMm = Number(fontMm) * LINE_HEIGHT_EM;
  const heightMm = rows.reduce((sum, row) => {
    if (row.kind === 'image') return sum + LOGO_MM + LOGO_GAP_MM;
    if (row.kind === 'barcode') return sum + BARCODE_MM;
    return sum + (row.kind === 'text' && row.tall ? 2 : 1) * lineMm;
  }, PAGE_MARGIN_MM);
  // Never wider than tall, which a print dialog would turn on its side.
  const pageMm = Math.max(width, Math.ceil(heightMm));
  const body = rows
    .map((row) => {
      switch (row.kind) {
        case 'blank':
          return '<div class="r">&nbsp;</div>';
        case 'rule':
          return `<div class="r">${'-'.repeat(columns)}</div>`;
        case 'image':
          return SAFE_IMAGE.test(row.image.dataUri)
            ? `<div class="logo"><img src="${row.image.dataUri}" alt=""></div>`
            : '';
        case 'barcode':
          return barcodeSvg(row.text) ?? '';
        case 'text':
          return `<div class="r${row.bold ? ' b' : ''}${row.tall ? ' t' : ''}">${esc(row.text)}</div>`;
      }
    })
    .join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(doc.jobName)}</title><style>
@page { size: ${String(width)}mm ${String(pageMm)}mm; margin: 0 ${String((width - PRINTABLE_MM[width]) / 2)}mm; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; }
.receipt { width: ${String(PRINTABLE_MM[width])}mm; padding: 3mm 0 6mm; font-family: "Courier New", Courier, monospace; font-size: ${fontMm}mm; line-height: ${String(LINE_HEIGHT_EM)}; }
.r { white-space: pre; text-rendering: geometricPrecision; }
.b { font-weight: 700; }
.t { transform: scaleY(2); transform-origin: top; margin-bottom: ${String(LINE_HEIGHT_EM)}em; }
.barcode { display: block; width: 100%; max-width: 48mm; height: ${String(BARCODE_MM)}mm; margin: 0 auto; }
.logo { text-align: center; padding-bottom: ${String(LOGO_GAP_MM)}mm; }
.logo img { max-width: 100%; max-height: ${String(LOGO_MM)}mm; display: block; margin: 0 auto; }
</style></head><body><div class="receipt">${body}</div></body></html>`;
}
