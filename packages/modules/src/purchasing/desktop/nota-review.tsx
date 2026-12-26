// Terima barang from a read nota on the counter PC: the nota's page on the left, as the supplier
// wrote it, and every line read off it on the right as a table, each with the ordered part it is,
// how many came and a piece's price. Picking a row turns to its page and bands the line there; a
// click on a line of the page picks its row. The lines to look at are marked with why, and can be
// listed alone; the ordered parts the nota does not list follow them. The nota's total and what is
// being received sit under the table. Until a page is read the ordinary lines stand in its place. The rules and the state are the receive form's
// (`receive-form.tsx`), the same as on the phone.
import { amountDigits, formatMoney } from '@bolusi/i18n';
import {
  Button,
  Chip,
  IconButton,
  PageView,
  PickButton,
  Segmented,
  TextArea,
  type PickButtonOption,
} from '@bolusi/ui-web';
import { CircleCheck, NotebookPen, Plus, Sparkles, Trash2, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';

import { MAX_UNIT_COST } from '../../inventory/constants.js';
import { useCountText } from '../../screen-kit/count-text.js';
import { PageTabs } from '../../screen-kit/desktop/index.js';
import { matchingOptions } from '../../screen-kit/pick-options.js';
import { useShopSynonyms } from '../../screen-kit/shop-words.js';
import { useThumbnailState, type ThumbnailLoader } from '../../screen-kit/index.js';
import { acceptsRupiahText, rupiahFieldText } from '../../shared/rupiah.js';
import { MAX_LINE_QTY, MAX_PURCHASING_NOTE } from '../constants.js';
import { tp } from '../i18n.js';
import { isUnordered, stillToCome, type OrderLineRow } from '../queries.js';
import {
  missingKey,
  notaActionLabel,
  notaAddLabel,
  notaConfirmLabel,
  notaFilterLabels,
  notaPartText,
  notaTogetherText,
  notaTotals,
  type NotaMissing,
  type NotaRow,
  type NotaScan,
  type ReceiveForm,
} from '../receive-form.js';
import { usePurchasingRuntime } from '../runtime.js';
import { OrderedLines } from './ordered-lines.js';
import { useRemovePage } from './remove-page.js';
import { RepeatNotice } from './repeat-page.js';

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
  onAdd,
  addOther,
  testId,
}: {
  readonly form: ReceiveForm;
  readonly nota: NotaScan;
  /** Finds the part of Barang a nota line is. */
  readonly onAdd: (row: NotaRow) => void;
  /** The way to add one by hand. */
  readonly addOther: ReactNode;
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
  // A page taken away leaves the last one shown.
  const shownAt = Math.min(pageAt, nota.pages.length - 1);
  const page = nota.pages[shownAt] ?? null;
  const photo = useThumbnailState(runtime.loadPhoto ?? NO_PHOTO, page?.ref ?? null);
  const removal = useRemovePage(nota.remove, testId);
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
  // A count typed over what the nota says settles its line at the first digit: it stays in the list.
  const keep = (key: string): void => setSettled((now) => new Set([...now, key]));
  // The line shown is in view whole, its actions too, however it came to be shown.
  const selectedNumber = nota.rows.find((row) => row.key === selected)?.number ?? null;
  useEffect(() => {
    if (selectedNumber === null) return;
    document
      .querySelector(`[data-testid="${testId}.row.${String(selectedNumber)}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [selectedNumber, testId]);
  const labels = notaFilterLabels(nota);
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
      nota.rows.flatMap((row) =>
        row.itemId !== null && row.leads ? [[row.itemId, row.number]] : [],
      ),
    );
    // The parts no line took yet come first: the one a marked line is is most likely among them.
    return [...form.goods]
      .sort((a, b) => Number(onRow.has(a.itemId)) - Number(onRow.has(b.itemId)))
      .map((line) => ({
        id: line.itemId,
        title: line.name,
        detail: [
          isUnordered(line)
            ? tp('purchasing.order.unordered')
            : tp('purchasing.receive.ordered', { qty: stillToCome(line) }),
          onRow.has(line.itemId)
            ? tp('purchasing.receive.nota.onRow', { number: onRow.get(line.itemId)! })
            : null,
        ]
          .filter((part) => part !== null)
          .join(' · '),
      }));
  }, [nota.rows, form.goods]);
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
      {removal.dialog}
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
            marked !== null && marked.top !== null && marked.page === shownAt
              ? { key: marked.key, top: marked.top }
              : null
          }
          onPoint={onPoint}
          toolbar={
            <PageTabs
              pages={nota.pages}
              at={shownAt}
              onAt={setPageAt}
              label={(number) => tp('purchasing.receive.nota.page', { number })}
              onTake={nota.take}
              takeLabel={notaActionLabel('add')}
              remove={{
                label: (number) => tp('purchasing.notaOrder.removePage', { number }),
                onRemove: (index) => removal.ask(nota.pages[index]!),
              }}
              testId={testId}
            />
          }
          testId={`${testId}.photo`}
        />
      </section>

      <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
        {nota.repeat === null ? null : (
          <RepeatNotice repeat={nota.repeat} onRemove={removal.ask} testId={`${testId}.repeat`} />
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {nota.summary === null ? null : (
            <Segmented
              options={[
                { value: 'all', label: labels.all },
                { value: 'check', label: labels.check },
              ]}
              value={filter}
              onChange={showFilter}
              label={tp('purchasing.receive.nota.filter')}
              size="sm"
              testId={`${testId}.filter`}
            />
          )}
          {nota.status.text === null ? null : (
            <p
              className={clsx(
                'min-w-0 flex-[1_1_16rem] text-small',
                nota.status.problem ? 'text-warning' : 'text-text-muted',
              )}
              data-testid={`${testId}.status`}
            >
              {nota.status.text}
            </p>
          )}
          {nota.status.action === 'again' || nota.status.action === 'stopWaiting' ? (
            <Button
              label={notaActionLabel(nota.status.action)}
              variant="secondary"
              size="sm"
              onClick={nota[nota.status.action]}
              data-testid={`${testId}.${nota.status.action}`}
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

        {nota.summary === null ? (
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-2">
            <OrderedLines form={form} testId={`${testId}.ordered`} />
            <div>{addOther}</div>
          </div>
        ) : (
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
                    onAdd={() => onAdd(row)}
                    onCount={() => (row.check ? keep(row.key) : undefined)}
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
              {form.byHand.length === 0 ? null : (
                <div data-testid={`${testId}.added`}>
                  <p className="border-b border-border bg-surface-alt px-3 py-1.5 text-small font-semibold text-text">
                    {tp('purchasing.receive.addedTitle', { count: form.byHand.length })}
                  </p>
                  {form.byHand.map((line) => (
                    <AddedRow
                      key={line.itemId}
                      line={line}
                      form={form}
                      testId={`${testId}.added.${line.itemId}`}
                    />
                  ))}
                </div>
              )}
              <div className="p-2">{addOther}</div>
            </div>
          </div>
        )}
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
  onAdd,
  onCount,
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
  /** Finds the part of Barang it is, to add it. */
  readonly onAdd: () => void;
  /** Its count is being typed. */
  readonly onCount: () => void;
  readonly testId: string;
}): React.JSX.Element {
  // Only the line that leads its part holds the part's count and price; any other shows its own.
  const partId = row.leads ? row.itemId : null;
  const count = partId === null ? null : (form.counts[partId] ?? 0);
  const price = partId === null ? null : Number(form.prices[partId] ?? '') || null;
  const together = notaTogetherText(row);
  const oddPrice = partId === null ? null : form.odd.noteOf(partId);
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
        {together === null ? null : (
          <span className="block text-small not-italic text-text-muted">{together}</span>
        )}
        {row.unordered ? (
          <span className="block text-small font-semibold not-italic text-warning">
            {tp('purchasing.order.unordered')}
          </span>
        ) : null}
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
      {partId === null ? (
        <>
          <span className="tabular pr-2 text-right text-body text-text-muted">
            {row.packs ? '–' : (row.qty ?? '–')}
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
            key={partId}
            form={form}
            itemId={partId}
            label={row.text}
            boxed={row.check}
            warn={row.over}
            onCount={onCount}
            testId={`${testId}.qty`}
          />
          <PriceCell
            form={form}
            itemId={partId}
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
          {row.why.map((why) => (
            <Chip key={why} label={why} icon={TriangleAlert} tone="warning" />
          ))}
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
            {row.itemId === null ? (
              <Button
                label={notaAddLabel(row)}
                icon={Plus}
                variant="secondary"
                size="sm"
                onClick={(event) => {
                  event.stopPropagation();
                  const { offer } = row;
                  if (offer === null) return onAdd();
                  onSettle(() => form.addGoods(offer, row.key));
                }}
                data-testid={`${testId}.add`}
              />
            ) : null}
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
        <SettledNote onUndo={nota.undo(row)} testId={`${testId}.settled`} />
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

/** A part added by hand that was never ordered, on no nota line, with the way to take it out. */
function AddedRow({
  line,
  form,
  testId,
}: {
  readonly line: OrderLineRow;
  readonly form: ReceiveForm;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <div
      className={clsx(GRID, 'items-center gap-x-2 border-b border-border px-3 py-1')}
      data-testid={testId}
    >
      <IconButton
        icon={Trash2}
        label={`${tp('purchasing.form.remove')} ${line.name}`}
        size="sm"
        onClick={() => form.removeGoods(line.itemId)}
        data-testid={`${testId}.remove`}
      />
      <span className="col-span-2 flex min-w-0 flex-col">
        <span className="break-words text-body text-text">{line.name}</span>
        <span className="text-small font-semibold text-warning">
          {tp('purchasing.order.unordered')}
        </span>
      </span>
      <span className={WIDE} />
      <QtyCell form={form} itemId={line.itemId} label={line.name} boxed testId={`${testId}.qty`} />
      <PriceCell
        form={form}
        itemId={line.itemId}
        label={line.name}
        boxed
        testId={`${testId}.price`}
      />
      <span className={WIDE} />
    </div>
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
function cellClass(boxed: boolean, warn = false, wrong = false): string {
  return clsx(
    'tabular h-8 w-full min-w-0 rounded-sm border px-2 text-right text-body text-text outline-none disabled:cursor-not-allowed disabled:text-text-muted focus:border-primary focus:bg-surface',
    wrong
      ? 'border-danger bg-surface focus:border-danger'
      : warn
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
  onCount,
  testId,
}: {
  readonly form: ReceiveForm;
  readonly itemId: string;
  readonly label: string;
  readonly boxed: boolean;
  readonly warn?: boolean;
  readonly onCount?: () => void;
  readonly testId?: string;
}): React.JSX.Element {
  // The cell is too narrow for words: why a text is no count is said beside the save.
  const count = useCountText({
    value: form.counts[itemId] ?? 0,
    onChange: (qty) => {
      onCount?.();
      form.setCount(itemId, qty);
    },
    min: 0,
    max: MAX_LINE_QTY,
  });
  return (
    <input
      aria-label={`${tp('purchasing.receive.arrived')}: ${label}`}
      aria-invalid={count.problem !== null || undefined}
      inputMode="numeric"
      value={count.text}
      onChange={(event) => count.onChangeText(event.target.value)}
      onBlur={count.onBlur}
      onFocus={(event) => event.currentTarget.select()}
      className={cellClass(boxed, warn, count.problem !== null)}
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
