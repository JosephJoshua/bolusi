// "Retur barang" on the PC, from a sale in Riwayat penjualan: how many of each item came back and
// whether it is damaged, why, and what goes back to the customer. The rules live in
// `useSaleReturn`; this only draws them.
import { formatMoney, t } from '@bolusi/i18n';
import { Banner, Button, Dialog, Switch, TextField } from '@bolusi/ui-web';

import { QtyField } from '../../inventory/desktop/fields.js';
import { ActionError } from '../../screen-kit/desktop/index.js';
import { tsales } from '../i18n.js';
import { pickedLine, type SaleReturn } from '../sale-return.js';
import { ReturnStatus } from './CancelStatus.js';

export function ReturnSaleDialog({
  sale,
  onClose,
  testId,
}: {
  readonly sale: SaleReturn;
  readonly onClose: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const waiting = sale.status === 'waiting';
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tsales('sales.return.title')}
      closeLabel={t('core.action.close')}
      size="md"
      banner={<ActionError errorCode={sale.runner.errorCode} onDismiss={sale.runner.clearError} />}
      footer={
        <>
          {/* The amount stays in view however long the list of items is: labels left, amounts in
              one right-aligned column, so the lines read as a sum. */}
          <span className="mr-auto grid grid-cols-[auto_auto] items-baseline gap-x-3">
            {/* Why the refund is smaller, right over it. */}
            {sale.paketNote === null ? null : (
              <span
                className="col-span-2 max-w-[360px] pb-1 text-small text-text-muted"
                data-testid={`${testId}.paketBroken`}
              >
                {sale.paketNote}
              </span>
            )}
            {sale.totals.map((total, index) => {
              const last = index === sale.totals.length - 1;
              return (
                <span key={total.key} className="contents" data-testid={`${testId}.${total.key}`}>
                  <span
                    className={
                      last
                        ? 'whitespace-nowrap text-small text-text'
                        : 'whitespace-nowrap text-small text-text-muted'
                    }
                  >
                    {total.label}
                  </span>
                  <span
                    className={
                      last
                        ? 'tabular text-right text-heading font-semibold text-text'
                        : 'tabular text-right text-small text-text-muted'
                    }
                  >
                    {formatMoney(total.amount)}
                  </span>
                </span>
              );
            })}
          </span>
          <Button
            // Only looking at a request someone else decides: closing, not leaving a task.
            label={waiting ? t('core.action.close') : t('core.action.back')}
            variant="secondary"
            onClick={onClose}
            data-testid={`${testId}.close`}
          />
          {waiting ? null : (
            <Button
              label={
                sale.status === 'own' ? tsales('sales.return.action') : tsales('sales.return.ask')
              }
              variant="primary"
              disabled={!sale.ready}
              busy={sale.runner.busy}
              onClick={() => sale.run(onClose)}
              data-testid={`${testId}.primary`}
            />
          )}
        </>
      }
      testId={testId}
    >
      <div className="flex flex-col gap-3">
        <ReturnStatus sale={sale} testId={`${testId}.status`} />
        {sale.late ? (
          <div data-testid={`${testId}.late`}>
            <Banner tone="warning" message={tsales('sales.return.late')} />
          </div>
        ) : null}
        {waiting ? (
          // While the ask waits, only what it asked for, as words: nothing here can change.
          <ul className="divide-y divide-border" data-testid={`${testId}.lines`}>
            {sale.lines
              .filter((line) => line.qty > 0)
              .map((line) => (
                <li
                  key={line.itemId}
                  className="py-2 text-body text-text"
                  data-testid={`${testId}.line.${line.itemId}`}
                >
                  {pickedLine(line)}
                </li>
              ))}
          </ul>
        ) : (
          <>
            <p className="text-body text-text-muted">{tsales('sales.return.hint')}</p>
            <ul className="divide-y divide-border" data-testid={`${testId}.lines`}>
              {sale.lines.map((line) => (
                <li key={line.itemId} className="flex items-start gap-4 py-2">
                  <div className="min-w-0 flex-1">
                    <QtyField
                      label={line.name}
                      value={line.qty}
                      onChange={(qty) => sale.setQty(line.itemId, qty)}
                      min={0}
                      max={line.left}
                      hint={
                        line.returnedBefore > 0
                          ? `${tsales('sales.return.sold', { count: line.sold })} · ${tsales(
                              'sales.return.returnedBefore',
                              { count: line.returnedBefore },
                            )}`
                          : tsales('sales.return.sold', { count: line.sold })
                      }
                      testId={`${testId}.line.${line.itemId}.qty`}
                    />
                  </div>
                  <div className="w-32 shrink-0 pt-[34px]">
                    {line.service ? null : (
                      <Switch
                        label={tsales('sales.return.damaged')}
                        checked={line.damaged}
                        onChange={(damaged) => sale.setDamaged(line.itemId, damaged)}
                        disabled={line.qty === 0 || waiting}
                        testId={`${testId}.line.${line.itemId}.damaged`}
                      />
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
        <TextField
          label={tsales('sales.return.reason')}
          value={sale.reason}
          onChange={(event) => sale.setReason(event.target.value)}
          disabled={waiting}
          data-testid={`${testId}.reason`}
        />
      </div>
    </Dialog>
  );
}
