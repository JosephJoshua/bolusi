// Terima barang from a read nota on the counter PC: the nota's page on the left, as the supplier
// wrote it, and every line read off it on the right as a table, each with the ordered part it is,
// how many came and a piece's price. Picking a row shows its page; the lines to look at are marked
// and can be listed alone, and the ordered parts the nota does not list follow the table. The rules
// and the state are the receive form's (`receive-form.tsx`), the same as on the phone.
import { formatMoney } from '@bolusi/i18n';
import {
  Button,
  Chip,
  PageView,
  PickButton,
  Segmented,
  Spinner,
  TextArea,
  controlClass,
  type PickButtonOption,
} from '@bolusi/ui-web';
import { CircleAlert, Camera, TriangleAlert } from 'lucide-react';
import { useMemo, useState } from 'react';

import { MAX_UNIT_COST } from '../../inventory/constants.js';
import { matchingOptions } from '../../screen-kit/pick-options.js';
import { useThumbnailState, type ThumbnailLoader } from '../../screen-kit/index.js';
import { acceptsRupiahText, rupiahFieldText } from '../../shared/rupiah.js';
import { MAX_LINE_QTY, MAX_PURCHASING_NOTE } from '../constants.js';
import { tp } from '../i18n.js';
import type { OrderDetailRow } from '../queries.js';
import {
  notaActionLabel,
  notaRowReason,
  notaTotals,
  type NotaRow,
  type NotaScan,
  type ReceiveForm,
} from '../receive-form.js';
import { usePurchasingRuntime } from '../runtime.js';

const NONE = '';

/** Class names, the absent ones left out. */
function clsx(...names: readonly (string | null | false | undefined)[]): string {
  return names.filter((name) => typeof name === 'string' && name !== '').join(' ');
}
const NO_PHOTO: ThumbnailLoader = () => Promise.resolve({ kind: 'unavailable' });
/** No. | Di nota | Barang pesanan | Datang | Harga beli */
const COLUMNS = '2rem minmax(7rem,1fr) minmax(8rem,1.1fr) 4.5rem 7.5rem';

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
  const page = nota.pages[Math.min(pageAt, nota.pages.length - 1)] ?? null;
  const photo = useThumbnailState(runtime.loadPhoto ?? NO_PHOTO, page?.ref ?? null);
  const rows = filter === 'check' ? nota.rows.filter((row) => row.check) : nota.rows;
  const toCheck = nota.summary?.toCheck ?? 0;
  const totals = notaTotals(nota.summary);

  const parts = useMemo(() => {
    const onRow = new Map(
      nota.rows.flatMap((row) => (row.itemId === null ? [] : [[row.itemId, row.number]])),
    );
    return order.lines.map((line) => ({
      id: line.itemId,
      title: line.name,
      detail: onRow.has(line.itemId)
        ? tp('purchasing.receive.nota.onRow', { number: onRow.get(line.itemId)! })
        : null,
    }));
  }, [nota.rows, order.lines]);
  const options: readonly PickButtonOption[] = useMemo(
    () => [
      { value: NONE, label: tp('purchasing.receive.nota.noPart') },
      ...parts.map((part) => ({
        value: part.id,
        label: part.title,
        detail: part.detail ?? undefined,
      })),
    ],
    [parts],
  );
  const find = (text: string): readonly PickButtonOption[] =>
    matchingOptions(parts, text).map((part) => ({
      value: part.id,
      label: part.title,
      detail: part.detail ?? undefined,
    }));

  const pick = (row: NotaRow): void => {
    setSelected(row.key);
    setPageAt(row.page);
  };

  return (
    <div className="flex min-h-0 flex-1 gap-6" data-testid={testId}>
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
          toolbar={
            <div className="flex flex-wrap items-center gap-1" role="tablist">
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
                      'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-sm px-3 text-small font-semibold',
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
              <Button
                label={notaActionLabel('add')}
                icon={Camera}
                variant="text"
                size="sm"
                onClick={nota.take}
                data-testid={`${testId}.add`}
              />
            </div>
          }
          testId={`${testId}.photo`}
        />
      </section>

      <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p
            className={clsx(
              'min-w-0 flex-1 text-body',
              nota.status.problem ? 'text-warning' : 'text-text',
            )}
            data-testid={`${testId}.status`}
          >
            {nota.status.text}
          </p>
          {nota.status.action === 'again' ? (
            <Button
              label={notaActionLabel('again')}
              variant="secondary"
              size="sm"
              onClick={nota.again}
              data-testid={`${testId}.again`}
            />
          ) : null}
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
        </div>
        {totals === null ? null : (
          <p
            className={clsx('text-small', totals.off ? 'text-warning' : 'text-text-muted')}
            data-testid={`${testId}.totals`}
          >
            {totals.text}
          </p>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto rounded-sm border border-border">
          <div
            role="row"
            className="sticky top-0 z-10 grid items-center gap-x-3 border-b border-border bg-surface-alt px-3"
            style={{ gridTemplateColumns: COLUMNS }}
          >
            {[
              ['no', tp('purchasing.receive.nota.colNo')],
              ['text', tp('purchasing.receive.nota.colText')],
              ['part', tp('purchasing.receive.nota.colPart')],
              ['qty', tp('purchasing.receive.arrived')],
              ['price', tp('purchasing.receive.nota.colPrice')],
            ].map(([key, title]) => (
              <span
                key={key}
                role="columnheader"
                className={clsx(
                  'flex h-9 items-center text-small font-semibold text-text-muted',
                  key === 'qty' || key === 'price' ? 'justify-end' : null,
                )}
              >
                {title}
              </span>
            ))}
          </div>
          {rows.length === 0 ? (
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
          {nota.missing.length === 0 || filter === 'check' ? null : (
            <div data-testid={`${testId}.missing`}>
              <div className="border-b border-border bg-surface-alt px-3 py-2">
                <p className="text-small font-semibold text-text">
                  {tp('purchasing.receive.nota.missingTitle', { count: nota.missing.length })}
                </p>
                <p className="text-small text-text-muted">
                  {tp('purchasing.receive.nota.missingHint')}
                </p>
              </div>
              {nota.missing.map((line) => (
                <div
                  key={line.itemId}
                  className="grid items-center gap-x-3 border-b border-border px-3 py-1.5"
                  style={{ gridTemplateColumns: COLUMNS }}
                  data-testid={`${testId}.missing.${line.itemId}`}
                >
                  <span />
                  <span className="text-small text-text-muted">
                    {tp('purchasing.receive.nota.notOnNota')}
                  </span>
                  <span className="px-2 text-body text-text">{line.name}</span>
                  <QtyCell
                    form={form}
                    itemId={line.itemId}
                    label={line.name}
                    testId={`${testId}.missing.${line.itemId}.qty`}
                  />
                  <PriceCell form={form} itemId={line.itemId} label={line.name} />
                </div>
              ))}
            </div>
          )}
          <div className="px-3 py-3">
            <TextArea
              label={tp('purchasing.receive.note')}
              value={form.note}
              onChange={(event) => form.setNote(event.target.value)}
              maxLength={MAX_PURCHASING_NOTE}
              rows={2}
              data-testid={`${testId}.note`}
            />
          </div>
        </div>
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
  const reason = notaRowReason(row);
  return (
    <div
      role="row"
      aria-selected={selected}
      onClick={onSelect}
      onFocus={onSelect}
      data-testid={testId}
      className={clsx(
        'relative grid items-start gap-x-3 gap-y-1 border-b border-border px-3 py-1.5',
        selected ? 'bg-info-bg' : row.check ? 'bg-warning-bg/40' : null,
      )}
      style={{ gridTemplateColumns: COLUMNS }}
    >
      {selected || row.check ? (
        <span
          aria-hidden
          className={clsx(
            'absolute inset-y-0 left-0 w-[3px]',
            selected ? 'bg-primary' : 'bg-warning',
          )}
        />
      ) : null}
      <span className="tabular pt-2 text-small text-text-muted">{row.number}</span>
      <div className="flex min-w-0 flex-col gap-1 pt-1.5">
        <span className="break-words text-body text-text">{row.text}</span>
      </div>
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
        testId={`${testId}.part`}
      />
      {row.itemId === null ? (
        <>
          <span className="tabular pt-2 text-right text-body text-text-muted">
            {row.qty ?? '–'}
          </span>
          <span className="tabular pt-2 text-right text-body text-text-muted">
            {row.unitRp === null ? '–' : formatMoney(row.unitRp)}
          </span>
        </>
      ) : (
        <>
          <QtyCell form={form} itemId={row.itemId} label={row.text} testId={`${testId}.qty`} />
          <PriceCell form={form} itemId={row.itemId} label={row.text} testId={`${testId}.price`} />
        </>
      )}
      {row.check ? (
        // Why it is marked and the way to settle it, under the line across the table.
        <span className="col-span-4 col-start-2 flex flex-wrap items-center gap-3 pb-1">
          <Chip label={reason} icon={TriangleAlert} tone="warning" />
          <Button
            label={tp('purchasing.receive.nota.confirm')}
            variant="text"
            size="sm"
            className="-my-1"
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

function QtyCell({
  form,
  itemId,
  label,
  testId,
}: {
  readonly form: ReceiveForm;
  readonly itemId: string;
  readonly label: string;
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
      className={clsx(controlClass(false), 'tabular h-9 text-right')}
      data-testid={testId}
    />
  );
}

function PriceCell({
  form,
  itemId,
  label,
  testId,
}: {
  readonly form: ReceiveForm;
  readonly itemId: string;
  readonly label: string;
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
      className={clsx(controlClass(false), 'tabular h-9 text-right')}
      data-testid={testId}
    />
  );
}
