// Perlu dicek on the counter PC: the same sections in the same order as the phone
// (`ATTENTION_SECTIONS`), as tabs over one table at a time that fills the page and keeps its header.
// Every section's table has the same columns: what, on what, who and when, and the value. A request
// or a part in another Kualitas opens its servisan beside the table; a flagged cash record or stock
// count opens beside it too, with "Tandai sudah dicek" there, and ticked rows are marked together;
// a price under the owner's margin opens beside it with its answers.
// What else waits sits under the table as links to the page where it is worked off. One search
// runs over the section open, and requests filter by kind, in the shared table.
import { t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  ConfirmDialog,
  Fact,
  FactGrid,
  LIST_PANE,
  listPaneGrid,
  OverflowText,
  PageHeader,
  PhotoFace,
  PhotoViewer,
  SearchField,
  StatePanel,
  Tabs,
  type ColumnDef,
} from '@bolusi/ui-web';
import { ClipboardCheck, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';

import { ApprovalDialog } from '../../approvals/desktop/ApprovalViews.js';
import { approvalKindKey, ta } from '../../approvals/i18n.js';
import type { ApprovalRow } from '../../approvals/queries.js';
import { isPayApproval } from '../../pay/approval-copy.js';
import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { ChoiceFacet, TableFrame } from '../../screen-kit/desktop/table.js';
import { useShopSynonyms } from '../../screen-kit/shop-words.js';
import { changeView, tableView, useTableView, viewRows } from '../../screen-kit/table-view.js';
import { refusedMessage, useTick } from '../../screen-kit/index.js';
import {
  ATTENTION_COUNTS,
  ATTENTION_COUNT_KEY,
  ATTENTION_SECTION_COPY,
  attentionCount,
  attentionEmpty,
  attentionGroups,
  readAttention,
  useMarkAllCountsChecked,
  useMarkCountChecked,
  type AttentionCount,
  type AttentionItem,
  type AttentionLine,
  type AttentionSection,
  type FlaggedRow,
} from '../attention.js';
import { UNCOLLECTED_REFRESH_MS } from '../flows.js';
import { tn } from '../i18n.js';
import { describeRepairApproval } from '../approval-copy.js';
import { useRepairQuery, useRepairRuntime } from '../runtime.js';
import { photoLabels, usePhotoState } from './parts.js';
import { capturedThumbnailRef } from '../../screen-kit/index.js';
import type { MediaRef } from '@bolusi/schemas';
import type { IntakeDraft } from '../flows.js';
import { useMarginAnswers } from '../price-margins.js';
import { MarginPane } from './MarginPane.js';
import { TicketPane } from './TicketPane.js';

export interface AttentionPageProps {
  readonly now: () => number;
  /** This person's own changes the server refused, still to be looked at. */
  readonly refused: number;
  readonly onOpenList: (list: AttentionCount) => void;
  /** A supplier order a flagged delivery came on; absent where Belanja does not open. */
  readonly onOpenOrder?: ((orderId: string) => void) | undefined;
  readonly onOpenSyncStatus?: (() => void) | undefined;
  readonly onStartClaim?: ((draft: IntakeDraft) => void) | undefined;
}

const TEST_ID = 'repair.desk.attention';
const NO_KINDS: { readonly kinds: readonly string[] } = { kinds: [] };

export function AttentionPage({
  now,
  refused,
  onOpenList,
  onOpenOrder,
  onOpenSyncStatus,
  onStartClaim,
}: AttentionPageProps): React.JSX.Element {
  const [reloadNonce, setReloadNonce] = useState(0);
  const hour = useTick(UNCOLLECTED_REFRESH_MS);
  const query = useRepairQuery(
    (rt) => readAttention(rt, now()),
    `desk.attention:${String(reloadNonce)}:${String(hour)}`,
  );
  const reload = (): void => setReloadNonce((n) => n + 1);
  const runtime = useRepairRuntime();
  // A request about a person (a kasbon) has no servisan to open: it is answered in a dialog here.
  const [deciding, setDeciding] = useState<ApprovalRow | null>(null);
  // The row open beside the table.
  const [open, setOpen] = useState<AttentionItem | null>(null);
  const [chosen, setChosen] = useState<AttentionSection | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const tableRef = useRef<HTMLDivElement>(null);
  const loaded = query.status === 'ready' ? query.data : null;
  const readAt = now();
  const groups = useMemo(
    () => (loaded === null ? [] : attentionGroups(loaded, readAt)),
    [loaded, readAt],
  );
  // The section picked, or the first with something in it once the picked one has emptied.
  const current = groups.find((group) => group.section === chosen) ?? groups[0] ?? null;
  const columns = useMemo(() => attentionColumns(), []);
  const synonyms = useShopSynonyms();
  const [view, setView] = useTableView('repair.attention.items', () =>
    tableView<typeof NO_KINDS>(NO_KINDS),
  );
  // A price under the margin is read again once its part is named, so its pane shows the row as it
  // is now, and closes once the row has left the section.
  const shownOpen =
    open?.section === 'margins'
      ? (groups.flatMap((group) => group.items).find((item) => item.id === open.id) ?? null)
      : open;
  const items = current?.items;
  // The kind filter narrows only requests; every other section reads whole.
  const kindFiltered = current?.section === 'requests' && view.facets.kinds.length > 0;
  const shown = useMemo(
    () =>
      // A worklist read whole, so a tick is never left on a page out of sight.
      viewRows(
        items ?? [],
        { ...view, page: 1, pageSize: Number.MAX_SAFE_INTEGER },
        {
          id: (item) => item.id,
          document: (item) => ({
            text: [item.line.what, item.line.on ?? '', item.line.note ?? '', item.line.meta],
            codes: [itemTicketNumber(item)],
          }),
          matches: (item, facets) =>
            item.section !== 'requests' ||
            facets.kinds.length === 0 ||
            facets.kinds.includes(item.request.request.kind),
          value: () => null,
        },
        synonyms,
      ),
    [items, view, synonyms],
  );
  const kindOptions =
    current?.section === 'requests'
      ? [
          ...new Set(
            current.items.flatMap((item) =>
              item.section === 'requests' ? [item.request.request.kind] : [],
            ),
          ),
        ].map((kind) => ({ value: kind, label: ta(approvalKindKey(kind)) }))
      : [];
  const check = useMarkCountChecked(() => {
    setOpen(null);
    reload();
  });
  const checkAll = useMarkAllCountsChecked(() => {
    setTicked(new Set());
    reload();
  });
  const answers = useMarginAnswers(() => {
    setOpen(null);
    reload();
  });
  const [askingAll, setAskingAll] = useState<readonly FlaggedRow[] | null>(null);
  const close = (): void => {
    setOpen(null);
    tableRef.current?.focus();
  };

  const lists =
    loaded === null
      ? []
      : ATTENTION_COUNTS.map((key) => ({
          key,
          count: attentionCount(key, loaded, refused),
        })).filter((list) => list.count > 0);
  const flaggedRows =
    current === null
      ? []
      : current.items.flatMap((item) => ('flagged' in item ? [item.flagged] : []));
  const tickedRows = flaggedRows.filter((row) => ticked.has(row.entityId));
  const section =
    current === null ? TEST_ID : `${TEST_ID}.${ATTENTION_SECTION_COPY[current.section].id}s`;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={TEST_ID}>
      <PageHeader title={tn('repair.attention.title')}>
        {groups.length === 0 ? null : (
          <SearchField
            value={view.text}
            onChange={(text) => setView(changeView(view, { text }))}
            placeholder={tn('repair.attention.searchHint')}
            label={t('core.action.search')}
            clearLabel={t('core.table.clearSearch')}
            shortcut="/"
            className="w-full max-w-[520px]"
            testId={`${TEST_ID}.search`}
          />
        )}
      </PageHeader>
      <div className="flex min-h-0 flex-1 flex-col @container">
        <div className={listPaneGrid(shownOpen !== null)}>
          <div className="flex min-h-0 min-w-0 flex-col">
            {query.status !== 'ready' ? (
              <QueryPanel query={query} onRetry={reload}>
                {() => null}
              </QueryPanel>
            ) : attentionEmpty(query.data, refused) ? (
              <StatePanel
                icon={ClipboardCheck}
                title={tn('repair.attention.empty')}
                hint={tn('repair.attention.emptyHint')}
                testId={`${TEST_ID}.empty`}
              />
            ) : (
              <>
                {current === null ? null : (
                  <>
                    <div className="flex flex-col gap-2 px-6 pb-2 empty:hidden">
                      <ActionError
                        errorCode={check.runner.errorCode}
                        onDismiss={check.runner.clearError}
                      />
                      {checkAll.bulk.refused.length === 0 ? null : (
                        <Banner
                          tone="danger"
                          message={refusedMessage(checkAll.bulk.refused)}
                          onDismiss={checkAll.bulk.clear}
                          dismissLabel={t('core.action.close')}
                        />
                      )}
                    </div>
                    <section className="flex min-h-0 flex-1 flex-col">
                      <TableFrame
                        key={current.section}
                        view={view}
                        onViewChange={setView}
                        rows={shown.rows}
                        total={shown.total}
                        loading={false}
                        paged={false}
                        columns={columns}
                        lockedColumns={['what']}
                        getRowId={(item) => item.id}
                        lead={
                          <Tabs
                            items={groups.map((group) => ({
                              value: group.section,
                              label: tn(ATTENTION_SECTION_COPY[group.section].title),
                              count: group.items.length,
                            }))}
                            value={current.section}
                            onChange={(next) => {
                              setChosen(next);
                              setOpen(null);
                              setTicked(new Set());
                            }}
                            label={tn('repair.attention.title')}
                            testId={`${TEST_ID}.tabs`}
                          />
                        }
                        filters={
                          <>
                            {kindOptions.length < 2 ? null : (
                              <ChoiceFacet
                                label={tn('repair.attention.filter.kind')}
                                options={kindOptions}
                                selected={view.facets.kinds}
                                onChange={(kinds) =>
                                  setView(changeView(view, { facets: { kinds } }))
                                }
                                testId={`${TEST_ID}.filter.kind`}
                              />
                            )}
                            {/* Ticked flagged rows are marked together, after a yes. */}
                            {tickedRows.length === 0 ? null : (
                              <span className="ml-4 shrink-0">
                                <Button
                                  label={tn('repair.attention.countChanges.checkTicked', {
                                    count: tickedRows.length,
                                  })}
                                  variant="primary"
                                  size="sm"
                                  disabled={check.runner.busy || checkAll.bulk.busy}
                                  onClick={() => setAskingAll(tickedRows)}
                                  data-testid={`${section}.checkTicked`}
                                />
                              </span>
                            )}
                          </>
                        }
                        filtered={kindFiltered}
                        onResetFilters={() => setView(changeView(view, { facets: NO_KINDS }))}
                        selectedId={shownOpen?.section === current.section ? shownOpen.id : null}
                        onSelect={(item) => {
                          if (item.section === 'requests' && isPayApproval(item.request.request))
                            setDeciding(item.request.request);
                          else setOpen(item);
                        }}
                        bodyRef={tableRef}
                        // Room for the most lines a row here has (what, on what, why), each cell
                        // on the first line.
                        rowHeight={
                          current.items.some(
                            (item) => item.line.on !== null && item.line.note !== null,
                          )
                            ? 88
                            : 68
                        }
                        rowAlign="start"
                        empty={null}
                        label={tn(ATTENTION_SECTION_COPY[current.section].title)}
                        checks={
                          flaggedRows.length === 0
                            ? undefined
                            : {
                                ids: ticked,
                                onChange: setTicked,
                                rowLabel: (item) => item.line.what,
                                allLabel: tn('repair.attention.countChanges.checkAll'),
                              }
                        }
                        testId={section}
                      />
                    </section>
                  </>
                )}
                {lists.length === 0 ? null : (
                  <nav
                    aria-label={tn('repair.attention.elsewhere')}
                    // One line beside an open pane, scrolling sideways like the table's toolbar, so it never
                    // stands taller than the pane's action bar.
                    data-scroll-x="row"
                    className="flex items-center gap-6 overflow-x-auto whitespace-nowrap border-t border-border px-6 py-3 [mask-image:linear-gradient(to_right,black_calc(100%-32px),transparent)] [scrollbar-width:none]"
                    data-testid={`${TEST_ID}.lists`}
                  >
                    <span className="shrink-0 text-small font-semibold text-text-muted">
                      {tn('repair.attention.elsewhere')}
                    </span>
                    {lists.map((list) => (
                      <button
                        key={list.key}
                        type="button"
                        onClick={() => onOpenList(list.key)}
                        className="flex min-h-8 shrink-0 items-center gap-2 rounded-xs text-body text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                        data-testid={`${TEST_ID}.list.${list.key}`}
                      >
                        {tn(ATTENTION_COUNT_KEY[list.key])}
                        {/* The same count badge as the tabs above, so the screen counts one way. */}
                        <span className="tabular rounded-full bg-surface-alt px-2 text-small font-semibold text-text-muted">
                          {list.count}
                        </span>
                      </button>
                    ))}
                  </nav>
                )}
              </>
            )}
          </div>
          {deciding === null ? null : (
            <ApprovalDialog
              port={runtime.approvals}
              request={deciding}
              description={describeRepairApproval(deciding)}
              onDone={() => {
                setDeciding(null);
                reload();
              }}
              onClose={() => {
                setDeciding(null);
                tableRef.current?.focus();
              }}
            />
          )}
          {shownOpen === null ? null : (
            <div className={LIST_PANE}>
              {'flagged' in shownOpen ? (
                <FlaggedPane
                  key={shownOpen.id}
                  row={shownOpen.flagged}
                  busy={check.runner.busy}
                  onCheck={() => void check.mark(shownOpen.flagged)}
                  onOpenOrder={
                    onOpenOrder === undefined || shownOpen.flagged.orderId === undefined
                      ? null
                      : () => {
                          if (shownOpen.flagged.orderId !== undefined) {
                            onOpenOrder(shownOpen.flagged.orderId);
                          }
                        }
                  }
                  onClose={close}
                />
              ) : shownOpen.section === 'margins' ? (
                <MarginPane
                  key={shownOpen.id}
                  flag={shownOpen.margin}
                  answers={answers}
                  now={now}
                  onChanged={reload}
                  onClose={close}
                />
              ) : (
                <TicketPane
                  // A fresh pane per row: a request's opens on that request's answer.
                  key={shownOpen.id}
                  ticketId={
                    shownOpen.section === 'requests'
                      ? shownOpen.request.request.targetId
                      : shownOpen.ticket.ticket.id
                  }
                  answerRequestId={shownOpen.section === 'requests' ? shownOpen.id : undefined}
                  now={now}
                  onClose={close}
                  onOpenSyncStatus={onOpenSyncStatus}
                  onStartClaim={onStartClaim}
                />
              )}
            </div>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={askingAll !== null}
        title={tn('repair.attention.countChanges.checkAllAsk', { count: askingAll?.length ?? 0 })}
        message={tn('repair.attention.countChanges.checkAllBody')}
        confirmLabel={tn('repair.attention.countChanges.checkAll')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        onConfirm={() => {
          const rows = askingAll ?? [];
          setAskingAll(null);
          checkAll.markAll(rows);
        }}
        onCancel={() => setAskingAll(null)}
        testId={`${section}.checkAllAsk`}
      />
    </div>
  );
}

/** A flagged record open beside the table: what it is, and marking it checked as the step. */
function FlaggedPane({
  row,
  busy,
  onCheck,
  onOpenOrder,
  onClose,
}: {
  readonly row: FlaggedRow;
  readonly busy: boolean;
  readonly onCheck: () => void;
  /** Opens the supplier order a delivery came on, to send the extra back; null when none. */
  readonly onOpenOrder: (() => void) | null;
  readonly onClose: () => void;
}): React.JSX.Element {
  const { line } = row;
  const testId = `${TEST_ID}.flagged`;
  return (
    <section
      aria-label={line.what}
      data-testid={testId}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col border-l border-border bg-surface focus:outline-none"
    >
      <header className="flex items-start gap-2 border-b border-border px-6 pb-4 pt-4">
        <div className="min-w-0 flex-1">
          <h2
            className={
              line.tone === 'struck'
                ? 'text-title font-bold text-text-muted line-through'
                : 'text-title font-bold text-text'
            }
          >
            {line.what}
          </h2>
          {line.value === null ? null : (
            <p className="tabular mt-1 text-title font-bold text-text">{line.value}</p>
          )}
        </div>
        <Button
          label={t('core.action.close')}
          icon={X}
          variant="text"
          onClick={onClose}
          data-testid={`${testId}.close`}
        />
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 py-4">
        {line.on === null && line.note === null ? null : (
          <div className="flex flex-col gap-1">
            {line.on === null ? null : (
              <p className="break-words text-body text-text-muted">{line.on}</p>
            )}
            {line.note === null ? null : (
              <p
                className={
                  line.noteWarns === true
                    ? 'break-words text-body font-semibold text-warning'
                    : 'break-words text-body text-text'
                }
              >
                {line.note}
              </p>
            )}
          </div>
        )}
        {row.photo === null ? null : (
          <FlaggedPhoto
            photo={row.photo}
            record={row.label}
            detail={line.on ?? line.meta}
            testId={`${testId}.photo`}
          />
        )}
        <FactGrid>
          {row.facts.map((fact, n) => (
            <Fact
              key={fact.label}
              label={fact.label}
              value={fact.value}
              testId={`${testId}.fact.${String(n)}`}
            />
          ))}
        </FactGrid>
      </div>
      <footer className="flex justify-end gap-2 border-t border-border px-6 py-3">
        {onOpenOrder === null ? null : (
          <Button
            label={tn('repair.attention.orderOver.open')}
            variant="secondary"
            onClick={onOpenOrder}
            data-testid={`${testId}.openOrder`}
          />
        )}
        <Button
          label={tn('repair.attention.countChanges.check')}
          variant="primary"
          disabled={busy}
          onClick={onCheck}
          data-testid={`${testId}.check`}
        />
      </footer>
    </section>
  );
}

/**
 * The photo a flagged record is checked against (a store cost's nota), whole and large enough to
 * read its figures; pressing it opens the viewer to zoom further.
 */
function FlaggedPhoto({
  photo,
  record,
  detail,
  testId,
}: {
  readonly photo: MediaRef;
  /** The record it is the photo of and what it was for, which the viewer names under it. */
  readonly record: string;
  readonly detail: string;
  readonly testId: string;
}): React.JSX.Element {
  const state = usePhotoState(capturedThumbnailRef(photo));
  const [open, setOpen] = useState(false);
  const caption = tn('repair.attention.notaMismatch.photo');
  return (
    <figure className="flex flex-col gap-1">
      <figcaption className="text-small text-text-muted">{caption}</figcaption>
      <button
        type="button"
        aria-label={`${tn('repair.photo.open')}: ${caption}`}
        onClick={() => setOpen(true)}
        data-testid={testId}
        className="h-[360px] w-full cursor-zoom-in overflow-hidden rounded-sm border border-border bg-surface-alt"
      >
        <PhotoFace state={state} labels={photoLabels()} alt={caption} whole />
      </button>
      <PhotoViewer
        photos={[{ key: photo.mediaId, caption, group: record, state }]}
        index={open ? 0 : null}
        onIndexChange={() => undefined}
        onClose={() => setOpen(false)}
        labels={{
          ...photoLabels(),
          close: t('core.action.close'),
          previous: tn('repair.desk.photoPrevious'),
          next: tn('repair.desk.photoNext'),
          download: tn('repair.desk.photoDownload'),
          position: () => detail,
        }}
      />
    </figure>
  );
}

/** What happened, bold, then what it is on and why, each one line. The first line is bold, warning-coloured for what went wrong, struck for a voided record. */
function WhatCell({ line }: { readonly line: AttentionLine }): React.JSX.Element {
  return (
    <span className="block min-w-0">
      <OverflowText
        text={line.what}
        className={
          line.tone === 'warning'
            ? 'text-body font-semibold text-warning'
            : line.tone === 'struck'
              ? 'text-body text-text-muted line-through'
              : 'text-body font-semibold text-text'
        }
      />
      {line.on === null ? null : (
        <OverflowText text={line.on} className="text-small text-text-muted" />
      )}
      {line.note === null ? null : (
        <OverflowText
          text={line.note}
          className={
            line.noteWarns === true
              ? 'text-small font-semibold text-warning'
              : 'text-small text-text'
          }
        />
      )}
    </span>
  );
}

/** The servisan number a row is on, for search by code; none for a flagged record. */
function itemTicketNumber(item: AttentionItem): string {
  if (item.section === 'requests') return item.request.ticket?.ticketNumber ?? '';
  if (item.section === 'wrongGrades') return item.ticket.ticket.ticketNumber;
  return '';
}

/** The same columns in every section: what and on what, who and when, then the value. */
function attentionColumns(): ColumnDef<AttentionItem, unknown>[] {
  return [
    {
      id: 'what',
      header: tn('repair.attention.col.what'),
      enableSorting: false,
      meta: { track: 'minmax(360px, 5fr)' },
      cell: ({ row: { original: item } }) => <WhatCell line={item.line} />,
    },
    {
      id: 'meta',
      header: tn('repair.attention.col.meta'),
      enableSorting: false,
      meta: { track: 'minmax(180px, 2fr)', fold: 2 },
      cell: ({ row: { original: item } }) => (
        // A long name wraps to a second line rather than losing when it was.
        <span className="break-words text-small text-text-muted">{item.line.meta}</span>
      ),
    },
    {
      id: 'value',
      header: tn('repair.attention.col.value'),
      enableSorting: false,
      meta: { track: 'minmax(120px, 1fr)', align: 'end' },
      cell: ({ row: { original: item } }) =>
        item.line.value === null ? null : (
          <span className="tabular text-body font-semibold text-text">{item.line.value}</span>
        ),
    },
  ];
}
