// Bon on the counter PC's cart, the phone's `BonSection` drawn for the cart pane: "Sisanya jadi bon"
// leaves part or all of the sale owing for a named customer, within the room left on their limit.
import { formatMoney } from '@bolusi/i18n';
import { Button, Switch } from '@bolusi/ui-web';

import { MoneyField } from '../../screen-kit/desktop/money-field.js';
import { bonTermsLine } from '../bon-copy.js';
import { MAX_SELL_PRICE } from '../constants.js';
import { tsales } from '../i18n.js';
import type { Sale } from '../sale.js';
import { KtpLine } from './CustomerKtp.js';

export function BonPanel({
  sale,
  onPayBon,
  onReadKtp,
  testId,
}: {
  readonly sale: Sale;
  /** "Terima pembayaran" for the customer's old bon; null for someone who does not take payments. */
  readonly onPayBon: (() => void) | null;
  /** "Baca KTP" for the customer who will owe. */
  readonly onReadKtp: () => void;
  readonly testId: string;
}): React.JSX.Element | null {
  const { bon } = sale;
  if (sale.lines.length === 0 || bon.status === 'unavailable') return null;
  // An old bon past its due date, and the way to settle it before going on.
  const overdue =
    bon.overdue > 0 ? (
      <div className="flex items-center gap-3" data-testid={`${testId}.overdueRow`}>
        <p
          className="min-w-0 flex-1 text-small text-warning"
          data-testid={`${testId}.${bon.status === 'overdue' ? 'overdue' : 'overdueAllowed'}`}
        >
          {tsales(bon.status === 'overdue' ? 'sales.bon.overdue' : 'sales.bon.overdueAllowed', {
            amount: formatMoney(bon.overdue),
          })}
        </p>
        {onPayBon === null ? null : (
          <Button
            label={tsales('sales.bon.payOld')}
            variant="text"
            size="sm"
            className="shrink-0"
            onClick={onPayBon}
            data-testid={`${testId}.payOld`}
          />
        )}
      </div>
    ) : null;
  if (bon.status === 'overdue') {
    return (
      <div className="border-t border-border py-3" data-testid={testId}>
        {overdue}
      </div>
    );
  }
  return (
    <div
      className="flex flex-col gap-2 overflow-x-clip border-t border-border py-3"
      data-testid={testId}
    >
      {overdue}
      <Switch
        label={tsales('sales.bon.toggle')}
        caption={bonTermsLine(bon)}
        checked={bon.on}
        onChange={bon.setOn}
        testId={`${testId}.toggle`}
      />
      {bon.on ? (
        <MoneyField
          label={tsales('sales.bon.amount')}
          value={bon.status === 'empty' ? null : bon.amount}
          onChange={(amount) => bon.setAmount(amount ?? 0)}
          max={MAX_SELL_PRICE}
          prefix={tsales('sales.amount.currency')}
          data-testid={`${testId}.amount`}
        />
      ) : null}
      {bon.status === 'ok' && sale.total !== null ? (
        <p className="tabular text-body font-semibold text-text" data-testid={`${testId}.paidNow`}>
          {tsales('sales.bon.paidNow', { amount: formatMoney(sale.total - bon.applied) })}
        </p>
      ) : null}
      {bon.status === 'overRoom' ? (
        <p className="text-small font-semibold text-warning" data-testid={`${testId}.raise`}>
          {tsales('sales.bon.raise')}
        </p>
      ) : null}
      {bon.on && sale.customer !== null ? (
        <KtpLine customerId={sale.customer.id} onRead={onReadKtp} testId={`${testId}.ktp`} />
      ) : null}
    </div>
  );
}
