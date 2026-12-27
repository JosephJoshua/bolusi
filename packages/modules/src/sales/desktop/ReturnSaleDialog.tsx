// "Retur barang" on the PC, from a sale in Riwayat penjualan: how many of each item came back and
// whether it is damaged, why, and what goes back to the customer. The rules live in
// `useSaleReturn`; this only draws them.
import { formatMoney, t } from '@bolusi/i18n';
import { Banner, Button, ConfirmDialog, Dialog, Switch, TextField } from '@bolusi/ui-web';

import { QtyField } from '../../inventory/desktop/fields.js';
import { RusakCausePicker } from '../../inventory/desktop/RusakCausePicker.js';
import { ActionError } from '../../screen-kit/desktop/index.js';
import { useToastScope } from '../../screen-kit/index.js';
import { UnreadFields, useHasUnread } from '../../screen-kit/unread-fields.js';
import { tsales } from '../i18n.js';
import {
  pickedLine,
  returnActionLabel,
  type ReturnBackLine,
  type PiecesForm,
  type SaleReturn,
  returnHint,
} from '../sale-return.js';
import { ReturnStatus } from './CancelStatus.js';

interface ReturnSaleDialogProps {
  readonly sale: SaleReturn;
  readonly onClose: () => void;
  readonly testId: string;
}

export function ReturnSaleDialog(props: ReturnSaleDialogProps): React.JSX.Element {
  return (
    <UnreadFields>
      <ReturnSaleDialogFrame {...props} />
    </UnreadFields>
  );
}

function ReturnSaleDialogFrame({
  sale,
  onClose,
  testId,
}: ReturnSaleDialogProps): React.JSX.Element {
  const unread = useHasUnread();
  const waiting = sale.status === 'waiting';
  // Another's ask is this person's to answer first: the pieces can be picked, not asked for.
  const held = waiting || sale.status === 'answerFirst';
  const last = sale.totals[sale.totals.length - 1];
  // A dialog over the sale is a step of its own: the sale's note goes when it opens.
  useToastScope(`dialog:${testId}`, { over: true });
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tsales(waiting ? 'sales.return.titleWaiting' : 'sales.return.title')}
      closeLabel={t('core.action.close')}
      size="md"
      banner={<ActionError errorCode={sale.runner.errorCode} onDismiss={sale.runner.clearError} />}
      aside={
        // What goes back stays in view however long the list of items is; how it adds up is said in
        // the body, above it.
        last === undefined ? undefined : (
          <span className="flex min-w-0 flex-col" data-testid={`${testId}.${last.key}`}>
            <span className="text-small text-text-muted">
              {waiting ? tsales('sales.return.willGive') : last.label}
            </span>
            <span className="tabular text-heading font-semibold text-text">
              {formatMoney(last.amount)}
            </span>
          </span>
        )
      }
      footer={
        <>
          <Button
            // Only looking at a request someone else decides: closing, not leaving a task.
            label={waiting ? t('core.action.close') : t('core.action.back')}
            variant="secondary"
            onClick={onClose}
            data-testid={`${testId}.close`}
          />
          {held ? null : (
            <Button
              label={returnActionLabel(sale)}
              variant="primary"
              disabled={!sale.ready || unread}
              busy={sale.runner.busy}
              onClick={() => sale.run(onClose)}
              data-testid={`${testId}.primary`}
            />
          )}
        </>
      }
      testId={testId}
    >
      {sale.confirming === null ? null : (
        <ConfirmDialog
          open
          title={sale.confirming.title}
          message={sale.confirming.message}
          confirmLabel={sale.confirming.confirmLabel}
          cancelLabel={tsales('sales.return.keep')}
          closeLabel={t('core.action.close')}
          onConfirm={sale.confirm}
          onCancel={sale.keep}
          testId={`${testId}.confirm`}
        />
      )}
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
            <PieceRows form={sale} testId={testId} />
          </>
        )}
        {waiting ? (
          // Asked, the reason is what was asked with: words, not a field.
          <p className="flex flex-col text-body" data-testid={`${testId}.reason`}>
            <span className="text-small text-text-muted">{tsales('sales.return.reason')}</span>
            <span className="break-words text-text">{sale.reason}</span>
          </p>
        ) : (
          <TextField
            label={tsales('sales.return.reason')}
            value={sale.reason}
            onChange={(event) => sale.setReason(event.target.value)}
            // Here, not beside the amount in the footer, where it would push the buttons down.
            hint={held || sale.ready ? undefined : returnHint(sale)}
            data-testid={`${testId}.reason`}
          />
        )}
        <PieceSums form={sale} testId={testId} />
        {/* How what goes back goes: each way the sale was paid. */}
        <BackByList lines={sale.backBy} testId={`${testId}.backBy`} />
      </div>
    </Dialog>
  );
}

/** The sale's items, each with how many came back, whether damaged, and why. */
export function PieceRows({
  form,
  testId,
}: {
  readonly form: PiecesForm;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <ul className="divide-y divide-border" data-testid={`${testId}.lines`}>
      {form.lines.map((line) => (
        <li key={line.itemId} className="flex flex-col gap-2 py-2">
          <div className="flex items-start gap-4">
            <div className="min-w-0 flex-1">
              <QtyField
                label={line.name}
                value={line.qty}
                onChange={(qty) => form.setQty(line.itemId, qty)}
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
                  onChange={(damaged) => form.setDamaged(line.itemId, damaged)}
                  disabled={line.qty === 0}
                  testId={`${testId}.line.${line.itemId}.damaged`}
                />
              )}
            </div>
          </div>
          {line.damaged && line.qty > 0 ? (
            <RusakCausePicker
              value={line.cause}
              onChange={(cause) => form.setCause(line.itemId, cause)}
              testId={`${testId}.line.${line.itemId}.cause`}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Why the amount is smaller, then how the last figure (the footer's) adds up. */
export function PieceSums({
  form,
  testId,
}: {
  readonly form: PiecesForm;
  readonly testId: string;
}): React.JSX.Element {
  const sums = form.totals.slice(0, -1);
  return (
    <>
      {form.paketNote === null ? null : (
        <p className="text-small text-text-muted" data-testid={`${testId}.paketBroken`}>
          {form.paketNote}
        </p>
      )}
      {sums.length === 0 ? null : (
        <div className="flex flex-col gap-1" data-testid={`${testId}.sums`}>
          {sums.map((total) => (
            <p
              key={total.key}
              className="flex flex-wrap justify-between gap-x-3 text-body"
              data-testid={`${testId}.${total.key}`}
            >
              <span className="text-text-muted">{total.label}</span>
              <span className="tabular text-text">{formatMoney(total.amount)}</span>
            </p>
          ))}
        </div>
      )}
    </>
  );
}

/** How money taken off a sale goes back, by way, as a return or a cancel says it beforehand. */
export function BackByList({
  lines,
  lead = false,
  testId,
}: {
  readonly lines: readonly ReturnBackLine[];
  /** No sum stands above it: these amounts are the ones to read. */
  readonly lead?: boolean;
  readonly testId: string;
}): React.JSX.Element | null {
  if (lines.length === 0) return null;
  return (
    <div className="flex flex-col gap-1" data-testid={testId}>
      <span className="text-small font-semibold text-text">{tsales('sales.return.backBy')}</span>
      {lines.map((line) => (
        <p
          key={line.key}
          className="flex flex-wrap items-baseline justify-between gap-x-3 text-body"
          data-testid={`${testId}.${line.key}`}
        >
          <span className={lead ? 'font-semibold text-text' : 'text-text-muted'}>{line.label}</span>
          <span className={`tabular text-text ${lead ? 'text-heading font-semibold' : ''}`}>
            {formatMoney(line.amount)}
          </span>
        </p>
      ))}
    </div>
  );
}
