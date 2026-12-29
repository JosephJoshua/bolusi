// One stock opname on the counter PC: what it counts and how far it is, the count sheet, and for
// whoever runs it the review. Its next step sits on the right: end the counting, approve, or cancel.
import { formatDayTimeInText, formatMoney } from '@bolusi/i18n';
import { Banner, Button, Chip, Menu, Progress, RecordNumber, Segmented } from '@bolusi/ui-web';
import {
  Ban,
  Camera,
  CheckCheck,
  ClipboardCheck,
  Ellipsis,
  FileImage,
  FileText,
  Keyboard,
  Printer,
} from 'lucide-react';
import { useState } from 'react';

import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import type { DocumentPrinter } from '../../screen-kit/index.js';
import { INVENTORY_PERMISSION } from '../constants.js';
import { ti, type InventoryKey } from '../i18n.js';
import { useApplyOpname } from '../opname/actions.js';
import { opnameStageChip, readApprovals, refusedApprovalText } from '../opname/approval.js';
import { useSheetScanOffered } from '../opname/sheet-scan-form.js';
import type { OpnameRow, OpnameSheetPrintRow } from '../opname/queries.js';
import {
  opnameProgressText,
  opnameScopeText,
  sheetLabel,
  sheetOpensOn,
  sheetPrintedText,
  type SheetFilter,
} from '../opname/view.js';
import type { CategoryRow } from '../queries.js';
import { useInventoryQuery, useInventoryRuntime } from '../runtime.js';
import { CountSheet } from './CountSheet.js';
import {
  ApproveOpnameDialog,
  PrintSheetDialog,
  RecountDialog,
  RejectOpnameDialog,
  SubmitOpnameDialog,
} from './opname-dialogs.js';
import { OpnameReview } from './OpnameReview.js';
import { SheetPhotos } from './SheetPhotos.js';
import { SheetScanDialog } from './SheetScanDialog.js';
import { CHIP_ICON } from '../../screen-kit/desktop/chip-icon.js';

type Tab = 'count' | 'review';
type Task =
  | 'photos'
  | 'submit'
  | 'approve'
  | 'reject'
  | 'print'
  | 'scan'
  | { readonly recount: readonly string[] };

export interface OpnameWorkProps {
  readonly opname: OpnameRow;
  readonly categories: readonly CategoryRow[];
  /** Say what was just done (a toast). */
  readonly onNotice: (notice: InventoryKey) => void;
  /** Prints a paper count sheet on this device; null where it cannot print. */
  readonly printer: DocumentPrinter | null;
  readonly testId: string;
}

export function OpnameWork({
  opname: initial,
  categories,
  onNotice,
  printer,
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
  // The paper sheet being typed in; null while counting on the screen.
  const [typing, setTyping] = useState<OpnameSheetPrintRow | null>(null);
  const [filter, setFilter] = useState<SheetFilter>('all');

  const query = useInventoryQuery(async (rt) => {
    const [sheet, review, papers, approvals] = await Promise.all([
      rt.query('opnameSheet', { opnameId: initial.id }),
      runs ? rt.query('opnameReview', { opnameId: initial.id }) : null,
      rt.query('opnameSheets', { opnameId: initial.id }),
      readApprovals(rt, [initial.id]),
    ]);
    return {
      sheet: sheet.rows[0] ?? null,
      review: review?.rows[0] ?? null,
      papers: papers.rows,
      approval: approvals[initial.id],
    };
  }, `desk.opname.work:${initial.id}`);
  const loaded = query.status === 'ready' ? query.data : null;
  const opname = loaded?.sheet?.opname ?? initial;
  const review = loaded?.review ?? null;
  const sheetPhotos = review?.sheetPhotos ?? [];
  const open = opname.stage === 'counting' || opname.stage === 'submitted';
  const chip = opnameStageChip(runtime, opname, loaded?.approval);
  const refused = opname.stage === 'submitted' ? refusedApprovalText(loaded?.approval) : null;
  const closed =
    opname.closedAt === null
      ? null
      : ti('inventory.opname.detail.closed', {
          stage: ti(`inventory.opname.stage.${opname.stage}`),
          date: formatDayTimeInText(opname.closedAt),
          name: opname.closedByName ?? '',
        });
  const counters = opname.counters.map((counter) => counter.name ?? '').filter(Boolean);
  // Whoever runs the opname switches between the sheet and the review beside its next step.
  const viewSwitch = runs ? (
    <Segmented<Tab>
      options={[
        { value: 'count', label: ti('inventory.opname.tab.count') },
        { value: 'review', label: ti('inventory.opname.tab.review') },
      ]}
      value={tab}
      onChange={setTab}
      label={opname.opnameNumber}
      size="sm"
      testId={`${testId}.tabs`}
    />
  ) : null;
  const counting = opname.stage === 'counting' && counts;
  const papers = loaded?.papers ?? [];
  const scans = useSheetScanOffered();
  // Print a sheet, or pick a printed one to type in: one menu, its label saying which is open.
  const paperTools =
    counting && (printer !== null || papers.length > 0) ? (
      <>
        {/* A printed sheet being typed in can be filled from a photo of it instead. */}
        {typing !== null && scans ? (
          <Button
            label={ti('inventory.opname.scan.action')}
            icon={Camera}
            onClick={() => setTask('scan')}
            data-testid={`${testId}.scan`}
          />
        ) : null}
        <Menu
          align="end"
          trigger={
            <Button
              label={
                typing === null
                  ? ti('inventory.opname.paper.menu')
                  : ti('inventory.opname.paper.typing', {
                      date: sheetPrintedText(typing.printedAt, Date.now()),
                    })
              }
              icon={typing === null ? FileText : Keyboard}
              data-testid={`${testId}.paper`}
            />
          }
          items={[
            ...(printer === null
              ? []
              : [
                  {
                    key: 'print',
                    label: ti('inventory.opname.paper.print'),
                    icon: Printer,
                    onSelect: () => setTask('print'),
                  },
                ]),
            ...papers.map((paper, i) => ({
              key: paper.sheetId,
              label: sheetLabel(paper),
              icon: Keyboard,
              separated: i === 0 && printer !== null,
              onSelect: () => {
                setTyping(paper);
                setFilter(sheetOpensOn(loaded?.sheet?.lines ?? [], paper));
              },
            })),
            ...(typing === null
              ? []
              : [
                  {
                    key: 'live',
                    label: ti('inventory.opname.paper.live'),
                    separated: true,
                    onSelect: () => setTyping(null),
                  },
                ]),
          ]}
        />
      </>
    ) : null;
  const done = (notice: InventoryKey): void => {
    setTask(null);
    onNotice(notice);
  };
  const apply = useApplyOpname(opname, () => onNotice('inventory.opname.done.applied'));

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={testId}>
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3 px-6 pt-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <RecordNumber value={opname.opnameNumber} size="title" />
            <span data-testid={`${testId}.stage`}>
              <Chip label={chip.label} icon={CHIP_ICON[chip.icon]} tone={chip.tone} />
            </span>
            <span className="break-words text-body text-text">
              {opnameScopeText(opname, categories)}
            </span>
            {/* Counting is blind: what is short or over shows only with the review. */}
            {review === null || tab === 'count' ? (
              <Progress
                done={opname.countedCount}
                total={opname.partCount}
                unit={ti('inventory.opname.progressUnit')}
                label={opnameProgressText(opname)}
                testId={`${testId}.progress`}
              />
            ) : (
              <span className="flex flex-wrap gap-x-1.5 text-body" data-testid={`${testId}.totals`}>
                <span className="whitespace-nowrap text-text-muted">
                  {ti('inventory.opname.review.missing', { count: review.missingQty })}
                  {review.lossValue === null || review.lossValue === 0 ? null : (
                    <span className="tabular ml-1.5 font-semibold text-danger">
                      {formatMoney(review.lossValue)}
                    </span>
                  )}
                </span>
                <span aria-hidden className="text-text-muted">
                  ·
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
          {/* Each fact wraps whole: "Penghitung: Maria Kogoya" never splits from its name. */}
          <p className="mt-1 flex flex-wrap gap-x-1 text-small text-text-muted">
            {[
              ti('inventory.opname.detail.started', {
                date: formatDayTimeInText(opname.startedAt),
                name: opname.startedByName ?? '',
              }),
              ...(closed === null ? [] : [closed]),
              ...(counters.length === 0
                ? []
                : [ti('inventory.opname.detail.counters', { names: counters.join(', ') })]),
            ].map((fact, i, facts) => (
              <span key={fact} className="whitespace-nowrap">
                {i < facts.length - 1 ? `${fact} ·` : fact}
              </span>
            ))}
          </p>
          {opname.closeNote === null || opname.closeNote === '' ? null : (
            <p className="mt-1 break-words text-small text-text" data-testid={`${testId}.note`}>
              {open
                ? ti('inventory.opname.sheet.recountNote', { note: opname.closeNote })
                : opname.closeNote}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {viewSwitch}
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
              variant={refused === null ? 'primary' : 'secondary'}
              icon={ClipboardCheck}
              onClick={() => setTask('approve')}
              data-testid={`${testId}.approve`}
            />
          ) : null}
          {!open && sheetPhotos.length > 0 ? (
            <Button
              label={ti('inventory.opname.detail.seeSheetPhotos')}
              icon={FileImage}
              onClick={() => setTask('photos')}
              data-testid={`${testId}.sheetPhotos`}
            />
          ) : null}
          {open && runs ? (
            // Cancelling waits behind "Lainnya", away from the next step, and is confirmed.
            <Menu
              trigger={
                <Button
                  size="sm"
                  icon={Ellipsis}
                  label={ti('inventory.list.more')}
                  data-testid={`${testId}.more`}
                />
              }
              items={[
                ...(sheetPhotos.length === 0
                  ? []
                  : [
                      {
                        key: 'photos',
                        label: ti('inventory.opname.detail.seeSheetPhotos'),
                        icon: FileImage,
                        onSelect: () => setTask('photos'),
                      },
                    ]),
                {
                  key: 'reject',
                  separated: sheetPhotos.length > 0,
                  label: ti('inventory.opname.reject.action'),
                  icon: Ban,
                  tone: 'danger',
                  onSelect: () => setTask('reject'),
                },
              ]}
            />
          ) : null}
        </div>
      </div>

      {refused === null ? null : (
        <div className="px-6 py-3" data-testid={`${testId}.refused`}>
          <Banner tone="danger" message={refused} />
        </div>
      )}
      {apply.message === null && apply.runner.errorCode === null ? null : (
        <div className="flex flex-col gap-2 px-6 pt-3">
          <ActionError errorCode={apply.runner.errorCode} onDismiss={apply.runner.clearError} />
          {apply.message === null ? null : (
            <div data-testid={`${testId}.unapplied`}>
              <Banner
                tone="warning"
                message={apply.message}
                action={
                  apply.apply === null ? undefined : (
                    <Button
                      label={ti('inventory.opname.unapplied.apply')}
                      onClick={apply.apply}
                      disabled={apply.runner.busy}
                      data-testid={`${testId}.apply`}
                    />
                  )
                }
              />
            </div>
          )}
        </div>
      )}

      {loaded === null || loaded.sheet === null ? (
        <QueryPanel query={query} onRetry={() => undefined}>
          {() => null}
        </QueryPanel>
      ) : tab === 'review' && loaded.review !== null ? (
        <OpnameReview
          review={loaded.review}
          canRecount={open && runs}
          onRecount={(itemIds) => setTask({ recount: itemIds })}
          testId={`${testId}.review`}
        />
      ) : (
        <CountSheet
          opnameId={opname.id}
          lines={loaded.sheet.lines}
          categories={categories}
          editable={counting}
          tools={paperTools}
          sheet={counting ? typing : null}
          filter={filter}
          onFilter={setFilter}
          testId={`${testId}.sheet`}
        />
      )}

      {task === 'photos' ? (
        <SheetPhotos photos={sheetPhotos} onClose={() => setTask(null)} />
      ) : task === 'submit' ? (
        <SubmitOpnameDialog
          opname={opname}
          onClose={() => setTask(null)}
          onRecounts={() => {
            setTask(null);
            setTab('count');
            setTyping(null);
            setFilter('recount');
          }}
          onDone={() => {
            done('inventory.opname.done.submitted');
            if (runs) setTab('review');
          }}
        />
      ) : task === 'approve' ? (
        <ApproveOpnameDialog
          opname={opname}
          onClose={() => setTask(null)}
          onDone={(checked) =>
            done(
              checked
                ? 'inventory.opname.done.approved'
                : 'inventory.opname.done.approvedUnchecked',
            )
          }
        />
      ) : task === 'print' && printer !== null && loaded?.sheet != null ? (
        <PrintSheetDialog
          opname={opname}
          lines={loaded.sheet.lines}
          categories={categories}
          printer={printer}
          onClose={() => setTask(null)}
          onDone={() => done('inventory.opname.done.printed')}
        />
      ) : task === 'scan' && typing !== null && loaded?.sheet != null ? (
        <SheetScanDialog
          opname={opname}
          lines={loaded.sheet.lines}
          categories={categories}
          sheet={typing}
          onClose={() => setTask(null)}
          onDone={() => done('inventory.opname.scan.done')}
        />
      ) : task === 'reject' ? (
        <RejectOpnameDialog
          opnameId={opname.id}
          onClose={() => setTask(null)}
          onDone={() => done('inventory.opname.done.rejected')}
        />
      ) : task !== null && typeof task === 'object' ? (
        <RecountDialog
          opnameId={opname.id}
          ended={opname.stage === 'submitted'}
          itemIds={task.recount}
          onClose={() => setTask(null)}
          onDone={() => done('inventory.opname.done.recount')}
        />
      ) : null}
    </div>
  );
}
