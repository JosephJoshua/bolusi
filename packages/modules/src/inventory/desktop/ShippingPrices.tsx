// Harga kirim on the PC, as on the phone (screens/transfers/ShippingPrices): a Gudang's Kiriman with
// each part's price per piece and where it comes from, a dialog to set one line's price, and the
// markup per category in one dialog.
import { formatMoney } from '@bolusi/i18n';
import { Button, TextField } from '@bolusi/ui-web';

import { QueryPanel, TaskDialog, type DiscardCopy } from '../../screen-kit/desktop/index.js';
import { ti } from '../i18n.js';
import {
  shippingPriceLines,
  useLinePriceForm,
  useMarkupsForm,
  type LinePrices,
} from '../transfers/shipping-price-forms.js';
import type { ShippingPriceRow } from '../transfers/shipping-price-queries.js';

function discardCopy(): DiscardCopy {
  return {
    title: ti('inventory.discard.title'),
    message: ti('inventory.discard.message'),
    confirm: ti('inventory.discard.confirm'),
    keep: ti('inventory.discard.keep'),
  };
}

/**
 * A sparepart's harga kirim under its line: the price per piece with "Ubah" at the end, and where
 * the price comes from in a quieter line, so no money value is split across a narrow column.
 */
export function LinePrice({
  row,
  editable,
  onEdit,
  testId,
}: {
  readonly row: ShippingPriceRow;
  readonly editable: boolean;
  readonly onEdit: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const lines = shippingPriceLines(row);
  return (
    <div className="flex items-start justify-between gap-3" data-testid={testId}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <span
          className={
            row.price === null
              ? 'text-body text-text-muted'
              : 'tabular text-body font-semibold text-text'
          }
          data-testid={`${testId}.value`}
        >
          {lines.value}
        </span>
        <span className="tabular text-small text-text-muted">{lines.source}</span>
      </div>
      {editable ? (
        <Button
          label={ti('inventory.shippingPrice.edit')}
          variant="text"
          size="sm"
          className="-my-1 shrink-0"
          onClick={onEdit}
          data-testid={`${testId}.edit`}
        />
      ) : null}
    </div>
  );
}

/** What the receiving store pays for the whole Kiriman, under its lines; or the prices' read state. */
export function ShippingTotal({
  prices,
  onRetry,
  testId,
}: {
  readonly prices: LinePrices;
  readonly onRetry: () => void;
  readonly testId: string;
}): React.JSX.Element | null {
  if (!prices.shows) return null;
  if (prices.query.status !== 'ready') {
    return (
      <QueryPanel query={prices.query} onRetry={onRetry}>
        {() => null}
      </QueryPanel>
    );
  }
  if (prices.total === null) return null;
  return (
    <div
      className="flex items-baseline justify-between gap-3 border-t border-border pt-2"
      data-testid={`${testId}.shippingTotal`}
    >
      <span className="text-body font-semibold text-text">
        {ti('inventory.shippingPrice.total')}
      </span>
      <span className="tabular text-body font-semibold text-text">{formatMoney(prices.total)}</span>
    </div>
  );
}

export function LinePriceDialog({
  transferId,
  row,
  onClose,
  onDone,
}: {
  readonly transferId: string;
  readonly row: ShippingPriceRow;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useLinePriceForm(transferId, row, onDone);
  const testId = 'inventory.desk.linePrice';
  return (
    <TaskDialog
      title={ti('inventory.shippingPrice.section')}
      description={row.name}
      runner={form.runner}
      dirty={false}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.shippingPrice.save')}
      onSubmit={form.save}
      secondary={
        form.markupPrice === null
          ? undefined
          : {
              label: ti('inventory.shippingPrice.useMarkup', {
                price: formatMoney(form.markupPrice),
              }),
              onClick: form.useMarkup,
              testId: `${testId}.useMarkup`,
            }
      }
      size="sm"
      testId={testId}
    >
      <TextField
        label={ti('inventory.shippingPrice.field')}
        hint={form.hint}
        prefix={ti('inventory.cost.currency')}
        inputClassName="tabular text-right"
        value={form.text}
        onChange={(event) => form.setText(event.target.value)}
        inputMode="numeric"
        autoFocus
        selectOnFocus
        error={form.missing ? ti('inventory.shippingPrice.empty') : undefined}
        data-testid={`${testId}.amount`}
      />
    </TaskDialog>
  );
}

export function MarkupsDialog({
  onClose,
  onDone,
}: {
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useMarkupsForm(onDone);
  const testId = 'inventory.desk.markups';
  return (
    <TaskDialog
      title={ti('inventory.markup.title')}
      description={ti('inventory.markup.hint')}
      runner={form.runner}
      dirty={form.dirty}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.markup.save')}
      onSubmit={form.save}
      submitDisabled={!form.dirty}
      size="sm"
      testId={testId}
    >
      <QueryPanel query={form.query} onRetry={form.reload}>
        {(rows) =>
          rows.length === 0 ? (
            <p className="text-body text-text-muted">{ti('inventory.markup.empty')}</p>
          ) : (
            <ul>
              {rows.map((row) => (
                <li
                  key={row.categoryId}
                  className="flex items-center justify-between gap-4 border-b border-border py-2 last:border-b-0"
                >
                  <span className="text-body font-semibold text-text">{row.name}</span>
                  <TextField
                    label={row.name}
                    labelHidden
                    className="w-28 shrink-0"
                    suffix={ti('inventory.markup.suffix')}
                    placeholder={ti('inventory.markup.placeholder')}
                    inputClassName="tabular text-right"
                    value={form.textOf(row.categoryId)}
                    onChange={(event) => form.setText(row.categoryId, event.target.value)}
                    inputMode="numeric"
                    selectOnFocus
                    error={form.errorOf(row.categoryId)}
                    data-testid={`${testId}.${row.categoryId}`}
                  />
                </li>
              ))}
            </ul>
          )
        }
      </QueryPanel>
    </TaskDialog>
  );
}
