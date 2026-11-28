// Perlu dicek on the counter PC: the requests an owner or Manajer may answer, oldest first, as a
// table with the servisan open beside it on its answer; the servisans holding a part in another
// Kualitas than agreed; and what else waits on them across the store, as buttons that open the page
// where it is worked off; and cash records that changed a count. Only what has something in it
// shows.
import { formatDateTime, formatRelative, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  ConfirmDialog,
  DataTable,
  PageHeader,
  StatePanel,
  type ColumnDef,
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

import { approvalKindKey, ta } from '../../approvals/i18n.js';
import type { CountChange } from '../../money/count-changes.js';
import { tm } from '../../money/i18n.js';
import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { refusedMessage, useTick } from '../../screen-kit/index.js';
import { describeRepairApproval } from '../approval-copy.js';
import {
  ATTENTION_COUNTS,
  ATTENTION_COUNT_KEY,
  attentionCount,
  attentionEmpty,
  readAttention,
  useMarkAllCountsChecked,
  useMarkCountChecked,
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
  missing: Smartphone,
  uncollected: Clock,
  belowZero: Package,
  partlyReceived: ShoppingCart,
  opnameWaiting: ClipboardCheck,
  opnameUnapplied: ClipboardX,
  refused: Ban,
};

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
  const check = useMarkCountChecked(() => setReloadNonce((n) => n + 1));
  const checkAll = useMarkAllCountsChecked(() => setReloadNonce((n) => n + 1));
  const [askingAll, setAskingAll] = useState<readonly CountChange[] | null>(null);
  const gradeColumns = useMemo(() => wrongGradeColumns(), []);
  const wrongGrades = loaded?.wrongGrades ?? [];

  const lists =
    loaded === null
      ? []
      : ATTENTION_COUNTS.map((key) => ({
          key,
          count: attentionCount(key, loaded, refused),
        })).filter((list) => list.count > 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="repair.desk.attention">
      <PageHeader title={tn('repair.attention.title')} />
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
                <CountChanges
                  changes={query.data.countChanges ?? []}
                  busy={check.runner.busy || checkAll.bulk.busy}
                  onCheck={(change) => void check.mark(change)}
                  onCheckAll={() => setAskingAll(query.data.countChanges ?? [])}
                />
                <ConfirmDialog
                  open={askingAll !== null}
                  title={tn('repair.attention.countChanges.checkAllAsk', {
                    count: askingAll?.length ?? 0,
                  })}
                  message={tn('repair.attention.countChanges.checkAllBody')}
                  confirmLabel={tn('repair.attention.countChanges.checkAll')}
                  cancelLabel={t('core.action.back')}
                  closeLabel={t('core.action.close')}
                  onConfirm={() => {
                    const changes = askingAll ?? [];
                    setAskingAll(null);
                    checkAll.markAll(changes);
                  }}
                  onCancel={() => setAskingAll(null)}
                  testId="repair.desk.attention.countChanges.checkAllAsk"
                />
                {query.data.requests.length === 0 ? null : (
                  <section className="flex min-h-0 flex-1 flex-col gap-2">
                    <h2 className="px-6 text-heading font-semibold text-text">
                      {tn('repair.attention.requests', { count: query.data.requests.length })}
                    </h2>
                    <DataTable
                      rows={query.data.requests}
                      columns={columns}
                      getRowId={(row) => row.request.id}
                      selectedId={open?.requestId ?? null}
                      onSelect={(row) =>
                        setOpen({ ticketId: row.request.targetId, requestId: row.request.id })
                      }
                      bodyRef={tableRef}
                      sortable={false}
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
                    <DataTable
                      rows={wrongGrades}
                      columns={gradeColumns}
                      getRowId={(row) => row.ticket.id}
                      selectedId={open?.requestId === null ? open.ticketId : null}
                      onSelect={(row) => setOpen({ ticketId: row.ticket.id, requestId: null })}
                      sortable={false}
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

/**
 * Cash records dated before a count of their drawer that came in after it: what each was, when it
 * says it happened, and a button to mark it checked once the owner has looked.
 */
function CountChanges({
  changes,
  busy,
  onCheck,
  onCheckAll,
}: {
  readonly changes: readonly CountChange[];
  readonly busy: boolean;
  readonly onCheck: (change: CountChange) => void;
  /** Marks every record listed checked, after a yes. */
  readonly onCheckAll: () => void;
}): React.JSX.Element | null {
  if (changes.length === 0) return null;
  return (
    <section className="flex flex-col gap-1 px-6" data-testid="repair.desk.attention.countChanges">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex-1 text-heading font-semibold text-text">
          {tn('repair.attention.countChanges.title', { count: changes.length })}
        </h2>
        {changes.length < 2 ? null : (
          <Button
            label={tn('repair.attention.countChanges.checkAll')}
            icon={CheckCheck}
            size="sm"
            variant="text"
            disabled={busy}
            onClick={onCheckAll}
            data-testid="repair.desk.attention.countChanges.checkAll"
          />
        )}
      </div>
      <p className="text-small text-text-muted">{tn('repair.attention.countChanges.hint')}</p>
      <ul className="flex flex-col">
        {changes.map((change) => (
          <li
            key={change.conflictId}
            className="flex items-center gap-4 border-b border-border py-2 last:border-b-0"
            data-testid={`repair.desk.attention.countChange.${change.entry.id}`}
          >
            <div className="min-w-0 flex-1">
              <p
                className={
                  change.line.voided
                    ? 'text-body text-text-muted'
                    : 'text-body font-semibold text-text'
                }
              >
                {tm(change.line.label)}
              </p>
              <p className="break-words text-small text-text-muted">
                {[formatDateTime(change.entry.createdAt), ...change.line.details].join(' · ')}
              </p>
            </div>
            <span className="tabular text-body font-semibold text-text">{change.line.amount}</span>
            <Button
              label={tn('repair.attention.countChanges.check')}
              icon={Check}
              size="sm"
              disabled={busy}
              onClick={() => onCheck(change)}
              data-testid={`repair.desk.attention.countChange.${change.entry.id}.check`}
            />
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
