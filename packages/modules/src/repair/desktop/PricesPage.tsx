// The price list on the counter PC (Servisan › Daftar harga). Everyone finds a price by phone, typos
// and all, and narrows it to a repair type. The business owner changes the list in a spreadsheet
// (`usePriceSheet`): every row where it stands, new rows at the end, pasted from Excel if they like.
// A store owner who cannot change the list sets what their store charges from a row's dialog.
import { formatMoney, formatNumber, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  type CellProblem,
  ChoiceList,
  type ColumnDef,
  ConfirmDialog,
  type Crumb,
  Dialog,
  EditableGrid,
  FilterPopover,
  type GridColumn,
  Menu,
  PageHeader,
  SearchField,
  StatePanel,
  Switch,
  Tabs,
  TextField,
} from '@bolusi/ui-web';
import {
  Camera,
  Check,
  Download,
  Ellipsis,
  Percent,
  Plus,
  ReceiptText,
  Store,
  Wrench,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { useDoneNote, useListDownload, useSettledValue } from '../../screen-kit/index.js';
import { ActionError, QueryPanel, TaskDialog } from '../../screen-kit/desktop/index.js';
import { TableFrame } from '../../screen-kit/desktop/table.js';
import { changeView, pageWindow, tableView, useTableView } from '../../screen-kit/table-view.js';
import { suggestModels } from '../../inventory/model-options.js';
import { tn } from '../i18n.js';
import { catalogModelSearch } from '../model-search.js';
import { priceDownload } from '../sheets.js';
import {
  priceAbilities,
  priceGradeHeader,
  priceGradeLabel,
  priceModelsText,
  priceTitle,
  priceTypeLabel,
  usePriceGrades,
  usePriceTypes,
  useStorePriceForm,
  type PriceType,
} from '../price-list.js';
import {
  gapCells,
  gapDetail,
  gapPhone,
  gapTitle,
  usePriceGaps,
  type PriceGapRow,
} from '../price-gaps.js';
import { PRICE_GAP_DAYS } from '../price-gaps.queries.js';
import { linesByType, priceGrid, type PriceGridLine } from '../price-grid.js';
import { usePriceMargin, usePriceMarginForm } from '../price-margins.js';
import type { PriceColumn } from '../price-sheet.js';
import { MAX_PRICE_PAGE, type PriceRow } from '../prices.queries.js';
import { useRepairQuery, useRepairRuntime } from '../runtime.js';
import { MoneyField } from './parts.js';
import { PriceAdjustDialog } from './PriceAdjustDialog.js';
import { PricePartsDialog } from './PricePartsDialog.js';
import { usePriceAdjust } from '../price-adjust.js';
import { newSheetRow, usePriceSheet } from '../price-sheet-form.js';
import { priceReadHint, usePriceListRead, usePriceListReadOffered } from '../price-read-form.js';

const ALL = 'all';
const NO_GRADES: readonly PriceType[] = [];
/** The phones always show; a store may hide a grade it never fits. */
const LOCKED = ['models'];
const NO_FACETS: Readonly<Record<string, never>> = {};

/** What leaving the page does, asked by the app before it moves to another page. */
export type PricesLeaveGuard = (proceed: () => void) => void;

export interface PricesPageProps {
  /** Where the page sits in its place (Servisan › Daftar harga). */
  readonly trail?: readonly Crumb[] | undefined;
  readonly onRegisterLeaveGuard?: ((guard: PricesLeaveGuard | null) => void) | undefined;
  /** The clock the margin check's half year of servisan is read back from. */
  readonly now: () => number;
}

export function PricesPage({
  trail,
  onRegisterLeaveGuard,
  now,
}: PricesPageProps): React.JSX.Element {
  const runtime = useRepairRuntime();
  const can = useMemo(() => priceAbilities(runtime.hasPermission), [runtime]);
  const types = usePriceTypes(can.edit ? 'business' : 'store');
  const grades = usePriceGrades()?.all ?? NO_GRADES;
  const [text, setText] = useState('');
  const [repairType, setRepairType] = useState<string | null>(null);
  const typed = text.trim();
  const settled = useSettledValue(typed);
  const searchText = typed === '' ? '' : settled;
  const testId = 'repair.desk.prices';

  const typeOptions = [
    { value: ALL, label: tn('repair.prices.allTypes') },
    ...(types ?? []).map((type) => ({ value: type.id, label: type.label })),
  ];
  const filters = (
    <div className="flex shrink-0 items-center gap-2" data-testid={`${testId}.filters`}>
      <FilterPopover
        label={tn('repair.prices.repairType')}
        summary={repairType === null ? null : priceTypeLabel(types, repairType)}
        clearLabel={tn('repair.prices.allTypes')}
        onClear={() => setRepairType(null)}
        testId={`${testId}.filter.type`}
      >
        <ChoiceList
          options={typeOptions}
          value={repairType ?? ALL}
          onChange={(value) => setRepairType(value === ALL ? null : value)}
          label={tn('repair.prices.repairType')}
          testId={`${testId}.filter.type.list`}
        />
      </FilterPopover>
    </div>
  );
  const searchField = (
    <SearchField
      value={text}
      onChange={setText}
      placeholder={tn('repair.prices.searchHint')}
      label={t('core.action.search')}
      clearLabel={tn('repair.board.clearSearch')}
      shortcut="/"
      testId={`${testId}.search`}
    />
  );
  // On the sheet the type filter sits beside the search, so the sheet keeps every row of height it
  // can; the list has a toolbar of its own for it.
  const search = (
    <div className="flex w-full max-w-[680px] items-center gap-3">
      <div className="min-w-[200px] flex-1">{searchField}</div>
      {filters}
    </div>
  );

  if (can.edit && types !== null) {
    return (
      <PriceSheetPage
        types={types}
        grades={grades}
        text={searchText}
        repairType={repairType}
        storeColumn={can.store}
        trail={trail}
        search={search}
        onRegisterLeaveGuard={onRegisterLeaveGuard}
        now={now}
        testId={testId}
      />
    );
  }
  return (
    <StorePricesPage
      types={types}
      grades={grades}
      text={searchText}
      storeOwner={can.store}
      trail={trail}
      searchField={searchField}
      testId={testId}
    />
  );
}

/**
 * The list as a store reads it: a tab for each repair type, a line for each set of phones and its
 * grades side by side as prices. A store owner may change many of its own prices at once, or one
 * from its price.
 */
function StorePricesPage({
  types,
  grades,
  text,
  storeOwner,
  trail,
  searchField,
  testId,
}: {
  readonly types: readonly PriceType[] | null;
  readonly grades: readonly PriceType[];
  readonly text: string;
  readonly storeOwner: boolean;
  readonly trail: readonly Crumb[] | undefined;
  readonly searchField: React.ReactNode;
  readonly testId: string;
}): React.JSX.Element {
  const adjuster = usePriceAdjust();
  const [adjusting, setAdjusting] = useState(false);
  const [skipped, setSkipped] = useState(0);
  const [reloadNonce, setReloadNonce] = useState(0);
  const query = useRepairQuery(
    async (rt) => {
      const page = await rt.query('priceList', {
        storeOnly: true,
        text,
        repairType: null,
        // The whole list is read once (as the owner's sheet does) and paged here.
        limit: MAX_PRICE_PAGE,
      });
      return { rows: page.rows };
    },
    `deskPrices:${text}:${String(reloadNonce)}`,
  );
  const loaded = query.status === 'ready' ? query.data.rows : null;
  const counts = useMemo(() => linesByType(loaded ?? []), [loaded]);
  // The tabs: the business's repair types that have a price, in its order.
  const tabs = (types ?? []).filter((type) => counts.has(type.id));
  const [picked, setPicked] = useState<string | null>(null);
  // A search that leaves nothing under the picked type shows the first type it found; clearing it
  // goes back to the picked one.
  const repairType =
    picked !== null && counts.has(picked) ? picked : (tabs[0]?.id ?? picked ?? null);
  const searching = text !== '';
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={testId}>
      <PageHeader
        title={tn('repair.prices.title')}
        trail={trail}
        trailLabel={t('core.nav.trail')}
        actions={
          storeOwner ? (
            <Button
              label={tn('repair.prices.adjust.action')}
              icon={Percent}
              disabled={repairType === null}
              onClick={() => setAdjusting(true)}
              data-testid={`${testId}.adjust`}
            />
          ) : undefined
        }
      >
        <div className="w-full max-w-[560px]">{searchField}</div>
      </PageHeader>
      {skipped === 0 ? null : (
        <div className="px-6 pb-3" data-testid={`${testId}.adjust.skipped`}>
          <Banner
            tone="warning"
            message={tn('repair.prices.adjust.skipped', {
              count: formatNumber(skipped),
              zero: formatMoney(0),
            })}
            onDismiss={() => setSkipped(0)}
            dismissLabel={t('core.action.close')}
          />
        </div>
      )}
      <PriceTable
        rows={loaded}
        loading={query.status === 'loading'}
        problem={
          query.status === 'unauthorized' || query.status === 'error' ? (
            <QueryPanel query={query} onRetry={() => setReloadNonce((n) => n + 1)}>
              {() => null}
            </QueryPanel>
          ) : undefined
        }
        tabs={
          tabs.length === 0 ? null : (
            // Its own sideways scroll: the tabs never push the page wider.
            <div className="min-w-0 flex-1">
              <Tabs
                items={tabs.map((type) => ({
                  value: type.id,
                  label: type.label,
                  // While searching, how many lines each type found.
                  ...(searching ? { count: counts.get(type.id) ?? 0 } : {}),
                }))}
                value={repairType ?? ''}
                onChange={setPicked}
                label={tn('repair.prices.repairType')}
                testId={`${testId}.types`}
              />
            </div>
          )
        }
        repairType={repairType}
        types={types}
        grades={grades}
        text={text}
        storeOwner={storeOwner}
        testId={testId}
      />
      {adjusting && repairType !== null ? (
        <PriceAdjustDialog
          count={null}
          hint={tn('repair.prices.adjust.hintStore')}
          busy={adjuster.runner.busy}
          banner={
            <ActionError
              errorCode={adjuster.runner.errorCode}
              onDismiss={adjuster.runner.clearError}
            />
          }
          onApply={(change) =>
            void adjuster.apply({ text, repairType }, change).then((left) => {
              if (left === undefined) return;
              setSkipped(left);
              setAdjusting(false);
            })
          }
          onClose={() => setAdjusting(false)}
          testId={`${testId}.adjust`}
        />
      ) : null}
    </div>
  );
}

// ── reading the list (everyone), and a store's own price (store owners) ───────────────────────

function PriceTable({
  rows,
  loading,
  problem,
  tabs,
  repairType,
  types,
  grades,
  text,
  storeOwner,
  testId,
}: {
  readonly rows: readonly PriceRow[] | null;
  readonly loading: boolean;
  readonly problem: React.ReactNode;
  readonly tabs: React.ReactNode;
  readonly repairType: string | null;
  readonly types: readonly PriceType[] | null;
  readonly grades: readonly PriceType[];
  readonly text: string;
  readonly storeOwner: boolean;
  readonly testId: string;
}): React.JSX.Element {
  // Pages, page size and hidden columns; the search sits in the page header.
  const [view, setView] = useTableView('repair.prices', () => tableView(NO_FACETS));
  const [open, setOpen] = useState<PriceRow | null>(null);
  const { say: setNotice } = useDoneNote();
  // A new search or type starts again from the first page.
  const narrowedBy = `${text}\u0000${repairType ?? ''}`;
  const lastNarrowed = useRef(narrowedBy);
  const viewRef = useRef(view);
  viewRef.current = view;
  useEffect(() => {
    if (lastNarrowed.current === narrowedBy) return;
    lastNarrowed.current = narrowedBy;
    setView(changeView(viewRef.current, {}));
  }, [narrowedBy, setView]);
  const grid = useMemo(
    () =>
      priceGrid(
        rows ?? [],
        repairType ?? '',
        grades.map((grade) => grade.id),
      ),
    [rows, repairType, grades],
  );
  const columns = useMemo((): ColumnDef<PriceGridLine, unknown>[] => {
    const only = grid.grades.length === 1;
    return [
      {
        id: 'models',
        header: tn('repair.prices.models'),
        enableSorting: false,
        meta: { track: 'minmax(240px, 2fr)' },
        cell: ({ row }) => (
          <span className="break-words text-text">{priceModelsText(row.original.models)}</span>
        ),
      },
      ...grid.grades.map((grade): ColumnDef<PriceGridLine, unknown> => ({
        id: `grade:${grade ?? ''}`,
        header: priceGradeHeader(grades, grade, only),
        enableSorting: false,
        meta: { track: 'minmax(130px, 1fr)', align: 'end' },
        cell: ({ row }) => {
          const price = row.original.prices.get(grade);
          if (price === undefined)
            // Not priced at this grade: said, so an empty cell never reads as still loading.
            return (
              <span aria-hidden className="text-text-muted">
                –
              </span>
            );
          const amount = (
            <>
              {storeOwner && price.storeAmount !== null ? (
                <Store
                  size={14}
                  aria-label={tn('repair.prices.storePriced')}
                  className="mr-1.5 inline-block align-[-2px] text-text-muted"
                >
                  <title>{tn('repair.prices.storePriced')}</title>
                </Store>
              ) : null}
              {formatMoney(price.amount)}
            </>
          );
          return storeOwner ? (
            <button
              type="button"
              className="tabular -mx-2 cursor-pointer whitespace-nowrap rounded-sm px-2 py-1 font-semibold text-text hover:bg-surface-alt hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
              onClick={(event) => {
                event.stopPropagation();
                setOpen(price);
              }}
              data-testid={`${testId}.price.${price.id}`}
            >
              {amount}
            </button>
          ) : (
            <span className="tabular whitespace-nowrap font-semibold text-text">{amount}</span>
          );
        },
      })),
    ];
  }, [grid.grades, grades, storeOwner, testId]);
  const { offset, limit } = pageWindow(view);
  return (
    <>
      <TableFrame
        view={{ ...view, text }}
        onViewChange={(next) => setView({ ...next, text: '' })}
        rows={grid.lines.slice(offset, offset + limit)}
        total={rows === null ? null : grid.lines.length}
        loading={loading}
        columns={columns}
        lockedColumns={LOCKED}
        getRowId={(line) => line.key}
        lead={tabs}
        filtered={false}
        download={
          rows === null || repairType === null
            ? null
            : priceDownload(() => Promise.resolve(rows), repairType, types, grades)
        }
        onResetFilters={() => undefined}
        selectedId={null}
        onSelect={(line) => {
          // A line with one price opens it; with more, each price is its own button.
          if (storeOwner && line.prices.size === 1) setOpen([...line.prices.values()][0]!);
        }}
        // One line a row: a list of prices is read down, many at a glance.
        rowHeight={44}
        empty={
          <StatePanel
            icon={ReceiptText}
            title={tn('repair.prices.empty')}
            hint={tn('repair.prices.emptyHint')}
          />
        }
        problem={problem}
        label={tn('repair.prices.title')}
        testId={`${testId}.table`}
      />
      {open === null ? null : (
        <StorePriceDialog
          row={open}
          types={types}
          grades={grades}
          onClose={() => setOpen(null)}
          onDone={(saved) => {
            setOpen(null);
            setNotice(tn('repair.prices.saved', { price: saved }));
          }}
          testId={`${testId}.storeDialog`}
        />
      )}
    </>
  );
}

function StorePriceDialog({
  row,
  types,
  grades,
  onClose,
  onDone,
  testId,
}: {
  readonly row: PriceRow;
  readonly types: readonly PriceType[] | null;
  readonly grades: readonly PriceType[];
  readonly onClose: () => void;
  readonly onDone: (saved: string) => void;
  readonly testId: string;
}): React.JSX.Element {
  const { own, setOwn, amount, setAmount, missing, dirty, runner, save } = useStorePriceForm(row);
  const title = priceTitle(
    priceTypeLabel(types, row.repairType),
    priceGradeLabel(grades, row.grade),
  );
  const submit = (): void => {
    if (missing) return;
    if (!dirty) {
      onClose();
      return;
    }
    void save().then((done) => {
      if (done) onDone(title);
    });
  };
  return (
    <TaskDialog
      title={title}
      description={priceModelsText(row.models)}
      runner={runner}
      dirty={dirty}
      discard={{
        title: tn('repair.prices.discard.title'),
        message: tn('repair.prices.discard.message'),
        confirm: tn('repair.prices.discard.confirm'),
        keep: tn('repair.prices.discard.keep'),
      }}
      onClose={onClose}
      submitLabel={tn('repair.prices.save')}
      onSubmit={submit}
      submitDisabled={missing}
      hint={missing ? tn('repair.prices.problem.amount') : null}
      testId={testId}
    >
      <div className="flex flex-col gap-4">
        <p className="text-body text-text">
          {tn('repair.prices.listAmount')}:{' '}
          <span className="tabular font-semibold">{formatMoney(row.listAmount)}</span>
        </p>
        <Switch
          label={tn('repair.prices.storeOwn')}
          caption={tn('repair.prices.storeOwnCaption')}
          checked={own}
          onChange={setOwn}
          testId={`${testId}.own`}
        />
        {own ? (
          <MoneyField
            label={tn('repair.prices.storeAmount')}
            value={amount}
            onChange={setAmount}
            data-testid={`${testId}.amount`}
          />
        ) : null}
      </div>
    </TaskDialog>
  );
}

// ── the business owner's sheet ─────────────────────────────────────────────────────────────────

// Sized so the whole sheet fits beside the sidebar at 1024 px; the phones' cell wraps its text.
const WIDTH: Readonly<Record<PriceColumn, number>> = {
  type: 170,
  // The least it takes: it grows over the room left, so the price stays in sight in a narrow window.
  models: 190,
  grade: 160,
  amount: 120,
  store: 120,
};

function PriceSheetPage({
  types,
  grades,
  text,
  repairType,
  storeColumn,
  trail,
  search,
  onRegisterLeaveGuard,
  now,
  testId,
}: {
  readonly now: () => number;
  readonly types: readonly PriceType[];
  readonly grades: readonly PriceType[];
  readonly text: string;
  readonly repairType: string | null;
  readonly storeColumn: boolean;
  readonly trail: readonly Crumb[] | undefined;
  readonly search: React.ReactNode;
  readonly onRegisterLeaveGuard: ((guard: PricesLeaveGuard | null) => void) | undefined;
  readonly testId: string;
}): React.JSX.Element {
  const runtime = useRepairRuntime();
  const searchModels = useMemo(() => catalogModelSearch(runtime), [runtime]);
  const sheet = usePriceSheet({ types, grades, text, repairType, storeColumn });
  // The repairs done lately that the list has no price for, read again once the sheet is saved. A
  // gap put on the sheet is marked added while its new row is there, so a discard brings it back.
  const gaps = usePriceGaps(types, sheet.saves) ?? [];
  const [fromGap, setFromGap] = useState<ReadonlyMap<string, string>>(new Map());
  const added = new Set(
    [...fromGap]
      .filter(([, rowId]) => sheet.rows.some((row) => row.id === rowId))
      .map(([id]) => id),
  );
  const [gapsOpen, setGapsOpen] = useState(false);
  const [gapsHidden, setGapsHidden] = useState(false);
  const [lastAdded, setLastAdded] = useState<string | null>(null);
  // "Isi dari foto": each line read from a photo of the shop's own list becomes a new row. A line
  // read in doubt comes without its price, and says what was read until the price is typed.
  const readOffered = usePriceListReadOffered();
  const [readHints, setReadHints] = useState<
    ReadonlyMap<string, { readonly hint: string; readonly paper: string }>
  >(new Map());
  const [readAdded, setReadAdded] = useState(0);
  const photo = usePriceListRead(types, grades, (entries) => {
    if (entries.length === 0) return;
    const rows = entries.map(({ row }) => ({ ...newSheetRow(), cells: row.cells, read: row }));
    sheet.setRows([...sheet.rows, ...rows.map(({ id, cells }) => ({ id, cells }))]);
    // The last one, so the whole run of new rows scrolls into sight.
    setLastAdded(rows[rows.length - 1]!.id);
    setReadAdded((n) => n + rows.length);
    setReadHints((now) => {
      const next = new Map(now);
      for (const { id, read } of rows) {
        const hint = priceReadHint(read);
        if (hint !== null) next.set(id, { hint, paper: read.priceText });
      }
      return next;
    });
  });
  // Saved or thrown away, the rows from the photo are no longer waiting at the bottom.
  useEffect(() => setReadAdded(0), [sheet.saves]);
  const [adjusting, setAdjusting] = useState(false);
  const [marginOpen, setMarginOpen] = useState(false);
  const [partsOpen, setPartsOpen] = useState(false);
  const [marginReload, setMarginReload] = useState(0);
  // Undefined for whoever does not set it, and while it is read.
  const margin = usePriceMargin(marginReload);
  // Prices a change would have taken to nothing or past the limit, left as they were.
  const [skipped, setSkipped] = useState(0);
  // The prices as saved: what is still being typed is not on the list yet.
  const downloader = useListDownload(
    priceDownload(
      async () =>
        (await runtime.query('priceList', { text, repairType, limit: MAX_PRICE_PAGE })).rows,
      repairType,
      types,
      grades,
    ),
    text !== '',
  );
  const priced = sheet.rows.filter((row) => (sheet.read.get(row.id)?.amount ?? 0) > 0).length;
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const dirty = sheet.changes > 0;
  const saving = sheet.progress !== null;

  // Another page (the sidebar, a person switch) asks before the changes are lost.
  const guard = useRef<PricesLeaveGuard>((proceed) => proceed());
  guard.current = (proceed) => (dirty ? setLeaving(() => proceed) : proceed());
  useEffect(() => {
    onRegisterLeaveGuard?.((proceed) => guard.current(proceed));
    return () => onRegisterLeaveGuard?.(null);
  }, [onRegisterLeaveGuard]);

  const columns: GridColumn[] = [
    {
      id: 'type',
      label: tn('repair.prices.repairType'),
      aliases: [tn('repair.prices.sheet.typeAlias'), 'Servis', 'Jenis'],
      width: WIDTH.type,
      suggestions: types.map((type) => type.label),
    },
    {
      id: 'models',
      label: tn('repair.prices.models'),
      aliases: ['HP', 'Tipe HP', 'Model'],
      width: WIDTH.models,
      grow: true,
      multiple: true,
      suggest: (typed: string) => suggestModels(searchModels, typed),
      hint: tn('repair.prices.sheet.modelsHint'),
    },
    {
      id: 'grade',
      label: tn('repair.prices.grade'),
      aliases: ['Kualitas', 'Grade', 'Kualitas sparepart'],
      width: WIDTH.grade,
      suggestions: grades.map((grade) => grade.label),
      emptyChoice: tn('repair.prices.noGrade'),
      // Left empty, the price is for every grade: said in grey, so empty reads as a choice.
      placeholder: (row: { id: string; cells: Readonly<Record<string, string>> }) =>
        row.cells['type'] === '' ? undefined : tn('repair.prices.noGrade'),
    },
    {
      id: 'amount',
      label: tn('repair.prices.amount'),
      aliases: ['Harga', 'Tarif'],
      width: WIDTH.amount,
      numeric: true,
      // A price read in doubt is left empty: the cell says what the paper has until it is typed.
      placeholder: (row: { id: string }) => {
        const paper = readHints.get(row.id)?.paper;
        return paper === undefined || paper === '' ? undefined : `“${paper}”?`;
      },
    },
    ...(storeColumn
      ? [
          {
            id: 'store',
            label: tn('repair.prices.storeAmount'),
            aliases: ['Harga toko'],
            width: WIDTH.store,
            numeric: true,
            hint: tn('repair.prices.sheet.storeHint'),
          },
        ]
      : []),
  ];
  const problems = useMemo(() => {
    const map = new Map<string, Readonly<Record<string, CellProblem>>>();
    for (const [id, found] of sheet.problems) map.set(id, found);
    for (const [id, { hint: message }] of readHints) {
      const row = sheet.rows.find((one) => one.id === id);
      if (row === undefined || (row.cells['amount'] ?? '').trim() !== '') continue;
      map.set(id, { ...map.get(id), amount: { tone: 'warning', message } });
    }
    return map;
  }, [sheet.problems, sheet.rows, readHints]);

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-testid={testId}
      // The window's close guard asks before changes are lost.
      data-unsaved={dirty || undefined}
    >
      <PageHeader
        title={tn('repair.prices.title')}
        trail={trail}
        trailLabel={t('core.nav.trail')}
        actions={
          <>
            <Button
              label={tn('repair.prices.adjust.action')}
              icon={Percent}
              disabled={saving || priced === 0}
              onClick={() => setAdjusting(true)}
              data-testid={`${testId}.adjust`}
            />
            {margin === undefined && !readOffered && downloader === null ? null : (
              // Behind "Lainnya": filling the list from a photo of the shop's own, and the margin
              // check (the owner's minimum, under which a dearer part sends a price to Perlu
              // dicek, and the part each price watches), and the list as an Excel file.
              <Menu
                trigger={
                  <Button
                    icon={Ellipsis}
                    label={tn('repair.action.more')}
                    data-testid={`${testId}.more`}
                  />
                }
                items={[
                  ...(readOffered
                    ? [
                        {
                          key: 'read',
                          label: tn('repair.prices.read.action'),
                          icon: Camera,
                          disabled: saving || photo.reading,
                          onSelect: () => {
                            setReadAdded(0);
                            photo.take();
                          },
                        },
                      ]
                    : []),
                  ...(margin === undefined
                    ? []
                    : [
                        {
                          key: 'margin',
                          label:
                            margin === null
                              ? tn('repair.prices.margin.title')
                              : `${tn('repair.prices.margin.title')} ${tn('repair.prices.margin.value', { percent: margin })}`,
                          icon: Percent,
                          onSelect: () => setMarginOpen(true),
                        },
                        {
                          key: 'parts',
                          label: tn('repair.prices.margin.parts'),
                          icon: Wrench,
                          onSelect: () => setPartsOpen(true),
                        },
                      ]),
                  ...(downloader === null
                    ? []
                    : [
                        {
                          key: 'download',
                          label: downloader.label,
                          icon: Download,
                          disabled: downloader.busy,
                          onSelect: downloader.start,
                        },
                      ]),
                ]}
              />
            )}
            {dirty ? (
              <Button
                label={tn('repair.prices.sheet.discard')}
                variant="text"
                disabled={saving}
                onClick={() => setDiscarding(true)}
                data-testid={`${testId}.discard`}
              />
            ) : null}
            <Button
              label={
                saving
                  ? tn('repair.prices.sheet.saving', {
                      done: formatNumber(sheet.progress!.done),
                      total: formatNumber(sheet.progress!.total),
                    })
                  : dirty
                    ? tn('repair.prices.sheet.save', { count: formatNumber(sheet.changes) })
                    : tn('repair.prices.save')
              }
              variant="primary"
              busy={saving}
              disabled={!dirty}
              onClick={() => void sheet.save()}
              data-testid={`${testId}.save`}
            />
          </>
        }
      >
        {search}
      </PageHeader>
      {skipped === 0 ? null : (
        <div className="px-6 pb-3" data-testid={`${testId}.adjust.skipped`}>
          <Banner
            tone="warning"
            message={tn('repair.prices.adjust.skipped', {
              count: formatNumber(skipped),
              zero: formatMoney(0),
            })}
            onDismiss={() => setSkipped(0)}
            dismissLabel={t('core.action.close')}
          />
        </div>
      )}
      {gaps.length === 0 || gapsHidden || readAdded > 0 || photo.status !== null ? null : (
        <div className="px-6 pb-3" data-testid={`${testId}.gaps.banner`}>
          <Banner
            tone="info"
            message={tn('repair.prices.gaps.banner', { count: formatNumber(gaps.length) })}
            action={
              <Button
                label={tn('repair.prices.gaps.view')}
                size="sm"
                disabled={saving}
                onClick={() => setGapsOpen(true)}
                data-testid={`${testId}.gaps.view`}
              />
            }
            onDismiss={() => setGapsHidden(true)}
            dismissLabel={t('core.action.close')}
          />
        </div>
      )}
      {photo.runner.errorCode === null ? null : (
        <div className="px-6 pb-3">
          <ActionError errorCode={photo.runner.errorCode} onDismiss={photo.runner.clearError} />
        </div>
      )}
      {photo.status !== null ? (
        <div className="px-6 pb-3" data-testid={`${testId}.read.status`}>
          <Banner
            tone={photo.status.problem ? 'warning' : 'info'}
            message={photo.status.text}
            action={
              photo.status.again ? (
                <Button
                  label={t('core.action.retry')}
                  size="sm"
                  onClick={photo.again}
                  data-testid={`${testId}.read.again`}
                />
              ) : undefined
            }
          />
        </div>
      ) : readAdded === 0 ? null : (
        <div className="px-6 pb-3" data-testid={`${testId}.read.added`}>
          <Banner
            tone="info"
            message={tn('repair.prices.read.added', { count: formatNumber(readAdded) })}
            onDismiss={() => setReadAdded(0)}
            dismissLabel={t('core.action.close')}
          />
        </div>
      )}
      {sheet.notice === null ? null : (
        <div className="px-6 pb-3">
          <Banner
            tone="warning"
            message={sheet.notice}
            onDismiss={sheet.clearNotice}
            dismissLabel={t('core.action.close')}
          />
        </div>
      )}
      {!sheet.loaded ? (
        <QueryPanel query={{ status: 'loading' }} onRetry={() => undefined}>
          {() => null}
        </QueryPanel>
      ) : (
        <EditableGrid
          columns={columns}
          rows={sheet.rows}
          onChange={sheet.setRows}
          newRow={newSheetRow}
          problems={problems}
          rowProblems={sheet.refused}
          disabled={saving}
          historyKey={sheet.saves}
          reveal={lastAdded}
          aside={
            sheet.blocked > 0 ? (
              <span className="font-semibold text-danger" data-testid={`${testId}.blocked`}>
                {tn('repair.prices.sheet.blocked', { count: formatNumber(sheet.blocked) })}
              </span>
            ) : undefined
          }
          labels={{
            row: (n) => tn('repair.prices.sheet.row', { n }),
            deleteRow: tn('repair.prices.sheet.deleteRow'),
            where: (n, column) => tn('repair.prices.sheet.where', { n, column }),
          }}
          label={tn('repair.prices.title')}
          testId={`${testId}.grid`}
        />
      )}
      {adjusting ? (
        <PriceAdjustDialog
          count={priced}
          hint={tn('repair.prices.adjust.hint')}
          onApply={(change) => {
            setAdjusting(false);
            setSkipped(sheet.adjust(change).outOfRange);
          }}
          onClose={() => setAdjusting(false)}
          testId={`${testId}.adjust`}
        />
      ) : null}
      {partsOpen ? (
        <PricePartsDialog
          now={now}
          onClose={() => setPartsOpen(false)}
          testId={`${testId}.parts`}
        />
      ) : null}
      {marginOpen && margin !== undefined ? (
        <PriceMarginDialog
          saved={margin}
          onClose={() => setMarginOpen(false)}
          onSaved={() => {
            setMarginOpen(false);
            setMarginReload((n) => n + 1);
          }}
          testId={`${testId}.marginDialog`}
        />
      ) : null}
      <PriceGapsDialog
        open={gapsOpen}
        gaps={gaps}
        added={added}
        types={types}
        grades={grades}
        onAdd={(gap) => {
          const row = { ...newSheetRow(), cells: gapCells(gap, types, grades) };
          sheet.setRows([...sheet.rows, row]);
          setLastAdded(row.id);
          setFromGap((current) => new Map([...current, [gap.id, row.id]]));
        }}
        onClose={() => setGapsOpen(false)}
        testId={`${testId}.gaps`}
      />
      <ConfirmDialog
        open={discarding}
        title={tn('repair.prices.discard.title')}
        message={tn('repair.prices.sheet.discardMessage')}
        confirmLabel={tn('repair.prices.discard.confirm')}
        cancelLabel={tn('repair.prices.discard.keep')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          setDiscarding(false);
          sheet.discard();
        }}
        onCancel={() => setDiscarding(false)}
        testId={`${testId}.discardConfirm`}
      />
      <ConfirmDialog
        open={leaving !== null}
        title={tn('repair.prices.discard.title')}
        message={tn('repair.prices.sheet.discardMessage')}
        confirmLabel={tn('repair.prices.discard.confirm')}
        cancelLabel={tn('repair.prices.discard.keep')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          const proceed = leaving;
          setLeaving(null);
          proceed?.();
        }}
        onCancel={() => setLeaving(null)}
        testId={`${testId}.leave`}
      />
    </div>
  );
}

/** The owner's minimum margin, typed as a whole percent; empty turns the check off. */
function PriceMarginDialog({
  saved,
  onClose,
  onSaved,
  testId,
}: {
  readonly saved: number | null;
  readonly onClose: () => void;
  readonly onSaved: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const form = usePriceMarginForm(saved);
  return (
    <TaskDialog
      title={tn('repair.prices.margin.title')}
      description={tn('repair.prices.margin.hint')}
      runner={form.runner}
      dirty={form.dirty}
      discard={{
        title: tn('repair.prices.discard.title'),
        message: tn('repair.prices.discard.message'),
        confirm: tn('repair.prices.discard.confirm'),
        keep: tn('repair.prices.discard.keep'),
      }}
      onClose={onClose}
      submitLabel={tn('repair.prices.margin.save')}
      onSubmit={() => form.save(onSaved)}
      submitDisabled={form.percent === undefined}
      hint={form.percent === undefined ? tn('repair.prices.margin.invalid') : null}
      testId={testId}
    >
      <div className="max-w-[200px]">
        <TextField
          label={tn('repair.prices.margin.label')}
          placeholder={tn('repair.prices.margin.off')}
          value={form.text}
          onChange={(event) => form.setText(event.target.value)}
          inputMode="numeric"
          autoFocus
          data-testid={`${testId}.percent`}
        />
      </div>
    </TaskDialog>
  );
}

/** "Belum ada harga": each gap with what it came in for, and a button that puts it on the sheet. */
function PriceGapsDialog({
  open,
  gaps,
  added,
  types,
  grades,
  onAdd,
  onClose,
  testId,
}: {
  readonly open: boolean;
  readonly gaps: readonly PriceGapRow[];
  /** The gaps on the sheet now, waiting for Simpan. */
  readonly added: ReadonlySet<string>;
  readonly types: readonly PriceType[];
  readonly grades: readonly PriceType[];
  readonly onAdd: (gap: PriceGapRow) => void;
  readonly onClose: () => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <Dialog
      open={open && gaps.length > 0}
      onRequestClose={onClose}
      title={tn('repair.prices.gaps.title')}
      description={tn('repair.prices.gaps.hint', { days: PRICE_GAP_DAYS })}
      closeLabel={t('core.action.close')}
      size="lg"
      testId={testId}
    >
      <ul className="flex flex-col divide-y divide-border">
        {gaps.map((gap) => (
          <li
            key={gap.id}
            className="flex items-center gap-4 py-3"
            data-testid={`${testId}.row.${gap.id}`}
          >
            <div className="min-w-0 flex-1">
              <p className="break-words font-semibold text-text">
                {gapPhone(gap)} · {gapTitle(gap, types, grades)}
              </p>
              <p className="text-small text-text-muted">{gapDetail(gap)}</p>
            </div>
            {added.has(gap.id) ? (
              <span
                className="flex items-center gap-1.5 whitespace-nowrap text-small font-semibold text-success"
                data-testid={`${testId}.row.${gap.id}.added`}
              >
                <Check size={16} aria-hidden />
                {tn('repair.prices.gaps.added')}
              </span>
            ) : (
              <Button
                label={tn('repair.prices.gaps.add')}
                icon={Plus}
                onClick={() => onAdd(gap)}
                data-testid={`${testId}.row.${gap.id}.add`}
              />
            )}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
