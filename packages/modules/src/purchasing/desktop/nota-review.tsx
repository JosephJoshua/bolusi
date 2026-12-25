// Terima barang from a read nota on the counter PC: the nota's page on the left, as the supplier
// wrote it, and every line read off it on the right as a table, each with the ordered part it is,
// how many came and a piece's price. Picking a row turns to its page and bands the line there; a
// click on a line of the page picks its row. The lines to look at are marked with why, and can be
// listed alone; the ordered parts the nota does not list follow them. The nota's total and what is
// being received sit under the table. The rules and the state are the receive form's
// (`receive-form.tsx`), the same as on the phone.
import { amountDigits, formatMoney } from '@bolusi/i18n';
import {
  Button,
  Chip,
  IconButton,
  PageView,
  PickButton,
  Segmented,
  Spinner,
  TextArea,
  type PickButtonOption,
} from '@bolusi/ui-web';
import {
  Camera,
  CircleAlert,
  CircleCheck,
  NotebookPen,
  Sparkles,
  TriangleAlert,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { MAX_UNIT_COST } from '../../inventory/constants.js';
import { matchingOptions } from '../../screen-kit/pick-options.js';
import { useShopSynonyms } from '../../screen-kit/shop-words.js';
import { useThumbnailState, type ThumbnailLoader } from '../../screen-kit/index.js';
import { acceptsRupiahText, rupiahFieldText } from '../../shared/rupiah.js';
import { MAX_LINE_QTY, MAX_PURCHASING_NOTE } from '../constants.js';
import { tp } from '../i18n.js';
import type { OrderDetailRow } from '../queries.js';
import {
  missingKey,
  notaActionLabel,
  notaConfirmLabel,
  notaPartText,
  notaRowReason,
  notaTotals,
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
 * No. | Di nota | Barang pesanan | Datang | Harga beli, and on a wide screen (1536 px) Dipesan
 * before Datang and Jumlah last. Spelled out whole, so the styles find them.
 */
const GRID =
  'grid grid-cols-[2rem_minmax(0,1fr)_minmax(0,1.2fr)_4.25rem_7rem] 2xl:grid-cols-[2rem_minmax(0,1fr)_minmax(0,1.2fr)_4rem_4.5rem_7.5rem_8rem]';
/** A cell only a wide screen has room for: below it the names being compared take the room. */
const WIDE = 'hidden 2xl:block';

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
  // The first line to look at is shown on its page from the start.
  const [selected, setSelected] = useState<string | null>(
    () => nota.rows.find((row) => row.check)?.key ?? null,
  );
  const [pageAt, setPageAt] = useState(() => nota.rows.find((row) => row.check)?.page ?? 0);
  // Lines settled while listing the ones to look at stay in the list, marked done with a way back,
  // until the list is changed.
  const [settled, setSettled] = useState<ReadonlySet<string>>(new Set());
  const [noting, setNoting] = useState(false);
  const page = nota.pages[Math.min(pageAt, nota.pages.length - 1)] ?? null;
  const photo = useThumbnailState(runtime.loadPhoto ?? NO_PHOTO, page?.ref ?? null);
  const rows =
    filter === 'check' ? nota.rows.filter((row) => row.check || settled.has(row.key)) : nota.rows;
  const missing =
    filter === 'check'
      ? nota.missing.filter((line) => line.check || settled.has(missingKey(line.itemId)))
      : nota.missing;
  const showFilter = (next: 'all' | 'check'): void => {
    setFilter(next);
    setSettled(new Set());
  };
  // Settling a line: it stays where it is, marked, and the next line to look at is shown.
  const settle = (key: string, act: () => void): void => {
    act();
    setSettled((now) => new Set([...now, key]));
    const next = nota.rows.find((row) => row.check && row.key !== key && !settled.has(row.key));
    if (next !== undefined) {
      setSelected(next.key);
      setPageAt(next.page);
    }
  };
  // The line shown is in view whole, its actions too, however it came to be shown.
  const selectedNumber = nota.rows.find((row) => row.key === selected)?.number ?? null;
  useEffect(() => {
    if (selectedNumber === null) return;
    document
      .querySelector(`[data-testid="${testId}.row.${String(selectedNumber)}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [selectedNumber, testId]);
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
  // The pages are read after the review opens: once the lines come, the first to look at is shown.
  useEffect(() => {
    if (selected !== null || firstToCheck === null) return;
    setSelected(firstToCheck.key);
    setPageAt(firstToCheck.page);
  }, [selected, firstToCheck]);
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
  const synonyms = useShopSynonyms();
  const find = (text: string): readonly PickButtonOption[] =>
    matchingOptions(parts, text, synonyms).map(asOption);

  // A click on the page picks the line written there.
  const onPoint = (top: number): boolean => {
    if (page === null) return false;
    const near = nota.rows
      .filter((row) => row.page === page.number - 1 && row.top !== null)
      .map((row) => ({ row, off: Math.abs(row.top! - top) }))
      .sort((a, b) => a.off - b.off)[0];
    if (near === undefined || near.off > NEAR) return false;
    setSelected(near.row.key);
    if (filter === 'check' && !near.row.check && !settled.has(near.row.key)) showFilter('all');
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
            onChange={showFilter}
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
          <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
            {totals === null ? null : (
              <span
                className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body"
                data-testid={`${testId}.totals`}
              >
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
              edge="end"
              label={tp('purchasing.receive.note')}
              icon={NotebookPen}
              variant="text"
              size="sm"
              onClick={() => setNoting((now) => !now)}
              data-testid={`${testId}.noteToggle`}
            />
          </div>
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
                    key === 'amount' || key === 'ordered' ? 'hidden 2xl:flex' : null,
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
                  settled={settled.has(row.key)}
                  onSettle={(act) => settle(row.key, act)}
                  testId={`${testId}.row.${row.number}`}
                />
              ))
            )}
            {missing.length === 0 ? null : (
              <div data-testid={`${testId}.missing`}>
                <p className="border-b border-border bg-surface-alt px-3 py-1.5 text-small font-semibold text-text">
                  {tp('purchasing.receive.nota.missingTitle', { count: missing.length })}
                </p>
                {missing.map((line) => (
                  <MissingRow
                    key={line.itemId}
                    line={line}
                    form={form}
                    nota={nota}
                    settled={settled.has(missingKey(line.itemId))}
                    onSettle={(act) => settle(missingKey(line.itemId), act)}
                    testId={`${testId}.missing.${line.itemId}`}
                  />
                ))}
              </div>
            )}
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
  settled,
  onSettle,
  testId,
}: {
  readonly row: NotaRow;
  readonly form: ReceiveForm;
  readonly nota: NotaScan;
  readonly options: readonly PickButtonOption[];
  readonly find: (text: string) => readonly PickButtonOption[];
  readonly selected: boolean;
  readonly onSelect: () => void;
  /** Settled while the lines to look at are listed: it stays, marked done, with a way back. */
  readonly settled: boolean;
  readonly onSettle: (act: () => void) => void;
  readonly testId: string;
}): React.JSX.Element {
  const count = row.itemId === null ? null : (form.counts[row.itemId] ?? 0);
  const oddPrice = row.itemId === null ? null : form.odd.noteOf(row.itemId);
  const price = row.itemId === null ? null : Number(form.prices[row.itemId] ?? '') || null;
  const part = notaPartText(row);
  return (
    <div
      role="row"
      aria-selected={selected}
      onClick={onSelect}
      // Tabbing into a line shows it. Focus put back by code, as the part picker does when it
      // closes, does not: it could take the line shown away from the next one to look at.
      onFocus={(event) => {
        if (event.target.matches(':focus-visible')) onSelect();
      }}
      data-testid={testId}
      className={clsx(
        GRID,
        // Scrolled to, it stops under the sticky column titles, not behind them.
        'group/row relative scroll-mt-10 items-center gap-x-2 gap-y-1 border-b border-border px-3 py-1',
        row.check ? 'bg-warning-bg/50' : 'hover:bg-surface-alt/60',
        // Picked: a ring, so a marked row keeps its colour while it is the one shown.
        selected ? 'shadow-[inset_0_0_0_2px_var(--b-primary)]' : null,
      )}
    >
      {row.check ? (
        <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-warning" />
      ) : null}
      <span className="tabular text-small text-text-muted">{row.number}</span>
      {/* Both names wrap: reading them side by side is the whole task. */}
      <span
        className={clsx(
          'min-w-0 break-words text-body',
          row.unclear ? 'italic text-text-muted' : 'text-text',
        )}
      >
        {row.text}
      </span>
      <PickButton
        options={options}
        value={row.itemId ?? (row.confirmed ? NONE : null)}
        onChange={(value) => onSettle(() => nota.assign(row.key, value === NONE ? null : value))}
        placeholder={part.text}
        label={tp('purchasing.receive.nota.colPart')}
        searchPlaceholder={tp('purchasing.receive.nota.findPart')}
        clearLabel={tp('purchasing.receive.nota.clear')}
        find={find}
        muted={row.itemId === null && !part.pick}
        attention={part.pick}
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
      {oddPrice === null ? null : (
        <span
          className="col-start-2 col-end-[-1] pb-1 text-right text-small text-warning"
          data-testid={`${testId}.odd`}
        >
          {oddPrice}
        </span>
      )}
      {row.check ? (
        // Why it is marked and the ways to settle it, under the line across the table: the part it
        // most likely is, or that it is right as it is.
        <span className="col-start-2 col-end-[-1] flex flex-wrap items-center gap-3 pb-1">
          <Chip label={notaRowReason(row)} icon={TriangleAlert} tone="warning" />
          <span className="flex min-w-0 flex-wrap items-center gap-3">
            {row.suggest === null ? null : (
              <Button
                label={tp('purchasing.receive.nota.suggest', { name: row.suggest.name })}
                icon={Sparkles}
                variant="secondary"
                size="sm"
                onClick={(event) => {
                  event.stopPropagation();
                  const itemId = row.suggest!.itemId;
                  onSettle(() => nota.assign(row.key, itemId));
                }}
                data-testid={`${testId}.suggest`}
              />
            )}
            <Button
              label={notaConfirmLabel(row)}
              icon={CircleCheck}
              variant="text"
              size="sm"
              onClick={(event) => {
                event.stopPropagation();
                onSettle(() => nota.confirm(row.key));
              }}
              data-testid={`${testId}.confirm`}
            />
          </span>
        </span>
      ) : settled ? (
        <SettledNote
          onUndo={row.confirmed ? () => nota.unconfirm(row.key) : null}
          testId={`${testId}.settled`}
        />
      ) : null}
    </div>
  );
}

/** A line settled while the lines to look at are listed: said done, with a way back. */
function SettledNote({
  onUndo,
  testId,
}: {
  readonly onUndo: (() => void) | null;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <span
      className="col-start-2 col-end-[-1] flex flex-wrap items-center gap-3 pb-1"
      data-testid={testId}
    >
      <Chip label={tp('purchasing.receive.nota.settled')} icon={CircleCheck} tone="success" />
      {onUndo === null ? null : (
        <Button
          label={tp('purchasing.receive.nota.undo')}
          variant="text"
          size="sm"
          onClick={(event) => {
            event.stopPropagation();
            onUndo();
          }}
          data-testid={`${testId}.undo`}
        />
      )}
    </span>
  );
}

/** An ordered part no nota line is: it starts at 0, and a person says it did not come. */
function MissingRow({
  line,
  form,
  nota,
  settled,
  onSettle,
  testId,
}: {
  readonly line: NotaMissing;
  readonly form: ReceiveForm;
  readonly nota: NotaScan;
  readonly settled: boolean;
  readonly onSettle: (act: () => void) => void;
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
      {/* No nota words to set it beside: the name takes both name columns. */}
      <span className="col-span-2 flex min-w-0 flex-col">
        <span className="break-words text-body text-text">{line.name}</span>
        {/* Where the Dipesan column is not drawn, how many were ordered is said here. */}
        <span className="text-small text-text-muted 2xl:hidden">
          {tp('purchasing.receive.ordered', { qty: line.qty - line.received })}
        </span>
      </span>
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
          <Chip
            label={tp('purchasing.receive.nota.notOnNota')}
            icon={TriangleAlert}
            tone="warning"
          />
          <Button
            edge="start"
            label={tp('purchasing.receive.nota.confirmMissing')}
            icon={CircleCheck}
            variant="text"
            size="sm"
            onClick={() => onSettle(() => nota.confirm(missingKey(line.itemId)))}
            data-testid={`${testId}.confirm`}
          />
        </span>
      ) : settled ? (
        <SettledNote
          onUndo={() => nota.unconfirm(missingKey(line.itemId))}
          testId={`${testId}.settled`}
        />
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
      placeholder={none ? tp('purchasing.receive.nota.colPrice') : tp('purchasing.desk.currency')}
      onChange={(event) => {
        const text = event.target.value;
        if (acceptsRupiahText(text, MAX_UNIT_COST)) form.setPrice(itemId, amountDigits(text));
      }}
      onFocus={(event) => event.currentTarget.select()}
      className={cellClass(boxed)}
      data-testid={testId}
    />
  );
}
