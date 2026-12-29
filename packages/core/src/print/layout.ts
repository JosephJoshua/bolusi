// Lays a document out on a fixed-pitch character grid: the dot-matrix page before it becomes bytes.
// Every decision about what goes where in text mode lives here, so `escp.ts` only encodes, and the
// layout can be read in tests as plain lines.
//
// Every string can be as long as its field allows, so nothing is cut: labels, values, names and
// amounts all wrap inside their own cell. On landscape paper the secondary sections sit in a column
// beside the body; the layout that needs the fewest forms wins.
import { BIT_IMAGE_DPI, qrBitmap, type MonoBitmap } from './bitmap.js';
import type { PrintBlock, PrintColumn, PrintDocument, PrintField, PrintLink } from './document.js';
import {
  isLandscape,
  textGeometry,
  type LinesPerInch,
  type PaperSettings,
  type TextGeometry,
} from './paper.js';
import { center, padLeft, padRight, toPrinterAscii, wrapText } from './text.js';

/** A run of characters printed bold or not. */
export interface GridSpan {
  readonly text: string;
  readonly bold: boolean;
}

export type GridRow =
  /** `text` is the whole line; `spans` are the same characters split where bold starts or stops. */
  | { readonly kind: 'text'; readonly text: string; readonly spans: readonly GridSpan[] }
  /**
   * A picture printed `offset` characters in, in 8-dot bands, after `lead`: text printed on the
   * same pass to its left (the signatures beside a QR code), at most `offset` characters long.
   */
  | {
      readonly kind: 'image';
      readonly bitmap: MonoBitmap;
      readonly offset: number;
      readonly lead: readonly GridSpan[];
    };

type TextRow = Extract<GridRow, { kind: 'text' }>;

/** One printed sheet (one perforated form on continuous paper). */
export type GridPage = readonly GridRow[];

export interface GridLayout {
  readonly geometry: TextGeometry;
  /** Every copy's pages, in print order. */
  readonly pages: readonly GridPage[];
}

/** Rows a block lays out to, and whether a page break may fall inside it. */
interface Group {
  readonly rows: readonly GridRow[];
  readonly keepTogether: boolean;
  /** A heading: never last on a page, so it moves with the start of what it names. */
  readonly keepWithNext: boolean;
  /** Said again at the top when this starts a new form: a table's column labels. */
  readonly labels?: readonly GridRow[];
}

/**
 * The room an 8-dot image band is given, in 1/216 inch. Its feed is 24 of the printer's own units
 * (`escp.ts`): 24/216 inch on a 9-pin head, 24/180 on a 24-pin one, whose dots are further apart.
 * The printer's kind is unknown, so the taller is reserved and the slip ends on its form on both.
 */
const IMAGE_BAND_UNITS = (24 / 180) * 216;
/** A blank line at the top of each form, so the first line never prints on the perforation. */
const TOP_LINES = 1;
/** A line left blank above each perforation, so nothing prints across the tear. */
const BOTTOM_LINES = 1;
/** At most this many spare lines go above the signatures, to sign in; the rest stays at the foot. */
const MAX_STRETCH_LINES = 3;
/** Characters between side-by-side columns. */
const COLUMN_GAP = 3;
/** Narrower than this and a body column beside an aside gets too cramped to read. */
const MIN_TWO_COLUMN_WIDTH = 76;
/** The body's share of the width beside an aside. */
const BODY_SHARE = 0.56;
/**
 * Beside a picture, text goes on every other 8-dot band: a draft character is 9 dots tall, so on
 * the next band it would run into the line below.
 */
const BANDS_PER_TEXT_LINE = 2;
/**
 * Bands left blank between a signer's role and the line they sign on: about half an inch, or a third
 * once blank lines are given up to stay on one form.
 */
const signingBands = (spacing: Spacing): number => (spacing === 'roomy' ? 5 : 3);
/** The narrowest signature slot beside a QR code; narrower and the signatures go above it. */
const MIN_SIGNATURE_SLOT = 14;

function text(value: string, bold = false): TextRow {
  const trimmed = value.replace(/\s+$/, '');
  return { kind: 'text', text: trimmed, spans: trimmed === '' ? [] : [{ text: trimmed, bold }] };
}

const blank = (): TextRow => text('');

/**
 * Blank lines in a layout, roomiest first: under each heading and between sections; between
 * sections only; or none, with less signing room.
 */
const SPACINGS = ['roomy', 'normal', 'compact'] as const;
type Spacing = (typeof SPACINGS)[number];

/** Text rows laid next to each other, each cell padded to its width. Bold stays per cell. */
function joinCells(cells: readonly { row: TextRow | undefined; width: number }[]): TextRow {
  const spans: GridSpan[] = [];
  const push = (span: GridSpan): void => {
    if (span.text === '') return;
    const last = spans[spans.length - 1];
    if (last !== undefined && last.bold === span.bold) {
      spans[spans.length - 1] = { text: last.text + span.text, bold: span.bold };
    } else {
      spans.push(span);
    }
  };
  cells.forEach(({ row, width }, i) => {
    if (i > 0) push({ text: ' '.repeat(COLUMN_GAP), bold: false });
    for (const span of row?.spans ?? []) push(span);
    const used = row?.text.length ?? 0;
    if (i < cells.length - 1) push({ text: ' '.repeat(Math.max(0, width - used)), bold: false });
  });
  // Trailing spaces print nothing; drop them so a line's length is what it shows.
  while (spans.length > 0) {
    const last = spans[spans.length - 1] as GridSpan;
    const kept = last.text.replace(/\s+$/, '');
    if (kept !== '') {
      spans[spans.length - 1] = { text: kept, bold: last.bold };
      break;
    }
    spans.pop();
  }
  return { kind: 'text', text: spans.map((s) => s.text).join(''), spans };
}

/** Two columns of rows side by side, as long as the longer one. */
function zipColumns(
  left: readonly TextRow[],
  leftWidth: number,
  right: readonly TextRow[],
  rightWidth: number,
): TextRow[] {
  return Array.from({ length: Math.max(left.length, right.length) }, (_, i) =>
    joinCells([
      { row: left[i], width: leftWidth },
      { row: right[i], width: rightWidth },
    ]),
  );
}

/** A text line's height in 1/216 inch. */
function lineUnits(geometry: TextGeometry): number {
  return 216 / geometry.linesPerInch;
}

function rowUnits(row: GridRow, line: number): number {
  return row.kind === 'text' ? line : Math.ceil(row.bitmap.height / 8) * IMAGE_BAND_UNITS;
}

function groupUnits(rows: readonly GridRow[], line: number): number {
  return rows.reduce((sum, row) => sum + rowUnits(row, line), 0);
}

/** `left` and `right` on one line when both fit, else `left` wrapped and `right` under it. */
function sideBySide(left: string, right: string, width: number, bold = false): TextRow[] {
  if (right === '') return wrapText(left, width).map((line) => text(line, bold));
  if (left.length + right.length + 2 <= width) {
    return [text(padRight(left, width - right.length) + right, bold)];
  }
  return [
    ...wrapText(left, width).map((line) => text(line, bold)),
    ...wrapText(right, width).map((line) => text(padLeft(line, width), bold)),
  ];
}

/** A label and its value, each wrapping in its own column: `Label : value`. */
function fieldLines(field: PrintField, labelWidth: number, width: number): string[] {
  const valueWidth = Math.max(8, width - labelWidth - 3);
  const labels = wrapText(field.label, labelWidth);
  const values = wrapText(field.value, valueWidth);
  return Array.from(
    { length: Math.max(labels.length, values.length) },
    (_, i) =>
      `${padRight(labels[i] ?? '', labelWidth)}${i === 0 ? ' : ' : '   '}${values[i] ?? ''}`,
  );
}

function fieldRows(fields: readonly PrintField[], width: number): TextRow[] {
  const longest = fields.reduce((max, f) => Math.max(max, f.label.length), 0);
  const twoColumns = width >= 72 && fields.length > 1;
  const colWidth = twoColumns ? Math.floor((width - COLUMN_GAP) / 2) : width;
  // Labels are short words; a label longer than this wraps rather than squeezing the value. A
  // half-line column has room for a shorter one than a full line does.
  const labelWidthFor = (cap: number): number =>
    Math.max(1, Math.min(longest, cap, Math.floor(width / 3)));
  // Paired only when every value fits half a line, so the labels line up down the block.
  const paired =
    twoColumns && fields.every((f) => f.value.length <= colWidth - labelWidthFor(13) - 3);
  const labelWidth = labelWidthFor(paired ? 13 : 18);
  const rows: TextRow[] = [];
  for (let i = 0; i < fields.length; i += 1) {
    const field = fields[i] as PrintField;
    const next = fields[i + 1];
    if (next !== undefined && paired) {
      const left = fieldLines(field, labelWidth, colWidth).map((line) => text(line));
      const right = fieldLines(next, labelWidth, colWidth).map((line) => text(line));
      rows.push(...zipColumns(left, colWidth, right, colWidth));
      i += 1;
    } else {
      for (const line of fieldLines(field, labelWidth, width)) rows.push(text(line));
    }
  }
  return rows;
}

/**
 * Items packed into up to three columns, filled across then down, when most of them fit a column;
 * an item longer than its column wraps inside it.
 */
function listRows(items: readonly string[], width: number): TextRow[] {
  const bulleted = (item: string, cellWidth: number): TextRow[] =>
    wrapText(item, cellWidth - 2).map((line, i) => text(`${i === 0 ? '- ' : '  '}${line}`));
  const colWidth = (columns: number): number =>
    Math.floor((width - (columns - 1) * COLUMN_GAP) / columns);
  const columns =
    [3, 2].find(
      (count) =>
        colWidth(count) >= 12 &&
        items.length >= count &&
        items.filter((item) => item.length + 2 <= colWidth(count)).length >= items.length * 0.75,
    ) ?? 1;
  if (columns === 1) return items.flatMap((item) => bulleted(item, width));
  const cellWidth = colWidth(columns);
  const rows: TextRow[] = [];
  for (let i = 0; i < items.length; i += columns) {
    const cells = items.slice(i, i + columns).map((item) => bulleted(item, cellWidth));
    const height = Math.max(...cells.map((lines) => lines.length));
    for (let line = 0; line < height; line += 1) {
      rows.push(joinCells(cells.map((lines) => ({ row: lines[line], width: cellWidth }))));
    }
  }
  return rows;
}

function termRows(items: readonly string[], width: number): TextRow[] {
  const numberWidth = `${items.length}.`.length + 1;
  return items.flatMap((item, n) =>
    wrapText(item, width - numberWidth).map((line, i) =>
      text(`${padRight(i === 0 ? `${n + 1}.` : '', numberWidth)}${line}`),
    ),
  );
}

/** Each amount with its whole label, and the totals as one: a page break falls between them. */
function amountGroups(block: Extract<PrintBlock, { kind: 'amounts' }>, width: number): Group[] {
  // An amount keeps to one line where it can: it is what the customer pays. Its label wraps.
  const amountWidth = Math.min(
    width - 8,
    [...block.rows, ...block.totals].reduce((max, row) => Math.max(max, row.amount.length), 0),
  );
  const labelWidth = width - amountWidth - 2;
  const priced = (
    label: string,
    amount: string,
    strong: boolean,
    alignRight: boolean,
  ): TextRow[] => {
    const labels = wrapText(label, labelWidth);
    const amounts = wrapText(amount, amountWidth);
    return Array.from({ length: Math.max(labels.length, amounts.length) }, (_, i) => {
      const line = labels[i] ?? '';
      return text(
        `${alignRight ? padLeft(line, labelWidth) : padRight(line, labelWidth)}  ${padLeft(
          amounts[i] ?? '',
          amountWidth,
        )}`,
        strong,
      );
    });
  };
  const totals = block.totals.flatMap((total) =>
    priced(total.label, total.amount, total.strong === true, true),
  );
  if (totals.length > 0 && block.rows.length > 0) {
    totals.unshift(text(padLeft('-'.repeat(amountWidth + 2), width)));
  }
  return [
    ...block.rows.map((row) => priced(row.label, row.amount, row.strong === true, false)),
    totals,
  ]
    .filter((rows) => rows.length > 0)
    .map((rows) => ({ rows, keepTogether: true, keepWithNext: false }));
}

type TableBlock = Extract<PrintBlock, { kind: 'table' }>;

/** Characters between a table's columns. */
const TABLE_GAP = 2;
/** A box to write a number in by hand. */
const WRITE_WIDTH = 10;
/** The narrowest a `fill` column gets before the `fit` columns give way. */
const MIN_FILL_WIDTH = 12;

/** Each column's width in characters on a line of `width`. */
function tableWidths(block: TableBlock, width: number): number[] {
  const gaps = TABLE_GAP * (block.columns.length - 1);
  const fitCap = Math.max(4, Math.floor(width / 3));
  const widths = block.columns.map((column, i) => {
    if (column.size === 'write') return WRITE_WIDTH;
    if (column.size === 'fill') return 0;
    const longest = block.sections
      .flatMap((section) => section.rows)
      .reduce((max, row) => Math.max(max, (row[i] ?? '').length), 0);
    return Math.min(fitCap, Math.max(column.label.length, longest, 1));
  });
  const fill = block.columns.findIndex((column) => column.size === 'fill');
  let left = width - gaps - widths.reduce((sum, w) => sum + w, 0);
  // Too narrow a line for the `fill` column: the widest `fit` column gives a character at a time,
  // its cells wrapping, so the row never runs past the line.
  while (fill >= 0 && left < MIN_FILL_WIDTH) {
    let widest = -1;
    block.columns.forEach((column, i) => {
      if (
        column.size === 'fit' &&
        (widths[i] ?? 0) > 4 &&
        (widest < 0 || widths[i]! > widths[widest]!)
      )
        widest = i;
    });
    if (widest < 0) break;
    widths[widest] = widths[widest]! - 1;
    left += 1;
  }
  if (fill >= 0) widths[fill] = Math.max(MIN_FILL_WIDTH, left);
  return widths;
}

/** One table row's lines: each cell wrapped in its column, `fill` cells led by dots to a box. */
function tableRowLines(
  cells: readonly string[],
  columns: readonly PrintColumn[],
  widths: readonly number[],
  header: boolean,
): string[] {
  const writes = columns.some((column) => column.size === 'write');
  const wrapped = columns.map((column, i) =>
    column.size === 'write'
      ? [header ? column.label : '']
      : wrapText(header ? column.label : (cells[i] ?? ''), widths[i] ?? 1),
  );
  const height = Math.max(...wrapped.map((lines) => lines.length));
  // A box sits on a row's last line, where the dots from its name lead.
  columns.forEach((column, i) => {
    if (column.size === 'write' && !header) {
      wrapped[i] = [...Array.from({ length: height - 1 }, () => ''), '_'.repeat(widths[i] ?? 0)];
    }
  });
  return Array.from({ length: height }, (_, line) =>
    columns
      .map((column, i) => {
        const w = widths[i] ?? 0;
        const value = wrapped[i]?.[line] ?? '';
        if (column.align === 'end') return padLeft(value, w);
        // The eye follows the dots from a name to its box.
        const leader =
          !header &&
          writes &&
          column.size === 'fill' &&
          line === height - 1 &&
          value.length < w - 1;
        return leader ? `${value} ${'.'.repeat(w - value.length - 1)}` : padRight(value, w);
      })
      .join(' '.repeat(TABLE_GAP)),
  );
}

/**
 * A table as groups: its labels, each section's title and its first row kept together (never a
 * label or title alone at a page's foot), then each row kept whole, with a blank line under it
 * when there is room to write.
 */
function tableGroups(block: TableBlock, width: number): Group[] {
  const widths = tableWidths(block, width);
  const rowsOf = (cells: readonly string[]): TextRow[] => [
    ...tableRowLines(cells, block.columns, widths, false).map((line) => text(line)),
    ...(block.writeRoom === true ? [blank()] : []),
  ];
  const lineWidth = Math.min(
    width,
    widths.reduce((sum, w) => sum + w, 0) + TABLE_GAP * (widths.length - 1),
  );
  const head: TextRow[] = [
    ...tableRowLines([], block.columns, widths, true).map((line) => text(line, true)),
    text('-'.repeat(lineWidth)),
  ];
  const groups: Group[] = [];
  block.sections.forEach((section, i) => {
    const [first, ...rest] = section.rows;
    const title =
      section.title === null
        ? []
        : [
            ...(i > 0 ? [blank()] : []),
            ...wrapText(section.title.toUpperCase(), lineWidth).map((line) => text(line, true)),
          ];
    groups.push({
      rows: [...(i === 0 ? head : []), ...title, ...(first === undefined ? [] : rowsOf(first))],
      keepTogether: true,
      keepWithNext: false,
      ...(i === 0 ? {} : { labels: head }),
    });
    for (const cells of rest) {
      groups.push({
        rows: rowsOf(cells),
        keepTogether: true,
        keepWithNext: false,
        labels: head,
      });
    }
  });
  return groups;
}

/** Each cell's lines centred in its slot, slots side by side. */
function centredCells(cells: readonly string[], slotWidth: number, gap: number): TextRow[] {
  const wrapped = cells.map((cell) => (cell === '' ? [] : wrapText(cell, slotWidth)));
  const height = Math.max(1, ...wrapped.map((lines) => lines.length));
  return Array.from({ length: height }, (_, i) =>
    text(wrapped.map((lines) => center(lines[i] ?? '', slotWidth)).join(' '.repeat(gap))),
  );
}

type SignaturesBlock = Extract<PrintBlock, { kind: 'signatures' }>;

const SIGNATURE_GAP = 4;

/** A signature block's three parts: who signs, the lines they sign on, and the names under them. */
function signatureParts(
  block: SignaturesBlock,
  width: number,
): { roles: TextRow[]; rule: TextRow; names: TextRow[] } {
  const count = Math.max(1, block.slots.length);
  const slotWidth = Math.max(1, Math.floor((width - (count - 1) * SIGNATURE_GAP) / count));
  const cells = (values: readonly string[]): TextRow[] =>
    centredCells(values, slotWidth, SIGNATURE_GAP);
  const names = block.slots.map((slot) => slot.name ?? '');
  return {
    roles: cells(block.slots.map((slot) => slot.role)),
    rule: cells(block.slots.map(() => '_'.repeat(Math.max(4, slotWidth - 4))))[0] as TextRow,
    // No names at all leaves no empty line under the rules.
    names: names.every((name) => name === '') ? [] : cells(names),
  };
}

function signatureRows(block: SignaturesBlock, width: number, spacing: Spacing): TextRow[] {
  const { roles, rule, names } = signatureParts(block, width);
  // Room to sign: three lines (half an inch), two when squeezing onto one form.
  const space = Array.from({ length: spacing === 'compact' ? 2 : 3 }, blank);
  return [...roles, ...space, rule, ...(names.length === 0 ? [blank()] : names)];
}

/** Rows of `bitmap` from 8-dot band `band`; a band past its foot is a blank sliver. */
function bandOf(bitmap: MonoBitmap, band: number): MonoBitmap {
  const top = band * 8;
  if (top >= bitmap.height) return { width: 1, height: 8, dots: new Uint8Array(8) };
  const height = Math.min(8, bitmap.height - top);
  return {
    width: bitmap.width,
    height,
    dots: bitmap.dots.slice(top * bitmap.width, (top + height) * bitmap.width),
  };
}

/**
 * A link's address in lines of `width`, broken only before its last part (the code a reader types)
 * while that part fits a line, so the code is never split across two.
 */
function addressLines(address: string, width: number): string[] {
  if (address.length <= width) return [address];
  const cut = address.lastIndexOf('/') + 1;
  if (cut === 0 || cut === address.length || address.length - cut > width) {
    return wrapText(address, width);
  }
  return [...wrapText(address.slice(0, cut), width), address.slice(cut)];
}

/**
 * The link's QR code at the right edge, its title and address beside it, and the signatures to
 * their left when `signatures` is given and they fit; printed band by band, so the text and the
 * code share the same lines of the form.
 */
function linkGroup(
  link: PrintLink,
  signatures: SignaturesBlock | null,
  geometry: TextGeometry,
  spacing: Spacing,
): Group {
  const width = geometry.columns;
  const bitmap = qrBitmap(link.modules);
  const cpi = geometry.pitch === 17 ? 17.14 : geometry.pitch;
  const qrColumns = Math.ceil((bitmap.width / BIT_IMAGE_DPI.x) * cpi);
  const offset = Math.max(0, width - qrColumns);
  const captionWidth = Math.max(
    1,
    Math.min(Math.max(link.title.length, link.address.length), offset - COLUMN_GAP),
  );
  const signatureWidth = signatures === null ? 0 : offset - captionWidth - 2 * COLUMN_GAP;
  const slots = signatures?.slots.length ?? 0;
  const besideSignatures =
    signatures !== null &&
    signatureWidth >= slots * MIN_SIGNATURE_SLOT + (slots - 1) * SIGNATURE_GAP;

  // What prints on each band, left of the code: the caption right-aligned against it.
  const left: (TextRow | undefined)[] = [];
  const caption: (TextRow | undefined)[] = [];
  const captionCell = besideSignatures ? captionWidth : offset - COLUMN_GAP;
  const captionRows = [
    ...wrapText(link.title, captionWidth).map((line) => text(padLeft(line, captionCell))),
    ...addressLines(link.address, captionWidth).map((line) =>
      text(padLeft(line, captionCell), true),
    ),
  ];
  const qrBands = Math.ceil(bitmap.height / 8);
  const captionSpan = (captionRows.length - 1) * BANDS_PER_TEXT_LINE + 1;
  const captionStart = Math.max(0, Math.floor((qrBands - captionSpan) / 2));
  captionRows.forEach((row, i) => {
    caption[captionStart + i * BANDS_PER_TEXT_LINE] = row;
  });
  if (besideSignatures) {
    const { roles, rule, names } = signatureParts(signatures, signatureWidth);
    let band = 0;
    for (const row of roles) {
      left[band] = row;
      band += BANDS_PER_TEXT_LINE;
    }
    band += signingBands(spacing) - BANDS_PER_TEXT_LINE + 1;
    for (const row of [rule, ...names]) {
      left[band] = row;
      band += BANDS_PER_TEXT_LINE;
    }
  }
  const bands = Math.max(qrBands, left.length, caption.length);
  const rows: GridRow[] = Array.from({ length: bands }, (_, band) => {
    const lead = joinCells([
      ...(besideSignatures ? [{ row: left[band], width: signatureWidth }] : []),
      { row: caption[band], width: captionCell },
    ]);
    return { kind: 'image', bitmap: bandOf(bitmap, band), offset, lead: lead.spans };
  });
  const above =
    signatures !== null && !besideSignatures
      ? [...signatureRows(signatures, width, 'normal'), blank()]
      : [];
  return { rows: [...above, ...rows], keepTogether: true, keepWithNext: false };
}

/** Column numbers across the printable width: shows at a glance whether the paper is set right. */
function rulerRows(caption: string, width: number): TextRow[] {
  let digits = '';
  let tens = '';
  for (let col = 1; col <= width; col += 1) {
    digits += String(col % 10);
    tens += col % 10 === 0 ? String(Math.floor(col / 10) % 10) : col === 1 ? '|' : ' ';
  }
  return [
    text(tens),
    text(digits),
    text(`${'<'.repeat(Math.min(3, width))}${padLeft('>'.repeat(Math.min(3, width)), width - 3)}`),
    ...wrapText(caption, width).map((value) => text(value)),
  ];
}

function blockGroup(block: PrintBlock, width: number, spacing: Spacing): Group[] {
  if (block.kind === 'table') return tableGroups(block, width);
  if (block.kind === 'amounts') return amountGroups(block, width);
  return [singleGroup(block, width, spacing)];
}

function singleGroup(
  block: Exclude<PrintBlock, { readonly kind: 'table' | 'amounts' }>,
  width: number,
  spacing: Spacing,
): Group {
  const flowing = (rows: GridRow[]): Group => ({ rows, keepTogether: false, keepWithNext: false });
  switch (block.kind) {
    case 'heading':
      return {
        rows: wrapText(block.text.toUpperCase(), width).map((line) => text(line, true)),
        keepTogether: true,
        keepWithNext: true,
      };
    case 'fields':
      return flowing(fieldRows(block.fields, width));
    case 'paragraph':
      return flowing(wrapText(block.text, width).map((line) => text(line)));
    case 'list':
      return flowing(listRows(block.items, width));
    case 'terms':
      return flowing(termRows(block.items, width));
    case 'signatures':
      return {
        rows: signatureRows(block, width, spacing),
        keepTogether: true,
        keepWithNext: false,
      };
    case 'ruler':
      return { rows: rulerRows(block.caption, width), keepTogether: true, keepWithNext: false };
  }
}

/** A run of blocks, with a blank line between them, and under a heading when roomy. */
function blockGroups(blocks: readonly PrintBlock[], width: number, spacing: Spacing): Group[] {
  return blocks.flatMap((block, i) => {
    const [group, ...rest] = blockGroup(block, width, spacing);
    if (group === undefined) return [];
    const underHeading = blocks[i - 1]?.kind === 'heading';
    const gap = i > 0 && (underHeading ? spacing === 'roomy' : spacing !== 'compact');
    return [gap ? { ...group, rows: [blank(), ...group.rows] } : group, ...rest];
  });
}

/** A column's rows; the blocks never lay out to images, so every row is text. */
function columnRows(blocks: readonly PrintBlock[], width: number, spacing: Spacing): TextRow[] {
  return blockGroups(blocks, width, spacing).flatMap((group) =>
    group.rows.filter((row): row is TextRow => row.kind === 'text'),
  );
}

/** Every string a printer will see, in printer-safe ASCII. */
function asciiBlock(block: PrintBlock): PrintBlock {
  const a = (value: string, keepLineBreaks = false): string =>
    toPrinterAscii(value, keepLineBreaks);
  switch (block.kind) {
    case 'heading':
      return { ...block, text: a(block.text) };
    case 'paragraph':
      return { ...block, text: a(block.text, true) };
    case 'fields':
      return {
        ...block,
        fields: block.fields.map((f) => ({ label: a(f.label), value: a(f.value) })),
      };
    case 'list':
    case 'terms':
      return { ...block, items: block.items.map((item) => a(item)) };
    case 'amounts':
      return {
        ...block,
        rows: block.rows.map((r) => ({ ...r, label: a(r.label), amount: a(r.amount) })),
        totals: block.totals.map((r) => ({ ...r, label: a(r.label), amount: a(r.amount) })),
      };
    case 'signatures':
      return {
        ...block,
        slots: block.slots.map((s) => ({
          ...s,
          role: a(s.role),
          name: s.name === null ? null : a(s.name),
        })),
      };
    case 'table':
      return {
        ...block,
        columns: block.columns.map((column) => ({ ...column, label: a(column.label) })),
        sections: block.sections.map((section) => ({
          title: section.title === null ? null : a(section.title),
          rows: section.rows.map((row) => row.map((cell) => a(cell))),
        })),
      };
    case 'ruler':
      return { ...block, caption: a(block.caption) };
  }
}

function asciiDocument(doc: PrintDocument): PrintDocument {
  const a = (value: string): string => toPrinterAscii(value);
  return {
    ...doc,
    header: { ...doc.header, name: a(doc.header.name), lines: doc.header.lines.map(a) },
    title: a(doc.title),
    reference: a(doc.reference),
    meta: doc.meta.map(a),
    copies: doc.copies.map(a),
    blocks: doc.blocks.map(asciiBlock),
    aside: doc.aside.map(asciiBlock),
    closing: doc.closing.map(asciiBlock),
    link:
      doc.link === undefined || doc.link === null
        ? null
        : { ...doc.link, title: a(doc.link.title), address: a(doc.link.address) },
  };
}

function headerGroup(doc: PrintDocument, copy: string | null, geometry: TextGeometry): Group {
  const width = geometry.columns;
  const rows: GridRow[] = [];
  const logo = doc.header.logo?.mono ?? null;
  // A logo wider than the line is left out rather than wrapped onto the next band.
  const logoCols = logo === null ? 0 : Math.ceil((logo.width / 120) * geometry.pitch);
  if (logo !== null && logoCols <= width) {
    rows.push({
      kind: 'image',
      bitmap: logo,
      offset: Math.floor((width - logoCols) / 2),
      lead: [],
    });
  }
  for (const line of wrapText(doc.header.name, width)) rows.push(text(center(line, width), true));
  // Short address and contact lines share one line, to leave the form's height for the slip.
  const joined = doc.header.lines.join('  |  ');
  for (const line of joined.length <= width ? [joined] : doc.header.lines) {
    for (const wrapped of wrapText(line, width)) rows.push(text(center(wrapped, width)));
  }
  rows.push(text('='.repeat(width)));
  rows.push(...sideBySide(doc.title.toUpperCase(), doc.reference, width, true));
  if (doc.meta.length > 0 || copy !== null) {
    rows.push(...sideBySide(doc.meta.join('  |  '), copy ?? '', width));
  }
  rows.push(text('-'.repeat(width)));
  return { rows, keepTogether: true, keepWithNext: true };
}

/** Room on one form for rows, in 1/216 inch. */
function pageCapacity(geometry: TextGeometry): number {
  return (geometry.pageLines - BOTTOM_LINES) * lineUnits(geometry);
}

/**
 * Fill pages with groups, breaking only where the groups allow, once a page holds `fill` (in 1/216
 * inch); a group kept together that is longer than that may still use the whole form.
 */
function fillPages(
  groups: readonly Group[],
  geometry: TextGeometry,
  reference: string,
  fill: number,
): GridPage[] {
  const line = lineUnits(geometry);
  const capacity = pageCapacity(geometry);
  const fresh = (TOP_LINES + 2) * line;
  const top = (): GridRow[] => Array.from({ length: TOP_LINES }, blank);
  const pages: GridRow[][] = [top()];
  let used = TOP_LINES * line;
  const newPage = (): void => {
    const marker = text(padLeft(`${reference} (${pages.length + 1})`, geometry.columns));
    pages.push([...top(), marker, blank()]);
    used = fresh;
  };
  const place = (row: GridRow, limit: number): void => {
    if (used + rowUnits(row, line) > limit && used > fresh) newPage();
    (pages[pages.length - 1] as GridRow[]).push(row);
    used += rowUnits(row, line);
  };
  groups.forEach((group, i) => {
    const units = groupUnits(group.rows, line);
    const next = groups[i + 1];
    // A heading also needs room for the first two rows of what follows it.
    const needed =
      group.keepWithNext && next !== undefined
        ? units + groupUnits(next.rows.slice(0, 2), line)
        : group.keepTogether
          ? units
          : groupUnits(group.rows.slice(0, 1), line);
    // A group kept together that is more than `fill` on its own still gets a whole form.
    const limit = group.keepTogether && needed > fill - fresh ? capacity : fill;
    if (used + needed > limit && needed <= capacity - fresh && used > TOP_LINES * line) {
      newPage();
      for (const row of group.labels ?? []) place(row, limit);
    }
    for (const row of group.rows) place(row, limit);
  });
  return pages;
}

/**
 * Pages as few as filling each form gives, with the content spread evenly over them: a slip just
 * over one form gets two half-full forms, never a full one and a few stray lines.
 */
function paginate(groups: readonly Group[], geometry: TextGeometry, reference: string): GridPage[] {
  const line = lineUnits(geometry);
  const capacity = pageCapacity(geometry);
  const full = fillPages(groups, geometry, reference, capacity);
  if (full.length === 1) return full;
  // The least fill that still needs no more forms, found a line at a time by halving.
  let low = Math.floor(capacity / full.length / line);
  let high = Math.floor(capacity / line);
  let best = full;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const pages = fillPages(groups, geometry, reference, mid * line);
    if (pages.length <= full.length) {
      best = pages;
      high = mid;
    } else {
      low = mid + 1;
    }
  }
  return best;
}

interface Variant {
  readonly linesPerInch: LinesPerInch;
  /** The aside in a column beside the body. */
  readonly sideBySide: boolean;
  /**
   * The signatures under the aside rather than under everything. Only taken when it makes the
   * paper one form: on a longer document they belong at its end.
   */
  readonly closingBeside: boolean;
  readonly spacing: Spacing;
}

/** The groups that make up a copy: what reads top down, then what sits at its foot. */
interface CopyGroups {
  readonly content: Group[];
  /** The signatures, when not beside the aside: spare lines go above these. */
  readonly foot: Group[];
}

/**
 * The closing blocks full width, a blank line above them even when compact: room to sign. A link
 * goes beside the first signatures, or after the closing when there are none.
 */
function closingGroups(doc: PrintDocument, geometry: TextGeometry, spacing: Spacing): Group[] {
  const width = geometry.columns;
  const link = doc.link ?? null;
  const signatureAt = doc.closing.findIndex((block) => block.kind === 'signatures');
  const groups = blockGroups(doc.closing, width, spacing);
  if (link !== null) {
    const signatures = (doc.closing[signatureAt] as SignaturesBlock | undefined) ?? null;
    const group = linkGroup(link, signatures, geometry, spacing);
    if (signatureAt >= 0) groups[signatureAt] = group;
    else groups.push(group);
  }
  return groups.map((group, i) => (i > 0 ? group : { ...group, rows: [blank(), ...group.rows] }));
}

/**
 * The body and aside as columns, the closing (signatures) full width underneath, or at the foot of
 * the aside column when `closingBeside` and the aside still ends above the body.
 *
 * When the aside runs much longer than the body, its trailing sections (the terms, say) move under
 * the body instead, wherever that makes the columns shortest.
 */
function columnGroups(
  doc: PrintDocument,
  geometry: TextGeometry,
  spacing: Spacing,
  closingBeside: boolean,
): CopyGroups {
  const width = geometry.columns;
  const bodyWidth = Math.floor((width - COLUMN_GAP) * BODY_SHARE);
  const asideWidth = width - COLUMN_GAP - bodyWidth;
  let best: { body: TextRow[]; aside: TextRow[] } | null = null;
  for (let cut = doc.aside.length; cut > 0; cut -= 1) {
    // A heading stays with the section it names.
    if (cut < doc.aside.length && doc.aside[cut - 1]?.kind === 'heading') continue;
    const body = columnRows([...doc.blocks, ...doc.aside.slice(cut)], bodyWidth, spacing);
    const aside = columnRows(doc.aside.slice(0, cut), asideWidth, spacing);
    const height = Math.max(body.length, aside.length);
    if (best === null || height < Math.max(best.body.length, best.aside.length)) {
      best = { body, aside };
    }
  }
  const { body, aside } = best ?? {
    body: columnRows(doc.blocks, bodyWidth, spacing),
    aside: [],
  };
  const beside = [blank(), ...columnRows(doc.closing, asideWidth, spacing)];
  // A link's QR code needs the full width beside the signatures.
  const fitsBeside =
    closingBeside &&
    (doc.link ?? null) === null &&
    doc.closing.length > 0 &&
    aside.length + beside.length <= body.length;
  const columns: Group = {
    rows: zipColumns(body, bodyWidth, fitsBeside ? [...aside, ...beside] : aside, asideWidth),
    keepTogether: false,
    keepWithNext: false,
  };
  if (fitsBeside) return { content: [columns], foot: [] };
  return { content: [columns], foot: closingGroups(doc, geometry, spacing) };
}

/** Up to `MAX_STRETCH_LINES` blank lines above the foot, from what a one-form copy leaves spare. */
function stretchFoot(
  copy: CopyGroups,
  geometry: TextGeometry,
  pages: readonly GridPage[],
): Group[] | null {
  const [first, ...rest] = copy.foot;
  if (pages.length !== 1 || first === undefined) return null;
  const line = lineUnits(geometry);
  const used = groupUnits(pages[0] as GridPage, line);
  const spare = Math.min(MAX_STRETCH_LINES, Math.floor((pageCapacity(geometry) - used) / line));
  if (spare <= 0) return null;
  const stretched = { ...first, rows: [...Array.from({ length: spare }, blank), ...first.rows] };
  return [...copy.content, stretched, ...rest];
}

function layoutCopy(
  doc: PrintDocument,
  copy: string | null,
  paper: PaperSettings,
  variant: Variant,
): GridPage[] {
  const geometry = textGeometry(paper, variant.linesPerInch);
  const width = geometry.columns;
  const { spacing } = variant;
  const header = headerGroup(doc, copy, geometry);
  // Stacked: the aside continues the body as more blocks, the closing under it.
  const body: CopyGroups = variant.sideBySide
    ? columnGroups(doc, geometry, spacing, variant.closingBeside)
    : {
        content: blockGroups([...doc.blocks, ...doc.aside], width, spacing),
        foot: closingGroups(doc, geometry, spacing),
      };
  const groups: CopyGroups = { content: [header, ...body.content], foot: body.foot };
  const pages = paginate([...groups.content, ...groups.foot], geometry, doc.reference);
  const stretched = stretchFoot(groups, geometry, pages);
  return stretched === null ? pages : paginate(stretched, geometry, doc.reference);
}

/**
 * The document on the paper's character grid, one run of pages per copy (one on carbonless).
 *
 * Paper the customer carries home should be one sheet, so layouts are tried roomiest first and the
 * first that needs the fewest forms wins. On landscape paper wide enough, the aside goes beside the
 * body, else everything is stacked; each spaced roomiest first (`SPACINGS`), then tighter;
 * then the same with the signatures under the aside; all at 6 lines per inch, then at 8. A slip
 * that needs more than one form anyway is set at 6, spread evenly over its forms. Spare lines on a
 * one-form slip go above the signatures.
 */
export function layoutGrid(source: PrintDocument, paper: PaperSettings): GridLayout {
  const doc = asciiDocument(source);
  const columnsFit =
    isLandscape(paper) &&
    doc.aside.length > 0 &&
    textGeometry(paper).columns >= MIN_TWO_COLUMN_WIDTH;
  const arrangements: Pick<Variant, 'sideBySide' | 'closingBeside'>[] = [
    ...(columnsFit
      ? [
          { sideBySide: true, closingBeside: false },
          { sideBySide: true, closingBeside: true },
        ]
      : []),
    { sideBySide: false, closingBeside: false },
  ];
  // Signatures squeezed beside the aside get short lines, so tighter spacing is tried first.
  const variants: Variant[] = ([6, 8] as const).flatMap((linesPerInch) =>
    [false, true].flatMap((beside) =>
      SPACINGS.flatMap((spacing) =>
        arrangements
          .filter((arrangement) => arrangement.closingBeside === beside)
          .map((arrangement) => ({ ...arrangement, linesPerInch, spacing })),
      ),
    ),
  );
  const copies: (string | null)[] =
    paper.carbonless || doc.copies.length === 0 ? [null] : [...doc.copies];
  // Every copy uses the layout the first one needed, so the job keeps one line spacing.
  // 1/8" only ever buys one form: a slip that runs on anyway stays at the easier-to-read 1/6".
  let best: { variant: Variant; pages: GridPage[] } | null = null;
  for (const variant of variants) {
    const pages = layoutCopy(doc, copies[0] ?? null, paper, variant);
    if (pages.length === 1) {
      best = { variant, pages };
      break;
    }
    if (variant.closingBeside || variant.linesPerInch !== 6) continue;
    if (best === null || pages.length < best.pages.length) best = { variant, pages };
  }
  const chosen = (best as { variant: Variant }).variant;
  return {
    geometry: textGeometry(paper, chosen.linesPerInch),
    pages: copies.flatMap((copy) => layoutCopy(doc, copy, paper, chosen)),
  };
}
