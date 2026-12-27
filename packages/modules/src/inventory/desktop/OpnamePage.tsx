// Stock opname on the counter PC (Barang › Stock opname): the store's open opname, counted and
// reviewed here, or the past ones with a button to start the next. Starting is F2, for whoever runs
// opnames; only one can be open in a store.
import { formatDay, t } from '@bolusi/i18n';
import {
  Button,
  Chip,
  OverflowText,
  PageHeader,
  StatePanel,
  type ColumnDef,
  type Crumb,
  Progress,
  RecordNumber,
} from '@bolusi/ui-web';
import { ClipboardCheck, History, Play } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { useDoneNote, type DocumentPrinter, useToastScope } from '../../screen-kit/index.js';
import { QueryPanel, overlayOpen } from '../../screen-kit/desktop/index.js';
import { ChoiceFacet, TableFrame } from '../../screen-kit/desktop/table.js';
import { listDownload } from '../../screen-kit/sheet.js';
import {
  changeView,
  everyRow,
  tableView,
  useTableView,
  viewRows,
  type RowsHow,
} from '../../screen-kit/table-view.js';
import { opnameSheet } from '../sheets.js';
import { INVENTORY_PERMISSION } from '../constants.js';
import { ti, type InventoryKey } from '../i18n.js';
import type { OpnameRow } from '../opname/queries.js';
import type { OpnameApprovals } from '../opname/approval-state.js';
import { opnameStageChip, readApprovals } from '../opname/approval.js';
import { opnameProgressText, opnameScopeText } from '../opname/view.js';
import type { CategoryRow } from '../queries.js';
import { useInventoryQuery, useInventoryRuntime, type InventoryRuntime } from '../runtime.js';
import { StartOpnameDialog } from './opname-dialogs.js';
import { OpnameWork } from './OpnameWork.js';
import { CHIP_ICON } from '../../screen-kit/desktop/chip-icon.js';
import { useShopSynonyms } from '../../screen-kit/shop-words.js';

export interface OpnamePageProps {
  /** Where the page sits in its place (Barang › Stock opname). */
  readonly place: { readonly title: string; readonly trail: readonly Crumb[] };
  /** Prints a paper count sheet on this PC; null where it cannot print. */
  readonly printer: DocumentPrinter | null;
  /** Opened from Perlu dicek: show the latest approved opname whose stock changes did not arrive. */
  readonly showUnapplied?: boolean;
  /** One opname to open (an item's stock history). */
  readonly openOpnameId?: string | undefined;
}

type View = 'current' | 'history';

export function OpnamePage({
  place,
  printer,
  showUnapplied = false,
  openOpnameId,
}: OpnamePageProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const [reloadNonce, setReloadNonce] = useState(0);
  const [view, setView] = useState<View>('current');
  const [openedId, setOpenedId] = useState<string | null>(openOpnameId ?? null);
  useToastScope(openedId);
  const [starting, setStarting] = useState(false);
  const { say: setNotice } = useDoneNote<InventoryKey>((key) => ti(key));
  const runs = runtime.hasPermission(INVENTORY_PERMISSION.manageOpname);
  const testId = 'inventory.desk.opname';

  const query = useInventoryQuery(
    async (rt) => {
      const [current, history, categories, asked] = await Promise.all([
        rt.query('currentOpname', {}),
        rt.query('listOpnames', {}),
        rt.query('listCategories', { includeArchived: true }),
        // The history holds the latest ones; the one asked for may be older.
        openOpnameId === undefined ? null : rt.query('opnameSheet', { opnameId: openOpnameId }),
      ]);
      return {
        current: current.rows[0] ?? null,
        history: history.rows,
        asked: asked?.rows[0]?.opname ?? null,
        categories: categories.rows,
        approvals: await readApprovals(
          rt,
          history.rows.map((row) => row.id),
        ),
      };
    },
    `desk.opname:${String(reloadNonce)}`,
  );
  const loaded = query.status === 'ready' ? query.data : null;
  const current = loaded?.current ?? null;
  // Once loaded, the opname Perlu dicek pointed at.
  const pointed = useRef(false);
  useEffect(() => {
    if (!showUnapplied || pointed.current || loaded === null) return;
    pointed.current = true;
    const unapplied = loaded.history.find((row) => row.unapplied > 0);
    if (unapplied !== undefined) setOpenedId(unapplied.id);
  }, [showUnapplied, loaded]);
  const mayStart = runs && loaded !== null && current === null;

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (overlayOpen()) return;
      if (event.key === 'F2' && mayStart) {
        event.preventDefault();
        setStarting(true);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [mayStart]);

  const opened =
    openedId === null
      ? null
      : ([current, loaded?.asked, ...(loaded?.history ?? [])].find((row) => row?.id === openedId) ??
        null);
  // The open opname, unless the history was asked for; with none open, the history is the page.
  const showsCurrent = current !== null && view === 'current' && opened === null;
  const backToList: Crumb = {
    key: 'opname',
    label: place.title,
    onSelect: () => {
      setOpenedId(null);
      setView('current');
    },
  };
  const historyCrumb: Crumb = {
    key: 'history',
    label: ti('inventory.opname.list.history'),
    onSelect: () => setOpenedId(null),
  };
  const trail: readonly Crumb[] =
    opened !== null
      ? [...place.trail, backToList, ...(current === null ? [] : [historyCrumb])]
      : current !== null && view === 'history'
        ? [...place.trail, backToList]
        : place.trail;
  const title =
    opened !== null
      ? opened.opnameNumber
      : current !== null && view === 'history'
        ? ti('inventory.opname.list.history')
        : place.title;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={testId}>
      <PageHeader
        title={title}
        trail={trail}
        trailLabel={t('core.nav.trail')}
        actions={
          mayStart ? (
            <Button
              label={ti('inventory.opname.list.start')}
              variant="primary"
              icon={Play}
              shortcut="F2"
              onClick={() => setStarting(true)}
              data-testid={`${testId}.start`}
            />
          ) : showsCurrent ? (
            <Button
              label={ti('inventory.opname.list.history')}
              icon={History}
              onClick={() => setView('history')}
              data-testid={`${testId}.history.open`}
            />
          ) : undefined
        }
      />
      {loaded === null ? (
        <QueryPanel query={query} onRetry={() => setReloadNonce((n) => n + 1)}>
          {() => null}
        </QueryPanel>
      ) : opened !== null ? (
        <OpnameWork
          key={opened.id}
          opname={opened}
          categories={loaded.categories}
          onNotice={setNotice}
          printer={printer}
          testId={`${testId}.work`}
        />
      ) : showsCurrent ? (
        <OpnameWork
          key={current.id}
          opname={current}
          categories={loaded.categories}
          onNotice={setNotice}
          printer={printer}
          testId={`${testId}.work`}
        />
      ) : (
        <PastOpnames
          rows={loaded.history.filter((row) => row.id !== current?.id)}
          categories={loaded.categories}
          approvals={loaded.approvals}
          onOpen={setOpenedId}
          onStart={mayStart ? () => setStarting(true) : null}
          testId={`${testId}.history`}
        />
      )}
      {starting ? (
        <StartOpnameDialog
          onClose={() => setStarting(false)}
          onDone={() => {
            setStarting(false);
            setOpenedId(null);
            setView('current');
            setNotice('inventory.opname.done.started');
          }}
        />
      ) : null}
    </div>
  );
}

function PastOpnames({
  rows,
  categories,
  approvals,
  onOpen,
  onStart,
  testId,
}: {
  readonly rows: readonly OpnameRow[];
  readonly categories: readonly CategoryRow[];
  readonly approvals: OpnameApprovals;
  readonly onOpen: (opnameId: string) => void;
  readonly onStart: (() => void) | null;
  readonly testId: string;
}): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const [view, setView] = useTableView(
    'inventory.opname.history',
    () => tableView<typeof NO_STAGES, (typeof HISTORY_SORTABLE)[number]>(NO_STAGES),
    { sortable: HISTORY_SORTABLE },
  );
  const columns = useMemo(
    () => historyColumns(runtime, categories, approvals),
    [runtime, categories, approvals],
  );
  const synonyms = useShopSynonyms();
  const how = useMemo(
    (): RowsHow<OpnameRow, typeof NO_STAGES, (typeof HISTORY_SORTABLE)[number]> => ({
      id: (row) => row.id,
      document: (row) => ({
        text: [
          opnameScopeText(row, categories),
          row.startedByName ?? '',
          ...row.counters.map((counter) => counter.name ?? ''),
        ],
        codes: [row.opnameNumber],
      }),
      matches: (row, facets) => facets.stages.length === 0 || facets.stages.includes(row.stage),
      value: (row, column) => (column === 'number' ? row.startedAt : row.countedCount),
    }),
    [categories],
  );
  const shown = useMemo(() => viewRows(rows, view, how, synonyms), [rows, view, how, synonyms]);
  const stageOptions = [...new Set(rows.map((row) => row.stage))].map((stage) => ({
    value: stage,
    label: ti(`inventory.opname.stage.${stage}`),
  }));
  return (
    <TableFrame
      view={view}
      onViewChange={setView}
      rows={shown.rows}
      total={shown.total}
      loading={false}
      columns={columns}
      lockedColumns={['number']}
      getRowId={(row) => row.id}
      filters={
        <ChoiceFacet
          label={ti('inventory.opname.list.col.stage')}
          options={stageOptions}
          selected={view.facets.stages}
          onChange={(stages) => setView(changeView(view, { facets: { stages } }))}
          testId={`${testId}.filter.stage`}
        />
      }
      filtered={view.facets.stages.length > 0}
      download={listDownload(opnameSheet(categories), () =>
        Promise.resolve(viewRows(rows, everyRow(view), how, synonyms).rows),
      )}
      onResetFilters={() => setView(changeView(view, { facets: NO_STAGES }))}
      selectedId={null}
      onSelect={(row) => onOpen(row.id)}
      empty={
        <StatePanel
          icon={ClipboardCheck}
          title={ti('inventory.opname.list.empty')}
          action={
            onStart === null ? undefined : (
              <Button
                label={ti('inventory.opname.list.start')}
                variant="secondary"
                icon={Play}
                onClick={onStart}
              />
            )
          }
        />
      }
      label={ti('inventory.opname.list.history')}
      testId={testId}
    />
  );
}

type Column = ColumnDef<OpnameRow, unknown>;

const NO_STAGES: { readonly stages: readonly string[] } = { stages: [] };
const HISTORY_SORTABLE = ['number', 'progress'] as const;

function historyColumns(
  runtime: InventoryRuntime,
  categories: readonly CategoryRow[],
  approvals: OpnameApprovals,
): Column[] {
  return [
    {
      id: 'number',
      accessorFn: (row) => row.startedAt,
      header: ti('inventory.opname.list.col.number'),
      meta: { track: 'minmax(160px, 1fr)' },
      cell: ({ row: { original: row } }) => (
        <span className="flex min-w-0 flex-col">
          <RecordNumber value={row.opnameNumber} />
          <span className="tabular text-small text-text-muted">{formatDay(row.startedAt)}</span>
        </span>
      ),
    },
    {
      id: 'scope',
      accessorFn: (row) => opnameScopeText(row, categories),
      header: ti('inventory.opname.list.col.scope'),
      enableSorting: false,
      meta: { track: 'minmax(220px, 3fr)', fold: 2 },
      cell: ({ row: { original: row } }) => (
        <OverflowText text={opnameScopeText(row, categories)} className="text-body text-text" />
      ),
    },
    {
      id: 'progress',
      accessorFn: (row) => row.countedCount,
      header: ti('inventory.opname.list.col.progress'),
      meta: { track: 'minmax(180px, 2fr)', fold: 1 },
      cell: ({ row: { original: row } }) => (
        <Progress
          done={row.countedCount}
          total={row.partCount}
          unit={ti('inventory.opname.progressUnit')}
          label={opnameProgressText(row)}
        />
      ),
    },
    {
      id: 'stage',
      accessorFn: (row) => row.stage,
      header: ti('inventory.opname.list.col.stage'),
      enableSorting: false,
      meta: { track: 'minmax(190px, auto)' },
      cell: ({ row: { original: row } }) => {
        const chip = opnameStageChip(runtime, row, approvals[row.id]);
        return <Chip label={chip.label} icon={CHIP_ICON[chip.icon]} tone={chip.tone} />;
      },
    },
  ];
}
