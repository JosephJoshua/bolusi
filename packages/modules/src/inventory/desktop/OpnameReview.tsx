// The opname's review on the counter PC: each part's count beside what the store should have, the
// difference, and what it is worth for whoever may see costs. Paper counts of parts that moved while
// counting are flagged, and picked lines can go back for a recount by someone else.
import { formatMoney, formatNumber, formatSignedMoney } from '@bolusi/i18n';
import { Button, Chip, DataTable, OverflowText, Tabs, type ColumnDef } from '@bolusi/ui-web';
import { Check, CircleDashed, RotateCcw, TriangleAlert } from 'lucide-react';
import { useState } from 'react';

import { ti } from '../i18n.js';
import type { OpnameReview as Review, OpnameReviewLine } from '../opname/queries.js';
import {
  REVIEW_FILTERS,
  recountable,
  reviewFilterCount,
  reviewLinesShown,
  signedDifference,
  type ReviewFilter,
} from '../opname/view.js';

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
  const [filter, setFilter] = useState<ReviewFilter>('differs');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const shown = reviewLinesShown(review.lines, filter);
  const pickable = new Set(recountable(review.lines).map((line) => line.itemId));
  const costs = review.lossValue !== null;
  const toggle = (itemId: string): void => {
    if (!pickable.has(itemId)) return;
    const next = new Set(picked);
    if (next.has(itemId)) next.delete(itemId);
    else next.add(itemId);
    setPicked(next);
  };
  const columns = reviewColumns({ costs, canRecount, picked, pickable, toggle, testId });
  const chosen = [...picked].filter((itemId) => pickable.has(itemId));

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={testId}>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3 px-6 pt-2">
        <Tabs<ReviewFilter>
          items={REVIEW_FILTERS.map((value) => ({
            value,
            label: ti(`inventory.opname.review.filter.${value}`),
            count: reviewFilterCount(review.lines, value),
          }))}
          value={filter}
          onChange={setFilter}
          label={ti('inventory.opname.tab.review')}
          testId={`${testId}.filter`}
        />
        <dl
          className="ml-auto flex flex-wrap gap-x-6 gap-y-1 text-body"
          data-testid={`${testId}.totals`}
        >
          <div className="flex gap-2">
            <dt className="text-text-muted">
              {ti('inventory.opname.review.missing', { count: review.missingQty })}
            </dt>
            {review.lossValue === null || review.lossValue === 0 ? null : (
              <dd className="tabular font-semibold text-danger">{formatMoney(review.lossValue)}</dd>
            )}
          </div>
          <div className="flex gap-2">
            <dt className="text-text-muted">
              {ti('inventory.opname.review.found', { count: review.foundQty })}
            </dt>
            {review.gainValue === null || review.gainValue === 0 ? null : (
              <dd className="tabular font-semibold text-text">{formatMoney(review.gainValue)}</dd>
            )}
          </div>
        </dl>
      </div>
      {canRecount && chosen.length > 0 ? (
        <div className="flex items-center gap-3 px-6 pt-3" data-testid={`${testId}.picked`}>
          <span className="text-body text-text">
            {ti('inventory.opname.review.selected', { count: chosen.length })}
          </span>
          <Button
            label={ti('inventory.opname.review.recount')}
            icon={RotateCcw}
            onClick={() => {
              onRecount(chosen);
              setPicked(new Set());
            }}
            data-testid={`${testId}.recount`}
          />
        </div>
      ) : null}
      <DataTable
        rows={shown}
        rowHeight={76}
        columns={columns}
        getRowId={(row) => row.itemId}
        selectedId={null}
        onSelect={(row) => {
          if (canRecount) toggle(row.itemId);
        }}
        scrollKey={filter}
        empty={
          <p className="py-8 text-center text-body text-text-muted">
            {ti('inventory.opname.review.empty')}
          </p>
        }
        label={ti('inventory.opname.tab.review')}
        testId={`${testId}.table`}
      />
    </div>
  );
}

type Column = ColumnDef<OpnameReviewLine, unknown>;

function reviewColumns({
  costs,
  canRecount,
  picked,
  pickable,
  toggle,
  testId,
}: {
  readonly costs: boolean;
  readonly canRecount: boolean;
  readonly picked: ReadonlySet<string>;
  readonly pickable: ReadonlySet<string>;
  readonly toggle: (itemId: string) => void;
  readonly testId: string;
}): Column[] {
  const columns: Column[] = [];
  if (canRecount) {
    columns.push({
      id: 'pick',
      header: '',
      meta: { track: '44px' },
      cell: ({ row: { original: line } }) =>
        pickable.has(line.itemId) ? (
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
            data-testid={`${testId}.pick.${line.itemId}`}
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
            {line.recountPending ? (
              <Chip
                label={ti('inventory.opname.review.recountPending')}
                icon={RotateCcw}
                tone="warning"
              />
            ) : null}
            {line.movedWhileCounted === 0 ? null : (
              <span
                title={ti('inventory.opname.review.changedHint', {
                  count: signedDifference(line.movedWhileCounted),
                })}
                data-testid={`${testId}.changed.${line.itemId}`}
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
      meta: { track: 'minmax(150px, 1.5fr)', fold: 1 },
      cell: ({ row: { original: line } }) =>
        line.countedByName === null ? null : (
          <OverflowText text={line.countedByName} className="text-body text-text" />
        ),
    },
    {
      id: 'expected',
      accessorFn: (line) => line.expected,
      header: ti('inventory.opname.review.col.expected'),
      meta: { track: 'minmax(110px, 1fr)', align: 'end', fold: 3 },
      cell: ({ row: { original: line } }) => (
        <span className="tabular text-body text-text">{formatNumber(line.expected)}</span>
      ),
    },
    {
      id: 'counted',
      accessorFn: (line) => line.counted ?? -1,
      header: ti('inventory.opname.review.col.counted'),
      meta: { track: 'minmax(130px, 1fr)', align: 'end' },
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
      meta: { track: 'minmax(100px, 1fr)', align: 'end' },
      cell: ({ row: { original: line } }) =>
        line.difference === null ? null : (
          <span
            className={`tabular text-body font-semibold ${
              line.difference < 0 ? 'text-danger' : 'text-text'
            }`}
            data-testid={`${testId}.difference.${line.itemId}`}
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
      meta: { track: 'minmax(140px, 1fr)', align: 'end', fold: 2 },
      cell: ({ row: { original: line } }) =>
        line.difference === null || line.difference === 0 || line.unitCost === null ? null : (
          <span className="tabular text-body text-text">
            {formatSignedMoney(line.difference * line.unitCost)}
          </span>
        ),
    });
  }
  return columns;
}
