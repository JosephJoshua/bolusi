// "Tukar barang" on the PC, from a sale in Riwayat penjualan: the pieces brought back and why, then
// Jual opens to pick what replaces them. The rules live in `useSaleExchange`; this only draws them.
import { formatMoney, t } from '@bolusi/i18n';
import { Button, Dialog, TextField } from '@bolusi/ui-web';

import { useToastScope } from '../../screen-kit/index.js';
import { UnreadFields, useHasUnread } from '../../screen-kit/unread-fields.js';
import { tsales } from '../i18n.js';
import { exchangeHint, type ExchangeStart, type SaleExchange } from '../sale-exchange.js';
import { PieceRows, PieceSums } from './ReturnSaleDialog.js';

interface ExchangeDialogProps {
  readonly exchange: SaleExchange;
  readonly onNext: (start: ExchangeStart) => void;
  readonly onClose: () => void;
  readonly testId: string;
}

export function ExchangeDialog(props: ExchangeDialogProps): React.JSX.Element {
  return (
    <UnreadFields>
      <ExchangeDialogFrame {...props} />
    </UnreadFields>
  );
}

function ExchangeDialogFrame({
  exchange,
  onNext,
  onClose,
  testId,
}: ExchangeDialogProps): React.JSX.Element {
  const unread = useHasUnread();
  const { start } = exchange;
  const worth = exchange.totals[exchange.totals.length - 1];
  useToastScope(`dialog:${testId}`, { over: true });
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tsales('sales.exchange.title')}
      closeLabel={t('core.action.close')}
      size="md"
      aside={
        worth === undefined ? undefined : (
          <span className="flex min-w-0 flex-col" data-testid={`${testId}.${worth.key}`}>
            <span className="text-small text-text-muted">{worth.label}</span>
            <span className="tabular text-heading font-semibold text-text">
              {formatMoney(worth.amount)}
            </span>
          </span>
        )
      }
      footer={
        <>
          <Button
            label={t('core.action.back')}
            variant="secondary"
            onClick={onClose}
            data-testid={`${testId}.close`}
          />
          <Button
            label={tsales('sales.exchange.next')}
            variant="primary"
            disabled={start === null || unread}
            onClick={() => {
              if (start !== null) onNext(start);
            }}
            data-testid={`${testId}.primary`}
          />
        </>
      }
      testId={testId}
    >
      <div className="flex flex-col gap-3">
        <p className="text-body text-text-muted">{tsales('sales.exchange.hint')}</p>
        <PieceRows form={exchange} testId={testId} />
        <TextField
          label={tsales('sales.return.reason')}
          value={exchange.reason}
          onChange={(event) => exchange.setReason(event.target.value)}
          hint={start === null ? exchangeHint(exchange) : undefined}
          data-testid={`${testId}.reason`}
        />
        <PieceSums form={exchange} testId={testId} />
      </div>
    </Dialog>
  );
}
