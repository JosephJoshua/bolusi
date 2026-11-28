// One stock opname on the counter PC: what it counts and how far it is, the count sheet, and for
// whoever runs it the review. Its next step sits on the right: end the counting, approve, or cancel.
import { formatDateTime, formatMoney } from '@bolusi/i18n';
import { Button, Chip, Segmented } from '@bolusi/ui-web';
import { Ban, CheckCheck, ClipboardCheck } from 'lucide-react';
import { useState } from 'react';

import { QueryPanel } from '../../screen-kit/desktop/index.js';
import { INVENTORY_PERMISSION } from '../constants.js';
import { ti, type InventoryKey } from '../i18n.js';
import type { OpnameRow } from '../opname/queries.js';
import { OPNAME_STAGE_CHIP, opnameProgressText, opnameScopeText } from '../opname/view.js';
import type { CategoryRow } from '../queries.js';
import { useInventoryQuery, useInventoryRuntime } from '../runtime.js';
import { CountSheet } from './CountSheet.js';
import {
  ApproveOpnameDialog,
  RecountDialog,
  RejectOpnameDialog,
  SubmitOpnameDialog,
} from './opname-dialogs.js';
import { OpnameReview } from './OpnameReview.js';
import { STAGE_ICON } from './stage.js';

type Tab = 'count' | 'review';
type Task = 'submit' | 'approve' | 'reject' | { readonly recount: readonly string[] };

export interface OpnameWorkProps {
  readonly opname: OpnameRow;
  readonly categories: readonly CategoryRow[];
  /** Say what was just done (a toast). */
  readonly onNotice: (notice: InventoryKey) => void;
  readonly testId: string;
}

export function OpnameWork({
  opname: initial,
  categories,
  onNotice,
  testId,
}: OpnameWorkProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const runs = runtime.hasPermission(INVENTORY_PERMISSION.manageOpname);
  const approves = runtime.hasPermission(INVENTORY_PERMISSION.approveOpname);
  const counts = runtime.hasPermission(INVENTORY_PERMISSION.count);
  const [tab, setTab] = useState<Tab>(
    runs && initial.stage !== 'counting' ? 'review' : counts ? 'count' : 'review',
  );
  const [task, setTask] = useState<Task | null>(null);

  const query = useInventoryQuery(async (rt) => {
    const [sheet, review] = await Promise.all([
      rt.query('opnameSheet', { opnameId: initial.id }),
      runs ? rt.query('opnameReview', { opnameId: initial.id }) : null,
    ]);
    return { sheet: sheet.rows[0] ?? null, review: review?.rows[0] ?? null };
  }, `desk.opname.work:${initial.id}`);
  const loaded = query.status === 'ready' ? query.data : null;
  const opname = loaded?.sheet?.opname ?? initial;
  const review = loaded?.review ?? null;
  const open = opname.stage === 'counting' || opname.stage === 'submitted';
  const chip = OPNAME_STAGE_CHIP[opname.stage];
  const closed =
    opname.closedAt === null
      ? null
      : ti('inventory.opname.detail.closed', {
          stage: ti(`inventory.opname.stage.${opname.stage}`),
          date: formatDateTime(opname.closedAt),
          name: opname.closedByName ?? '',
        });
  const counters = opname.counters.map((counter) => counter.name ?? '').filter(Boolean);
  // Whoever runs the opname switches between the sheet and the review in the toolbar row.
  const viewSwitch = runs ? (
    <Segmented<Tab>
      options={[
        { value: 'count', label: ti('inventory.opname.tab.count') },
        { value: 'review', label: ti('inventory.opname.tab.review') },
      ]}
      value={tab}
      onChange={setTab}
      label={opname.opnameNumber}
      testId={`${testId}.tabs`}
    />
  ) : null;
  const done = (notice: InventoryKey): void => {
    setTask(null);
    onNotice(notice);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={testId}>
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3 px-6 pt-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="tabular text-title font-semibold text-text">
              {opname.opnameNumber}
            </span>
            <span data-testid={`${testId}.stage`}>
              <Chip
                label={ti(`inventory.opname.stage.${opname.stage}`)}
                icon={STAGE_ICON[chip.icon]}
                tone={chip.tone}
              />
            </span>
            <span className="break-words text-body text-text">
              {opnameScopeText(opname, categories)} · {opnameProgressText(opname)}
            </span>
            {review === null ? null : (
              <span className="flex flex-wrap gap-x-3 text-body" data-testid={`${testId}.totals`}>
                <span className="whitespace-nowrap text-text-muted">
                  {ti('inventory.opname.review.missing', { count: review.missingQty })}
                  {review.lossValue === null || review.lossValue === 0 ? null : (
                    <span className="tabular ml-1.5 font-semibold text-danger">
                      {formatMoney(review.lossValue)}
                    </span>
                  )}
                </span>
                <span className="whitespace-nowrap text-text-muted">
                  {ti('inventory.opname.review.found', { count: review.foundQty })}
                  {review.gainValue === null || review.gainValue === 0 ? null : (
                    <span className="tabular ml-1.5 font-semibold text-text">
                      {formatMoney(review.gainValue)}
                    </span>
                  )}
                </span>
              </span>
            )}
          </div>
          <p className="mt-1 break-words text-small text-text-muted">
            {[
              ti('inventory.opname.detail.started', {
                date: formatDateTime(opname.startedAt),
                name: opname.startedByName ?? '',
              }),
              ...(closed === null ? [] : [closed]),
              ...(counters.length === 0
                ? []
                : [ti('inventory.opname.detail.counters', { names: counters.join(', ') })]),
            ].join(' · ')}
          </p>
          {opname.closeNote === null || opname.closeNote === '' ? null : (
            <p className="mt-1 break-words text-small text-text">{opname.closeNote}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {open && runs ? (
            <Button
              label={ti('inventory.opname.reject.action')}
              icon={Ban}
              onClick={() => setTask('reject')}
              data-testid={`${testId}.reject`}
            />
          ) : null}
          {opname.stage === 'counting' && counts ? (
            <Button
              label={ti('inventory.opname.submit.action')}
              variant="primary"
              icon={CheckCheck}
              onClick={() => setTask('submit')}
              data-testid={`${testId}.submit`}
            />
          ) : null}
          {opname.stage === 'submitted' && approves ? (
            <Button
              label={ti('inventory.opname.approve.action')}
              variant="primary"
              icon={ClipboardCheck}
              onClick={() => setTask('approve')}
              data-testid={`${testId}.approve`}
            />
          ) : null}
        </div>
      </div>

      {loaded === null || loaded.sheet === null ? (
        <QueryPanel query={query} onRetry={() => undefined}>
          {() => null}
        </QueryPanel>
      ) : tab === 'review' && loaded.review !== null ? (
        <OpnameReview
          review={loaded.review}
          canRecount={open && runs}
          onRecount={(itemIds) => setTask({ recount: itemIds })}
          lead={viewSwitch}
          testId={`${testId}.review`}
        />
      ) : (
        <CountSheet
          opnameId={opname.id}
          lines={loaded.sheet.lines}
          categories={categories}
          editable={opname.stage === 'counting' && counts}
          lead={viewSwitch}
          testId={`${testId}.sheet`}
        />
      )}

      {task === 'submit' ? (
        <SubmitOpnameDialog
          opname={opname}
          onClose={() => setTask(null)}
          onDone={() => {
            done('inventory.opname.done.submitted');
            if (runs) setTab('review');
          }}
        />
      ) : task === 'approve' ? (
        <ApproveOpnameDialog
          opname={opname}
          onClose={() => setTask(null)}
          onDone={() => done('inventory.opname.done.approved')}
        />
      ) : task === 'reject' ? (
        <RejectOpnameDialog
          opnameId={opname.id}
          onClose={() => setTask(null)}
          onDone={() => done('inventory.opname.done.rejected')}
        />
      ) : task !== null ? (
        <RecountDialog
          opnameId={opname.id}
          itemIds={task.recount}
          onClose={() => setTask(null)}
          onDone={() => done('inventory.opname.done.recount')}
        />
      ) : null}
    </div>
  );
}
