// Harga kirim on the PC: a dialog to set one part's price on a Gudang's Kiriman, and the markup per
// category in one dialog.
import { formatMoney } from '@bolusi/i18n';
import { TextField } from '@bolusi/ui-web';

import { QueryPanel, TaskDialog, type DiscardCopy } from '../../screen-kit/desktop/index.js';
import { ti } from '../i18n.js';
import { useLinePriceForm, useMarkupsForm } from '../transfers/shipping-price-forms.js';
import type { ShippingPriceRow } from '../transfers/shipping-price-queries.js';

function discardCopy(): DiscardCopy {
  return {
    title: ti('inventory.discard.title'),
    message: ti('inventory.discard.message'),
    confirm: ti('inventory.discard.confirm'),
    keep: ti('inventory.discard.keep'),
  };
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
