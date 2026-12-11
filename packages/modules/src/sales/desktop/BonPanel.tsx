// Bon on the counter PC's cart, the phone's `BonSection` drawn for the cart pane: "Sisanya jadi bon"
// leaves part or all of the sale owing for a named customer, within the room left on their limit.
import { formatMoney } from '@bolusi/i18n';
import { Switch } from '@bolusi/ui-web';

import { MoneyField } from '../../screen-kit/desktop/money-field.js';
import { bonTermsLine } from '../bon-copy.js';
import { MAX_SELL_PRICE } from '../constants.js';
import { tsales } from '../i18n.js';
import type { Sale } from '../sale.js';

export function BonPanel({
  sale,
  testId,
}: {
  readonly sale: Sale;
  readonly testId: string;
}): React.JSX.Element | null {
  const { bon } = sale;
  if (sale.lines.length === 0 || bon.status === 'unavailable') return null;
  if (bon.status === 'overdue') {
    return (
      <div className="border-t border-border py-3" data-testid={testId}>
        <p className="text-body text-danger" data-testid={`${testId}.overdue`}>
          {tsales('sales.bon.overdue', { amount: formatMoney(bon.overdue) })}
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2 border-t border-border py-3" data-testid={testId}>
      {bon.overdue > 0 ? (
        <p className="text-body text-danger" data-testid={`${testId}.overdueAllowed`}>
          {tsales('sales.bon.overdueAllowed', { amount: formatMoney(bon.overdue) })}
        </p>
      ) : null}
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
    </div>
  );
}
