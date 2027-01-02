// A spreadsheet to fill in many records at one sitting, the way counter staff already know from
// Excel: click or arrow to a cell and type, Enter or F2 to change what is there, Tab and Enter to
// move on, Delete to clear, a list of choices opening by itself in a cell that has them, Ctrl+C / Ctrl+V to copy and paste blocks (straight from Excel or Google
// Sheets, a heading row mapping the columns by name), Ctrl+Z to undo. One empty row always waits at
// the end. Only the rows on screen are rendered, so a thousand stay quick. What is wrong with a
// cell is marked on it and said in the line under the grid when it is selected.
import { useVirtualizer } from '@tanstack/react-virtual';
import { clsx } from 'clsx';
import { AlertCircle, Check, ChevronDown, X } from 'lucide-react';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

import {
  boundsOf,
  clearBlock,
  copyBlock,
  inBounds,
  parseClipboardTable,
  pasteBlock,
  toClipboardTable,
  withTrailingRow,
  type CellPos,
  type CellRange,
  type GridRow,
  type PasteColumn,
  type RowMatch,
} from './grid-model.js';
import { OverflowText } from './OverflowText.js';
import { Tooltip } from './Tooltip.js';

export type { CellPos, CellRange, GridRow, RowMatch } from './grid-model.js';

export interface GridColumn extends PasteColumn {
  /** Width in px; the least it gets when it `grow`s. */
  readonly width: number;
  /** Takes the room the sheet has left over, so a long cell (a list of phones) shows more of itself. */
  readonly grow?: boolean | undefined;
  /** On the first column: it stays in sight beside the row numbers as the sheet moves sideways. */
  readonly pinned?: boolean | undefined;
  /** Shown muted in an empty cell, such as the name the row's other cells build. */
  readonly placeholder?: ((row: GridRow) => string | undefined) | undefined;
  /**
   * The cell's choices, best first: all of them as soon as it is clicked or reached with Tab, fewer
   * as one types. Another value can still be typed.
   */
  readonly suggestions?: readonly string[] | undefined;
  /** With `suggestions`: a first choice that empties the cell, where empty has a meaning ("Semua"). */
  readonly emptyChoice?: string | undefined;
  /** Instead of `suggestions`: looks up what to offer, such as a phone in the catalog, best first. */
  readonly suggest?: ((typed: string) => Promise<readonly GridSuggestion[]>) | undefined;
  /** The cell holds a list separated by commas; suggestions complete its last item. */
  readonly multiple?: boolean | undefined;
  /** A number: typed with the number keyboard, and set right with its heading, so digits line up. */
  readonly numeric?: boolean | undefined;
  readonly maxLength?: number | undefined;
  /** Said on the heading's tooltip, such as how to write a list. */
  readonly hint?: string | undefined;
}

export interface GridSuggestion {
  /** What the cell gets. In a list cell it holds no comma. */
  readonly value: string;
  /** Said in the list in place of the value. */
  readonly label?: string | undefined;
  /** Muted beside it, telling look-alikes apart: "Tablet · 2023". */
  readonly caption?: string | undefined;
  /** Only close to what is typed: taken when it is picked, never by Enter or Tab alone. */
  readonly close?: boolean | undefined;
}

export interface CellProblem {
  /** `danger` stops the row from being saved; `warning` only says something worth knowing. */
  readonly tone: 'danger' | 'warning';
  readonly message: string;
}

export interface EditableGridLabels {
  readonly row: (n: number) => string;
  readonly deleteRow: string;
  /** "Baris 3, Stok": where the selected cell is, before its problem. */
  readonly where: (row: number, column: string) => string;
}

export interface EditableGridProps {
  readonly columns: readonly GridColumn[];
  readonly rows: readonly GridRow[];
  readonly onChange: (rows: readonly GridRow[]) => void;
  /** A fresh empty row with a new id. Without it the rows are set: none are added or deleted. */
  readonly newRow?: (() => GridRow) | undefined;
  /** With set rows: a pasted block that brings its names lands on the rows of those names. */
  readonly match?: RowMatch | undefined;
  /** Problems by row id, then column id. */
  readonly problems?: ReadonlyMap<string, Readonly<Record<string, CellProblem>>> | undefined;
  /** A problem with a whole row, such as a save that was refused, by row id. */
  readonly rowProblems?: ReadonlyMap<string, string> | undefined;
  /** At the end of the line under the grid, such as how many rows still need fixing. */
  readonly aside?: ReactNode;
  readonly disabled?: boolean | undefined;
  /**
   * After each paste: the pasted headings that name no column, the names left out, and whether
   * nothing landed for want of a heading row.
   */
  readonly onPasted?:
    | ((
        ignored: readonly string[],
        unmatched: readonly string[],
        repeated: readonly string[],
        needsHeadings: boolean,
      ) => void)
    | undefined;
  /** Changing it forgets the undo history, such as after the rows were saved and taken out. */
  readonly historyKey?: string | number | undefined;
  /** A row to select and scroll to whenever this changes, such as one added from outside. */
  readonly reveal?: string | null | undefined;
  readonly labels: EditableGridLabels;
  /** The grid's accessible name. */
  readonly label: string;
  readonly testId?: string | undefined;
}

const ROW_HEIGHT = 40;
const GUTTER = 56;
const HISTORY = 100;
const SUGGESTIONS = 6;
/** The most the suggestions take: six and a half, so a longer list shows it goes on, and the gap. */
const MENU_HEIGHT = 230;
const NO_SUGGESTIONS: readonly GridSuggestion[] = [];
const NO_PROBLEMS: ReadonlyMap<string, Readonly<Record<string, CellProblem>>> = new Map();
const NO_ROW_PROBLEMS: ReadonlyMap<string, string> = new Map();

interface Editing {
  readonly row: number;
  readonly col: number;
  readonly value: string;
  /** Started by typing or by reaching a choice: arrows then finish the edit and move, as in Excel. */
  readonly typed: boolean;
  /** Nothing typed or picked since a cell with choices opened: all of them are on offer. */
  readonly browsing: boolean;
}

/** Stays beside the row numbers while the rest scrolls under it. */
const PIN = (column: GridColumn): CSSProperties | undefined =>
  column.pinned === true ? { left: GUTTER, zIndex: 9 } : undefined;
/** The line at a pinned column's end: the next column's own has scrolled under it. */
const PIN_EDGE = 'shadow-[1px_0_0_var(--b-border)]';
const headClass = (column: GridColumn): string =>
  clsx('flex min-w-0', column.pinned === true && `sticky bg-surface-alt ${PIN_EDGE}`);

const clampPos = (pos: CellPos, rows: number, cols: number): CellPos => ({
  row: Math.max(0, Math.min(rows - 1, pos.row)),
  col: Math.max(0, Math.min(cols - 1, pos.col)),
});

/** The list item being typed: the text after the last comma. */
function lastItem(value: string): string {
  const at = value.lastIndexOf(',');
  return (at < 0 ? value : value.slice(at + 1)).trim();
}

/** What suggestions are matched to: the whole cell, or the last item of its list. */
const typedItem = (value: string, multiple: boolean): string =>
  multiple ? lastItem(value) : value.trim();

const takenItems = (value: string, multiple: boolean): ReadonlySet<string> =>
  new Set((multiple ? value.split(',') : [value]).map((item) => item.trim().toLowerCase()));

/** Whether a cell of this column opens its choices without typing. */
const hasChoices = (column: GridColumn | undefined): boolean =>
  column !== undefined &&
  column.readOnly !== true &&
  column.suggest === undefined &&
  (column.suggestions?.length ?? 0) > 0;

/**
 * Values that start with (then contain) what is typed, the cell's own items left out; every one
 * while nothing is typed.
 */
export function matchSuggestions(
  options: readonly string[],
  value: string,
  multiple: boolean,
): string[] {
  const typed = typedItem(value, multiple).toLowerCase();
  const taken = takenItems(value, multiple);
  const seen = new Set<string>();
  const unique = options.filter((option) => {
    const key = option.toLowerCase();
    if (seen.has(key) || taken.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (typed === '') return unique;
  const starts = unique.filter((option) => option.toLowerCase().startsWith(typed));
  const contains = unique.filter(
    (option) => !option.toLowerCase().startsWith(typed) && option.toLowerCase().includes(typed),
  );
  return [...starts, ...contains].slice(0, SUGGESTIONS);
}

/** A suggestion taken into the cell: the whole value, or the list's last item. */
function takeSuggestion(value: string, option: string, multiple: boolean): string {
  if (!multiple) return option;
  const at = value.lastIndexOf(',');
  return at < 0 ? option : `${value.slice(0, at + 1)} ${option}`;
}

export function EditableGrid({
  columns,
  rows,
  onChange,
  newRow,
  match,
  problems = NO_PROBLEMS,
  rowProblems = NO_ROW_PROBLEMS,
  aside,
  disabled = false,
  onPasted,
  historyKey,
  reveal = null,
  labels,
  label,
  testId,
}: EditableGridProps): React.JSX.Element {
  const gridId = useId();
  const menuId = `${gridId}-menu`;
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [selection, setSelection] = useState<CellRange>(() => {
    // On the first cell to type in, past the ones that only say which row it is.
    const at = {
      row: 0,
      col: Math.max(
        0,
        columns.findIndex((c) => c.readOnly !== true),
      ),
    };
    return { anchor: at, focus: at };
  });
  const [editing, setEditing] = useState<Editing | null>(null);
  // The suggestion the arrows or the mouse moved to; null until they do.
  const [picking, setPicking] = useState<number | null>(null);
  const [menuClosed, setMenuClosed] = useState(false);
  const freshMenu = (): void => {
    setPicking(null);
    setMenuClosed(false);
  };
  const [dragging, setDragging] = useState(false);
  const past = useRef<(readonly GridRow[])[]>([]);
  const future = useRef<(readonly GridRow[])[]>([]);

  useEffect(() => {
    past.current = [];
    future.current = [];
  }, [historyKey]);

  const rowCount = rows.length;
  const colCount = columns.length;
  // A selection can point past the rows for a moment (rows deleted, a move off the spare row).
  const focus = clampPos(selection.focus, rowCount, colCount);
  const bounds = boundsOf({ anchor: clampPos(selection.anchor, rowCount, colCount), focus });
  const grows = columns.some((c) => c.grow === true);
  const template = `${String(GUTTER)}px ${columns
    .map((c) => (c.grow === true ? `minmax(${String(c.width)}px, 1fr)` : `${String(c.width)}px`))
    .join(' ')}${grows ? '' : ' minmax(0,1fr)'}`;
  const innerWidth = GUTTER + columns.reduce((sum, c) => sum + c.width, 0);

  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
  });

  /** Every change goes through here: kept for undo, and the spare row at the end kept. */
  const commitRows = (next: readonly GridRow[]): void => {
    past.current = [...past.current.slice(-(HISTORY - 1)), rows];
    future.current = [];
    onChange(newRow === undefined ? next : withTrailingRow(next, newRow));
  };

  const setCell = (row: number, col: number, value: string): void => {
    const column = columns[col];
    const target = rows[row];
    if (column === undefined || target === undefined || column.readOnly === true) return;
    if ((target.cells[column.id] ?? '') === value) return;
    commitRows(
      rows.map((r, i) => (i === row ? { ...r, cells: { ...r.cells, [column.id]: value } } : r)),
    );
  };

  const select = (pos: CellPos, extend = false): void => {
    const next = clampPos(pos, rowCount, colCount);
    setSelection((current) =>
      extend ? { anchor: current.anchor, focus: next } : { anchor: next, focus: next },
    );
    virtualizer.scrollToIndex(next.row, { align: 'auto' });
    revealColumn(next.col);
  };

  // A row added from outside the grid is selected and brought into sight, so it is seen.
  const revealed = useRef<string | null>(null);
  useEffect(() => {
    if (reveal === null || reveal === revealed.current) return;
    const row = rows.findIndex((candidate) => candidate.id === reveal);
    if (row === -1) return;
    revealed.current = reveal;
    select({ row, col: 0 });
  });

  // The first column stays in sight when it is pinned, so a price far to the right has its name.
  const pinned = columns[0]?.pinned === true ? columns[0].width : 0;
  const revealColumn = (col: number): void => {
    const scroller = scrollRef.current;
    if (scroller === null || (col === 0 && pinned > 0)) return;
    const left = GUTTER + columns.slice(0, col).reduce((sum, c) => sum + c.width, 0);
    const right = left + (columns[col]?.width ?? 0);
    if (left - GUTTER - pinned < scroller.scrollLeft) scroller.scrollLeft = left - GUTTER - pinned;
    else if (right > scroller.scrollLeft + scroller.clientWidth) {
      scroller.scrollLeft = right - scroller.clientWidth;
    }
  };

  // The cell being edited, read synchronously: moving the focus away blurs the box, and that blur
  // must not save the value a second time over what was just saved.
  const editingRef = useRef<Editing | null>(null);
  const edit = (next: Editing | null): void => {
    editingRef.current = next;
    setEditing(next);
  };

  /** Open a cell with what it holds. A cell with choices shows them all; a list takes one more. */
  const openCell = (row: number, col: number, byArrival: boolean): void => {
    const column = columns[col];
    const held = rows[row]?.cells[column?.id ?? ''] ?? '';
    const browsing = hasChoices(column);
    freshMenu();
    edit({
      row,
      col,
      value: browsing && column?.multiple === true && held !== '' ? `${held}, ` : held,
      typed: byArrival,
      browsing,
    });
  };

  const startEdit = (value?: string): void => {
    if (disabled) return;
    const column = columns[focus.col];
    const row = rows[focus.row];
    if (column === undefined || row === undefined || column.readOnly === true) return;
    setSelection({ anchor: focus, focus });
    revealColumn(focus.col);
    if (value === undefined) {
      openCell(focus.row, focus.col, false);
      return;
    }
    freshMenu();
    edit({ row: focus.row, col: focus.col, value, typed: true, browsing: false });
  };

  /**
   * Leave the cell: saving `value` (null keeps what it held), then moving by the step given, where
   * `open` opens the choices of the cell it comes to.
   */
  const endEdit = (
    value: string | null,
    step: { rows: number; cols: number; open?: boolean } | null,
  ): void => {
    const current = editingRef.current;
    if (current === null) return;
    edit(null);
    if (value !== null) {
      // A list keeps no comma after its last item.
      const list = columns[current.col]?.multiple === true;
      setCell(current.row, current.col, list ? value.replace(/[\s,]+$/, '') : value);
    }
    scrollRef.current?.focus({ preventScroll: true });
    if (step === null) return;
    // Filling the spare row adds a new one under it, which a move down may land on.
    const grows =
      newRow !== undefined && current.row === rowCount - 1 && value !== null && value.trim() !== '';
    const lastRow = grows ? rowCount : rowCount - 1;
    let row = current.row + step.rows;
    let col = current.col + step.cols;
    if (col >= colCount && row < lastRow) {
      row += 1;
      col = 0;
    } else if (col < 0 && row > 0) {
      row -= 1;
      col = colCount - 1;
    }
    const next = {
      row: Math.max(0, Math.min(lastRow, row)),
      col: Math.max(0, Math.min(colCount - 1, col)),
    };
    setSelection({ anchor: next, focus: next });
    virtualizer.scrollToIndex(Math.min(next.row, rowCount - 1), { align: 'auto' });
    revealColumn(next.col);
    // At the sheet's last cell it has nowhere to go, and the next Tab leaves the sheet.
    const moved = next.row !== current.row || next.col !== current.col;
    if (step.open === true && moved && hasChoices(columns[next.col])) {
      openCell(next.row, next.col, true);
    }
  };

  const undo = (): void => {
    const previous = past.current.pop();
    if (previous === undefined) return;
    future.current = [...future.current, rows];
    onChange(previous);
  };
  const redo = (): void => {
    const next = future.current.pop();
    if (next === undefined) return;
    past.current = [...past.current, rows];
    onChange(next);
  };

  const deleteRows = (top: number, bottom: number): void => {
    if (newRow === undefined) return;
    commitRows(rows.filter((_, i) => i < top || i > bottom));
    const at = { row: Math.max(0, Math.min(top, rowCount - 2)), col: focus.col };
    setSelection({ anchor: at, focus: at });
  };

  const paste = (text: string): void => {
    if (disabled) return;
    const block = parseClipboardTable(text);
    const result = pasteBlock({ rows, columns, selection, block, newRow, match });
    if (result === null) return;
    commitRows(result.rows);
    onPasted?.(result.ignored, result.unmatched, result.repeated, result.needsHeadings);
    setSelection(result.range);
    virtualizer.scrollToIndex(result.range.focus.row, { align: 'auto' });
    // The last column filled comes into sight: stock and prices stand past the names.
    revealColumn(result.range.focus.col);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (editing !== null || event.target !== event.currentTarget) return;
    const ctrl = event.ctrlKey || event.metaKey;
    const extend = event.shiftKey;
    const at = focus;
    const page = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 400) / ROW_HEIGHT) - 1);
    const go = (pos: CellPos): void => {
      event.preventDefault();
      select(pos, extend);
    };
    switch (event.key) {
      case 'ArrowDown':
        return go({ row: ctrl ? rowCount - 1 : at.row + 1, col: at.col });
      case 'ArrowUp':
        return go({ row: ctrl ? 0 : at.row - 1, col: at.col });
      case 'ArrowRight':
        return go({ row: at.row, col: ctrl ? colCount - 1 : at.col + 1 });
      case 'ArrowLeft':
        return go({ row: at.row, col: ctrl ? 0 : at.col - 1 });
      case 'PageDown':
        return go({ row: at.row + page, col: at.col });
      case 'PageUp':
        return go({ row: at.row - page, col: at.col });
      case 'Home':
        return go({ row: ctrl ? 0 : at.row, col: 0 });
      case 'End':
        return go({ row: ctrl ? rowCount - 1 : at.row, col: colCount - 1 });
      case 'Tab': {
        // Leaves the grid from its last cell (or first, backwards), so the keyboard is never stuck.
        const back = event.shiftKey;
        if (back && at.row === 0 && at.col === 0) return;
        if (!back && at.row === rowCount - 1 && at.col === colCount - 1) return;
        event.preventDefault();
        const index = at.row * colCount + at.col + (back ? -1 : 1);
        const to = { row: Math.floor(index / colCount), col: index % colCount };
        select(to);
        if (!disabled && hasChoices(columns[to.col])) openCell(to.row, to.col, true);
        return;
      }
      case 'Enter':
        event.preventDefault();
        if (event.shiftKey) select({ row: at.row - 1, col: at.col });
        else startEdit();
        return;
      case 'F2':
        event.preventDefault();
        startEdit();
        return;
      case 'Delete':
      case 'Backspace':
        event.preventDefault();
        if (!disabled) commitRows(clearBlock(rows, columns, bounds));
        return;
      case 'Escape':
        // A block collapses to its cell; Escape on one cell is the page's to handle.
        if (bounds.top !== bounds.bottom || bounds.left !== bounds.right) {
          event.preventDefault();
          event.stopPropagation();
          setSelection({ anchor: at, focus: at });
        }
        return;
      default:
        break;
    }
    if (ctrl && !event.altKey) {
      const key = event.key.toLowerCase();
      if (key === 'a') {
        event.preventDefault();
        setSelection({
          anchor: { row: 0, col: 0 },
          focus: { row: rowCount - 1, col: colCount - 1 },
        });
      } else if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        undo();
      } else if (key === 'y' || (key === 'z' && event.shiftKey)) {
        event.preventDefault();
        redo();
      } else if (key === '-' && !disabled) {
        event.preventDefault();
        deleteRows(bounds.top, bounds.bottom);
      }
      return;
    }
    // Typing over a cell replaces what it holds, as in a sheet.
    if (event.key.length === 1 && !event.altKey) {
      event.preventDefault();
      startEdit(event.key);
    }
  };

  const onCopy = (event: ClipboardEvent<HTMLDivElement>, cut: boolean): void => {
    if (editing !== null) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', toClipboardTable(copyBlock(rows, columns, bounds)));
    if (cut && !disabled) commitRows(clearBlock(rows, columns, bounds));
  };

  // A drag across cells selects the block it covers.
  useEffect(() => {
    if (!dragging) return;
    const onMove = (event: MouseEvent): void => {
      const cell = (document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null)
        ?.closest<HTMLElement>('[data-grid-cell]')
        ?.dataset['gridCell']?.split(':');
      if (cell === undefined) return;
      const pos = { row: Number(cell[0]), col: Number(cell[1]) };
      setSelection((current) => ({ anchor: current.anchor, focus: pos }));
    };
    const onUp = (): void => setDragging(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [dragging]);

  const editingColumn = editing === null ? undefined : columns[editing.col];
  const multiple = editingColumn?.multiple === true;
  const typed = editing === null ? '' : typedItem(editing.value, multiple);

  // What a column's `suggest` answered, and for which text.
  const suggest = editingColumn?.suggest;
  const suggestRef = useRef(suggest);
  suggestRef.current = suggest;
  const asking = suggest === undefined || typed === '' ? null : typed;
  const [answer, setAnswer] = useState<{
    readonly column: string | undefined;
    readonly typed: string;
    readonly options: readonly GridSuggestion[];
  } | null>(null);
  useEffect(() => {
    if (asking === null) {
      setAnswer(null);
      return;
    }
    let stale = false;
    const answered = (options: readonly GridSuggestion[]): void => {
      if (!stale) setAnswer({ column: editingColumn?.id, typed: asking, options });
    };
    suggestRef.current!(asking).then(answered, () => answered([]));
    return () => {
      stale = true;
    };
  }, [asking, editingColumn?.id]);

  const offered = answer?.column === editingColumn?.id ? answer : null;
  const suggestions = useMemo((): readonly GridSuggestion[] => {
    if (editing === null) return NO_SUGGESTIONS;
    if (suggest !== undefined) {
      if (typed === '') return NO_SUGGESTIONS;
      const taken = takenItems(editing.value, multiple);
      return (offered?.options ?? NO_SUGGESTIONS).filter(
        (option) => !taken.has(option.value.toLowerCase()),
      );
    }
    // Just opened, what the cell holds is one of the choices, not a search among them.
    const search = editing.browsing && !multiple ? '' : editing.value;
    const found: readonly GridSuggestion[] = matchSuggestions(
      editingColumn?.suggestions ?? [],
      search,
      multiple,
    ).map((value) => ({ value }));
    const empty = editingColumn?.emptyChoice;
    return empty === undefined || search.trim() !== ''
      ? found
      : [{ value: '', label: empty }, ...found];
  }, [editing, editingColumn, typed, multiple, suggest, offered]);

  const menuOpen = suggestions.length > 0 && !menuClosed;
  // While the answer to what was just typed is on its way, the last one still shows, but Enter
  // and Tab keep the text as typed: they never take a suggestion for an earlier text.
  const settled = suggest === undefined || offered?.typed === typed;
  // Text that already is a whole value is kept too, with longer ones ("KW Super") still on offer.
  const whole = (
    suggest === undefined
      ? (editingColumn?.suggestions ?? [])
      : (offered?.options ?? NO_SUGGESTIONS).map((option) => option.value)
  ).some((value) => value.toLowerCase() === typed.toLowerCase());
  // Before anything is typed only the choice the cell holds is marked, so Tab and Enter pass by.
  const held =
    typed === '' || editing?.browsing === true
      ? suggestions.findIndex((option) => option.value.toLowerCase() === typed.toLowerCase())
      : -1;
  const first =
    typed === '' || editing?.browsing === true
      ? held
      : whole || suggestions[0]?.close === true
        ? -1
        : 0;
  const highlight = !menuOpen || !settled ? -1 : (picking ?? first);

  const [menuAt, setMenuAt] = useState<CSSProperties | null>(null);
  // A list longer than the menu scrolls along with the arrows.
  const menuRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (highlight !== -1)
      menuRef.current?.children[highlight]?.scrollIntoView?.({ block: 'nearest' });
  }, [highlight, menuAt]);

  const onEditKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (editing === null) return;
    const option = suggestions[highlight];
    const picked =
      option === undefined ? null : takeSuggestion(editing.value, option.value, multiple);
    // A cell that opened by itself still takes the sheet's own undo and Delete.
    if (editing.browsing && (event.ctrlKey || event.metaKey) && !event.altKey) {
      const key = event.key.toLowerCase();
      if (key === 'z' || key === 'y') {
        event.preventDefault();
        endEdit(null, null);
        if (key === 'y' || event.shiftKey) redo();
        else undo();
        return;
      }
    }
    switch (event.key) {
      case 'Delete':
        if (!editing.browsing) return;
        event.preventDefault();
        freshMenu();
        edit({ ...editing, value: '', browsing: false });
        return;
      case 'Enter': {
        event.preventDefault();
        if (picked !== null && multiple) {
          edit({ ...editing, value: `${picked}, `, browsing: false });
          freshMenu();
          return;
        }
        endEdit(picked ?? editing.value, { rows: event.shiftKey ? -1 : 1, cols: 0 });
        return;
      }
      case 'Tab':
        event.preventDefault();
        endEdit(picked ?? editing.value, {
          rows: 0,
          cols: event.shiftKey ? -1 : 1,
          open: true,
        });
        return;
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        if (menuOpen && !editing.browsing) setMenuClosed(true);
        else endEdit(null, null);
        return;
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        if (menuOpen) {
          const from = highlight === -1 && step === -1 ? 0 : highlight;
          setPicking((from + step + suggestions.length) % suggestions.length);
          return;
        }
        endEdit(editing.value, { rows: step, cols: 0 });
        return;
      }
      case 'ArrowLeft':
      case 'ArrowRight':
        // Started by typing, the arrows move on; started with Enter or F2, they move the caret.
        if (editing.typed) {
          event.preventDefault();
          endEdit(editing.value, { rows: 0, cols: event.key === 'ArrowRight' ? 1 : -1 });
        }
        return;
      default:
        return;
    }
  };

  // Where the suggestions open: under the cell being edited, or above it near the window's end,
  // over everything else.
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (editing === null || input === null || !menuOpen) {
      setMenuAt(null);
      return;
    }
    const rect = input.getBoundingClientRect();
    const above = window.innerHeight - rect.bottom < MENU_HEIGHT && rect.top > MENU_HEIGHT;
    setMenuAt({
      left: rect.left,
      minWidth: Math.max(rect.width, 200),
      ...(above ? { bottom: window.innerHeight - rect.top + 2 } : { top: rect.bottom + 2 }),
    });
  }, [editing, menuOpen]);

  const activeProblem = problems.get(rows[focus.row]?.id ?? '')?.[columns[focus.col]?.id ?? ''];
  const activeRowProblem = rowProblems.get(rows[focus.row]?.id ?? '');
  const cellId = (row: number, col: number): string => `${gridId}-${String(row)}-${String(col)}`;
  const focusShown = virtualizer.getVirtualItems().some((item) => item.index === focus.row);

  const speaks =
    activeProblem !== undefined || activeRowProblem !== undefined || aside !== undefined;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={testId}>
      <div
        ref={scrollRef}
        role="grid"
        data-takes-typing=""
        aria-label={label}
        aria-rowcount={rowCount + 1}
        aria-colcount={colCount}
        aria-multiselectable
        aria-activedescendant={
          focusShown && editing === null ? cellId(focus.row, focus.col) : undefined
        }
        tabIndex={0}
        onKeyDown={onKeyDown}
        onPaste={(event) => {
          if (editing !== null) return;
          event.preventDefault();
          paste(event.clipboardData.getData('text/plain'));
        }}
        onCopy={(event) => onCopy(event, false)}
        onCut={(event) => onCopy(event, true)}
        // A sheet keeps its columns' widths, as in Excel, and scrolls to the ones out of sight.
        data-scroll-x="sheet"
        className="group/sheet relative min-h-0 flex-1 overflow-auto border-y border-border bg-surface outline-none [scrollbar-gutter:stable]"
        data-testid={testId === undefined ? undefined : `${testId}.body`}
      >
        <div style={{ width: innerWidth, minWidth: '100%' }}>
          <div
            role="row"
            className="sticky top-0 z-20 grid h-10 border-b border-border bg-surface-alt"
            style={{ gridTemplateColumns: template, gridTemplateRows: '100%' }}
          >
            <div className="sticky left-0 z-10 bg-surface-alt" aria-hidden />
            {columns.map((column) => {
              const heading = (
                <div
                  role="columnheader"
                  className={clsx(
                    'flex min-w-0 flex-1 items-center border-l border-border px-3 text-small font-semibold',
                    column.readOnly === true ? 'text-text-muted' : 'text-text',
                    column.numeric === true && 'justify-end',
                  )}
                >
                  <OverflowText text={column.label} />
                </div>
              );
              return column.hint === undefined ? (
                <div key={column.id} className={headClass(column)} style={PIN(column)}>
                  {heading}
                </div>
              ) : (
                <Tooltip key={column.id} label={column.hint}>
                  <div className={clsx(headClass(column), 'cursor-help')} style={PIN(column)}>
                    {heading}
                  </div>
                </Tooltip>
              );
            })}
            <div className="border-l border-border" aria-hidden />
          </div>
          <div className="relative" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((item) => {
              const row = rows[item.index]!;
              const rowCells = problems.get(row.id);
              // A row that cannot be saved says so at its number, which stays in sight however
              // far the sheet is scrolled sideways.
              const cellProblem = Object.values(rowCells ?? {}).find((p) => p.tone === 'danger');
              const rowProblem = rowProblems.get(row.id) ?? cellProblem?.message;
              const spare = newRow === undefined || item.index === rowCount - 1;
              return (
                <div
                  key={row.id}
                  role="row"
                  aria-rowindex={item.index + 2}
                  className="group absolute left-0 top-0 grid w-full border-b border-border"
                  style={{
                    gridTemplateColumns: template,
                    // Cells as tall as their row, so their lines meet the rows above and below.
                    gridTemplateRows: '100%',
                    height: ROW_HEIGHT,
                    transform: `translateY(${String(item.start)}px)`,
                  }}
                  data-testid={
                    testId === undefined ? undefined : `${testId}.row.${String(item.index)}`
                  }
                >
                  <div
                    role="rowheader"
                    className={clsx(
                      'sticky left-0 z-10 flex items-center justify-between gap-1 border-r border-border pl-3 pr-1 text-small tabular',
                      rowProblem === undefined
                        ? 'bg-surface-alt text-text-muted'
                        : 'bg-danger-bg text-danger',
                    )}
                  >
                    {rowProblem === undefined ? (
                      <span aria-label={labels.row(item.index + 1)}>{item.index + 1}</span>
                    ) : (
                      <Tooltip label={rowProblem}>
                        <span className="inline-flex items-center gap-1">
                          <AlertCircle size={14} aria-hidden />
                          {item.index + 1}
                        </span>
                      </Tooltip>
                    )}
                    {spare || disabled ? null : (
                      <Tooltip label={labels.deleteRow} shortcut="Ctrl+−">
                        <button
                          type="button"
                          tabIndex={-1}
                          aria-label={`${labels.deleteRow} ${String(item.index + 1)}`}
                          onClick={() => deleteRows(item.index, item.index)}
                          // Over the end of a long row number, so the number never squeezes it.
                          className="absolute right-1 flex size-6 cursor-pointer items-center justify-center rounded-xs bg-surface-alt text-text-muted opacity-0 hover:bg-border hover:text-danger focus-visible:opacity-100 group-hover:opacity-100"
                          data-testid={
                            testId === undefined
                              ? undefined
                              : `${testId}.delete.${String(item.index)}`
                          }
                        >
                          <X size={14} aria-hidden />
                        </button>
                      </Tooltip>
                    )}
                  </div>
                  {columns.map((column, col) => {
                    const value = row.cells[column.id] ?? '';
                    const isFocus = focus.row === item.index && focus.col === col;
                    const inBlock = inBounds(bounds, item.index, col);
                    const problem = rowCells?.[column.id];
                    const isEditing =
                      editing !== null && editing.row === item.index && editing.col === col;
                    const choices = hasChoices(column);
                    const placeholder = value === '' ? column.placeholder?.(row) : undefined;
                    return (
                      <div
                        key={column.id}
                        id={cellId(item.index, col)}
                        role="gridcell"
                        aria-selected={inBlock}
                        aria-readonly={column.readOnly === true || undefined}
                        aria-invalid={problem?.tone === 'danger' || undefined}
                        title={problem?.message ?? (value.length > 24 ? value : undefined)}
                        data-grid-cell={`${String(item.index)}:${String(col)}`}
                        data-testid={
                          testId === undefined
                            ? undefined
                            : `${testId}.cell.${String(item.index)}.${column.id}`
                        }
                        onMouseDown={(event) => {
                          if (event.button !== 0) return;
                          if (isEditing) return;
                          event.preventDefault();
                          if (editingRef.current !== null) endEdit(editingRef.current.value, null);
                          scrollRef.current?.focus({ preventScroll: true });
                          const pos = { row: item.index, col };
                          setSelection((current) =>
                            event.shiftKey
                              ? { anchor: current.anchor, focus: pos }
                              : { anchor: pos, focus: pos },
                          );
                          revealColumn(col);
                          setDragging(true);
                        }}
                        onDoubleClick={() => {
                          if (!isEditing) startEdit();
                        }}
                        onClick={(event) => {
                          if (isEditing || disabled || event.shiftKey || !choices) return;
                          openCell(item.index, col, true);
                        }}
                        style={PIN(column)}
                        className={clsx(
                          'group/cell flex min-w-0 items-center border-l border-border px-3 text-body',
                          column.pinned === true ? 'sticky' : 'relative',
                          column.pinned === true && !isFocus && PIN_EDGE,
                          column.numeric === true && 'justify-end tabular',
                          column.readOnly === true ? 'bg-surface-alt text-text-muted' : 'text-text',
                          column.pinned === true &&
                            column.readOnly !== true &&
                            (!inBlock || isFocus) &&
                            problem?.tone !== 'danger' &&
                            'bg-surface',
                          inBlock && !isFocus && 'bg-info-bg',
                          problem?.tone === 'danger' && 'bg-danger-bg',
                          isFocus && column.pinned !== true && 'z-[1]',
                          // The selected cell is where the sheet's keyboard focus shows: blue
                          // while it has it, thin and grey while the focus is elsewhere.
                          isFocus &&
                            'shadow-[inset_0_0_0_1px_var(--b-text-muted)] group-focus-within/sheet:shadow-[inset_0_0_0_2px_var(--b-primary)]',
                        )}
                      >
                        {isEditing ? (
                          <input
                            ref={inputRef}
                            autoFocus
                            aria-label={`${column.label} ${labels.row(item.index + 1)}`}
                            role={choices ? 'combobox' : undefined}
                            aria-expanded={choices ? menuOpen : undefined}
                            aria-controls={choices && menuOpen ? menuId : undefined}
                            aria-activedescendant={
                              highlight === -1 ? undefined : `${menuId}-${String(highlight)}`
                            }
                            // Typing takes the place of the choice held, or adds to a list.
                            onFocus={(event) => {
                              if (!editing.browsing) return;
                              const end = event.target.value.length;
                              event.target.setSelectionRange(multiple ? end : 0, end);
                            }}
                            value={editing.value}
                            maxLength={column.maxLength}
                            placeholder={choices ? placeholder : undefined}
                            inputMode={column.numeric === true ? 'numeric' : undefined}
                            onChange={(event) => {
                              freshMenu();
                              edit({ ...editing, value: event.target.value, browsing: false });
                            }}
                            onKeyDown={onEditKeyDown}
                            onCopy={(event) => {
                              // A cell that only opened its choices copies what it holds.
                              if (!editing.browsing) return;
                              event.preventDefault();
                              event.clipboardData.setData('text/plain', value);
                            }}
                            onBlur={() => endEdit(editingRef.current?.value ?? null, null)}
                            onPaste={(event) => {
                              // A block from a sheet goes into the cells, not into this one box.
                              const text = event.clipboardData.getData('text/plain');
                              const block = /[\t\n]/.test(text.replace(/\r?\n$/, ''));
                              if (!block && !editing.browsing) return;
                              event.preventDefault();
                              endEdit(null, null);
                              paste(text);
                            }}
                            className={clsx(
                              'absolute inset-0 h-full w-full bg-surface px-3 text-body text-text outline-none placeholder:text-text-muted shadow-[inset_0_0_0_2px_var(--b-primary)]',
                              column.numeric === true && 'text-right tabular',
                              choices && 'pr-8',
                            )}
                            data-testid={testId === undefined ? undefined : `${testId}.input`}
                          />
                        ) : placeholder !== undefined && placeholder !== '' ? (
                          <OverflowText text={placeholder} className="text-text-muted" />
                        ) : (
                          <OverflowText text={value} />
                        )}
                        {choices && !disabled ? (
                          <ChevronDown
                            size={16}
                            aria-hidden
                            className={clsx(
                              'pointer-events-none -mr-1 ml-auto shrink-0 group-hover/cell:text-text-muted',
                              isFocus ? 'text-text-muted' : 'text-text-disabled',
                              isEditing && 'z-[1]',
                            )}
                          />
                        ) : null}
                        {problem === undefined || isEditing ? null : (
                          <span
                            aria-hidden
                            className={clsx(
                              'absolute right-0 top-0 size-0 border-l-[8px] border-t-[8px] border-l-transparent',
                              problem.tone === 'danger' ? 'border-t-danger' : 'border-t-warning',
                            )}
                          />
                        )}
                      </div>
                    );
                  })}
                  <div className="border-l border-border" aria-hidden />
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {menuAt === null || editing === null ? null : (
        <ul
          ref={menuRef}
          id={menuId}
          role="listbox"
          aria-label={editingColumn?.label}
          className="fixed z-50 max-h-[227px] overflow-y-auto rounded-sm border border-border bg-surface py-1 shadow-lg"
          style={menuAt}
          data-testid={testId === undefined ? undefined : `${testId}.suggestions`}
        >
          {suggestions.map((option, index) => (
            <li
              key={option.value}
              id={`${menuId}-${String(index)}`}
              role="option"
              aria-selected={index === highlight}
              onMouseDown={(event) => {
                event.preventDefault();
                const value = takeSuggestion(editing.value, option.value, multiple);
                if (multiple) {
                  edit({ ...editing, value: `${value}, `, browsing: false });
                  freshMenu();
                  inputRef.current?.focus();
                } else {
                  endEdit(value, null);
                }
              }}
              // Only a mouse that moves: a menu opening under a resting one keeps its first pick. In
              // one that opened by itself, passing over a choice is not picking it for Tab.
              onMouseMove={(event) => {
                if (typed === '' || editing.browsing) return;
                if (event.movementX !== 0 || event.movementY !== 0) setPicking(index);
              }}
              className={clsx(
                'flex cursor-pointer items-baseline justify-between gap-4 whitespace-nowrap px-3 py-1.5 text-body text-text',
                index === highlight ? 'bg-info-bg' : 'hover:bg-surface-alt',
              )}
            >
              {option.label ?? option.value}
              {option.caption === undefined ? null : (
                <span className="text-small text-text-muted">{option.caption}</span>
              )}
              {index === held ? (
                <Check size={16} aria-hidden className="shrink-0 self-center text-primary" />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {/* A cell's or row's problem, and the aside; nothing while all is well. */}
      <p
        role="status"
        aria-live="polite"
        className={clsx(
          // The line under the grid speaks only when there is something to say.
          !speaks && 'sr-only',
          'flex min-h-9 items-center gap-4 px-6 py-2 text-small',
          activeProblem?.tone === 'danger' || (activeProblem === undefined && activeRowProblem)
            ? 'text-danger'
            : activeProblem?.tone === 'warning'
              ? 'text-text'
              : 'text-text-muted',
        )}
        data-testid={testId === undefined ? undefined : `${testId}.status`}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {activeProblem !== undefined ? (
            <>
              <AlertCircle
                size={14}
                aria-hidden
                className={activeProblem.tone === 'danger' ? 'text-danger' : 'text-warning'}
              />
              <span>
                <span className="font-semibold">
                  {labels.where(focus.row + 1, columns[focus.col]?.label ?? '')}
                </span>
                {': '}
                {activeProblem.message}
              </span>
            </>
          ) : activeRowProblem !== undefined ? (
            <>
              <AlertCircle size={14} aria-hidden />
              <span>
                <span className="font-semibold">{labels.row(focus.row + 1)}</span>
                {': '}
                {activeRowProblem}
              </span>
            </>
          ) : null}
        </span>
        {aside === undefined ? null : <span className="shrink-0">{aside}</span>}
      </p>
    </div>
  );
}
