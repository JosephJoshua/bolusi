// Perlu dicek on the counter PC: the requests an owner or Manajer may answer, oldest first, as a
// table with the servisan open beside it on its answer; the servisans holding a part in another
// Kualitas than agreed; and what else waits on them across the store, as buttons that open the page
// where it is worked off; and the cash records and stock counts the server flagged. Only what has
// something in it shows. The two tables search (one field), the requests filter and sort too, in the
// shared table over what the device read.
import { formatMoney, formatRelative, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  ConfirmDialog,
  PageHeader,
  SearchField,
  StatePanel,
  type ColumnDef,
  LIST_PANE,
  listPaneGrid,
} from '@bolusi/ui-web';
import {
  Ban,
  Check,
  CheckCheck,
  ClipboardCheck,
  ClipboardX,
  Clock,
  Package,
  ShoppingCart,
  Smartphone,
  type LucideIcon,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';

import { ApprovalDialog } from '../../approvals/desktop/ApprovalViews.js';
import { approvalKindKey, ta } from '../../approvals/i18n.js';
import type { ApprovalRow } from '../../approvals/queries.js';
import { isPayApproval } from '../../pay/approval-copy.js';
import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { ChoiceFacet, TableFrame } from '../../screen-kit/desktop/table.js';
import { changeView, tableView, useTableView, viewRows } from '../../screen-kit/table-view.js';
import { refusedMessage, useTick } from '../../screen-kit/index.js';
import { describeRepairApproval } from '../approval-copy.js';
import {
  ATTENTION_COUNTS,
  ATTENTION_COUNT_KEY,
  FLAGGED_COPY,
  attentionCount,
  attentionEmpty,
  readAttention,
  useMarkAllCountsChecked,
  useMarkCountChecked,
  type AttentionCount,
  type AttentionRequest,
  type FlaggedGroup,
  type FlaggedKind,
  type FlaggedRow,
  type WrongGradeTicket,
} from '../attention.js';
import { wrongGradeLines, wrongPartText } from '../part-grade-notice.js';
import { usePriceGrades, usePriceTypes } from '../price-list.js';
import {
  marginDetail,
  marginPhones,
  marginTitle,
  useMarginAnswers,
  type PriceMarginRow,
} from '../price-margins.js';
import { UNCOLLECTED_REFRESH_MS } from '../flows.js';
import { tn } from '../i18n.js';
import { useRepairQuery, useRepairRuntime } from '../runtime.js';
import type { IntakeDraft } from '../flows.js';
import { TwoLines } from './parts.js';
import { TicketPane } from './TicketPane.js';

const ICON: Readonly<Record<AttentionCount, LucideIcon>> = {
  missing: Smartphone,
  uncollected: Clock,
  belowZero: Package,
  partlyReceived: ShoppingCart,
  opnameWaiting: ClipboardCheck,
  opnameUnapplied: ClipboardX,
  refused: Ban,
};

const NO_KINDS: { readonly kinds: readonly string[] } = { kinds: [] };
const NO_FACETS: Readonly<Record<string, never>> = {};
const REQUEST_SORTABLE = ['asked'] as const;

export interface AttentionPageProps {
  readonly now: () => number;
  /** This person's own changes the server refused, still to be looked at. */
  readonly refused: number;
  readonly onOpenList: (list: AttentionCount) => void;
  readonly onOpenSyncStatus?: (() => void) | undefined;
  readonly onStartClaim?: ((draft: IntakeDraft) => void) | undefined;
}

/** The servisan open beside the table, and the request it was opened on (none from a part). */
interface Open {
  readonly ticketId: string;
  readonly requestId: string | null;
}

export function AttentionPage({
  now,
  refused,
  onOpenList,
  onOpenSyncStatus,
  onStartClaim,
}: AttentionPageProps): React.JSX.Element {
  const [reloadNonce, setReloadNonce] = useState(0);
  const hour = useTick(UNCOLLECTED_REFRESH_MS);
  const query = useRepairQuery(
    (rt) => readAttention(rt, now()),
    `desk.attention:${String(reloadNonce)}:${String(hour)}`,
  );
  const runtime = useRepairRuntime();
  const [open, setOpen] = useState<Open | null>(null);
  // A request about a person (a kasbon) has no servisan to open: it is answered in a dialog here.
  const [deciding, setDeciding] = useState<ApprovalRow | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const loaded = query.status === 'ready' ? query.data : null;
  const readAt = now();
  const columns = useMemo(() => requestColumns(readAt), [readAt]);
  const [view, setView] = useTableView(
    'repair.attention',
    () => tableView<typeof NO_KINDS, (typeof REQUEST_SORTABLE)[number]>(NO_KINDS),
    { sortable: REQUEST_SORTABLE },
  );
  const requests = loaded?.requests;
  const shown = useMemo(
    () =>
      viewRows(requests ?? [], view, {
        id: (row) => row.request.id,
        document: (row) => ({
          text: [
            row.ticket?.customerName ?? '',
            row.ticket?.deviceBrand ?? '',
            row.ticket?.deviceModel ?? '',
            row.request.requestedByName ?? '',
            row.request.reason,
          ],
          codes: [row.ticket?.ticketNumber ?? ''],
        }),
        matches: (row, facets) =>
          facets.kinds.length === 0 || facets.kinds.includes(row.request.kind),
        value: (row) => row.request.requestedAt,
      }),
    [requests, view],
  );
  const kindOptions = [...new Set((requests ?? []).map((row) => row.request.kind))].map((kind) => ({
    value: kind,
    label: ta(approvalKindKey(kind)),
  }));
  const check = useMarkCountChecked(() => setReloadNonce((n) => n + 1));
  const checkAll = useMarkAllCountsChecked(() => setReloadNonce((n) => n + 1));
  const [askingAll, setAskingAll] = useState<{
    kind: FlaggedKind;
    rows: readonly FlaggedRow[];
  } | null>(null);
  const gradeColumns = useMemo(() => wrongGradeColumns(), []);
  const wrongGrades = useMemo(() => loaded?.wrongGrades ?? [], [loaded]);
  const [gradeView, setGradeView] = useTableView('repair.attention.grades', () =>
    tableView<typeof NO_FACETS>(NO_FACETS),
  );
  const gradesShown = useMemo(
    () =>
      viewRows(
        wrongGrades,
        { ...gradeView, text: view.text },
        {
          id: (row) => row.ticket.id,
          document: (row) => ({
            text: [
              row.ticket.customerName,
              row.ticket.deviceBrand,
              row.ticket.deviceModel,
              row.parts.map(wrongPartText).join(' '),
            ],
            codes: [row.ticket.ticketNumber],
          }),
          value: () => null,
        },
      ),
    [wrongGrades, gradeView, view.text],
  );

  const lists =
    loaded === null
      ? []
      : ATTENTION_COUNTS.map((key) => ({
          key,
          count: attentionCount(key, loaded, refused),
        })).filter((list) => list.count > 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="repair.desk.attention">
      <PageHeader title={tn('repair.attention.title')}>
        {(requests ?? []).length === 0 && wrongGrades.length === 0 ? null : (
          <SearchField
            value={view.text}
            onChange={(text) => setView(changeView(view, { text }))}
            placeholder={tn('repair.attention.searchHint')}
            label={t('core.action.search')}
            clearLabel={t('core.table.clearSearch')}
            shortcut="/"
            className="w-full max-w-[520px]"
            testId="repair.desk.attention.search"
          />
        )}
      </PageHeader>
      <div className="flex min-h-0 flex-1 flex-col @container">
        <div className={listPaneGrid(open !== null)}>
          <div className="flex min-h-0 min-w-0 flex-col gap-4">
            {query.status !== 'ready' ? (
              <QueryPanel query={query} onRetry={() => setReloadNonce((n) => n + 1)}>
                {() => null}
              </QueryPanel>
            ) : attentionEmpty(query.data, refused) ? (
              <StatePanel
                icon={ClipboardCheck}
                title={tn('repair.attention.empty')}
                hint={tn('repair.attention.emptyHint')}
                testId="repair.desk.attention.empty"
              />
            ) : (
              <>
                {lists.length === 0 ? null : (
                  <nav
                    aria-label={tn('repair.attention.elsewhere')}
                    className="flex flex-wrap gap-2 px-6"
                    data-testid="repair.desk.attention.lists"
                  >
                    {lists.map((list) => (
                      <Button
                        key={list.key}
                        label={`${tn(ATTENTION_COUNT_KEY[list.key])} (${String(list.count)})`}
                        icon={ICON[list.key]}
                        onClick={() => onOpenList(list.key)}
                        data-testid={`repair.desk.attention.list.${list.key}`}
                      />
                    ))}
                  </nav>
                )}
                <div className="px-6 empty:hidden">
                  <ActionError
                    errorCode={check.runner.errorCode}
                    onDismiss={check.runner.clearError}
                  />
                </div>
                {checkAll.bulk.refused.length === 0 ? null : (
                  <Banner
                    tone="danger"
                    message={refusedMessage(checkAll.bulk.refused)}
                    onDismiss={checkAll.bulk.clear}
                    dismissLabel={t('core.action.close')}
                    className="mx-6"
                  />
                )}
                {(query.data.margins ?? []).length === 0 ? null : (
                  <MarginSection
                    rows={query.data.margins ?? []}
                    onDone={() => setReloadNonce((n) => n + 1)}
                  />
                )}
                {query.data.flagged.map((group) => (
                  <FlaggedSection
                    key={group.kind}
                    group={group}
                    busy={check.runner.busy || checkAll.bulk.busy}
                    onCheck={(row) => void check.mark(row)}
                    onCheckAll={() => setAskingAll(group)}
                  />
                ))}
                <ConfirmDialog
                  open={askingAll !== null}
                  title={tn('repair.attention.countChanges.checkAllAsk', {
                    count: askingAll?.rows.length ?? 0,
                  })}
                  message={tn('repair.attention.countChanges.checkAllBody')}
                  confirmLabel={tn('repair.attention.countChanges.checkAll')}
                  cancelLabel={t('core.action.back')}
                  closeLabel={t('core.action.close')}
                  onConfirm={() => {
                    const rows = askingAll?.rows ?? [];
                    setAskingAll(null);
                    checkAll.markAll(rows);
                  }}
                  onCancel={() => setAskingAll(null)}
                  testId={`repair.desk.attention.${FLAGGED_COPY[askingAll?.kind ?? 'cash'].id}s.checkAllAsk`}
                />
                {query.data.requests.length === 0 ? null : (
                  <section className="flex min-h-0 flex-1 flex-col gap-2">
                    <h2 className="px-6 text-heading font-semibold text-text">
                      {tn('repair.attention.requests', { count: query.data.requests.length })}
                    </h2>
                    <TableFrame
                      view={view}
                      onViewChange={setView}
                      rows={shown.rows}
                      total={shown.total}
                      loading={false}
                      columns={columns}
                      lockedColumns={['request']}
                      getRowId={(row) => row.request.id}
                      filters={
                        <ChoiceFacet
                          label={tn('repair.attention.filter.kind')}
                          options={kindOptions}
                          selected={view.facets.kinds}
                          onChange={(kinds) => setView(changeView(view, { facets: { kinds } }))}
                          testId="repair.desk.attention.filter.kind"
                        />
                      }
                      filtered={view.facets.kinds.length > 0}
                      onResetFilters={() => setView(changeView(view, { facets: NO_KINDS }))}
                      selectedId={open?.requestId ?? null}
                      onSelect={(row) => {
                        if (isPayApproval(row.request)) setDeciding(row.request);
                        else setOpen({ ticketId: row.request.targetId, requestId: row.request.id });
                      }}
                      bodyRef={tableRef}
                      empty={null}
                      label={tn('repair.attention.title')}
                      testId="repair.desk.attention.requests"
                    />
                  </section>
                )}
                {wrongGrades.length === 0 ? null : (
                  <section className="flex min-h-0 flex-1 flex-col gap-2">
                    <h2 className="px-6 text-heading font-semibold text-text">
                      {tn('repair.attention.wrongGrades', { count: wrongGrades.length })}
                    </h2>
                    <TableFrame
                      view={gradeView}
                      onViewChange={setGradeView}
                      rows={gradesShown.rows}
                      total={gradesShown.total}
                      loading={false}
                      columns={gradeColumns}
                      lockedColumns={['ticket']}
                      getRowId={(row) => row.ticket.id}
                      filtered={false}
                      onResetFilters={() => undefined}
                      selectedId={open?.requestId === null ? open.ticketId : null}
                      onSelect={(row) => setOpen({ ticketId: row.ticket.id, requestId: null })}
                      empty={null}
                      label={tn('repair.partGrade.title')}
                      testId="repair.desk.attention.wrongGrades"
                    />
                  </section>
                )}
              </>
            )}
          </div>
          {deciding === null ? null : (
            <ApprovalDialog
              port={runtime.approvals}
              request={deciding}
              description={describeRepairApproval(deciding)}
              onDone={() => setDeciding(null)}
              onClose={() => {
                setDeciding(null);
                tableRef.current?.focus();
              }}
            />
          )}
          {open === null ? null : (
            <div className={LIST_PANE}>
              <TicketPane
                // A fresh pane per request: it opens on that request's answer.
                key={open.requestId ?? open.ticketId}
                ticketId={open.ticketId}
                answerRequestId={open.requestId ?? undefined}
                now={now}
                onClose={() => {
                  setOpen(null);
                  tableRef.current?.focus();
                }}
                onOpenSyncStatus={onOpenSyncStatus}
                onStartClaim={onStartClaim}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * One kind of record the server flagged: what each was, when it says it happened, and a button to
 * mark it checked once the owner has looked.
 */
function FlaggedSection({
  group,
  busy,
  onCheck,
  onCheckAll,
}: {
  readonly group: FlaggedGroup;
  readonly busy: boolean;
  readonly onCheck: (row: FlaggedRow) => void;
  /** Marks every record listed checked, after a yes. */
  readonly onCheckAll: () => void;
}): React.JSX.Element {
  const copy = FLAGGED_COPY[group.kind];
  const section = `repair.desk.attention.${copy.id}s`;
  return (
    <section className="flex flex-col gap-1 px-6" data-testid={section}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex-1 text-heading font-semibold text-text">
          {tn(copy.title, { count: group.rows.length })}
        </h2>
        {group.rows.length < 2 ? null : (
          <Button
            label={tn('repair.attention.countChanges.checkAll')}
            icon={CheckCheck}
            size="sm"
            variant="text"
            disabled={busy}
            onClick={onCheckAll}
            data-testid={`${section}.checkAll`}
          />
        )}
      </div>
      <p className="text-small text-text-muted">{tn(copy.hint)}</p>
      <ul className="flex flex-col">
        {group.rows.map((row) => (
          <li
            key={row.conflictId}
            className="flex items-center gap-4 border-b border-border py-2 last:border-b-0"
            data-testid={`repair.desk.attention.${copy.id}.${row.entityId}`}
          >
            <div className="min-w-0 flex-1">
              <p
                className={
                  row.struck ? 'text-body text-text-muted' : 'text-body font-semibold text-text'
                }
              >
                {row.label}
              </p>
              <p className="break-words text-small text-text-muted">{row.detail}</p>
            </div>
            <span className="tabular text-body font-semibold text-text">{row.value}</span>
            <Button
              label={tn('repair.attention.countChanges.check')}
              icon={Check}
              size="sm"
              disabled={busy}
              onClick={() => onCheck(row)}
              data-testid={`repair.desk.attention.${copy.id}.${row.entityId}.check`}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Price rows whose part now costs too much for the owner's margin: the row, the part's cost now and
 * the margin left, its price, and the two answers: take the price that keeps the margin, or keep it.
 */
function MarginSection({
  rows,
  onDone,
}: {
  readonly rows: readonly PriceMarginRow[];
  readonly onDone: () => void;
}): React.JSX.Element {
  const answers = useMarginAnswers(onDone);
  const types = usePriceTypes('business');
  const grades = usePriceGrades();
  const section = 'repair.desk.attention.margins';
  const busy = answers.runner.busy;
  return (
    <section className="flex flex-col gap-1 px-6" data-testid={section}>
      <h2 className="text-heading font-semibold text-text">
        {tn('repair.attention.margins.title', { count: rows.length })}
      </h2>
      <p className="text-small text-text-muted">{tn('repair.attention.margins.hint')}</p>
      <ActionError errorCode={answers.runner.errorCode} onDismiss={answers.runner.clearError} />
      <ul className="flex flex-col">
        {rows.map((row) => (
          <li
            key={row.id}
            className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border py-2 last:border-b-0"
            data-testid={`${section}.${row.id}`}
          >
            <div className="min-w-[240px] flex-1">
              <p className="break-words text-body font-semibold text-text">
                {marginTitle(row, types, grades?.all ?? null)} · {marginPhones(row)}
              </p>
              <p className="break-words text-small text-text-muted">{marginDetail(row)}</p>
            </div>
            <span className="tabular text-body font-semibold text-text">
              {formatMoney(row.row.amount)}
            </span>
            <div className="flex items-center gap-2">
              <Button
                label={tn('repair.prices.margin.keep')}
                size="sm"
                variant="text"
                disabled={busy}
                onClick={() => answers.keep(row)}
                data-testid={`${section}.${row.id}.keep`}
              />
              <Button
                label={tn('repair.prices.margin.use', { amount: formatMoney(row.suggested) })}
                size="sm"
                variant="primary"
                disabled={busy}
                onClick={() => answers.apply(row)}
                data-testid={`${section}.${row.id}.use`}
              />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The servisan, and the parts taken in another Kualitas over what the customer agreed to. */
function wrongGradeColumns(): ColumnDef<WrongGradeTicket, unknown>[] {
  return [
    {
      id: 'ticket',
      header: tn('repair.attention.col.ticket'),
      enableSorting: false,
      meta: { track: 'minmax(180px, 1fr)' },
      cell: ({ row: { original: row } }) => (
        <TwoLines
          first={`${row.ticket.ticketNumber} · ${row.ticket.customerName}`}
          second={[row.ticket.deviceBrand, row.ticket.deviceModel]
            .filter((s) => s !== '')
            .join(' ')}
          strong
        />
      ),
    },
    {
      id: 'taken',
      header: tn('repair.attention.col.taken'),
      enableSorting: false,
      meta: { track: 'minmax(220px, 2fr)' },
      cell: ({ row: { original: row } }) => (
        <TwoLines
          first={row.parts.map(wrongPartText).join(', ')}
          second={wrongGradeLines(row.parts, row.agreed).agreed}
        />
      ),
    },
  ];
}

function requestColumns(readAt: number): ColumnDef<AttentionRequest, unknown>[] {
  return [
    {
      id: 'request',
      header: tn('repair.attention.col.request'),
      enableSorting: false,
      meta: { track: 'minmax(200px, 2fr)' },
      cell: ({ row: { original: row } }) => {
        const description = describeRepairApproval(row.request);
        return (
          <TwoLines
            first={[ta(approvalKindKey(row.request.kind)), description.amount]
              .filter((part) => part !== null)
              .join(' · ')}
            second={description.title}
            strong
          />
        );
      },
    },
    {
      id: 'ticket',
      header: tn('repair.attention.col.ticket'),
      enableSorting: false,
      meta: { track: 'minmax(200px, 2fr)' },
      cell: ({ row: { original: row } }) => (
        <TwoLines
          first={
            row.ticket === null
              ? (row.request.targetName ?? t('core.errors.NOT_ON_DEVICE'))
              : `${row.ticket.ticketNumber} · ${row.ticket.customerName}`
          }
          second={
            row.ticket === null
              ? ''
              : [row.ticket.deviceBrand, row.ticket.deviceModel].filter((s) => s !== '').join(' ')
          }
        />
      ),
    },
    {
      id: 'asked',
      accessorFn: (row) => row.request.requestedAt,
      header: tn('repair.attention.col.asked'),
      meta: { track: 'minmax(200px, 2fr)', fold: 2 },
      cell: ({ row: { original: row } }) => (
        <TwoLines
          first={ta('approvals.row.askedBy', {
            name: row.request.requestedByName ?? '–',
            reason: row.request.reason,
          })}
          second={formatRelative(Math.max(0, readAt - row.request.requestedAt))}
        />
      ),
    },
  ];
}
