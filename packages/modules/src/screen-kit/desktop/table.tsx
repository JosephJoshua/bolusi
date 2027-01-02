// Every PC list's table: a toolbar of filters with "Hapus semua filter" and the column chooser, the
// table itself sorted from its headers, and the footer that pages it. A page supplies its columns,
// its facets and the rows of the current page; this owns how they behave, so every list searches,
// filters, sorts, pages and hides columns the same way (servisan, Barang, Belanja, Kas…).
import { formatDay, formatNumber, t } from '@bolusi/i18n';
import { storeTime } from '@bolusi/schemas';
import { FuzzyIndex, type Synonyms } from '@bolusi/core';
import {
  Button,
  ColumnsMenu,
  DataTable,
  DayRangeFilter,
  OptionsFilter,
  Pagination,
  StatePanel,
  ToolbarAction,
  type ColumnDef,
  type TableChecks,
  type FilterOption,
} from '@bolusi/ui-web';
import { FileDown, FilterX, Printer, SearchX } from 'lucide-react';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';

import { DAY_PRESETS, presetRange, type DayRange } from '../days.js';
import { useListDownload } from '../download.js';
import type { ListDownload } from '../sheet.js';
import { useShopSynonyms } from '../shop-words.js';
import { changeView, pageCount, PAGE_SIZES, type TableView } from '../table-view.js';

/** Filter options matching typed text, best first, with the app's typo-tolerant search. */
export function fuzzyOptions(
  options: readonly FilterOption[],
  text: string,
  synonyms: Synonyms,
): FilterOption[] {
  const index = new FuzzyIndex(
    options.map((option, rank) => ({ id: option.value, text: [option.label], rank: -rank })),
  );
  const byValue = new Map(options.map((option) => [option.value, option]));
  return index.search(text, options.length, synonyms).map((hit) => byValue.get(hit.id)!);
}

const filterLabels = () => ({
  clear: t('core.table.filter.clear'),
  search: t('core.table.filter.search'),
  noMatches: t('core.table.filter.noMatches'),
});

/** A facet of several choices (status, supplier, category), searchable once it is long. */
export function ChoiceFacet({
  label,
  options,
  selected,
  onChange,
  testId,
}: {
  readonly label: string;
  readonly options: readonly FilterOption[];
  readonly selected: readonly string[];
  readonly onChange: (selected: string[]) => void;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  const synonyms = useShopSynonyms();
  return (
    <OptionsFilter
      label={label}
      options={options}
      selected={selected}
      onChange={onChange}
      summarize={(count) => t('core.table.filter.chosen', { count })}
      labels={filterLabels()}
      match={(choices, text) => fuzzyOptions(choices, text, synonyms)}
      testId={testId}
    />
  );
}

function dayText(day: string): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  return formatDay(storeTime(year, month, date));
}

/** A date facet (received, paid, ordered) with the usual quick choices. */
export function DayFacet({
  label,
  value,
  onChange,
  now,
  testId,
}: {
  readonly label: string;
  readonly value: DayRange | null;
  readonly onChange: (value: DayRange | null) => void;
  /** The clock the quick choices count from. */
  readonly now: number;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  return (
    <DayRangeFilter
      label={label}
      value={value}
      presets={DAY_PRESETS.map((preset) => ({
        key: preset,
        label: t(`core.table.filter.${preset}`),
        range: presetRange(preset, now),
      }))}
      onChange={onChange}
      summarize={(range) =>
        range.from !== null && range.to !== null
          ? t('core.table.filter.range', { from: dayText(range.from), to: dayText(range.to) })
          : range.from !== null
            ? t('core.table.filter.since', { from: dayText(range.from) })
            : t('core.table.filter.until', { to: dayText(range.to!) })
      }
      labels={{
        clear: t('core.table.filter.clear'),
        from: t('core.table.filter.from'),
        to: t('core.table.filter.to'),
        previous: t('core.datePicker.previous'),
        next: t('core.datePicker.next'),
        pickStart: t('core.datePicker.choose'),
        pickEnd: t('core.datePicker.pickEnd'),
      }}
      say={(at) => formatDay(at, now)}
      now={now}
      testId={testId}
    />
  );
}

/** A list's own words for a search that finds nothing, with the one step that helps ("Tambah barang"). */
export interface NotFoundCopy {
  readonly title: string;
  readonly action?: ReactNode;
}

/** What a list says when filters or a search leave nothing, with the way back. */
export function NarrowedEmpty({
  filtered,
  onReset,
  notFound,
}: {
  readonly filtered: boolean;
  readonly onReset: () => void;
  readonly notFound?: NotFoundCopy | undefined;
}): React.JSX.Element {
  return filtered ? (
    <StatePanel
      icon={FilterX}
      title={t('core.table.filter.empty')}
      action={<Button label={t('core.table.filter.reset')} onClick={onReset} />}
    />
  ) : (
    <StatePanel
      icon={SearchX}
      title={notFound?.title ?? t('core.table.noMatches')}
      action={notFound?.action}
    />
  );
}

export interface TableFrameProps<T, V extends TableView<unknown>> {
  /** The list's view; a page may keep more in it (the servisan board's queue). */
  readonly view: V;
  readonly onViewChange: (view: V) => void;
  /** The rows on the view's page, sorted and narrowed already. */
  readonly rows: readonly T[];
  /** Every row the view lets through, on all pages; null while the first read runs. */
  readonly total: number | null;
  /**
   * True while rows from an earlier view are still shown as the next read runs: they stay up so
   * the table does not flash, but cannot be opened.
   */
  readonly stale?: boolean;
  readonly loading: boolean;
  readonly columns: readonly ColumnDef<T, unknown>[];
  /** Columns the table cannot do without (which record it is), never offered to hide. */
  readonly lockedColumns?: readonly string[];
  readonly getRowId: (row: T) => string;
  /** Drawn first in the toolbar row, before the facets, such as a list's own tabs. */
  readonly lead?: ReactNode;
  /** The facets in the toolbar, such as `ChoiceFacet`s and a `DayFacet`. */
  readonly filters?: ReactNode;
  /**
   * False for a worklist that must be seen whole (ticking off every phone in the store): `rows` are
   * all of them and no pages are offered.
   */
  readonly paged?: boolean;
  /** Whether any facet narrows the list (shows "Hapus semua filter"). */
  readonly filtered: boolean;
  /**
   * "Unduh Excel" for the owners: the list's sheet and every row its search and facets let
   * through. Null only for a list that is not a record of the business (a picker, a worklist).
   */
  readonly download: ListDownload | null;
  /** A paper of what the list shows, offered beside the download. */
  readonly print?:
    { readonly label: string; readonly busy: boolean; readonly start: () => void } | undefined;
  /**
   * A choice of the list's own (not a facet "Hapus semua filter" clears) leaves rows out, so the
   * file says it holds only part of the list.
   */
  readonly narrowed?: boolean;
  /** The view with every facet cleared. */
  readonly onResetFilters: () => void;
  readonly selectedId: string | null;
  readonly onSelect: (row: T) => void;
  readonly onActivate?: ((row: T) => void) | undefined;
  /** A click activates the row as Enter does (a worklist that ticks rows off). */
  readonly activateOnClick?: boolean | undefined;
  /** Checkboxes for acting on many rows at once. */
  readonly checks?: TableChecks<T> | undefined;
  /** The list's own empty state, when nothing narrows it. */
  readonly empty: ReactNode;
  /** What it says when a search, and no filter, leaves nothing; "Tidak ada yang cocok" without it. */
  readonly notFound?: NotFoundCopy | undefined;
  /** Shown instead of any empty state: the read failed or is not allowed, or the list says more. */
  readonly problem?: ReactNode;
  readonly rowHeight?: number;
  /** Cells sit at the top of a tall row, for rows of several lines. */
  readonly rowAlign?: 'center' | 'start' | undefined;
  /** A heading over a row that starts a group; null for the rest. */
  readonly rowHeading?: ((row: T) => ReactNode) | undefined;
  /** Columns out of sight, folded for room or hidden by the person, so a cell can carry them. */
  readonly onHiddenChange?: ((hidden: readonly string[]) => void) | undefined;
  readonly label: string;
  readonly testId: string;
  readonly bodyRef?: RefObject<HTMLDivElement | null> | undefined;
  /** Which list the `lead` has open: another starts at its top, with nothing carried over. */
  readonly listKey?: string | undefined;
}

export function TableFrame<T, V extends TableView<unknown>>({
  view,
  onViewChange,
  rows,
  total,
  stale = false,
  loading,
  columns,
  lockedColumns = [],
  getRowId,
  lead,
  filters,
  paged = true,
  filtered,
  download,
  print,
  narrowed = false,
  onResetFilters,
  selectedId,
  onSelect,
  onActivate,
  activateOnClick = false,
  checks,
  empty,
  notFound,
  problem,
  rowHeight,
  rowAlign,
  rowHeading,
  onHiddenChange,
  label,
  testId,
  bodyRef,
  listKey,
}: TableFrameProps<T, V>): React.JSX.Element {
  const searching = view.text.trim() !== '';
  const downloader = useListDownload(download, filtered || searching || narrowed);
  const tools = useToolbarFit();
  const pages = total === null ? 1 : pageCount(total, view.pageSize);
  // A page past the end (rows synced away, or a narrower filter) falls back to the last page.
  useEffect(() => {
    if (paged && !stale && total !== null && view.page > pages)
      onViewChange({ ...view, page: pages });
  });
  const scrollKey = JSON.stringify([view.text, view.facets, view.sort, view.page, view.pageSize]);
  // Columns the window is too narrow for: the menu shows them off and says why.
  const [folded, setFolded] = useState<readonly string[]>([]);
  const hiddenKey = [...new Set([...folded, ...view.hiddenColumns])].sort().join(' ');
  const onHiddenRef = useRef(onHiddenChange);
  onHiddenRef.current = onHiddenChange;
  useEffect(() => {
    onHiddenRef.current?.(hiddenKey === '' ? [] : hiddenKey.split(' '));
  }, [hiddenKey]);
  return (
    <>
      <div
        ref={tools.boxRef}
        className="@container flex h-12 items-center gap-2 px-6"
        data-testid={`${testId}.filters`}
      >
        {/* One row that scrolls sideways when a pane leaves it little room, never a second row.
            The right edge fades, so a filter running under it reads as more to scroll to. */}
        <div
          ref={tools.rowRef}
          data-scroll-x="row"
          className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto pr-6 [mask-image:linear-gradient(to_right,black_calc(100%-32px),transparent)] [scrollbar-width:none]"
        >
          {/* Kept whole: the row scrolls rather than squeeze it under the filters after it. Tabs with
              a menu after them give way instead, and those without room wait in it. */}
          {lead === undefined ? null : (
            // The table's own top line is the tabs' rule.
            <div className="flex shrink-0 items-center gap-4 has-[[data-tabs-rule=fit]]:min-w-0 has-[[data-tabs-rule=fit]]:shrink [&_[data-tabs-rule]]:shadow-none">
              {lead}
            </div>
          )}
          {filters}
          {/* A list narrowed only by its `lead` is put back by the lead's own "Semua". */}
          {filtered && filters !== undefined ? (
            <Button
              variant="text"
              size="sm"
              label={t('core.table.filter.reset')}
              onClick={onResetFilters}
              data-testid={`${testId}.filters.reset`}
            />
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {print === undefined ? null : (
            <ToolbarAction
              label={print.label}
              icon={Printer}
              busy={print.busy}
              onClick={print.start}
              iconOnly={tools.iconOnly}
              testId={`${testId}.print`}
            />
          )}
          {downloader === null ? null : (
            <ToolbarAction
              label={downloader.label}
              icon={FileDown}
              busy={downloader.busy}
              onClick={downloader.start}
              iconOnly={tools.iconOnly}
              testId={`${testId}.download`}
            />
          )}
          <ColumnsMenu
            label={t('core.table.columns')}
            // Columns that always show (which record it is, a tick box) are not offered at all.
            columns={columns
              .filter((column) => !lockedColumns.includes(column.id!) && column.header !== '')
              .map((column) => {
                const tooNarrow = folded.includes(column.id!);
                return {
                  id: column.id!,
                  label: String(column.header),
                  visible: !tooNarrow && !view.hiddenColumns.includes(column.id!),
                  locked: tooNarrow,
                  note: tooNarrow ? t('core.table.tooNarrow') : undefined,
                };
              })}
            onToggle={(id, visible) =>
              onViewChange({
                ...view,
                hiddenColumns: visible
                  ? view.hiddenColumns.filter((other) => other !== id)
                  : [...view.hiddenColumns, id],
              })
            }
            iconOnly={tools.iconOnly}
            testId={`${testId}.columns`}
          />
        </div>
      </div>
      <DataTable
        key={listKey}
        rows={rows}
        columns={columns}
        getRowId={getRowId}
        hiddenColumns={view.hiddenColumns}
        selectedId={selectedId}
        onSelect={(row) => {
          if (!stale) onSelect(row);
        }}
        onActivate={(row) => {
          if (!stale) onActivate?.(row);
        }}
        activateOnClick={activateOnClick}
        checks={checks}
        bodyRef={bodyRef}
        onFoldedChange={setFolded}
        // The read sorts, across every page; the headers only choose the order.
        manualSorting
        sorting={view.sort === null ? [] : [{ id: view.sort.column, desc: view.sort.descending }]}
        onSortingChange={(next) => {
          const first = next[0];
          onViewChange(
            changeView(view, {
              sort: first === undefined ? null : { column: first.id, descending: first.desc },
            } as Partial<V>),
          );
        }}
        scrollKey={scrollKey}
        loading={loading}
        empty={
          problem ??
          (filtered || searching ? (
            <NarrowedEmpty filtered={filtered} onReset={onResetFilters} notFound={notFound} />
          ) : (
            empty
          ))
        }
        {...(rowHeight === undefined ? {} : { rowHeight })}
        {...(rowAlign === undefined ? {} : { rowAlign })}
        rowHeading={rowHeading}
        label={label}
        testId={testId}
      />
      {!paged || total === null || total === 0 ? null : (
        <Pagination
          page={Math.min(view.page, pages)}
          pageSize={view.pageSize}
          total={total}
          pageSizes={PAGE_SIZES}
          onPageChange={(page) => onViewChange({ ...view, page })}
          onPageSizeChange={(pageSize) =>
            onViewChange(changeView(view, { pageSize } as Partial<V>))
          }
          labels={{
            range: (from, to, all) =>
              t('core.table.range', {
                from: formatNumber(from),
                to: formatNumber(to),
                total: formatNumber(all),
              }),
            perPage: (size) => t('core.table.perPage', { size }),
            previous: t('core.table.previous'),
            next: t('core.table.next'),
            page: (n) => t('core.table.page', { page: n }),
            label: t('core.table.pages'),
          }}
          testId={`${testId}.pagination`}
        />
      )}
    </>
  );
}

/**
 * The toolbar's buttons ("Unduh Excel", "Kolom") show their labels while the filters beside them
 * fit; once the filters would run under the fade, the buttons draw their icons alone. They take
 * their labels back when the toolbar has grown by the room the filters were short of.
 */
function useToolbarFit(): {
  readonly boxRef: RefObject<HTMLDivElement | null>;
  readonly rowRef: RefObject<HTMLDivElement | null>;
  readonly iconOnly: boolean;
} {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [iconOnly, setIconOnly] = useState(false);
  // The toolbar width at which the labelled buttons left the filters enough room.
  const needed = useRef(0);
  const fit = useRef(() => undefined as void);
  fit.current = () => {
    const box = boxRef.current;
    const row = rowRef.current;
    if (box === null || row === null) return;
    if (!iconOnly) {
      const short = row.scrollWidth - row.clientWidth;
      if (short > 1) {
        needed.current = box.clientWidth + short;
        setIconOnly(true);
      }
    } else if (box.clientWidth >= needed.current) {
      setIconOnly(false);
    }
  };
  // Every render: a filter's label or a reset button can change the room the filters need.
  useLayoutEffect(() => fit.current());
  useEffect(() => {
    const box = boxRef.current;
    if (box === null || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => fit.current());
    watch.observe(box);
    return () => watch.disconnect();
  }, []);
  return { boxRef, rowRef, iconOnly };
}
