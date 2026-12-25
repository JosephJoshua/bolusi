// "Isi dari foto" on the counter PC: the photographed count sheet on the left, every row read from
// it on the right with its part and the counts to save. A row in doubt is marked with why, with
// its boxes open to type what the paper says, or "Sudah benar" when the photo shows it was read
// right; a row left so is not saved, to count again. One save sends every settled count, as typed
// from the printed sheet (`sheet-scan-form.tsx`).
import { Button, Chip, IconButton, PageView, Segmented, Spinner } from '@bolusi/ui-web';
import { Camera, CircleAlert, CircleCheck, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { TaskDialog } from '../../screen-kit/desktop/index.js';
import { useThumbnailState, type ThumbnailLoader } from '../../screen-kit/index.js';
import { ti } from '../i18n.js';
import type { OpnameRow, OpnameSheetLine, OpnameSheetPrintRow } from '../opname/queries.js';
import {
  sheetScanIssueText,
  sheetScanStatus,
  useSheetScanForm,
  type SheetScanForm,
  type SheetScanRowView,
  type SheetScanSummary,
} from '../opname/sheet-scan-form.js';
import { sheetLabel } from '../opname/view.js';
import type { CategoryRow } from '../queries.js';
import { useInventoryRuntime } from '../runtime.js';
import { discardCopy } from './opname-dialogs.js';

function clsx(...names: readonly (string | null | false | undefined)[]): string {
  return names.filter(Boolean).join(' ');
}

const NO_PHOTO: ThumbnailLoader = () => Promise.resolve({ kind: 'unavailable' });
/** A click this close to a row's place on the page picks it, as a share of the page's height. */
const NEAR = 0.025;
/** No. | Barang | Jumlah | Rusak */
const GRID = 'grid grid-cols-[2.5rem_minmax(0,1fr)_5.5rem_5.5rem]';

export interface SheetScanDialogProps {
  readonly opname: Pick<OpnameRow, 'id' | 'opnameNumber'>;
  readonly lines: readonly OpnameSheetLine[];
  readonly categories: readonly Pick<CategoryRow, 'id' | 'name'>[];
  /** The printed sheet being typed in: the counts are judged as of its printing. */
  readonly sheet: OpnameSheetPrintRow;
  /** The sheet's name, as the paper menu says it. */
  readonly onClose: () => void;
  readonly onDone: (saved: SheetScanSummary) => void;
}

export function SheetScanDialog({
  opname,
  lines,
  categories,
  sheet,
  onClose,
  onDone,
}: SheetScanDialogProps): React.JSX.Element {
  const form = useSheetScanForm(opname, lines, categories, sheet, onDone);
  // The camera opens with the window: taking the first page is why it was opened.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    form.take();
  }, [form]);
  const { summary } = form;
  return (
    <TaskDialog
      title={ti('inventory.opname.scan.title')}
      description={`${opname.opnameNumber} · ${sheetLabel(sheet)}`}
      runner={form.runner}
      dirty={form.dirty}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.opname.scan.save', { count: summary.saved })}
      onSubmit={form.save}
      submitDisabled={form.reading || summary.counts === 0}
      hint={summary.left === 0 ? null : ti('inventory.opname.scan.left', { count: summary.left })}
      size="xl"
      testId="inventory.desk.scan"
    >
      <SheetScanReview form={form} testId="inventory.desk.scan.review" />
    </TaskDialog>
  );
}

function SheetScanReview({
  form,
  testId,
}: {
  readonly form: SheetScanForm;
  readonly testId: string;
}): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const toCheck = form.rows.filter((row) => !row.saves);
  const [filter, setFilter] = useState<'all' | 'check'>('all');
  const [selected, setSelected] = useState<string | null>(null);
  const [pageAt, setPageAt] = useState(0);
  const page = form.pages[Math.min(pageAt, form.pages.length - 1)] ?? null;
  const photo = useThumbnailState(runtime.loadPhoto ?? NO_PHOTO, page?.ref ?? null);
  const rows = filter === 'check' ? toCheck : form.rows;
  const marked = form.rows.find((row) => row.key === selected) ?? null;
  const status = sheetScanStatus(form.pages, form.summary);
  // A new page is shown as it is taken.
  const pageCount = form.pages.length;
  useEffect(() => {
    if (pageCount > 0) setPageAt(pageCount - 1);
  }, [pageCount]);
  const selectedNumber = marked?.number ?? null;
  useEffect(() => {
    if (selectedNumber === null) return;
    document
      .querySelector(`[data-testid="${testId}.row.${String(selectedNumber)}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [selectedNumber, testId]);

  const pick = (row: SheetScanRowView): void => {
    setSelected(row.key);
    setPageAt(row.page);
  };
  // A click on the page picks the row written there.
  const onPoint = (top: number): boolean => {
    if (page === null) return false;
    const near = form.rows
      .filter((row) => row.page === page.number - 1 && row.top !== null)
      .map((row) => ({ row, off: Math.abs(row.top! - top) }))
      .sort((a, b) => a.off - b.off)[0];
    if (near === undefined || near.off > NEAR) return false;
    setSelected(near.row.key);
    if (filter === 'check' && near.row.saves) setFilter('all');
    return true;
  };

  return (
    <div className="flex min-h-0 flex-1 gap-5" data-testid={testId}>
      <section className="flex min-h-0 w-[38%] min-w-0 shrink-0 flex-col">
        <PageView
          state={photo}
          alt={ti('inventory.opname.scan.pageOf', {
            number: page?.number ?? 1,
            pages: Math.max(form.pages.length, 1),
          })}
          labels={{
            unavailable: ti('inventory.opname.scan.photoUnavailable'),
            mismatch: ti('inventory.opname.scan.photoMismatch'),
            zoomIn: ti('inventory.opname.scan.zoomIn'),
            zoomOut: ti('inventory.opname.scan.zoomOut'),
          }}
          mark={
            marked !== null && marked.top !== null && marked.page === pageAt
              ? { key: marked.key, top: marked.top }
              : null
          }
          onPoint={onPoint}
          toolbar={
            <div className="flex items-center gap-1" role="tablist">
              {form.pages.length < 2
                ? null
                : form.pages.map((one, index) => {
                    const on = index === pageAt;
                    const problem = one.stage !== 'read' && one.stage !== 'reading';
                    return (
                      <button
                        key={one.mediaId}
                        type="button"
                        role="tab"
                        aria-selected={on}
                        onClick={() => setPageAt(index)}
                        data-testid={`${testId}.page.${one.number}`}
                        className={clsx(
                          'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-sm px-2.5 text-small font-semibold',
                          on
                            ? 'bg-surface-alt text-text shadow-[inset_0_0_0_1px_var(--b-border)]'
                            : 'text-text-muted hover:bg-surface-alt',
                        )}
                      >
                        {one.stage === 'reading' ? <Spinner size={14} /> : null}
                        {problem ? (
                          <CircleAlert size={14} aria-hidden className="text-warning" />
                        ) : null}
                        {ti('inventory.opname.scan.page', { number: one.number })}
                      </button>
                    );
                  })}
              <IconButton
                icon={Camera}
                label={ti('inventory.opname.scan.add')}
                size="sm"
                onClick={form.take}
                data-testid={`${testId}.add`}
              />
            </div>
          }
          testId={`${testId}.photo`}
        />
      </section>

      <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Segmented
            options={[
              {
                value: 'all',
                label: ti('inventory.opname.scan.filterAll', { count: form.rows.length }),
              },
              {
                value: 'check',
                label: ti('inventory.opname.scan.filterCheck', { count: toCheck.length }),
              },
            ]}
            value={filter}
            onChange={setFilter}
            label={ti('inventory.opname.scan.filter')}
            size="sm"
            testId={`${testId}.filter`}
          />
          {status.text === null ? null : (
            <p
              className={clsx(
                'min-w-0 flex-1 text-small',
                status.problem ? 'text-warning' : 'text-text-muted',
              )}
              data-testid={`${testId}.status`}
            >
              {status.text}
            </p>
          )}
          {status.again ? (
            <Button
              label={ti('inventory.opname.scan.again')}
              variant="secondary"
              size="sm"
              onClick={form.again}
              data-testid={`${testId}.again`}
            />
          ) : null}
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-sm border border-border">
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div
              role="row"
              className={clsx(
                GRID,
                'sticky top-0 z-10 items-center gap-x-2 border-b border-border bg-surface-alt px-3',
              )}
            >
              {(
                [
                  ['no', ti('inventory.opname.scan.colNo'), false],
                  ['part', ti('inventory.opname.scan.colPart'), false],
                  ['count', ti('inventory.opname.scan.colCount'), true],
                  ['rusak', ti('inventory.opname.scan.colRusak'), true],
                ] as const
              ).map(([key, title, end]) => (
                <span
                  key={key}
                  role="columnheader"
                  className={clsx(
                    'flex h-9 items-center text-small font-semibold text-text-muted',
                    end ? 'justify-end pr-2' : null,
                  )}
                >
                  {title}
                </span>
              ))}
            </div>
            {rows.length === 0 ? (
              <p className="px-3 py-6 text-center text-body text-text-muted">
                {form.reading
                  ? ti('inventory.opname.scan.reading')
                  : ti('inventory.opname.scan.noneToCheck')}
              </p>
            ) : (
              rows.map((row) => (
                <ScanRow
                  key={row.key}
                  row={row}
                  form={form}
                  selected={selected === row.key}
                  onSelect={() => pick(row)}
                  testId={`${testId}.row.${row.number}`}
                />
              ))
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

function ScanRow({
  row,
  form,
  selected,
  onSelect,
  testId,
}: {
  readonly row: SheetScanRowView;
  readonly form: SheetScanForm;
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const why = sheetScanIssueText(row);
  const check = !row.saves;
  return (
    <div
      role="row"
      aria-selected={selected}
      onClick={onSelect}
      onFocus={onSelect}
      data-testid={testId}
      className={clsx(
        GRID,
        'relative scroll-mt-10 items-center gap-x-2 gap-y-1 border-b border-border px-3 py-1.5',
        check ? 'bg-warning-bg/50' : 'hover:bg-surface-alt/60',
        selected ? 'shadow-[inset_0_0_0_2px_var(--b-primary)]' : null,
      )}
    >
      {check ? <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-warning" /> : null}
      <span className="tabular text-small text-text-muted">{row.row}</span>
      {/* The part it goes on; a row on no part shows what the sheet says. */}
      <span
        className={clsx(
          'min-w-0 break-words text-body',
          row.partName === null ? 'italic text-text-muted' : 'text-text',
        )}
      >
        {row.partName ?? row.readName}
        {row.before === null ? null : (
          <span className="tabular block text-small text-text-muted">
            {ti('inventory.opname.scan.before', { count: row.before.count ?? '–' })}
          </span>
        )}
      </span>
      <CountCell
        value={row.countText}
        editable={row.editable}
        boxed={check && row.editable}
        label={`${ti('inventory.opname.scan.colCount')}: ${row.partName ?? row.readName}`}
        onChange={(text) => form.edit(row.key, 'count', text)}
        testId={`${testId}.count`}
      />
      <CountCell
        value={row.damagedText}
        editable={row.editable}
        boxed={check && row.editable}
        label={`${ti('inventory.opname.scan.colRusak')}: ${row.partName ?? row.readName}`}
        onChange={(text) => form.edit(row.key, 'damaged', text)}
        testId={`${testId}.rusak`}
      />
      {why === null ? null : (
        <span className="col-start-2 col-end-[-1] flex flex-wrap items-center gap-3 pb-1">
          <Chip
            label={why}
            icon={check ? TriangleAlert : CircleCheck}
            tone={check ? 'warning' : 'neutral'}
          />
          {check && row.editable && row.issue !== 'twice' ? (
            <Button
              label={ti('inventory.opname.scan.confirm')}
              icon={CircleCheck}
              variant="text"
              size="sm"
              onClick={(event) => {
                event.stopPropagation();
                form.confirm(row.key);
              }}
              data-testid={`${testId}.confirm`}
            />
          ) : null}
        </span>
      )}
    </div>
  );
}

function CountCell({
  value,
  editable,
  boxed,
  label,
  onChange,
  testId,
}: {
  readonly value: string;
  readonly editable: boolean;
  readonly boxed: boolean;
  readonly label: string;
  readonly onChange: (text: string) => void;
  readonly testId: string;
}): React.JSX.Element {
  if (!editable) {
    return (
      <span className="tabular pr-2 text-right text-body text-text-muted">{value || '–'}</span>
    );
  }
  return (
    <input
      aria-label={label}
      inputMode="numeric"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onFocus={(event) => event.currentTarget.select()}
      className={clsx(
        'tabular h-8 w-full min-w-0 rounded-sm border px-2 text-right text-body text-text outline-none focus:border-primary focus:bg-surface',
        boxed
          ? 'border-border bg-surface'
          : 'border-transparent bg-transparent hover:border-border',
      )}
      data-testid={testId}
    />
  );
}
