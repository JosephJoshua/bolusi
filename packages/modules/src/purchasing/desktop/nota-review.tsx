// Terima barang from a read nota on the counter PC: the nota's page on the left, as the supplier
// wrote it, and every line read off it on the right as a table, each with the ordered part it is,
// how many came and a piece's price. Picking a row turns to its page and bands the line there; a
// click on a line of the page picks its row. The lines to look at are marked with why, and can be
// listed alone; the ordered parts the nota does not list follow them. The nota's total and what is
// being received sit under the table. The rules and the state are the receive form's
// (`receive-form.tsx`), the same as on the phone.
import { formatMoney } from '@bolusi/i18n';
import {
  Button,
  Chip,
  IconButton,
  OverflowText,
  PageView,
  PickButton,
  Segmented,
  Spinner,
  TextArea,
  type PickButtonOption,
} from '@bolusi/ui-web';
import { Camera, CircleAlert, CircleCheck, NotebookPen, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { MAX_UNIT_COST } from '../../inventory/constants.js';
import { matchingOptions } from '../../screen-kit/pick-options.js';
import { useThumbnailState, type ThumbnailLoader } from '../../screen-kit/index.js';
import { acceptsRupiahText, rupiahFieldText } from '../../shared/rupiah.js';
import { MAX_LINE_QTY, MAX_PURCHASING_NOTE } from '../constants.js';
import { tp } from '../i18n.js';
import type { OrderDetailRow } from '../queries.js';
import {
  missingKey,
  notaActionLabel,
  notaConfirmLabel,
  notaRowReason,
  notaTotals,
  receivedRp,
  type NotaMissing,
  type NotaRow,
  type NotaScan,
  type ReceiveForm,
} from '../receive-form.js';
import { usePurchasingRuntime } from '../runtime.js';

const NONE = '';
/** How near a click must land to a line's middle to pick it, as a share of the page's height. */
const NEAR = 0.025;

/** Class names, the absent ones left out. */
function clsx(...names: readonly (string | null | false | undefined)[]): string {
  return names.filter((name) => typeof name === 'string' && name !== '').join(' ');
}
const NO_PHOTO: ThumbnailLoader = () => Promise.resolve({ kind: 'unavailable' });
/**
 * No. | Di nota | Barang pesanan | Datang | Harga beli, and on a wide screen Dipesan before Datang
 * and Jumlah last. Spelled out whole, so the styles find them.
 */
const GRID =
  'grid grid-cols-[2rem_minmax(0,1fr)_minmax(0,1.2fr)_4.25rem_7rem] xl:grid-cols-[2rem_minmax(0,1fr)_minmax(0,1.2fr)_4rem_4.5rem_7.5rem_8rem]';
/** A cell only a wide screen has room for. */
const WIDE = 'hidden xl:block';

export function NotaReview({
  form,
  nota,
  order,
  testId,
}: {
  readonly form: ReceiveForm;
  readonly nota: NotaScan;
  readonly order: OrderDetailRow;
  readonly testId: string;
}): React.JSX.Element {
  const runtime = usePurchasingRuntime();
  const [filter, setFilter] = useState<'all' | 'check'>('all');
  const [selected, setSelected] = useState<string | null>(null);
  const [pageAt, setPageAt] = useState(0);
  const [noting, setNoting] = useState(false);
  const page = nota.pages[Math.min(pageAt, nota.pages.length - 1)] ?? null;
  const photo = useThumbnailState(runtime.loadPhoto ?? NO_PHOTO, page?.ref ?? null);
  const rows = filter === 'check' ? nota.rows.filter((row) => row.check) : nota.rows;
  const missing = filter === 'check' ? nota.missing.filter((line) => line.check) : nota.missing;
  const toCheck = nota.summary?.toCheck ?? 0;
  const totals = notaTotals(nota.summary);
  const marked = nota.rows.find((row) => row.key === selected) ?? null;

  const pick = (row: NotaRow): void => {
    setSelected(row.key);
    setPageAt(row.page);
  };
  // Going through the marked lines, the first is shown with its page; a line settled leaves the
  // list and the next one takes its place.
  const firstToCheck = nota.rows.find((row) => row.check) ?? null;
  const selectedShown = rows.some((row) => row.key === selected);
  useEffect(() => {
    if (filter !== 'check' || selectedShown || firstToCheck === null) return;
    setSelected(firstToCheck.key);
    setPageAt(firstToCheck.page);
  }, [filter, selectedShown, firstToCheck]);

  const parts = useMemo(() => {
    const onRow = new Map(
      nota.rows.flatMap((row) => (row.itemId === null ? [] : [[row.itemId, row.number]])),
    );
    // The parts no line took yet come first: the one a marked line is is most likely among them.
    return [...order.lines]
      .sort((a, b) => Number(onRow.has(a.itemId)) - Number(onRow.has(b.itemId)))
      .map((line) => ({
        id: line.itemId,
        title: line.name,
        detail: [
          tp('purchasing.receive.ordered', { qty: line.qty - line.received }),
          onRow.has(line.itemId)
            ? tp('purchasing.receive.nota.onRow', { number: onRow.get(line.itemId)! })
            : null,
        ]
          .filter((part) => part !== null)
          .join(' · '),
      }));
  }, [nota.rows, order.lines]);
  const asOption = (part: {
    readonly id: string;
    readonly title: string;
    readonly detail?: string | null | undefined;
  }): PickButtonOption => ({
    value: part.id,
    label: part.title,
    detail: part.detail ?? undefined,
  });
  // "None" stays last, so the parts are what the list starts with.
  const options: readonly PickButtonOption[] = useMemo(
    () => [...parts.map(asOption), { value: NONE, label: tp('purchasing.receive.nota.noPart') }],
    [parts],
  );
  const find = (text: string): readonly PickButtonOption[] =>
    matchingOptions(parts, text).map(asOption);

  // A click on the page picks the line written there.
  const onPoint = (top: number): boolean => {
    if (page === null) return false;
    const near = nota.rows
      .filter((row) => row.page === page.number - 1 && row.top !== null)
      .map((row) => ({ row, off: Math.abs(row.top! - top) }))
      .sort((a, b) => a.off - b.off)[0];
    if (near === undefined || near.off > NEAR) return false;
    setSelected(near.row.key);
    if (filter === 'check' && !near.row.check) setFilter('all');
    document
      .querySelector(`[data-testid="${testId}.row.${near.row.number}"]`)
      ?.scrollIntoView({ block: 'nearest' });
    return true;
  };

  return (
    <div className="flex min-h-0 flex-1 gap-5" data-testid={testId}>
      <section className="flex min-h-0 w-[34%] min-w-0 shrink-0 flex-col">
        <PageView
          state={photo}
          alt={tp('purchasing.receive.nota.pageOf', {
            number: page?.number ?? 1,
            pages: nota.pages.length,
          })}
          labels={{
            unavailable: tp('purchasing.receive.nota.photoUnavailable'),
            mismatch: tp('purchasing.receive.nota.photoMismatch'),
            zoomIn: tp('purchasing.receive.nota.zoomIn'),
            zoomOut: tp('purchasing.receive.nota.zoomOut'),
          }}
          mark={
            marked !== null && marked.top !== null && marked.page === pageAt
              ? { key: marked.key, top: marked.top }
              : null
          }
          onPoint={onPoint}
          toolbar={
            <div className="flex items-center gap-1" role="tablist">
              {nota.pages.map((one, index) => {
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
                    {tp('purchasing.receive.nota.page', { number: one.number })}
                  </button>
                );
              })}
              <IconButton
                icon={Camera}
                label={notaActionLabel('add')}
                size="sm"
                onClick={nota.take}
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
                label: tp('purchasing.receive.nota.filterAll', { count: nota.rows.length }),
              },
              {
                value: 'check',
                label: tp('purchasing.receive.nota.filterCheck', { count: toCheck }),
              },
            ]}
            value={filter}
            onChange={setFilter}
            label={tp('purchasing.receive.nota.filter')}
            size="sm"
            testId={`${testId}.filter`}
          />
          {nota.status.text === null ? null : (
            <p
              className={clsx(
                'min-w-0 flex-1 text-small',
                nota.status.problem ? 'text-warning' : 'text-text-muted',
              )}
              data-testid={`${testId}.status`}
            >
              {nota.status.text}
            </p>
          )}
          {nota.status.action === 'again' ? (
            <Button
              label={notaActionLabel('again')}
              variant="secondary"
              size="sm"
              onClick={nota.again}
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
                  ['no', tp('purchasing.receive.nota.colNo'), false],
                  ['text', tp('purchasing.receive.nota.colText'), false],
                  ['part', tp('purchasing.receive.nota.colPart'), false],
                  ['ordered', tp('purchasing.receive.nota.colOrdered'), true],
                  ['qty', tp('purchasing.receive.arrived'), true],
                  ['price', tp('purchasing.receive.nota.colPrice'), true],
                  ['amount', tp('purchasing.receive.nota.colAmount'), true],
                ] as const
              ).map(([key, title, end]) => (
                <span
                  key={key}
                  role="columnheader"
                  className={clsx(
                    'flex h-9 items-center text-small font-semibold text-text-muted',
                    end ? 'justify-end' : null,
                    key === 'part' ? 'px-2' : null,
                    key === 'amount' || key === 'ordered' ? 'hidden xl:flex' : null,
                  )}
                >
                  {title}
                </span>
              ))}
            </div>
            {rows.length === 0 && missing.length === 0 ? (
              <p className="px-3 py-6 text-center text-body text-text-muted">
                {tp('purchasing.receive.nota.noneToCheck')}
              </p>
            ) : (
              rows.map((row) => (
                <NotaTableRow
                  key={row.key}
                  row={row}
                  form={form}
                  nota={nota}
                  options={options}
                  find={find}
                  selected={selected === row.key}
                  onSelect={() => pick(row)}
                  testId={`${testId}.row.${row.number}`}
                />
              ))
            )}
            {missing.length === 0 ? null : (
              <div data-testid={`${testId}.missing`}>
                <div className="border-b border-border bg-surface-alt px-3 py-1.5">
                  <p className="text-small font-semibold text-text">
                    {tp('purchasing.receive.nota.missingTitle', { count: missing.length })}
                    <span className="font-normal text-text-muted">
                      {' · '}
                      {tp('purchasing.receive.nota.missingHint')}
                    </span>
                  </p>
                </div>
                {missing.map((line) => (
                  <MissingRow
                    key={line.itemId}
                    line={line}
                    form={form}
                    nota={nota}
                    testId={`${testId}.missing.${line.itemId}`}
                  />
                ))}
              </div>
            )}
          </div>

          <div
            className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border bg-surface-alt px-3 py-2"
            data-testid={`${testId}.totals`}
          >
            {totals === null ? null : (
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body">
                <span className="text-text-muted">{tp('purchasing.receive.nota.totalLabel')}</span>
                <span className="tabular font-semibold text-text">{totals.total}</span>
                {totals.match === true ? (
                  <Chip
                    label={tp('purchasing.receive.nota.totalMatch')}
                    icon={CircleCheck}
                    tone="success"
                  />
                ) : null}
                {totals.off === null ? null : (
                  <Chip label={totals.off} icon={TriangleAlert} tone="warning" />
                )}
              </span>
            )}
            <Button
              label={tp('purchasing.receive.note')}
              icon={NotebookPen}
              variant="text"
              size="sm"
              className="-my-1"
              onClick={() => setNoting((now) => !now)}
              data-testid={`${testId}.noteToggle`}
            />
            <span className="ml-auto flex items-baseline gap-2 text-body">
              <span className="text-text-muted">{tp('purchasing.receive.nota.receivedLabel')}</span>
              <span className="tabular text-title font-bold text-text">
                {formatMoney(receivedRp(form.counts, form.prices))}
              </span>
            </span>
          </div>
        </div>
        {noting || form.note !== '' ? (
          <TextArea
            label={tp('purchasing.receive.note')}
            value={form.note}
            onChange={(event) => form.setNote(event.target.value)}
            maxLength={MAX_PURCHASING_NOTE}
            rows={2}
            autoFocus={form.note === ''}
            data-testid={`${testId}.note`}
          />
        ) : null}
      </section>
    </div>
  );
}

function NotaTableRow({
  row,
  form,
  nota,
  options,
  find,
  selected,
  onSelect,
  testId,
}: {
  readonly row: NotaRow;
  readonly form: ReceiveForm;
  readonly nota: NotaScan;
  readonly options: readonly PickButtonOption[];
  readonly find: (text: string) => readonly PickButtonOption[];
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const count = row.itemId === null ? null : (form.counts[row.itemId] ?? 0);
  const price = row.itemId === null ? null : Number(form.prices[row.itemId] ?? '') || null;
  return (
    <div
      role="row"
      aria-selected={selected}
      onClick={onSelect}
      onFocus={onSelect}
      data-testid={testId}
      className={clsx(
        GRID,
        'group/row relative items-center gap-x-2 gap-y-1 border-b border-border px-3 py-1',
        row.check ? 'bg-warning-bg/50' : 'hover:bg-surface-alt/60',
        // Picked: a ring, so a marked row keeps its colour while it is the one shown.
        selected ? 'shadow-[inset_0_0_0_2px_var(--b-primary)]' : null,
      )}
    >
      {row.check ? (
        <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-warning" />
      ) : null}
      <span className="tabular text-small text-text-muted">{row.number}</span>
      <OverflowText
        text={row.text}
        className={clsx('text-body', row.unclear ? 'italic text-text-muted' : 'text-text')}
      />
      <PickButton
        options={options}
        value={row.itemId ?? NONE}
        onChange={(value) => nota.assign(row.key, value === NONE ? null : value)}
        placeholder={tp('purchasing.receive.nota.noPart')}
        label={tp('purchasing.receive.nota.colPart')}
        searchPlaceholder={tp('purchasing.receive.nota.findPart')}
        clearLabel={tp('purchasing.receive.nota.clear')}
        find={find}
        muted={row.itemId === null}
        quiet={!row.check}
        testId={`${testId}.part`}
      />
      <span className={clsx(WIDE, 'tabular text-right text-body text-text-muted')}>
        {row.ordered ?? '–'}
      </span>
      {row.itemId === null ? (
        <>
          <span className="tabular pr-2 text-right text-body text-text-muted">
            {row.qty ?? '–'}
          </span>
          <span className="tabular pr-2 text-right text-body text-text-muted">
            {row.unitRp === null ? '–' : formatMoney(row.unitRp)}
          </span>
          <span className={clsx(WIDE, 'tabular text-right text-body text-text-muted')}>
            {row.amountRp === null ? '–' : formatMoney(row.amountRp)}
          </span>
        </>
      ) : (
        <>
          <QtyCell
            form={form}
            itemId={row.itemId}
            label={row.text}
            boxed={row.check}
            warn={row.over}
            testId={`${testId}.qty`}
          />
          <PriceCell
            form={form}
            itemId={row.itemId}
            label={row.text}
            boxed={row.check}
            testId={`${testId}.price`}
          />
          <span className={clsx(WIDE, 'tabular text-right text-body text-text')}>
            {count === null || price === null || count === 0 ? '–' : formatMoney(count * price)}
          </span>
        </>
      )}
      {row.check ? (
        // Why it is marked and the way to settle it, under the line across the table.
        <span className="col-start-2 col-end-[-1] flex flex-wrap items-center gap-3 pb-1">
          <Chip label={notaRowReason(row)} icon={TriangleAlert} tone="warning" />
          <Button
            label={notaConfirmLabel(row)}
            icon={CircleCheck}
            variant="secondary"
            size="sm"
            onClick={(event) => {
              event.stopPropagation();
              nota.confirm(row.key);
            }}
            data-testid={`${testId}.confirm`}
          />
        </span>
      ) : null}
    </div>
  );
}

/** An ordered part no nota line is: it starts at 0, and a person says it did not come. */
function MissingRow({
  line,
  form,
  nota,
  testId,
}: {
  readonly line: NotaMissing;
  readonly form: ReceiveForm;
  readonly nota: NotaScan;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <div
      className={clsx(
        GRID,
        'relative items-center gap-x-2 gap-y-1 border-b border-border px-3 py-1',
        line.check ? 'bg-warning-bg/50' : null,
      )}
      data-testid={testId}
    >
      {line.check ? (
        <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-warning" />
      ) : null}
      <span />
      <span className="text-small text-text-muted">{tp('purchasing.receive.nota.notOnNota')}</span>
      <OverflowText text={line.name} className="px-2 text-body text-text" />
      <span className={clsx(WIDE, 'tabular text-right text-body text-text-muted')}>
        {line.qty - line.received}
      </span>
      <QtyCell
        form={form}
        itemId={line.itemId}
        label={line.name}
        boxed={line.check}
        testId={`${testId}.qty`}
      />
      <PriceCell form={form} itemId={line.itemId} label={line.name} boxed={line.check} />
      <span className={WIDE} />
      {line.check ? (
        <span className="col-start-2 col-end-[-1] flex flex-wrap items-center gap-3 pb-1">
          <Button
            label={tp('purchasing.receive.nota.confirmMissing')}
            icon={CircleCheck}
            variant="secondary"
            size="sm"
            onClick={() => nota.confirm(missingKey(line.itemId))}
            data-testid={`${testId}.confirm`}
          />
        </span>
      ) : null}
    </div>
  );
}

/**
 * A number typed in a table cell: a value until the pointer or focus is on it, so a column of them
 * reads as the nota's numbers; `boxed` draws it as a field where the row asks for a look.
 */
function cellClass(boxed: boolean, warn = false): string {
  return clsx(
    'tabular h-8 w-full min-w-0 rounded-sm border px-2 text-right text-body text-text outline-none disabled:cursor-not-allowed disabled:text-text-muted focus:border-primary focus:bg-surface',
    warn
      ? 'border-warning bg-surface'
      : boxed
        ? 'border-border bg-surface'
        : 'border-transparent bg-transparent hover:border-border',
  );
}

function QtyCell({
  form,
  itemId,
  label,
  boxed,
  warn = false,
  testId,
}: {
  readonly form: ReceiveForm;
  readonly itemId: string;
  readonly label: string;
  readonly boxed: boolean;
  readonly warn?: boolean;
  readonly testId?: string;
}): React.JSX.Element {
  return (
    <input
      aria-label={`${tp('purchasing.receive.arrived')}: ${label}`}
      inputMode="numeric"
      value={String(form.counts[itemId] ?? 0)}
      onChange={(event) => {
        const digits = event.target.value.replace(/\D/g, '');
        form.setCount(itemId, Math.min(digits === '' ? 0 : Number(digits), MAX_LINE_QTY));
      }}
      onFocus={(event) => event.currentTarget.select()}
      className={cellClass(boxed, warn)}
      data-testid={testId}
    />
  );
}

function PriceCell({
  form,
  itemId,
  label,
  boxed,
  testId,
}: {
  readonly form: ReceiveForm;
  readonly itemId: string;
  readonly label: string;
  readonly boxed: boolean;
  readonly testId?: string;
}): React.JSX.Element {
  const none = (form.counts[itemId] ?? 0) === 0;
  return (
    <input
      aria-label={`${tp('purchasing.receive.price')}: ${label}`}
      inputMode="numeric"
      disabled={none}
      value={none ? '' : rupiahFieldText(form.prices[itemId] ?? '', MAX_UNIT_COST)}
      placeholder={none ? '–' : tp('purchasing.desk.currency')}
      onChange={(event) => {
        const text = event.target.value;
        if (acceptsRupiahText(text, MAX_UNIT_COST)) form.setPrice(itemId, text.replace(/\D/g, ''));
      }}
      onFocus={(event) => event.currentTarget.select()}
      className={cellClass(boxed)}
      data-testid={testId}
    />
  );
}
