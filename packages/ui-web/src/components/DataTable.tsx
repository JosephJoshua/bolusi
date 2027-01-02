// A data table for long working lists: sticky sortable headers, only the visible rows rendered,
// one selected row driven by mouse or arrow keys, Enter to act on it, and more rows loaded as the
// end scrolls into view. Columns size themselves with CSS grid tracks, so a column can give way
// when a detail pane opens beside the table.
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table';
import { t } from '@bolusi/i18n';
import { useVirtualizer } from '@tanstack/react-virtual';
import { clsx } from 'clsx';
import { ArrowDown, ArrowUp, Check, ChevronsUpDown, CloudOff, Minus } from 'lucide-react';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';

import { useBoxWidth } from './box-width.js';
import { FreshGlow } from './FreshGlow.js';
import { useDataArriving, useDataStalled } from '@bolusi/ui/arrival';
import { Skeleton, StatePanel } from './States.js';

declare module '@tanstack/react-table' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData, TValue> {
    /** The CSS grid track, such as `minmax(160px, 2fr)` or `120px`. */
    readonly track: string;
    /**
     * `end` for numbers, amounts and counts: set right with the heading over them, so digits line
     * up by place value (docs/design-guide.md). Never centred.
     */
    readonly align?: 'start' | 'end';
    /** Words or a chip right after a column of numbers: set in a little, so the two read apart. */
    readonly afterNumbers?: boolean;
    /**
     * When the table is too narrow for every column's minimum width, columns with a `fold` give
     * way, lowest first; columns sharing a level go together; columns without one always stay.
     */
    readonly fold?: number;
  }
}

const ROW_PADDING = 48; // px-6 on both sides
const COLUMN_GAP = 12; // gap-x-3

/** The smallest width a grid track can take: its fixed size, or the minimum of its `minmax`. */
function trackMinimum(track: string): number {
  const match = /^(?:minmax\()?(\d+)px/.exec(track);
  return match === null ? 0 : Number(match[1]);
}

/** The foldable columns to hide so the rest fit in `width`, lowest `fold` first, equal levels together. */
export function foldColumns(
  columns: readonly {
    readonly id: string;
    readonly track: string;
    readonly fold?: number | undefined;
  }[],
  width: number,
): string[] {
  if (width <= 0) return [];
  const needed = (shown: readonly { readonly track: string }[]): number =>
    shown.reduce((sum, column) => sum + trackMinimum(column.track), 0) +
    COLUMN_GAP * Math.max(0, shown.length - 1) +
    ROW_PADDING;
  let shown = [...columns];
  const folded: string[] = [];
  const order = columns
    .filter((column) => column.fold !== undefined)
    .sort((a, b) => (a.fold ?? 0) - (b.fold ?? 0));
  // Columns sharing a `fold` level go together, so parts of one sum never show without the rest.
  const levels = [...new Set(order.map((column) => column.fold))];
  for (const level of levels) {
    if (needed(shown) <= width) break;
    const group = order.filter((column) => column.fold === level).map((column) => column.id);
    shown = shown.filter((candidate) => !group.includes(candidate.id));
    folded.push(...group);
  }
  return folded;
}

/** How far past its minimum a flexible column may grow, per `fr`, before the rest is left over. */
const GROWTH_PER_FR = 80;
/** Room left over up to this share of the table is given out too, so the last column ends at the edge. */
const SPARE_SHARE = 1 / 4;

/**
 * The grid template for `width`: a flexible track (`minmax(160px, 2fr)`, `1fr`) grows from its
 * minimum by its share of the room, but no further than `GROWTH_PER_FR` per `fr`. On a wide screen
 * the room past that stays after the last column, so a row's facts sit together instead of spread
 * hundreds of pixels apart. Each grown track keeps its minimum, so a column sized by its content
 * (`auto`) can still take room back from them. A little left over is no reason to end the last column
 * short of the table's edge: only when much is left do the columns stop at their cap. Where even the
 * minimums are too wide, the flexible tracks give up the difference, so no column leaves the table.
 */
export function fitTracks(tracks: readonly string[], width: number): string {
  const flexible = tracks.map((track) => {
    const match = /^(?:minmax\((\d+)px,\s*)?([\d.]+)fr\)?$/.exec(track.trim());
    return match === null ? null : { min: Number(match[1] ?? 0), fr: Number(match[2]) };
  });
  if (width <= 0 || flexible.every((track) => track === null)) return tracks.join(' ');
  const room =
    width -
    ROW_PADDING -
    COLUMN_GAP * Math.max(0, tracks.length - 1) -
    tracks.reduce((sum, track) => sum + trackMinimum(track), 0);
  if (room < 0) {
    const minimums = flexible.reduce((sum, track) => sum + (track?.min ?? 0), 0);
    const share = minimums > 0 ? Math.max(0, 1 + room / minimums) : 0;
    return tracks
      .map((track, i) => {
        const flex = flexible[i];
        return flex === null || flex === undefined
          ? track
          : `minmax(0, ${String(Math.floor(flex.min * share))}px)`;
      })
      .join(' ');
  }
  const frs = flexible.reduce((sum, track) => sum + (track?.fr ?? 0), 0);
  // Every column's cap is in proportion to its `fr`, so they all reach it together.
  const fills = room - frs * GROWTH_PER_FR <= width * SPARE_SHARE;
  const perFr = frs > 0 ? Math.max(0, fills ? room / frs : GROWTH_PER_FR) : 0;
  return tracks
    .map((track, i) => {
      const flex = flexible[i];
      if (flex === null || flex === undefined) return track;
      return `minmax(${String(flex.min)}px, ${String(Math.floor(flex.min + perFr * flex.fr))}px)`;
    })
    .join(' ');
}

export type { ColumnDef, SortingState };

export interface DataTableProps<T> {
  readonly rows: readonly T[];
  readonly columns: readonly ColumnDef<T, unknown>[];
  readonly getRowId: (row: T) => string;
  /** Column ids to leave out, such as the ones a detail pane has no room for. */
  readonly hiddenColumns?: readonly string[];
  readonly selectedId: string | null;
  readonly onSelect: (row: T) => void;
  /** Enter or a double click on a row. */
  readonly onActivate?: ((row: T) => void) | undefined;
  /** A single click (and Space) activates the row too, as in a list ticked off one row at a time. */
  readonly activateOnClick?: boolean | undefined;
  /**
   * Whether headers sort the rows. Off for a list loaded page by page: sorting here would order
   * only the pages loaded so far.
   */
  readonly sortable?: boolean;
  readonly sorting?: SortingState;
  readonly onSortingChange?: (sorting: SortingState) => void;
  /**
   * The rows arrive already sorted (by the query, across every page); the headers only say which
   * order to ask for. Columns opt out with `enableSorting: false`.
   */
  readonly manualSorting?: boolean;
  /** Changing it scrolls back to the first row, such as on a new page of results. */
  readonly scrollKey?: string | undefined;
  readonly onEndReached?: (() => void) | undefined;
  readonly loading?: boolean;
  /** Shown in place of rows when there are none (and not loading). */
  readonly empty?: ReactNode;
  readonly rowHeight?: number;
  /**
   * `start` sets every cell on the row's first line, for rows of several lines: a value then sits
   * level with the title it belongs to, not in the middle of the row.
   */
  readonly rowAlign?: 'center' | 'start';
  /** A heading across the table over a row that starts a group; null for the rest. */
  readonly rowHeading?: ((row: T) => ReactNode) | undefined;
  /** The table's accessible name. */
  readonly label: string;
  readonly testId?: string | undefined;
  /** The focusable body, so a page can hand focus back to the table (after closing a pane). */
  readonly bodyRef?: RefObject<HTMLDivElement | null> | undefined;
  /** Told which columns the width leaves out, so a column menu can say they do not fit. */
  readonly onFoldedChange?: ((ids: readonly string[]) => void) | undefined;
  /**
   * Rows ticked for a bulk action: a box leads each row and the header ticks every loaded row.
   * Shift-click ticks a range; Space ticks the selected row. Left out, the table has no boxes.
   */
  readonly checks?: TableChecks<T> | undefined;
}

export interface TableChecks<T> {
  readonly ids: ReadonlySet<string>;
  readonly onChange: (ids: ReadonlySet<string>) => void;
  /** What a row's box is called for a screen reader ("Pilih K7Q-0011"). */
  readonly rowLabel: (row: T) => string;
  /** What the header box is called ("Pilih semua"). */
  readonly allLabel: string;
}

const CHECK_COLUMN = '__check';

function Box({
  checked,
  mixed = false,
  label,
  onToggle,
  testId,
}: {
  readonly checked: boolean;
  readonly mixed?: boolean;
  readonly label: string;
  readonly onToggle: (event: React.MouseEvent<HTMLInputElement>) => void;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  return (
    // The input fills the whole cell so the click target meets the floor; the box is drawn under it.
    <span className="relative -m-2 flex size-8 items-center justify-center">
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        ref={(input) => {
          if (input !== null) input.indeterminate = mixed;
        }}
        onChange={() => undefined}
        onClick={(event) => {
          event.stopPropagation();
          onToggle(event);
        }}
        data-testid={testId}
        className="peer absolute inset-0 m-0 size-full cursor-pointer opacity-0"
      />
      <span
        aria-hidden
        className={`pointer-events-none flex size-4 items-center justify-center rounded-xs border peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-focus-visible:ring-offset-1 ${
          checked || mixed
            ? 'border-primary bg-primary text-on-primary'
            : 'border-text-muted bg-surface'
        }`}
      >
        {mixed ? (
          <Minus className="size-3" strokeWidth={3} />
        ) : checked ? (
          <Check className="size-3" strokeWidth={3} />
        ) : null}
      </span>
    </span>
  );
}

const SKELETON_ROWS = 8;
const NO_HIDDEN_COLUMNS: readonly string[] = [];

export function DataTable<T>({
  rows,
  columns,
  getRowId,
  hiddenColumns = NO_HIDDEN_COLUMNS,
  selectedId,
  onSelect,
  onActivate,
  activateOnClick = false,
  sortable = true,
  sorting: sortingProp,
  onSortingChange,
  manualSorting = false,
  scrollKey,
  onEndReached,
  loading = false,
  empty,
  rowHeight = 60,
  rowAlign = 'center',
  rowHeading,
  label,
  testId,
  bodyRef,
  onFoldedChange,
  checks,
}: DataTableProps<T>): React.JSX.Element {
  const [ownSorting, setOwnSorting] = useState<SortingState>([]);
  const frameRef = useRef<HTMLDivElement>(null);
  const width = useBoxWidth(frameRef);
  const boxed = checks !== undefined;
  const allColumns = useMemo(
    (): readonly ColumnDef<T, unknown>[] =>
      boxed
        ? [{ id: CHECK_COLUMN, enableSorting: false, meta: { track: '16px' } }, ...columns]
        : columns,
    [columns, boxed],
  );
  const folded = useMemo(
    () =>
      foldColumns(
        allColumns
          .filter((column) => column.id !== undefined && !hiddenColumns.includes(column.id))
          .map((column) => ({
            id: column.id!,
            track: column.meta?.track ?? '',
            fold: column.meta?.fold,
          })),
        width,
      ),
    [allColumns, hiddenColumns, width],
  );
  // Only a change in which columns fold is news; the callback may be a fresh closure each render.
  const onFoldedRef = useRef(onFoldedChange);
  onFoldedRef.current = onFoldedChange;
  const foldedKey = folded.join(' ');
  useEffect(() => {
    onFoldedRef.current?.(foldedKey === '' ? [] : foldedKey.split(' '));
  }, [foldedKey]);
  const sorting = sortingProp ?? ownSorting;
  const table = useReactTable<T>({
    data: rows as T[],
    columns: allColumns as ColumnDef<T, unknown>[],
    getRowId: (row) => getRowId(row),
    state: {
      sorting,
      columnVisibility: Object.fromEntries([...hiddenColumns, ...folded].map((id) => [id, false])),
    },
    onSortingChange: (updater) => {
      const next = typeof updater === 'function' ? updater(sorting) : updater;
      if (onSortingChange === undefined) setOwnSorting(next);
      else onSortingChange(next);
    },
    getCoreRowModel: getCoreRowModel(),
    ...(manualSorting ? { manualSorting: true } : { getSortedRowModel: getSortedRowModel() }),
    enableSorting: sortable,
    // A server-sorted column goes ascending, descending, then back to the list's own order.
    enableSortingRemoval: true,
  });

  const visibleColumns = table.getVisibleLeafColumns();
  const template = fitTracks(
    visibleColumns.map((column) => column.columnDef.meta?.track ?? '1fr'),
    width,
  );
  const modelRows = table.getRowModel().rows;
  // A new PC's first sync is still bringing the rows: an empty table then is loading, not news.
  const arriving = useDataArriving();
  const stalled = useDataStalled();

  const ownScrollRef = useRef<HTMLDivElement>(null);
  const scrollRef = bodyRef ?? ownScrollRef;
  // The rows' ids, so the focused body can name the selected row to screen readers.
  const rowIdPrefix = useId();
  const virtualizer = useVirtualizer({
    count: modelRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    // A measured height belongs to its row, not to its place: rows that move up bring their own.
    getItemKey: (index) => modelRows[index]?.id ?? index,
    // Never shorter than rowHeight: the row's min height (and what an unmeasured row is taken as).
    measureElement: (element) => Math.max(rowHeight, element.getBoundingClientRect().height),
    overscan: 8,
  });
  const items = virtualizer.getVirtualItems();
  useEffect(() => {
    const body = scrollRef.current;
    if (scrollKey !== undefined && body !== null) body.scrollTop = 0;
  }, [scrollKey, scrollRef]);

  // Ask for more once the last rendered row is within a screen of the end.
  const lastIndex = items[items.length - 1]?.index ?? -1;
  const endReached = useRef(onEndReached);
  endReached.current = onEndReached;
  useEffect(() => {
    if (lastIndex >= 0 && lastIndex >= modelRows.length - 10) endReached.current?.();
  }, [lastIndex, modelRows.length]);

  const selectedIndex = modelRows.findIndex((row) => row.id === selectedId);
  const move = (index: number): void => {
    // The position on screen, which sorting makes different from the row's place in `rows`.
    const position = Math.max(0, Math.min(modelRows.length - 1, index));
    const row = modelRows[position];
    if (row === undefined) return;
    onSelect(row.original);
    virtualizer.scrollToIndex(position, { align: 'auto' });
  };
  // Ticking: one row, a range from the last one ticked (Shift), or every loaded row.
  const anchor = useRef<number | null>(null);
  const tick = (position: number, range: boolean): void => {
    if (checks === undefined) return;
    const row = modelRows[position];
    if (row === undefined) return;
    const next = new Set(checks.ids);
    const on = !next.has(row.id);
    const from = range && anchor.current !== null ? Math.min(anchor.current, position) : position;
    const to = range && anchor.current !== null ? Math.max(anchor.current, position) : position;
    for (const each of modelRows.slice(from, to + 1)) {
      if (on) next.add(each.id);
      else next.delete(each.id);
    }
    anchor.current = position;
    checks.onChange(next);
  };
  const tickedCount =
    checks === undefined ? 0 : modelRows.filter((row) => checks.ids.has(row.id)).length;
  const tickAll = (): void => {
    if (checks === undefined) return;
    anchor.current = null;
    checks.onChange(
      tickedCount === modelRows.length ? new Set() : new Set(modelRows.map((row) => row.id)),
    );
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const page = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 0) / rowHeight) - 1);
    const steps: Record<string, number> = {
      ArrowDown: 1,
      ArrowUp: -1,
      PageDown: page,
      PageUp: -page,
    };
    if (event.key in steps) {
      event.preventDefault();
      move(selectedIndex < 0 ? 0 : selectedIndex + steps[event.key]!);
    } else if (event.key === 'Home') {
      event.preventDefault();
      move(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      move(modelRows.length - 1);
    } else if (event.key === ' ' && checks !== undefined && selectedIndex >= 0) {
      event.preventDefault();
      tick(selectedIndex, event.shiftKey);
    } else if (
      (event.key === 'Enter' || (activateOnClick && event.key === ' ')) &&
      selectedIndex >= 0
    ) {
      event.preventDefault();
      onActivate?.(modelRows[selectedIndex]!.original);
    }
  };

  return (
    <div
      role="grid"
      aria-label={label}
      aria-rowcount={modelRows.length + 1}
      data-testid={testId}
      ref={frameRef}
      className="flex min-h-0 flex-1 flex-col"
    >
      {/* The columns are sized from the table's whole width, so they line up with the rows and end
          on the page's right edge whether or not a scrollbar stands in the rows' right padding. */}
      <div role="rowgroup" className="shrink-0 overflow-hidden border-y border-border">
        {table.getHeaderGroups().map((group) => (
          <div
            key={group.id}
            role="row"
            className="grid items-center justify-start gap-x-3 bg-surface-alt px-6"
            style={{ gridTemplateColumns: template }}
          >
            {group.headers.map((header) => {
              const sortable = header.column.getCanSort();
              const direction = header.column.getIsSorted();
              const end = header.column.columnDef.meta?.align === 'end';
              const title = flexRender(header.column.columnDef.header, header.getContext());
              const arrow =
                direction === 'asc' ? (
                  <ArrowUp size={14} aria-hidden />
                ) : direction === 'desc' ? (
                  <ArrowDown size={14} aria-hidden />
                ) : (
                  <ChevronsUpDown
                    size={14}
                    aria-hidden
                    className="opacity-0 group-hover:opacity-60"
                  />
                );
              if (header.column.id === CHECK_COLUMN && checks !== undefined) {
                return (
                  <div key={header.id} role="columnheader" className="flex h-10 items-center">
                    <Box
                      checked={modelRows.length > 0 && tickedCount === modelRows.length}
                      mixed={tickedCount > 0 && tickedCount < modelRows.length}
                      label={checks.allLabel}
                      onToggle={tickAll}
                      testId={testId === undefined ? undefined : `${testId}.checkAll`}
                    />
                  </div>
                );
              }
              return (
                <div
                  key={header.id}
                  role="columnheader"
                  aria-sort={
                    direction === 'asc'
                      ? 'ascending'
                      : direction === 'desc'
                        ? 'descending'
                        : undefined
                  }
                  className={clsx(
                    'flex h-10 min-w-0 items-center',
                    end && 'justify-end',
                    header.column.columnDef.meta?.afterNumbers === true && 'pl-3',
                  )}
                >
                  {sortable ? (
                    <button
                      type="button"
                      onClick={header.column.getToggleSortingHandler()}
                      className={clsx(
                        'group -mx-1 inline-flex h-8 cursor-pointer items-center gap-1 rounded-xs px-1 text-small font-semibold hover:bg-black/5',
                        direction === false ? 'text-text-muted' : 'text-text',
                      )}
                    >
                      {/* A number's heading ends where its figures end, so its arrow leads. */}
                      {end ? arrow : null}
                      {title}
                      {end ? null : arrow}
                    </button>
                  ) : (
                    <span className="text-small font-semibold text-text-muted">{title}</span>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <div
        ref={scrollRef}
        role="rowgroup"
        tabIndex={0}
        // Only a row in the rendered window can be named; one scrolled away is not in the page.
        aria-activedescendant={
          items.some((item) => item.index === selectedIndex)
            ? `${rowIdPrefix}${String(selectedIndex)}`
            : undefined
        }
        onKeyDown={onKeyDown}
        // A note over the list leaves room to scroll the last rows clear of it.
        className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden [body:has([data-toasts=shown])_&]:pb-16 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset"
      >
        {!loading && arriving && stalled && modelRows.length === 0 ? (
          <StatePanel
            icon={CloudOff}
            title={t('sync.firstSync.stalled')}
            hint={t('sync.firstSync.stalledHint')}
          />
        ) : (loading || arriving) && modelRows.length === 0 ? (
          Array.from({ length: SKELETON_ROWS }, (_, index) => (
            <div
              key={index}
              aria-hidden
              className="grid items-center justify-start gap-x-3 border-b border-border pl-6"
              style={{ gridTemplateColumns: template, height: rowHeight }}
            >
              {visibleColumns.map((column) => (
                <Skeleton key={column.id} className="h-4 w-3/4" />
              ))}
            </div>
          ))
        ) : modelRows.length === 0 ? (
          empty
        ) : (
          // Clipped at the scrollbar the rows run under, or focusing one would scroll them sideways.
          <div style={{ height: virtualizer.getTotalSize() }} className="relative overflow-x-clip">
            {items.map((item) => {
              const row = modelRows[item.index]!;
              const selected = row.id === selectedId;
              const ticked = checks?.ids.has(row.id) === true;
              const heading = rowHeading?.(row.original) ?? null;
              return (
                <div
                  key={row.id}
                  // Measured: a row whose content is taller than rowHeight (a long name over
                  // several chips) grows instead of spilling over the next row.
                  ref={virtualizer.measureElement}
                  data-index={item.index}
                  role="row"
                  id={`${rowIdPrefix}${String(item.index)}`}
                  aria-rowindex={item.index + 2}
                  aria-selected={selected}
                  data-testid={testId === undefined ? undefined : `${testId}.row.${row.id}`}
                  onClick={(event) => {
                    onSelect(row.original);
                    // A double click sends a second click (detail 2): one activation, not two.
                    if (activateOnClick && event.detail <= 1) onActivate?.(row.original);
                  }}
                  onDoubleClick={activateOnClick ? undefined : () => onActivate?.(row.original)}
                  className={clsx(
                    'absolute left-0 grid cursor-pointer justify-start gap-x-3 border-b border-border px-6 transition-colors',
                    rowAlign === 'start' ? 'items-start py-3' : 'items-center py-2',
                    selected || ticked ? 'bg-info-bg' : 'hover:bg-surface-alt',
                  )}
                  style={{
                    gridTemplateColumns: template,
                    // The table's whole width, scrollbar included, as the header has: it stands in
                    // the row's right padding.
                    width: width > 0 ? width : '100%',
                    minHeight: rowHeight,
                    transform: `translateY(${String(item.start)}px)`,
                  }}
                >
                  <FreshGlow id={row.id} />
                  {selected ? (
                    <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-primary" />
                  ) : null}
                  {heading === null ? null : (
                    <div
                      className={clsx(
                        '-mx-6 cursor-default bg-surface-alt px-6 py-2 [grid-column:1/-1]',
                        // The row under it keeps the room it has under a divider.
                        rowAlign === 'start' ? '-mt-3 mb-3' : '-mt-2 mb-2',
                      )}
                      onClick={(event) => event.stopPropagation()}
                      onDoubleClick={(event) => event.stopPropagation()}
                    >
                      {heading}
                    </div>
                  )}
                  {row.getVisibleCells().map((cell) =>
                    cell.column.id === CHECK_COLUMN && checks !== undefined ? (
                      <div
                        key={cell.id}
                        role="gridcell"
                        // On a top-aligned row the box sits on the first line's middle.
                        className={clsx('flex items-center', rowAlign === 'start' && 'h-6')}
                      >
                        <Box
                          checked={ticked}
                          label={checks.rowLabel(row.original)}
                          onToggle={(event) => tick(item.index, event.shiftKey)}
                          testId={testId === undefined ? undefined : `${testId}.check.${row.id}`}
                        />
                      </div>
                    ) : (
                      <div
                        key={cell.id}
                        role="gridcell"
                        className={clsx(
                          'min-w-0',
                          cell.column.columnDef.meta?.align === 'end' &&
                            'justify-self-end text-right tabular',
                          cell.column.columnDef.meta?.afterNumbers === true && 'pl-3',
                        )}
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </div>
                    ),
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
