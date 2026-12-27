// Payments on a supplier's page on the counter PC: when and from where, the amount, a cancelled one
// struck through with its reason, and "Batalkan" on one that may still be cancelled.
import { formatDayInText, formatMoney } from '@bolusi/i18n';
import { Button } from '@bolusi/ui-web';

import { tp } from '../i18n.js';
import { paymentLine } from '../payments/pay-form.js';
import {
  paymentCancellable,
  type PaymentRow,
  type SupplierRefundRow,
} from '../payments/queries.js';

/** A payment, or money received back, which is final and carries no cancelling. */
function isPayment(row: PaymentRow | SupplierRefundRow): row is PaymentRow {
  return 'voidedAt' in row;
}

export function PaymentLines<T extends PaymentRow | SupplierRefundRow>({
  rows,
  onVoid,
  testId,
}: {
  readonly rows: readonly T[];
  /** Null where nothing listed is cancelled from here. */
  readonly onVoid: ((payment: PaymentRow) => void) | null;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <ul className="divide-y divide-border">
      {rows.map((row) => {
        const payment = isPayment(row) ? row : null;
        const cancelled = payment !== null && payment.voidedAt !== null;
        return (
          <li
            key={row.id}
            className="flex items-baseline gap-4 py-1.5"
            data-testid={`${testId}.${row.id}`}
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="tabular text-body text-text">{paymentLine(row)}</span>
              {cancelled ? (
                <span className="text-small text-text-muted">
                  {tp('purchasing.pay.voided', { reason: payment.voidReason ?? '' })}
                </span>
              ) : null}
            </span>
            {payment !== null && onVoid !== null && paymentCancellable(payment) ? (
              <Button
                label={tp('purchasing.pay.void')}
                aria-label={tp('purchasing.pay.voidLabel', {
                  amount: formatMoney(payment.amount),
                  date: formatDayInText(payment.createdAt),
                })}
                variant="dangerText"
                size="sm"
                onClick={() => onVoid(payment)}
                data-testid={`${testId}.${row.id}.void`}
              />
            ) : null}
            <span
              className={`tabular shrink-0 text-body ${
                cancelled ? 'text-text-muted line-through' : 'text-text'
              }`}
            >
              {formatMoney(row.amount)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
