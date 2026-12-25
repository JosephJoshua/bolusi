// Permintaan barang on the counter PC, under Kiriman's "Permintaan" tab: requests asked by this store
// and of it, those waiting first, with the selected one open beside them. The store asked sends from
// the pane (the send dialog comes filled from the request) or declines with why; the store that
// asked withdraws one still waiting. It reads and offers what the phone's does (request-forms).
import { useDoneNote, useOnChange, useToastScope } from '../../screen-kit/index.js';
import { formatDay, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  Chip,
  ConfirmDialog,
  IconButton,
  OverflowText,
  Section,
  StatePanel,
  TextArea,
  type ColumnDef,
  LIST_PANE,
  listPaneGrid,
} from '@bolusi/ui-web';
import { Inbox, SearchX, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import {
  ActionError,
  QueryPanel,
  TaskDialog,
  overlayOpen,
  typingInField,
} from '../../screen-kit/desktop/index.js';
import { TableFrame } from '../../screen-kit/desktop/table.js';
import { useShopSynonyms } from '../../screen-kit/shop-words.js';
import { changeView, tableView, useTableView, viewRows } from '../../screen-kit/table-view.js';
import { INVENTORY_PERMISSION } from '../constants.js';
import { ti, type InventoryKey } from '../i18n.js';
import { useInventoryRuntime } from '../runtime.js';
import { storeName, type StoreChoice } from '../transfers/form.js';
import {
  requestChip,
  requestLineText,
  requestLines,
  requestMoves,
  requestSearch,
  requestSize,
  requestTitle,
  sendFromRequest,
  useDeclineRequest,
  useStockRequest,
  useStockRequests,
  useWithdrawRequest,
} from '../transfers/request-forms.js';
import {
  MAX_REQUEST_NOTE,
  type StockRequestDetailRow,
  type StockRequestRow,
} from '../transfers/requests.js';
import { useStores } from '../transfers/stores.js';
import { CHIP_ICON } from '../../screen-kit/desktop/chip-icon.js';
import { SendDialog } from './transfer-dialogs.js';

const SORTABLE = ['store', 'date'] as const;
type RequestColumn = (typeof SORTABLE)[number];

/** Waiting ones first (those this store must send before those it waits for), newest first. */
function waitingFirst(a: StockRequestRow, b: StockRequestRow): number {
  const rank = (row: StockRequestRow) =>
    row.closedAs !== null ? 2 : row.direction === 'in' ? 0 : 1;
  return rank(a) - rank(b) || b.createdAt - a.createdAt;
}

export interface RequestsSectionProps {
  /** The page's search text. */
  readonly text: string;
  /** Kiriman's tabs, above the table. */
  readonly tabs: ReactNode;
  readonly label: string;
  /** A request to open beside the list, with its notice when it was just made. */
  readonly opened: { readonly requestId: string; readonly notice: InventoryKey | null } | null;
  /** A send from a request made a Kiriman: the page shows it. */
  readonly onSent: (transferId: string) => void;
  readonly onAsk: () => void;
}

export function RequestsSection({
  text,
  tabs,
  label,
  opened,
  onSent,
  onAsk,
}: RequestsSectionProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const stores = useStores();
  const synonyms = useShopSynonyms();
  const [view, setView] = useTableView(
    'inventory.requests',
    () => tableView<Record<string, never>, RequestColumn>({}),
    { sortable: SORTABLE },
  );
  const [reloadNonce, setReloadNonce] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(opened?.requestId ?? null);
  useToastScope(selectedId);
  const { note: notice, say: setNotice } = useDoneNote<InventoryKey>((key) => ti(key));
  useOnChange(() => {
    if (opened === null) return;
    setSelectedId(opened.requestId);
    setNotice(opened.notice);
  }, [opened, setNotice]);
  const tableRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const asks = runtime.hasPermission(INVENTORY_PERMISSION.transfer);
  const testId = 'inventory.desk.requests';

  const query = useStockRequests(reloadNonce);
  const loaded = useMemo(
    () => (query.status === 'ready' ? [...query.data].sort(waitingFirst) : null),
    [query],
  );
  const searched = useMemo(() => changeView(view, { text }), [view, text]);
  const how = useMemo(
    () => ({
      ...requestSearch(stores),
      matches: () => true,
      value: (row: StockRequestRow, column: RequestColumn) =>
        column === 'store' ? requestTitle(row, stores) : row.createdAt,
    }),
    [stores],
  );
  const shown = useMemo(
    () => viewRows(loaded ?? [], searched, how, synonyms),
    [loaded, searched, how, synonyms],
  );

  const closePane = (): void => {
    setSelectedId(null);
    setNotice(null);
    tableRef.current?.focus();
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (overlayOpen()) return;
      if (event.key === 'Escape' && selectedId !== null && !typingInField(event.target)) {
        closePane();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const columns = useMemo(() => requestColumns(stores), [stores]);
  const problem =
    query.status === 'unauthorized' || query.status === 'error' ? (
      <QueryPanel query={query} onRetry={() => setReloadNonce((n) => n + 1)}>
        {() => null}
      </QueryPanel>
    ) : undefined;

  return (
    <div className={listPaneGrid(selectedId !== null)}>
      <div className="flex min-h-0 min-w-0 flex-col">
        <div className="px-6">{tabs}</div>
        <TableFrame
          view={view}
          onViewChange={setView}
          rows={shown.rows}
          total={loaded === null ? null : shown.total}
          loading={query.status === 'loading'}
          columns={columns}
          lockedColumns={['store']}
          getRowId={(row) => row.id}
          filtered={false}
          download={null}
          narrowed={text.trim() !== ''}
          onResetFilters={() => setView(changeView(view, { text: '' }))}
          selectedId={selectedId}
          onSelect={(row) => {
            setNotice(null);
            setSelectedId(row.id);
          }}
          onActivate={() => paneRef.current?.querySelector<HTMLElement>('section')?.focus()}
          bodyRef={tableRef}
          empty={
            <StatePanel
              icon={Inbox}
              title={ti('inventory.request.emptyList')}
              action={
                asks ? (
                  <Button label={ti('inventory.request.new')} variant="secondary" onClick={onAsk} />
                ) : undefined
              }
            />
          }
          problem={problem}
          label={label}
          testId={`${testId}.table`}
        />
      </div>
      {selectedId === null ? null : (
        <div ref={paneRef} className={LIST_PANE}>
          <RequestPane
            key={selectedId}
            requestId={selectedId}
            onClose={closePane}
            onSent={onSent}
            notice={notice}
            onClearNotice={() => setNotice(null)}
          />
        </div>
      )}
    </div>
  );
}

type Column = ColumnDef<StockRequestRow, unknown>;

function requestColumns(stores: readonly StoreChoice[]): Column[] {
  return [
    {
      id: 'store',
      accessorFn: (row) => requestTitle(row, stores),
      header: ti('inventory.transfer.desk.col.store'),
      meta: { track: 'minmax(200px, 3fr)' },
      cell: ({ row: { original: row } }) => (
        <span className="flex min-w-0 flex-col">
          <OverflowText
            text={requestTitle(row, stores)}
            className="text-body font-semibold text-text"
          />
          <span className="tabular text-small text-text-muted">{requestSize(row)}</span>
        </span>
      ),
    },
    {
      id: 'date',
      accessorFn: (row) => row.createdAt,
      header: ti('inventory.transfer.desk.col.date'),
      meta: { track: 'minmax(110px, 1fr)' },
      cell: ({ row: { original: row } }) => (
        <span className="tabular text-body text-text">{formatDay(row.createdAt)}</span>
      ),
    },
    {
      id: 'state',
      accessorFn: (row) => row.closedAs ?? '',
      enableSorting: false,
      header: ti('inventory.transfer.desk.col.stage'),
      meta: { track: 'minmax(150px, auto)' },
      cell: ({ row: { original: row } }) => {
        const chip = requestChip(row);
        return (
          <span data-testid={`inventory.desk.requests.table.state.${row.id}`}>
            <Chip label={chip.label} icon={CHIP_ICON[chip.icon]} tone={chip.tone} />
          </span>
        );
      },
    },
  ];
}

type Task = 'none' | 'send' | 'decline' | 'withdraw';

function RequestPane({
  requestId,
  onClose,
  onSent,
  notice,
  onClearNotice,
}: {
  readonly requestId: string;
  readonly onClose: () => void;
  readonly onSent: (transferId: string) => void;
  readonly notice: InventoryKey | null;
  readonly onClearNotice: () => void;
}): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const stores = useStores();
  const [reloadNonce, setReloadNonce] = useState(0);
  const [task, setTask] = useState<Task>('none');
  const { note: done, say: setDone } = useDoneNote<InventoryKey>((key) => ti(key));
  const say = (key: InventoryKey | null): void => {
    onClearNotice();
    setDone(key);
  };
  const { runner, withdraw } = useWithdrawRequest(() => say('inventory.request.done.withdrawn'));
  const query = useStockRequest(requestId, reloadNonce);
  const request = query.status === 'ready' ? query.data : undefined;
  const shown = done ?? notice;
  const testId = 'inventory.desk.request';

  return (
    <section
      aria-label={
        request === undefined ? ti('inventory.request.section') : requestTitle(request, stores)
      }
      data-testid={testId}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col border-l border-border bg-surface focus:outline-none"
    >
      <QueryPanel query={query} onRetry={() => setReloadNonce((n) => n + 1)}>
        {(row) =>
          row === undefined ? (
            <StatePanel
              icon={SearchX}
              title={t('core.errors.ENTITY_NOT_FOUND')}
              action={<Button label={t('core.action.close')} onClick={onClose} />}
              testId={`${testId}.missing`}
            />
          ) : (
            <>
              {renderHeader(row)}
              <div className="min-h-0 flex-1 scroll-pane-6">
                <div className="flex flex-col gap-8 pb-10 pt-4">
                  {runner.errorCode !== null ? (
                    <ActionError errorCode={runner.errorCode} onDismiss={runner.clearError} />
                  ) : shown !== null ? (
                    <Banner
                      tone="success"
                      message={ti(shown)}
                      onDismiss={() => say(null)}
                      dismissLabel={t('core.action.close')}
                    />
                  ) : null}
                  {renderBody(row)}
                </div>
              </div>
            </>
          )
        }
      </QueryPanel>
      {request === undefined ? null : renderTask(request)}
    </section>
  );

  function renderHeader(row: StockRequestDetailRow): React.JSX.Element {
    const chip = requestChip(row);
    const moves = requestMoves(row, runtime);
    return (
      <header className="flex flex-col gap-4 border-b border-border px-6 pb-4 pt-4">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-title font-bold text-text" data-testid={`${testId}.store`}>
              {requestTitle(row, stores)}
            </h2>
            <p className="tabular text-small text-text-muted">{requestSize(row)}</p>
          </div>
          <div className="-mr-2 flex shrink-0 items-center gap-1">
            <IconButton
              icon={X}
              label={t('core.action.close')}
              onClick={onClose}
              data-testid={`${testId}.close`}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span data-testid={`${testId}.state`}>
            <Chip label={chip.label} icon={CHIP_ICON[chip.icon]} tone={chip.tone} />
          </span>
          {moves.decline ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                label={ti('inventory.request.action.decline')}
                variant="secondary"
                onClick={() => {
                  say(null);
                  setTask('decline');
                }}
                disabled={runner.busy}
                data-testid={`${testId}.decline`}
              />
              {moves.send ? (
                <Button
                  label={ti('inventory.request.action.send')}
                  variant="primary"
                  onClick={() => {
                    say(null);
                    setTask('send');
                  }}
                  disabled={runner.busy}
                  data-testid={`${testId}.send`}
                />
              ) : null}
            </div>
          ) : null}
        </div>
      </header>
    );
  }

  function renderBody(row: StockRequestDetailRow): React.JSX.Element {
    const moves = requestMoves(row, runtime);
    return (
      <>
        <div className="flex flex-col gap-1">
          {requestLines(row).map((line) => (
            <p key={line} className="text-small text-text-muted">
              {line}
            </p>
          ))}
          {row.closeReason === null ? null : (
            <p className="text-body text-text" data-testid={`${testId}.reason`}>
              {ti('inventory.request.detail.reason', { reason: row.closeReason })}
            </p>
          )}
          {row.note === null ? null : (
            <p className="text-body text-text" data-testid={`${testId}.note`}>
              {row.note}
            </p>
          )}
          {row.transferId === null ? null : (
            <div>
              <Button
                label={ti('inventory.request.detail.transfer')}
                variant="text"
                edge="start"
                onClick={() => onSent(row.transferId!)}
                data-testid={`${testId}.transfer`}
              />
            </div>
          )}
        </div>

        {moves.nothingHere ? (
          <p className="text-body font-semibold text-warning" data-testid={`${testId}.nothingHere`}>
            {ti('inventory.request.detail.nothingHere')}
          </p>
        ) : null}
        <Section title={ti('inventory.request.detail.lines')} testId={`${testId}.lines`}>
          <ul>
            {row.lines.map((line) => {
              const shown = requestLineText(row, line);
              return (
                <li
                  key={line.itemId}
                  className="flex items-start gap-4 border-b border-border py-2 last:border-b-0"
                  data-testid={`${testId}.line.${line.itemId}`}
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-body text-text">{line.name}</span>
                    {shown.meta === null ? null : (
                      <span
                        className={
                          moves.decline && shown.short
                            ? 'tabular text-small font-semibold text-warning'
                            : 'tabular text-small text-text-muted'
                        }
                      >
                        {shown.meta}
                      </span>
                    )}
                  </span>
                  <span className="tabular shrink-0 text-body font-semibold text-text">
                    {shown.qty}
                  </span>
                </li>
              );
            })}
          </ul>
        </Section>

        {moves.withdraw ? (
          <div>
            <Button
              label={ti('inventory.request.action.withdraw')}
              variant="dangerText"
              edge="start"
              onClick={() => {
                say(null);
                setTask('withdraw');
              }}
              disabled={runner.busy}
              data-testid={`${testId}.withdraw`}
            />
          </div>
        ) : null}
      </>
    );
  }

  function renderTask(row: StockRequestDetailRow): React.JSX.Element | null {
    switch (task) {
      case 'none':
        return null;
      case 'send':
        return (
          <SendDialog
            start={sendFromRequest(row)}
            onClose={() => setTask('none')}
            onDone={(transferId) => {
              setTask('none');
              onSent(transferId);
            }}
          />
        );
      case 'decline':
        return (
          <DeclineRequestDialog
            request={row}
            onClose={() => setTask('none')}
            onDone={() => {
              setTask('none');
              setDone('inventory.request.done.declined');
            }}
          />
        );
      case 'withdraw':
        return (
          <ConfirmDialog
            open
            title={ti('inventory.request.withdraw.title')}
            message={ti('inventory.request.withdraw.message', {
              store: storeName(stores, row.fromStoreId),
            })}
            confirmLabel={ti('inventory.request.action.withdraw')}
            cancelLabel={t('core.action.back')}
            closeLabel={t('core.action.close')}
            destructive
            onConfirm={() => {
              setTask('none');
              withdraw(row);
            }}
            onCancel={() => setTask('none')}
            testId={`${testId}.withdrawConfirm`}
          />
        );
    }
  }
}

/** Tolak permintaan: why this store will not send, which the store that asked reads. */
function DeclineRequestDialog({
  request,
  onClose,
  onDone,
}: {
  readonly request: StockRequestRow;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useDeclineRequest(request, onDone);
  const stores = useStores();
  const testId = 'inventory.desk.declineRequest';
  return (
    <TaskDialog
      title={ti('inventory.request.decline.title')}
      description={requestTitle(request, stores)}
      runner={form.runner}
      dirty={form.reason.trim() !== ''}
      discard={{
        title: ti('inventory.request.discard.title'),
        message: ti('inventory.request.discard.message'),
        confirm: ti('inventory.discard.confirm'),
        keep: ti('inventory.discard.keep'),
      }}
      onClose={onClose}
      submitLabel={ti('inventory.request.decline.confirm')}
      destructive
      onSubmit={form.save}
      submitDisabled={!form.ready}
      hint={form.ready ? null : ti('inventory.request.decline.reasonFirst')}
      size="sm"
      testId={testId}
    >
      <TextArea
        label={ti('inventory.request.decline.reason')}
        value={form.reason}
        onChange={(event) => form.setReason(event.target.value)}
        maxLength={MAX_REQUEST_NOTE}
        rows={2}
        autoFocus
        data-testid={`${testId}.reason`}
      />
    </TaskDialog>
  );
}
