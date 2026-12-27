// The opname's review on the counter PC: each part's count beside what the store should have, the
// difference, and what it is worth for whoever may see costs. Paper counts of parts that moved while
// counting are flagged, and picked lines can go back for a recount.
import { formatNumber, formatSignedMoney, t } from '@bolusi/i18n';
import {
  BulkBar,
  Button,
  Chip,
  OverflowText,
  SearchField,
  Tabs,
  type ColumnDef,
} from '@bolusi/ui-web';
import { Check, CircleDashed, PackageX, RotateCcw, TriangleAlert, UserRound } from 'lucide-react';
import { useMemo, useState } from 'react';

import { TableFrame } from '../../screen-kit/desktop/table.js';
import { listDownload } from '../../screen-kit/sheet.js';
import {
  changeView,
  everyRow,
  tableView,
  useTableView,
  viewRows,
  type RowsHow,
} from '../../screen-kit/table-view.js';
import { opnameReviewSheet } from '../sheets.js';

import { ti } from '../i18n.js';
import type { OpnameReview as Review, OpnameReviewLine } from '../opname/queries.js';
import {
  REVIEW_FILTERS,
  openingReviewFilter,
  recountable,
  reviewLineKey,
  reviewFilterCount,
  reviewLinesShown,
  signedDifference,
  stockFigure,
  type ReviewFilter,
} from '../opname/view.js';
import { useShopSynonyms } from '../../screen-kit/shop-words.js';

export interface OpnameReviewProps {
  readonly review: Review;
  /** Lines can be sent back for a recount (an open opname, by someone who runs it). */
  readonly canRecount: boolean;
  readonly onRecount: (itemIds: readonly string[]) => void;
  readonly testId: string;
}

export function OpnameReview({
  review,
  canRecount,
  onRecount,
  testId,
}: OpnameReviewProps): React.JSX.Element {
  const [filter, setFilter] = useState<ReviewFilter>(() => openingReviewFilter(review.lines));
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [view, setView] = useTableView(
    'inventory.opname.review',
    () => tableView<typeof NO_FACETS, (typeof REVIEW_SORTABLE)[number]>(NO_FACETS),
    { sortable: REVIEW_SORTABLE },
  );
  const synonyms = useShopSynonyms();
  const lines = useMemo(() => reviewLinesShown(review.lines, filter), [review.lines, filter]);
  const how: RowsHow<OpnameReviewLine, typeof NO_FACETS, (typeof REVIEW_SORTABLE)[number]> = {
    id: reviewLineKey,
    document: (line) => ({
      text: [line.name, line.countedByName ?? ''],
      codes: line.code === null ? [] : [line.code],
    }),
    value: (line, column) => reviewValue(line, column),
  };
  const shown = useMemo(
    () => viewRows(lines, view, how, synonyms),
    // `how` is the same each render.
    [lines, view, synonyms],
  );
  const sendable = recountable(review.lines, review.opname.stage);
  const pickable = new Set(sendable.map((line) => line.itemId));
  const boxes = new Set(sendable.map(reviewLineKey));
  // The worth column only when costs may be seen and some difference has a price.
  const costs =
    review.lossValue !== null &&
    review.lines.some(
      (line) => line.difference !== null && line.difference !== 0 && line.unitCost !== null,
    );
  const toggle = (itemId: string): void => {
    if (!pickable.has(itemId)) return;
    const next = new Set(picked);
    if (next.has(itemId)) next.delete(itemId);
    else next.add(itemId);
    setPicked(next);
  };
  const columns = reviewColumns({ costs, canRecount, picked, boxes, toggle, testId });
  const chosen = [...picked].filter((itemId) => pickable.has(itemId));

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={testId}>
      <TableFrame
        view={view}
        onViewChange={setView}
        lead={
          <>
            <SearchField
              value={view.text}
              onChange={(text) => setView(changeView(view, { text }))}
              placeholder={ti('inventory.opname.sheet.search')}
              label={ti('inventory.opname.sheet.search')}
              clearLabel={ti('inventory.pick.clear')}
              shortcut="/"
              className="w-56 shrink-0"
              testId={`${testId}.search`}
            />
            <Tabs<ReviewFilter>
              items={REVIEW_FILTERS.map((value) => ({
                value,
                label: ti(`inventory.opname.review.filter.${value}`),
                count: reviewFilterCount(review.lines, value),
              }))}
              value={filter}
              onChange={(next) => {
                setFilter(next);
                setView(changeView(view, {}));
              }}
              label={ti('inventory.opname.tab.review')}
              testId={`${testId}.filter`}
            />
          </>
        }
        rows={shown.rows}
        total={shown.total}
        loading={false}
        rowHeight={76}
        columns={columns}
        lockedColumns={['pick', 'part']}
        getRowId={reviewLineKey}
        filtered={false}
        narrowed={filter !== 'all'}
        download={listDownload(opnameReviewSheet(review.opname, filter), () =>
          Promise.resolve(viewRows(lines, everyRow(view), how, synonyms).rows),
        )}
        onResetFilters={() => setView(changeView(view, { text: '' }))}
        selectedId={null}
        onSelect={(row) => {
          if (canRecount) toggle(row.itemId);
        }}
        empty={
          <p className="py-8 text-center text-body text-text-muted">
            {ti('inventory.opname.review.empty')}
          </p>
        }
        label={ti('inventory.opname.tab.review')}
        testId={`${testId}.table`}
      />
      {canRecount ? (
        <BulkBar
          count={chosen.length}
          countLabel={t('core.bulk.selected', { count: chosen.length })}
          actions={
            <Button
              label={ti('inventory.opname.review.recount')}
              icon={RotateCcw}
              size="sm"
              onClick={() => {
                onRecount(chosen);
                setPicked(new Set());
              }}
              data-testid={`${testId}.recount`}
            />
          }
          clearLabel={t('core.bulk.clear')}
          onClear={() => setPicked(new Set())}
          testId={`${testId}.picked`}
        />
      ) : null}
    </div>
  );
}

type Column = ColumnDef<OpnameReviewLine, unknown>;

const NO_FACETS: Readonly<Record<string, never>> = {};
const REVIEW_SORTABLE = ['part', 'counter', 'expected', 'counted', 'difference', 'value'] as const;

function reviewValue(
  line: OpnameReviewLine,
  column: (typeof REVIEW_SORTABLE)[number],
): string | number | null {
  switch (column) {
    case 'part':
      return line.name;
    case 'counter':
      return line.countedByName;
    case 'expected':
      return line.expected;
    case 'counted':
      return line.counted;
    case 'difference':
      return line.difference;
    case 'value':
      return line.difference === null || line.unitCost === null
        ? null
        : line.difference * line.unitCost;
  }
}

function reviewColumns({
  costs,
  canRecount,
  picked,
  boxes,
  toggle,
  testId,
}: {
  readonly costs: boolean;
  readonly canRecount: boolean;
  readonly picked: ReadonlySet<string>;
  /** The lines with a tick box, by `reviewLineKey`. */
  readonly boxes: ReadonlySet<string>;
  readonly toggle: (itemId: string) => void;
  readonly testId: string;
}): Column[] {
  const columns: Column[] = [];
  if (canRecount) {
    columns.push({
      id: 'pick',
      header: '',
      enableSorting: false,
      meta: { track: '44px' },
      cell: ({ row: { original: line } }) =>
        // A part is sent back whole: its box sits on each of its lines that may be.
        boxes.has(reviewLineKey(line)) ? (
          <button
            type="button"
            role="checkbox"
            aria-checked={picked.has(line.itemId)}
            aria-label={ti('inventory.opname.review.select', { name: line.name })}
            onClick={(event) => {
              event.stopPropagation();
              toggle(line.itemId);
            }}
            className="flex size-8 items-center justify-center rounded-sm focus-visible:outline-2 focus-visible:outline-primary"
            data-testid={`${testId}.pick.${reviewLineKey(line)}`}
          >
            <span
              aria-hidden
              className={`flex size-5 items-center justify-center rounded-[4px] border ${
                picked.has(line.itemId)
                  ? 'border-primary bg-primary text-on-primary'
                  : 'border-text-muted/60'
              }`}
            >
              {picked.has(line.itemId) ? <Check size={14} strokeWidth={3} /> : null}
            </span>
          </button>
        ) : null,
    });
  }
  columns.push(
    {
      id: 'part',
      accessorFn: (line) => line.name,
      header: ti('inventory.opname.review.col.part'),
      meta: { track: 'minmax(240px, 4fr)' },
      cell: ({ row: { original: line } }) => (
        <span className="flex min-w-0 flex-col gap-1 py-1">
          <span className="break-words text-body font-semibold text-text">{line.name}</span>
          <span className="flex flex-wrap items-center gap-2 text-small text-text-muted">
            {line.code === null ? null : (
              <span className="tabular whitespace-nowrap">{line.code}</span>
            )}
            {line.place === 'rusak' ? (
              <Chip label={ti('inventory.opname.review.rusak')} icon={PackageX} tone="neutral" />
            ) : null}
            {line.recountPending ? (
              <Chip
                label={ti('inventory.opname.review.recountPending')}
                icon={RotateCcw}
                tone="warning"
              />
            ) : null}
            {line.sameCounter ? (
              <span data-testid={`${testId}.sameCounter.${reviewLineKey(line)}`}>
                <Chip
                  label={ti('inventory.opname.review.sameCounter')}
                  icon={UserRound}
                  tone="warning"
                />
              </span>
            ) : null}
            {line.movedWhileCounted === 0 ? null : (
              <span
                title={ti('inventory.opname.review.changedHint', {
                  count: signedDifference(line.movedWhileCounted),
                })}
                data-testid={`${testId}.changed.${reviewLineKey(line)}`}
              >
                <Chip
                  label={ti('inventory.opname.review.changed')}
                  icon={TriangleAlert}
                  tone="warning"
                />
              </span>
            )}
          </span>
        </span>
      ),
    },
    {
      id: 'counter',
      accessorFn: (line) => line.countedByName ?? '',
      header: ti('inventory.opname.review.col.counter'),
      meta: { track: 'minmax(150px, 1fr)', fold: 1 },
      cell: ({ row: { original: line } }) =>
        line.countedByName === null ? null : (
          <OverflowText text={line.countedByName} className="text-body text-text" />
        ),
    },
    {
      id: 'expected',
      accessorFn: (line) => line.expected,
      header: ti('inventory.opname.review.col.expected'),
      meta: { track: '112px', align: 'end', fold: 3 },
      cell: ({ row: { original: line } }) => (
        <span className="tabular text-body text-text">{stockFigure(line.expected)}</span>
      ),
    },
    {
      id: 'counted',
      accessorFn: (line) => line.counted ?? -1,
      header: ti('inventory.opname.review.col.counted'),
      meta: { track: '144px', align: 'end' },
      cell: ({ row: { original: line } }) =>
        line.counted === null ? (
          <Chip
            label={ti('inventory.opname.review.uncounted')}
            icon={CircleDashed}
            tone="neutral"
          />
        ) : (
          <span className="tabular text-body text-text">{formatNumber(line.counted)}</span>
        ),
    },
    {
      id: 'difference',
      accessorFn: (line) => line.difference ?? 0,
      header: ti('inventory.opname.review.col.difference'),
      meta: { track: '96px', align: 'end' },
      cell: ({ row: { original: line } }) =>
        line.difference === null ? null : (
          <span
            className={`tabular text-body ${
              line.difference < 0
                ? 'font-semibold text-danger'
                : line.difference > 0
                  ? 'font-semibold text-text'
                  : 'text-text-muted'
            }`}
            data-testid={`${testId}.difference.${reviewLineKey(line)}`}
          >
            {signedDifference(line.difference)}
          </span>
        ),
    },
  );
  if (costs) {
    columns.push({
      id: 'value',
      accessorFn: (line) => (line.difference ?? 0) * (line.unitCost ?? 0),
      header: ti('inventory.opname.review.col.value'),
      meta: { track: '140px', align: 'end', fold: 2 },
      cell: ({ row: { original: line } }) =>
        line.difference === null || line.difference === 0 ? null : line.unitCost === null ? (
          // No buying price on record: the worth is unknown, never Rp 0.
          <span className="text-body text-text-muted">–</span>
        ) : (
          <span className="tabular text-body text-text">
            {formatSignedMoney(line.difference * line.unitCost)}
          </span>
        ),
    });
  }
  return columns;
}
