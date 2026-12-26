// Terima barang's ordinary lines on the PC: the parts still to come, how many came of each and a
// piece's price. The whole dialog without a nota, and beside its page until the page is read.
import { MAX_UNIT_COST } from '../../inventory/constants.js';
import { QtyField } from '../../inventory/desktop/fields.js';
import { MoneyField } from '../../screen-kit/desktop/money-field.js';
import { parseRupiah } from '../../shared/rupiah.js';
import { MAX_LINE_QTY } from '../constants.js';
import { tp } from '../i18n.js';
import { receiveHint, receiveLines } from '../order-form.js';
import type { OrderDetailRow } from '../queries.js';
import type { ReceiveForm } from '../receive-form.js';

export function OrderedLines({
  order,
  form,
  autoFocus = false,
  testId,
}: {
  readonly order: OrderDetailRow;
  readonly form: ReceiveForm;
  readonly autoFocus?: boolean;
  readonly testId: string;
}): React.JSX.Element {
  const lines = receiveLines(order.lines, form.counts);
  return (
    <>
      {lines.shown.map((line, index) => (
        // The count and its price side by side: the price waits until something came. Someone
        // who only counts it in sees the count alone.
        <div
          key={line.itemId}
          className={
            form.pricesShown
              ? 'grid grid-cols-[minmax(0,1fr)_12rem] items-start gap-4'
              : 'grid grid-cols-1'
          }
        >
          <QtyField
            label={line.name}
            value={form.counts[line.itemId] ?? 0}
            onChange={(qty) => form.setCount(line.itemId, qty)}
            max={MAX_LINE_QTY}
            autoFocus={index === 0 && autoFocus}
            hint={receiveHint(line, form.counts[line.itemId] ?? 0)}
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
