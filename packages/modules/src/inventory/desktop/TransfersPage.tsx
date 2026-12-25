// Kiriman on the counter PC: parts sent between this store and the business's others, the open ones
// first, with the selected transfer open beside them. Sending is F2, for whoever may send. The list
// is read whole (open ones are few, the full list the newest few hundred), so it searches, filters,
// sorts and pages here, where the other stores' names are known.
import { useDoneNote, useToastScope } from '../../screen-kit/index.js';
import { formatDay, t } from '@bolusi/i18n';
import {
  Button,
  Chip,
  OverflowText,
  PageHeader,
  SearchField,
  StatePanel,
  Tabs,
  type ColumnDef,
  type Crumb,
  LIST_PANE,
  listPaneGrid,
  Progress,
  RecordNumber,
} from '@bolusi/ui-web';
import { ArrowLeftRight, Inbox, Percent, Send } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { QueryPanel, overlayOpen, typingInField } from '../../screen-kit/desktop/index.js';
import { ChoiceFacet, DayFacet, TableFrame } from '../../screen-kit/desktop/table.js';
import { listDownload } from '../../screen-kit/sheet.js';
import { dayRangeBounds, type DayRange } from '../../screen-kit/days.js';
import { useShopSynonyms } from '../../screen-kit/shop-words.js';
import {
  changeView,
  everyRow,
  tableView,
  useTableView,
  viewRows,
  type RowsHow,
} from '../../screen-kit/table-view.js';
import { transferSheet } from '../sheets.js';
import { INVENTORY_PERMISSION, type TransferStage } from '../constants.js';
import { ti, type InventoryKey } from '../i18n.js';
import { useInventoryQuery, useInventoryRuntime } from '../runtime.js';
import { useRequestsAsked } from '../transfers/request-forms.js';
import {
  otherStoreId,
  otherStoreText,
  transferSearch,
  type KirimanView,
  type StoreChoice,
} from '../transfers/form.js';
import { TRANSFER_FILTERS, type TransferRow } from '../transfers/queries.js';
import { RequestsSection } from './RequestsSection.js';
import { useStores } from '../transfers/stores.js';
import { useShippingPriceAccess } from '../transfers/shipping-price-forms.js';
import { MarkupsDialog } from './ShippingPrices.js';
import { CHIP_ICON } from '../../screen-kit/desktop/chip-icon.js';
import { transferChip } from '../transfers/tracking-view.js';
import { storeDayBounds } from '@bolusi/schemas';
import { SendDialog } from './transfer-dialogs.js';
import { TransferPane } from './TransferPane.js';

interface TransferFacets {
  readonly directions: readonly TransferRow['direction'][];
  readonly stores: readonly string[];
  readonly stages: readonly TransferStage[];
  readonly sent: DayRange | null;
}

const NO_FACETS: TransferFacets = { directions: [], stores: [], stages: [], sent: null };
const DIRECTIONS: readonly TransferRow['direction'][] = ['out', 'in'];
const OPEN_STAGES: readonly TransferStage[] = ['sent', 'partial', 'over'];
const ALL_STAGES: readonly TransferStage[] = [...OPEN_STAGES, 'done', 'cancelled'];
const TRANSFER_SORTABLE = ['store', 'number', 'progress'] as const;
type TransferColumn = (typeof TRANSFER_SORTABLE)[number];

const facetCount = (facets: TransferFacets): number =>
  facets.directions.length +
  facets.stores.length +
  facets.stages.length +
  (facets.sent === null ? 0 : 1);

export interface TransfersPageProps {
  /** Where the page sits in its place (Barang › Kiriman). */
  readonly place: { readonly title: string; readonly trail: readonly Crumb[] };
  /** Open, all, or Permintaan barang, owned by the app so it survives a trip to another page. */
  readonly filter: KirimanView;
  readonly onFilterChange: (filter: KirimanView) => void;
  /** The Kiriman to open beside the list (an item's stock history). */
  readonly openTransferId?: string | undefined;
  /** What another store asked for, to open beside the list of requests (Tanya AI). */
  readonly openRequestId?: string | undefined;
}

const KIRIMAN_VIEWS: readonly KirimanView[] = [...TRANSFER_FILTERS, 'requests'];
const viewLabel = (value: KirimanView): string =>
  ti(
    value === 'open'
      ? 'inventory.transfer.list.open'
      : value === 'all'
        ? 'inventory.transfer.list.all'
        : 'inventory.request.section',
  );

export function TransfersPage({
  place,
  filter,
  onFilterChange,
  openTransferId,
  openRequestId,
}: TransfersPageProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const stores = useStores();
  const [view, setView] = useTableView(
    'inventory.transfers',
    () => tableView<TransferFacets, TransferColumn>(NO_FACETS),
    { sortable: TRANSFER_SORTABLE },
  );
  const synonyms = useShopSynonyms();
  const [reloadNonce, setReloadNonce] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(openTransferId ?? null);
  useToastScope(selectedId);
  const [sending, setSending] = useState(false);
  const [asking, setAsking] = useState(false);
  const [asked, setAsked] = useState<{
    readonly requestId: string;
    readonly notice: InventoryKey | null;
  } | null>(openRequestId === undefined ? null : { requestId: openRequestId, notice: null });
  const requests = filter === 'requests';
  const toAnswer = useRequestsAsked(runtime);
  // The transfer list's own filter: the requests tab reads the open transfers underneath.
  const transferFilter = requests ? 'open' : filter;
  const [markups, setMarkups] = useState(false);
  const shippingAccess = useShippingPriceAccess();
  const { note: notice, say: setNotice } = useDoneNote<InventoryKey>((key) => ti(key));
  const tableRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const sends = runtime.hasPermission(INVENTORY_PERMISSION.transfer);
  const testId = 'inventory.desk.transfers';

  const query = useInventoryQuery(
    async (rt) => ({
      filter: transferFilter,
      rows: (await rt.query('listTransfers', { filter: transferFilter, limit: 500 })).rows,
    }),
    `desk.transfers:${transferFilter}:${String(reloadNonce)}`,
  );
  const loaded = query.status === 'ready' ? query.data : null;
  const stale = loaded !== null && loaded.filter !== transferFilter;
  const how = useMemo((): RowsHow<TransferRow, TransferFacets, string> => {
    const { from, before } =
      view.facets.sent === null
        ? { from: undefined, before: undefined }
        : dayRangeBounds(view.facets.sent);
    return {
      ...transferSearch(stores),
      matches: (row, facets) =>
        (facets.directions.length === 0 || facets.directions.includes(row.direction)) &&
        (facets.stores.length === 0 || facets.stores.includes(otherStoreId(row))) &&
        (facets.stages.length === 0 || facets.stages.includes(row.stage)) &&
        (from === undefined || row.sentAt >= from) &&
        (before === undefined || row.sentAt < before),
      value: (row, column) =>
        column === 'store'
          ? otherStoreText(row, stores)
          : column === 'number'
            ? row.sentAt
            : row.sentQty,
    };
  }, [view.facets.sent, stores]);
  const shown = useMemo(
    () => viewRows(loaded?.rows ?? [], view, how, synonyms),
    [loaded, view, how, synonyms],
  );
  const setFacets = (patch: Partial<TransferFacets>): void =>
    setView(changeView(view, { facets: { ...view.facets, ...patch } }));
  const stageOptions = transferFilter === 'open' ? OPEN_STAGES : ALL_STAGES;

  const closePane = (): void => {
    setSelectedId(null);
    setNotice(null);
    tableRef.current?.focus();
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (overlayOpen()) return;
      if (event.key === 'F2' && sends) {
        event.preventDefault();
        setSending(true);
      } else if (event.key === 'F3' && sends) {
        event.preventDefault();
        setAsking(true);
      } else if (
        event.key === 'Escape' &&
        !requests &&
        selectedId !== null &&
        !typingInField(event.target)
      ) {
        closePane();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [selectedId, sends, requests]);

  // The store day, so the columns are made again only when the day turns.
  const today = storeDayBounds(runtime.now?.() ?? Date.now()).start;
  const columns = useMemo(() => transferColumns(stores, today), [stores, today]);
  const problem =
    query.status === 'unauthorized' || query.status === 'error' ? (
      <QueryPanel query={query} onRetry={() => setReloadNonce((n) => n + 1)}>
        {() => null}
      </QueryPanel>
    ) : undefined;
  const empty = (
    <StatePanel
      icon={ArrowLeftRight}
      title={ti(
        transferFilter === 'open'
          ? 'inventory.transfer.list.emptyOpen'
          : 'inventory.transfer.list.emptyAll',
      )}
      action={
        sends ? (
          <Button
            label={ti('inventory.transfer.list.new')}
            variant="secondary"
            icon={Send}
            onClick={() => setSending(true)}
          />
        ) : undefined
      }
    />
  );
  const filters = (
    <>
      <ChoiceFacet
        label={ti('inventory.transfer.desk.filter.direction')}
        options={DIRECTIONS.map((direction) => ({
          value: direction,
          label: ti(`inventory.transfer.desk.filter.${direction}`),
        }))}
        selected={view.facets.directions}
        onChange={(chosen) => setFacets({ directions: chosen as TransferRow['direction'][] })}
        testId={`${testId}.filter.direction`}
      />
      <ChoiceFacet
        label={ti('inventory.transfer.desk.filter.store')}
        options={stores.map((store) => ({ value: store.id, label: store.name }))}
        selected={view.facets.stores}
        onChange={(chosen) => setFacets({ stores: chosen })}
        testId={`${testId}.filter.store`}
      />
      <ChoiceFacet
        label={ti('inventory.transfer.desk.filter.stage')}
        options={stageOptions.map((stage) => ({
          value: stage,
          label: ti(`inventory.transfer.stage.${stage}`),
        }))}
        selected={view.facets.stages.filter((stage) => stageOptions.includes(stage))}
        onChange={(chosen) => setFacets({ stages: chosen as TransferStage[] })}
        testId={`${testId}.filter.stage`}
      />
      <DayFacet
        label={ti('inventory.transfer.desk.filter.sent')}
        value={view.facets.sent}
        onChange={(sent) => setFacets({ sent })}
        now={Date.now()}
        testId={`${testId}.filter.sent`}
      />
    </>
  );

  const tabs = (
    <Tabs<KirimanView>
      items={KIRIMAN_VIEWS.map((value) => ({
        value,
        label: viewLabel(value),
        ...(value === 'requests' && toAnswer > 0 ? { count: toAnswer, waiting: true } : {}),
      }))}
      value={filter}
      onChange={(next) => {
        // A stage the other tab cannot hold is dropped, so no hidden filter empties it.
        setView(changeView(view, { facets: { ...view.facets, stages: [] } }));
        onFilterChange(next);
      }}
      label={place.title}
      testId={`${testId}.views`}
    />
  );
  /** A Kiriman just made or opened from a request: shown open beside the open ones. */
  const showTransfer = (transferId: string, notice: InventoryKey | null = null): void => {
    onFilterChange('open');
    setSelectedId(transferId);
    setNotice(notice);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={testId}>
      <PageHeader
        title={place.title}
        trail={place.trail}
        trailLabel={t('core.nav.trail')}
        actions={
          sends || shippingAccess.sets ? (
            <>
              {shippingAccess.sets ? (
                <Button
                  label={ti('inventory.markup.title')}
                  variant="secondary"
                  icon={Percent}
                  onClick={() => setMarkups(true)}
                  data-testid={`${testId}.markups`}
                />
              ) : null}
              {sends ? (
                <Button
                  label={ti('inventory.request.new')}
                  variant="secondary"
                  icon={Inbox}
                  shortcut="F3"
                  onClick={() => setAsking(true)}
                  data-testid={`${testId}.ask`}
                />
              ) : null}
              {sends ? (
                <Button
                  label={ti('inventory.transfer.list.new')}
                  // One filled button in view: with an open pane, its next step is the primary.
                  variant={selectedId === null && !requests ? 'primary' : 'secondary'}
                  icon={Send}
                  shortcut="F2"
                  onClick={() => setSending(true)}
                  data-testid={`${testId}.new`}
                />
              ) : null}
            </>
          ) : undefined
        }
      >
        <SearchField
          value={view.text}
          onChange={(text) => setView(changeView(view, { text }))}
          placeholder={ti(
            requests ? 'inventory.request.searchShort' : 'inventory.transfer.desk.searchHint',
          )}
          label={t('core.action.search')}
          clearLabel={t('core.table.clearSearch')}
          shortcut="/"
          className="w-full max-w-[520px]"
          testId={`${testId}.search`}
        />
      </PageHeader>

      <div className="flex min-h-0 flex-1 flex-col @container">
        {requests ? (
          <RequestsSection
            text={view.text}
            tabs={tabs}
            label={place.title}
            opened={asked}
            onSent={showTransfer}
            onAsk={() => setAsking(true)}
          />
        ) : (
          <div className={listPaneGrid(selectedId !== null)}>
            <div className="flex min-h-0 min-w-0 flex-col">
              <div className="px-6">{tabs}</div>
              <TableFrame
                view={view}
                onViewChange={setView}
                rows={shown.rows}
                total={loaded === null ? null : shown.total}
                stale={stale}
                loading={query.status === 'loading'}
                columns={columns}
                lockedColumns={['store']}
                getRowId={(row) => row.id}
                filters={filters}
                filtered={facetCount(view.facets) > 0}
                download={
                  loaded === null || stale
                    ? null
                    : listDownload(
                        transferSheet(`${place.title} · ${viewLabel(transferFilter)}`, stores),
                        () =>
                          Promise.resolve(
                            viewRows(loaded.rows, everyRow(view), how, synonyms).rows,
                          ),
                      )
                }
                onResetFilters={() => setView(changeView(view, { facets: NO_FACETS }))}
                selectedId={selectedId}
                onSelect={(row) => {
                  setNotice(null);
                  setSelectedId(row.id);
                }}
                onActivate={() => paneRef.current?.querySelector<HTMLElement>('section')?.focus()}
                bodyRef={tableRef}
                empty={empty}
                problem={problem}
                label={place.title}
                testId={`${testId}.table`}
              />
            </div>
            {selectedId === null ? null : (
              <div ref={paneRef} className={LIST_PANE}>
                <TransferPane
                  // A fresh pane per transfer: nothing said about the last one carries over.
                  key={selectedId}
                  transferId={selectedId}
                  onClose={closePane}
                  notice={notice}
                  onClearNotice={() => setNotice(null)}
                />
              </div>
            )}
          </div>
        )}
      </div>
      {markups ? (
        <MarkupsDialog
          onClose={() => setMarkups(false)}
          onDone={() => {
            setMarkups(false);
            setNotice('inventory.markup.saved');
          }}
        />
      ) : null}
      {sending ? (
        <SendDialog
          onClose={() => setSending(false)}
          onDone={(transferId) => {
            setSending(false);
            // A new transfer is an open one: show it there, open beside the list.
            showTransfer(transferId, 'inventory.transfer.done.sent');
          }}
        />
      ) : null}
      {asking ? (
        <SendDialog
          mode="ask"
          onClose={() => setAsking(false)}
          onDone={(requestId) => {
            setAsking(false);
            onFilterChange('requests');
            setAsked({ requestId, notice: 'inventory.request.done.asked' });
          }}
        />
      ) : null}
    </div>
  );
}

type Column = ColumnDef<TransferRow, unknown>;

function transferColumns(stores: readonly StoreChoice[], now: number): Column[] {
  return [
    {
      id: 'store',
      accessorFn: (row) => otherStoreText(row, stores),
      header: ti('inventory.transfer.desk.col.store'),
      meta: { track: 'minmax(160px, 3fr)' },
      cell: ({ row: { original: row } }) => (
        <OverflowText
          text={otherStoreText(row, stores)}
          className="text-body font-semibold text-text"
        />
      ),
    },
    {
      id: 'number',
      accessorFn: (row) => row.sentAt,
      header: ti('inventory.transfer.desk.col.number'),
      meta: { track: 'minmax(130px, 1fr)' },
      cell: ({ row: { original: row } }) => (
        <span className="flex min-w-0 flex-col">
          <RecordNumber value={row.transferNumber} />
          <span className="tabular text-small text-text-muted">{formatDay(row.sentAt, now)}</span>
        </span>
      ),
    },
    {
      id: 'progress',
      accessorFn: (row) => row.arrivedQty,
      header: ti('inventory.transfer.desk.col.progress'),
      // The count alone, on one line: the parts' number is in the pane.
      meta: { track: 'minmax(150px, 2fr)', fold: 1 },
      cell: ({ row: { original: row } }) => (
        <Progress
          done={row.arrivedQty}
          total={row.sentQty}
          unit={ti('inventory.transfer.list.progressUnit')}
          label={ti('inventory.transfer.list.progress', {
            arrived: row.arrivedQty,
            sent: row.sentQty,
          })}
        />
      ),
    },
    {
      id: 'stage',
      accessorFn: (row) => row.stage,
      enableSorting: false,
      header: ti('inventory.transfer.desk.col.stage'),
      meta: { track: 'minmax(160px, auto)' },
      cell: ({ row: { original: row } }) => {
        const chip = transferChip(row, now);
        return (
          <span data-testid={`inventory.desk.transfers.table.stage.${row.id}`}>
            <Chip label={chip.label} icon={CHIP_ICON[chip.icon]} tone={chip.tone} />
          </span>
        );
      },
    },
  ];
}
