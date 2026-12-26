// The spreadsheet grid's pure parts: reading and writing the clipboard the way Excel and Google
// Sheets do, the selected block, and what a paste does to the rows. Kept apart from the React
// component so each rule is tested on its own.

/** One row of the grid: a stable id and its cells' text by column id. */
export interface GridRow {
  readonly id: string;
  readonly cells: Readonly<Record<string, string>>;
}

export interface CellPos {
  readonly row: number;
  readonly col: number;
}

/** A block of cells: where the selection started and where it reaches now. */
export interface CellRange {
  readonly anchor: CellPos;
  readonly focus: CellPos;
}

export interface Bounds {
  readonly top: number;
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
}

export function boundsOf(range: CellRange): Bounds {
  return {
    top: Math.min(range.anchor.row, range.focus.row),
    left: Math.min(range.anchor.col, range.focus.col),
    bottom: Math.max(range.anchor.row, range.focus.row),
    right: Math.max(range.anchor.col, range.focus.col),
  };
}

export function inBounds(bounds: Bounds, row: number, col: number): boolean {
  return row >= bounds.top && row <= bounds.bottom && col >= bounds.left && col <= bounds.right;
}

/**
 * Cells as Excel and Google Sheets put them on the clipboard: tabs between cells, a line per row,
 * and a cell holding a tab, line break or quote wrapped in quotes with its quotes doubled. The
 * line break after the last row is not an extra empty row.
 */
export function parseClipboardTable(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let atCellStart = true;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && atCellStart) {
      quoted = true;
      atCellStart = false;
      continue;
    }
    if (ch === '\t') {
      row.push(cell);
      cell = '';
      atCellStart = true;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      atCellStart = true;
      continue;
    }
    cell += ch;
    atCellStart = false;
  }
  if (!atCellStart || cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** Cells for the clipboard, so a copied block pastes back into Excel cell for cell. */
export function toClipboardTable(rows: readonly (readonly string[])[]): string {
  const quote = (cell: string): string =>
    /[\t\r\n"]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
  return rows.map((row) => row.map(quote).join('\t')).join('\n');
}

/** Whether a row has anything typed in it. */
export function rowFilled(row: GridRow): boolean {
  return Object.values(row.cells).some((value) => value.trim() !== '');
}

export interface PasteColumn {
  readonly id: string;
  readonly label: string;
  /** Other headings that mean this column, such as "Nama barang" for "Nama". */
  readonly aliases?: readonly string[] | undefined;
  /** A column that is shown but never typed into. */
  readonly readOnly?: boolean | undefined;
}

const headingKey = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** A row's name as pasted: brackets, "+" and "-" tell items apart, so only case and spaces do not. */
const nameKey = (text: string): string =>
  text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * When the block's first line is a heading row (at least two of its cells name columns, and none
 * is a number), which column each pasted column goes to; otherwise null. That lets a sheet with its
 * columns in another order, or with extra columns, paste straight in.
 */
export function headingMap(
  block: readonly (readonly string[])[],
  columns: readonly PasteColumn[],
  /** The read-only column whose cells say which row a pasted line is for (`RowMatch`). */
  matchColumn?: string,
): (string | null)[] | null {
  const first = block[0];
  if (first === undefined || block.length < 2) return null;
  const byHeading = new Map<string, string>();
  for (const column of columns) {
    if (column.readOnly === true && column.id !== matchColumn) continue;
    for (const heading of [column.label, ...(column.aliases ?? [])]) {
      const key = headingKey(heading);
      if (key !== '' && !byHeading.has(key)) byHeading.set(key, column.id);
    }
  }
  // A heading said twice, or two names for one column: the first keeps the column.
  const taken = new Set<string>();
  const map = first.map((cell) => {
    const id = byHeading.get(headingKey(cell)) ?? null;
    if (id === null || taken.has(id)) return null;
    taken.add(id);
    return id;
  });
  if (taken.size < 2 || first.some((cell) => /^[\d.,\s]*\d[\d.,\s]*$/.test(cell))) return null;
  return map;
}

const readOnlyHeading = (columns: readonly PasteColumn[], heading: string): boolean =>
  columns.some(
    (column) =>
      column.readOnly === true &&
      [column.label, ...(column.aliases ?? [])].some(
        (label) => headingKey(label) === headingKey(heading),
      ),
  );

export interface PasteResult {
  readonly rows: readonly GridRow[];
  /** The block the paste filled, to select afterwards. */
  readonly range: CellRange;
  /** Headings of the pasted sheet that name no column here, whose cells were left out. */
  readonly ignored: readonly string[];
  /** Pasted names that are no row here, or more than one, whose lines were left out. */
  readonly unmatched: readonly string[];
  /** Pasted names of one row that say different things, whose lines were left out. */
  readonly repeated: readonly string[];
  /** Nothing landed: the block names its rows but not which column its other cells are for. */
  readonly needsHeadings: boolean;
}

/** For a sheet whose rows are set: a pasted line goes to the row its name says. */
export interface RowMatch {
  /** The column pasted names stand in. */
  readonly column: string;
  /** The names a row goes by, such as an item's name and its code. */
  readonly names: (row: GridRow) => readonly string[];
  /** What a pasted value says, so one price written two ways is no difference. */
  readonly same?: ((value: string) => string) | undefined;
}

/**
 * Where each cell of a block without a known heading row goes, when its first cells say which row a
 * line is for: null when they do not. One value goes to the column selected (the first to type in,
 * from a column that is only read); a block as wide as the sheet's own goes back as it was copied;
 * several values go to as many selected columns. Anything else could put a price in a column nobody
 * pointed at, so it is placed nowhere (`needsHeadings`).
 */
function placesByName(
  block: readonly (readonly string[])[],
  columns: readonly PasteColumn[],
  bounds: Bounds,
  match: RowMatch,
  isRow: (name: string) => boolean,
): { readonly places: readonly (string | null)[] | null; readonly headed: boolean } | null {
  const width = Math.max(...block.map((line) => line.length));
  const names = block.map((line) => (line[0] ?? '').trim()).filter((name) => name !== '');
  if (width < 2 || names.length === 0) return null;
  const isText = (cell: string): boolean => /\p{L}/u.test(cell) && !/^\s*(rp|idr)\b/i.test(cell);
  if (!names.some(isText) && !names.every(isRow)) return null;
  const first = block[0]!;
  const headed =
    block.length > 1 &&
    !isRow(first[0] ?? '') &&
    first.slice(1).some((cell) => cell.trim() !== '') &&
    first.slice(1).every((cell) => !/\d/.test(cell));
  if (headed) return { places: null, headed };
  const at = columns.findIndex((column) => column.id === match.column);
  if (columns.length - at === width && columns.slice(at + 1).some((c) => c.readOnly === true)) {
    return { places: columns.slice(at).map((column) => column.id), headed };
  }
  const typed = columns.filter((column) => column.readOnly !== true);
  const picked = columns
    .slice(bounds.left, bounds.right + 1)
    .filter((column) => column.readOnly !== true);
  const values = width - 1;
  const into =
    picked.length === values ? picked : values === 1 ? (picked.length > 0 ? picked : typed) : [];
  return {
    places: into.length === 0 ? null : [match.column, ...into.slice(0, values).map((c) => c.id)],
    headed,
  };
}

/**
 * Put a pasted block into the rows. A heading row maps the block's columns by name, from the first
 * column; otherwise the block lands with its top left on the selection's top left. One value
 * pasted over a selected block fills the whole block, as in Excel. Rows are added as needed, or
 * without `newRow` lines past the last row are left out; columns past the last one, and read-only
 * columns, are left alone. With `match`, a block that brings its names lands by name, wherever the
 * selection is.
 */
export function pasteBlock({
  rows,
  columns,
  selection,
  block,
  newRow,
  match,
}: {
  readonly rows: readonly GridRow[];
  readonly columns: readonly PasteColumn[];
  readonly selection: CellRange;
  readonly block: readonly (readonly string[])[];
  readonly newRow?: (() => GridRow) | undefined;
  readonly match?: RowMatch | undefined;
}): PasteResult | null {
  if (block.length === 0 || columns.length === 0) return null;
  const bounds = boundsOf(selection);
  const next = [...rows];
  const setCell = (rowIndex: number, columnId: string, value: string): void => {
    while (newRow !== undefined && next.length <= rowIndex) next.push(newRow());
    const row = next[rowIndex];
    if (row === undefined) return;
    next[rowIndex] = { ...row, cells: { ...row.cells, [columnId]: value } };
  };
  const writable = (index: number): PasteColumn | null => {
    const column = columns[index];
    return column === undefined || column.readOnly === true ? null : column;
  };

  const headings = headingMap(block, columns, match?.column);
  const ignoredHeadings =
    headings === null
      ? []
      : block[0]!
          .filter((_, index) => headings[index] === null)
          .filter((heading) => !readOnlyHeading(columns, heading))
          .map((heading) => heading.trim())
          .filter((heading) => heading !== '');

  if (match !== undefined) {
    const rowOf = new Map<string, number | null>();
    rows.forEach((row, index) => {
      for (const name of new Set(match.names(row).map(nameKey))) {
        // Two rows of one name: neither is meant for sure.
        if (name !== '') rowOf.set(name, rowOf.has(name) ? null : index);
      }
    });
    // Named by its heading, or by lines that start with the names of rows.
    const unheaded =
      headings === null
        ? placesByName(block, columns, bounds, match, (name) => rowOf.has(nameKey(name)))
        : null;
    if (unheaded !== null && unheaded.places === null) {
      return {
        rows,
        range: selection,
        ignored: unheaded.headed
          ? block[0]!
              .slice(1)
              .map((heading) => heading.trim())
              .filter((heading) => heading !== '' && !readOnlyHeading(columns, heading))
          : [],
        unmatched: [],
        repeated: [],
        needsHeadings: true,
      };
    }
    const places = headings ?? unheaded?.places ?? null;
    const nameAt = places?.indexOf(match.column) ?? -1;
    if (places !== null && nameAt >= 0) {
      const named = (headings === null ? block : block.slice(1)).flatMap((line) => {
        const name = (line[nameAt] ?? '').trim();
        if (name === '') return [];
        // A cell left blank says nothing of what the row holds.
        const cells = new Map<string, string>();
        line.forEach((value, index) => {
          const column = columns.find((c) => c.id === places[index]);
          if (column !== undefined && column.readOnly !== true && value.trim() !== '')
            cells.set(column.id, value.trim());
        });
        return [{ name, at: rowOf.get(nameKey(name)) ?? null, cells }];
      });
      // Two lines of one row that say different things: neither is meant for sure.
      const said = new Map<string, Set<string>>();
      for (const { at, cells } of named) {
        for (const [id, value] of cells) {
          const key = `${String(at)}:${id}`;
          said.set(key, (said.get(key) ?? new Set()).add(match.same?.(value) ?? value));
        }
      }
      const unmatched: string[] = [];
      const repeated = new Set<string>();
      let first: number | null = null;
      for (const { name, at, cells } of named) {
        if (at === null) {
          unmatched.push(name);
          continue;
        }
        if ([...cells.keys()].some((id) => said.get(`${String(at)}:${id}`)!.size > 1)) {
          repeated.add(name);
          continue;
        }
        first = first === null ? at : Math.min(first, at);
        for (const [id, value] of cells) setCell(at, id, value);
      }
      const at = { row: first ?? bounds.top, col: bounds.left };
      return {
        rows: next,
        range: { anchor: at, focus: at },
        ignored: ignoredHeadings,
        unmatched,
        repeated: [...repeated],
        needsHeadings: false,
      };
    }
  }

  if (headings !== null) {
    const body = block.slice(1);
    body.forEach((line, offset) =>
      line.forEach((value, index) => {
        const id = headings[index];
        if (id !== null && id !== undefined) setCell(bounds.top + offset, id, value.trim());
      }),
    );
    const used = headings
      .map((id) => columns.findIndex((column) => column.id === id))
      .filter((i) => i >= 0);
    return {
      rows: next,
      ignored: ignoredHeadings,
      unmatched: [],
      repeated: [],
      needsHeadings: false,
      range: {
        anchor: { row: bounds.top, col: Math.min(...used) },
        focus: { row: bounds.top + body.length - 1, col: Math.max(...used) },
      },
    };
  }

  const single = block.length === 1 && block[0]!.length === 1;
  if (single && (bounds.bottom > bounds.top || bounds.right > bounds.left)) {
    const value = block[0]![0]!;
    for (let r = bounds.top; r <= bounds.bottom; r += 1) {
      for (let c = bounds.left; c <= bounds.right; c += 1) {
        const column = writable(c);
        if (column !== null) setCell(r, column.id, value);
      }
    }
    return {
      rows: next,
      range: selection,
      ignored: [],
      unmatched: [],
      repeated: [],
      needsHeadings: false,
    };
  }

  const width = Math.max(...block.map((line) => line.length));
  block.forEach((line, offset) =>
    line.forEach((value, index) => {
      const column = writable(bounds.left + index);
      if (column !== null) setCell(bounds.top + offset, column.id, value);
    }),
  );
  return {
    rows: next,
    ignored: [],
    unmatched: [],
    repeated: [],
    needsHeadings: false,
    range: {
      anchor: { row: bounds.top, col: bounds.left },
      focus: {
        row: bounds.top + block.length - 1,
        col: Math.min(columns.length - 1, bounds.left + width - 1),
      },
    },
  };
}

/** The selected block's text, row by row, for the clipboard. */
export function copyBlock(
  rows: readonly GridRow[],
  columns: readonly PasteColumn[],
  bounds: Bounds,
  shown: (row: GridRow, columnId: string) => string = (row, id) => row.cells[id] ?? '',
): string[][] {
  const out: string[][] = [];
  for (let r = bounds.top; r <= Math.min(bounds.bottom, rows.length - 1); r += 1) {
    const line: string[] = [];
    for (let c = bounds.left; c <= bounds.right; c += 1) {
      const column = columns[c];
      line.push(column === undefined ? '' : shown(rows[r]!, column.id));
    }
    out.push(line);
  }
  return out;
}

/** The rows with the block's cells emptied. */
export function clearBlock(
  rows: readonly GridRow[],
  columns: readonly PasteColumn[],
  bounds: Bounds,
): GridRow[] {
  return rows.map((row, index) => {
    if (index < bounds.top || index > bounds.bottom) return row;
    const cells = { ...row.cells };
    for (let c = bounds.left; c <= bounds.right; c += 1) {
      const column = columns[c];
      if (column !== undefined && column.readOnly !== true) cells[column.id] = '';
    }
    return { ...row, cells };
  });
}

/**
 * The rows with one empty row kept at the end to type into, like a sheet's next line, and any other
 * empty rows at the end dropped.
 */
export function withTrailingRow(rows: readonly GridRow[], newRow: () => GridRow): GridRow[] {
  let end = rows.length;
  while (end > 0 && !rowFilled(rows[end - 1]!)) end -= 1;
  const kept = rows.slice(0, end);
  const spare = rows[end];
  return [...kept, spare ?? newRow()];
}
