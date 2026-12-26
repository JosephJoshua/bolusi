// Terima barang's ordinary lines on the PC: the parts still to come, how many came of each and a
// piece's price. The whole dialog without a nota, and beside its page until the page is read.
import { MAX_UNIT_COST } from '../../inventory/constants.js';
import { IconButton } from '@bolusi/ui-web';
import { Trash2 } from 'lucide-react';

import { QtyField } from '../../inventory/desktop/fields.js';
import { MoneyField } from '../../screen-kit/desktop/money-field.js';
import { parseRupiah } from '../../shared/rupiah.js';
import { MAX_LINE_QTY } from '../constants.js';
import { tp } from '../i18n.js';
import { receiveHint, receiveLines } from '../order-form.js';
import { isUnordered } from '../queries.js';
import type { ReceiveForm } from '../receive-form.js';

export function OrderedLines({
  form,
  autoFocus = false,
  testId,
}: {
  readonly form: ReceiveForm;
  readonly autoFocus?: boolean;
  readonly testId: string;
}): React.JSX.Element {
  const lines = receiveLines(form.goods, form.counts);
  // A line that can be taken out has a button at its end; the others keep its place, so the prices
  // stand in one column.
  const removes = lines.shown.some(isUnordered);
  const columns = form.pricesShown
    ? removes
      ? 'grid-cols-[minmax(0,1fr)_12rem_2.25rem]'
      : 'grid-cols-[minmax(0,1fr)_12rem]'
    : removes
      ? 'grid-cols-[minmax(0,1fr)_2.25rem]'
      : 'grid-cols-1';
  return (
    <>
      {lines.shown.map((line, index) => (
        // The count and its price side by side: the price waits until something came. Someone
        // who only counts it in sees the count alone.
        <div key={line.itemId} className={`grid items-start gap-4 ${columns}`}>
          <QtyField
            label={line.name}
            value={form.counts[line.itemId] ?? 0}
            onChange={(qty) => form.setCount(line.itemId, qty)}
            max={MAX_LINE_QTY}
            autoFocus={index === 0 && autoFocus}
            hint={receiveHint(line, form.counts[line.itemId] ?? 0)}
            hintTone={isUnordered(line) ? 'warning' : undefined}
            testId={`${testId}.line.${line.itemId}`}
          />
          {form.pricesShown ? (
            <MoneyField
              label={tp('purchasing.receive.price')}
              prefix={tp('purchasing.desk.currency')}
              value={parseRupiah(form.prices[line.itemId] ?? '', MAX_UNIT_COST)}
              onChange={(price) => form.setPrice(line.itemId, price === null ? '' : String(price))}
              max={MAX_UNIT_COST}
              hint={form.odd.noteOf(line.itemId) ?? undefined}
              hintTone="warning"
              disabled={(form.counts[line.itemId] ?? 0) === 0}
              data-testid={`${testId}.line.${line.itemId}.price`}
            />
          ) : null}
          {isUnordered(line) ? (
            // Level with the fields, under their labels.
            <IconButton
              icon={Trash2}
              label={`${tp('purchasing.form.remove')} ${line.name}`}
              className="mt-7"
              onClick={() => form.removeGoods(line.itemId)}
              data-testid={`${testId}.line.${line.itemId}.remove`}
            />
          ) : null}
        </div>
      ))}
      {lines.complete === null ? null : (
        <p className="text-small text-text-muted" data-testid={`${testId}.complete`}>
          {lines.complete}
        </p>
      )}
    </>
  );
}
