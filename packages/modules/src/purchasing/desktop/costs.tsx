// Harga beli on the counter PC: a delivered part's buy price, for people who may see them.
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { MAX_UNIT_COST } from '../../inventory/constants.js';
import { TaskDialog } from '../../screen-kit/desktop/index.js';
import { MoneyField } from '../../screen-kit/desktop/money-field.js';
import { usePriceStock } from '../actions.js';
import { tp } from '../i18n.js';
import type { ReceiptCostRow } from '../queries.js';

/** Harga beli: what a piece of one delivered part cost, filled in or fixed. */
export function PriceDialog({
  line,
  onClose,
  onDone,
}: {
  readonly line: ReceiptCostRow;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const { runner, save: saveCost } = usePriceStock(line, onDone);
  const [unitCost, setUnitCost] = useState<number | null>(line.unitCost);
  const save = (): void => saveCost(unitCost);
  return (
    <TaskDialog
      title={tp('purchasing.price.title')}
      description={`${line.name} · ${tp('purchasing.order.items', { count: line.qty })}`}
      runner={runner}
      dirty={unitCost !== line.unitCost}
      discard={{
        title: tp('purchasing.price.discardTitle'),
        message: tp('purchasing.price.discardMessage'),
        confirm: tp('purchasing.discard.confirm'),
        keep: tp('purchasing.discard.keep'),
      }}
      onClose={onClose}
      submitLabel={tp('purchasing.price.save')}
      onSubmit={save}
      submitDisabled={unitCost === null}
      hint={unitCost === null ? tp('purchasing.price.empty') : null}
      size="sm"
      testId="purchasing.desk.price"
    >
      <MoneyField
        label={tp('purchasing.price.field')}
        prefix={tp('purchasing.desk.currency')}
        value={unitCost}
        onChange={setUnitCost}
        max={MAX_UNIT_COST}
        autoFocus
        hint={
          unitCost !== null && line.qty > 1
            ? `${tp('purchasing.order.costTotal')} ${formatMoney(unitCost * line.qty)}`
            : undefined
        }
        data-testid="purchasing.desk.price.amount"
      />
    </TaskDialog>
  );
}
