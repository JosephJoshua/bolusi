// Perlu dicek on the counter PC: the requests an owner or Manajer may answer, oldest first, as a
// table with the servisan open beside it on its answer; the servisans holding a part in another
// Kualitas than agreed; and what else waits on them across the store, as buttons that open the page
// where it is worked off. Only what has something in it shows. Both tables search (one field), the
// requests filter and sort too, in the shared table over what the device read.
import { formatRelative, t } from '@bolusi/i18n';
import { Button, PageHeader, SearchField, StatePanel, type ColumnDef } from '@bolusi/ui-web';
import { Ban, Clock, ClipboardCheck, Package, ShoppingCart, type LucideIcon } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';

import { approvalKindKey, ta } from '../../approvals/i18n.js';
import { QueryPanel } from '../../screen-kit/desktop/index.js';
import { ChoiceFacet, TableFrame } from '../../screen-kit/desktop/table.js';
import { changeView, tableView, useTableView, viewRows } from '../../screen-kit/table-view.js';
import { useTick } from '../../screen-kit/index.js';
import { describeRepairApproval } from '../approval-copy.js';
import {
  ATTENTION_COUNTS,
  ATTENTION_COUNT_KEY,
  attentionCount,
  attentionEmpty,
  readAttention,
  type AttentionCount,
  type AttentionRequest,
  type WrongGradeTicket,
} from '../attention.js';
import { wrongGradeLines, wrongPartText } from '../part-grade-notice.js';
import { UNCOLLECTED_REFRESH_MS } from '../flows.js';
import { tn } from '../i18n.js';
import { useRepairQuery } from '../runtime.js';
import type { IntakeDraft } from '../flows.js';
import { TwoLines } from './parts.js';
import { TicketPane } from './TicketPane.js';

const ICON: Readonly<Record<AttentionCount, LucideIcon>> = {
  uncollected: Clock,
  belowZero: Package,
  partlyReceived: ShoppingCart,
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
  const [open, setOpen] = useState<Open | null>(null);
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
        <div
          className={
            open === null
              ? 'relative grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]'
              : 'relative grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] @[960px]:grid-cols-[minmax(0,1fr)_clamp(400px,38%,600px)]'
          }
        >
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
                      onSelect={(row) =>
                        setOpen({ ticketId: row.request.targetId, requestId: row.request.id })
                      }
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
          {open === null ? null : (
            <div className="absolute inset-0 z-10 flex animate-pane-in flex-col @[960px]:static">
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
              ? t('core.errors.NOT_ON_DEVICE')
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
