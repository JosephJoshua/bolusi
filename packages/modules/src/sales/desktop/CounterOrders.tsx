// "Kirim ke kasir" on the PC: the cashier's list of what waits to be paid, and for a salesperson
// the order just sent, how far it got, and today's others. The rules live in counter-order-flow.tsx.
import { formatMoney, formatNumber, t } from '@bolusi/i18n';
import { Banner, Button, Dialog, PickButton, StatePanel } from '@bolusi/ui-web';
import { CircleCheck, Clock, ReceiptText, TriangleAlert } from 'lucide-react';

import { ActionError } from '../../screen-kit/desktop/index.js';
import {
  orderBanner,
  orderHolds,
  orderTaken,
  orderTitle,
  sentCopy,
  sentSteps,
  sentWhen,
  useOpenOrder,
  useSentOrderSteps,
  useServedBy,
  type SentOrder,
} from '../counter-order-flow.js';
import type { CounterOrderRow } from '../counter-orders.js';
import { tsales } from '../i18n.js';
import type { Sale } from '../sale.js';

/** In Jual's header: how many orders wait for the cashier, or were sent today, opening them. */
export function CounterOrdersButton({
  waiting,
  sent,
  onOpen,
  testId,
}: {
  readonly waiting: readonly CounterOrderRow[];
  readonly sent: readonly SentOrder[];
  readonly onOpen: () => void;
  readonly testId: string;
}): React.JSX.Element | null {
  const own = waiting.length === 0;
  const count = formatNumber(own ? sent.length : waiting.length);
  if (own && sent.length === 0) return null;
  const label = tsales(own ? 'sales.counterOrder.sentCount' : 'sales.counterOrder.waitingCount', {
    count,
  });
  return (
    // A narrower window keeps the shorter words, never a bare number.
    <Button
      label={label}
      icon={ReceiptText}
      variant="secondary"
      size="field"
      onClick={onOpen}
      className="ml-3 shrink-0 max-[1599px]:[&>span]:hidden max-[1199px]:[&>svg]:hidden"
      trailing={
        <b className="tabular whitespace-nowrap font-semibold min-[1600px]:hidden">
          {tsales(own ? 'sales.counterOrder.sentShort' : 'sales.counterOrder.waitingShort', {
            count,
          })}
        </b>
      }
      title={label}
      aria-label={label}
      data-testid={`${testId}.ordersOpen`}
    />
  );
}

const ROW =
  'flex w-full items-start gap-4 rounded-sm px-2 py-2 text-left hover:bg-surface-alt focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';

function OrderRow({
  title,
  from = null,
  detail,
  note,
  warns,
  total,
  onPick,
  testId,
}: {
  readonly title: string;
  readonly from?: string | null;
  readonly detail: string;
  readonly note: string | null;
  readonly warns: boolean;
  readonly total: number;
  readonly onPick: () => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <li className="border-b border-border last:border-b-0">
      <button type="button" onClick={onPick} className={ROW} data-testid={testId}>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-body font-semibold text-text">{title}</span>
          {from === null ? null : <span className="text-small text-text-muted">{from}</span>}
          <span className="break-words text-small text-text-muted">{detail}</span>
          {note === null ? null : (
            <span
              className={`text-small font-semibold ${warns ? 'text-warning' : 'text-text-muted'}`}
            >
              {note}
            </span>
          )}
        </span>
        <span className="tabular shrink-0 text-body font-semibold text-text">
          {formatMoney(total)}
        </span>
      </button>
    </li>
  );
}

/** "Menunggu bayar", or what this salesperson sent today; a click opens one. */
export function CounterOrdersDialog({
  sale,
  waiting,
  sent,
  onOpenSent,
  onClose,
  testId,
}: {
  readonly sale: Sale;
  readonly waiting: readonly CounterOrderRow[];
  readonly sent: readonly SentOrder[];
  readonly onOpenSent: (orderId: string) => void;
  readonly onClose: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const open = useOpenOrder(sale);
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tsales(sale.pays ? 'sales.counterOrder.waiting' : 'sales.counterOrder.sentTitle')}
      closeLabel={t('core.action.close')}
      size="md"
      testId={testId}
    >
      {sale.pays && waiting.length === 0 ? (
        <p className="text-body text-text-muted">{tsales('sales.counterOrder.none')}</p>
      ) : null}
      <ul className="-mx-2 flex flex-col">
        {sale.pays
          ? waiting.map((order) => (
              <OrderRow
                key={order.id}
                {...orderTitle(order)}
                detail={orderHolds(order)}
                note={orderTaken(order)}
                warns
                total={order.total}
                onPick={() => {
                  if (open(order)) onClose();
                }}
                testId={`${testId}.${order.id}`}
              />
            ))
          : sent.map((order) => {
              const { title, tone } = sentCopy(order);
              return (
                <OrderRow
                  key={order.id}
                  title={sentWhen(order)}
                  detail={orderHolds(order)}
                  note={title}
                  warns={tone === 'warning'}
                  total={order.total}
                  onPick={() => {
                    onOpenSent(order.id);
                    onClose();
                  }}
                  testId={`${testId}.${order.id}`}
                />
              );
            })}
      </ul>
    </Dialog>
  );
}

const STATE_ICON = { success: CircleCheck, warning: TriangleAlert, neutral: Clock } as const;

/** In the cart's place: an order this salesperson sent, how far it got, and what is in it. */
export function SentPane({
  sale,
  order,
  onDone,
  frame,
  testId,
}: {
  readonly sale: Sale;
  /** Undefined in the moment before it is read. */
  readonly order: SentOrder | undefined;
  /** Closes it, for the next customer. */
  readonly onDone: () => void;
  readonly frame: string;
  readonly testId: string;
}): React.JSX.Element {
  const steps = useSentOrderSteps(sale);
  const copy = order === undefined ? null : sentCopy(order);
  const { typed, change } = sentSteps(order);
  const markTyped = (): void => {
    if (order !== undefined) steps.typed(order, onDone);
  };
  return (
    <aside className={frame} data-testid={testId}>
      <div className="min-h-0 flex-1 scroll-pane-4">
        {order === undefined || copy === null ? null : (
          <>
            <StatePanel
              key={order.state}
              icon={STATE_ICON[copy.tone]}
              tone={copy.tone === 'success' ? 'success' : 'neutral'}
              title={copy.title}
              hint={copy.message}
              testId={`${testId}.state`}
            />
            {order.customer === null ? null : (
              <p className="break-words text-body font-semibold text-text">{order.customer.name}</p>
            )}
            <ul className="flex flex-col">
              {order.lines.map((line) => (
                <li
                  key={line.itemId}
                  className="flex items-start justify-between gap-4 border-b border-border py-2"
                >
                  <span className="min-w-0">
                    <span className="block break-words text-body font-semibold text-text">
                      {line.name}
                    </span>
                    <span className="tabular text-small text-text-muted">
                      {tsales('sales.receipt.lineDetail', {
                        qty: formatNumber(line.qty),
                        price: formatMoney(line.unitPrice),
                      })}
                    </span>
                  </span>
                  <span className="tabular shrink-0 text-body font-semibold text-text">
                    {formatMoney(line.qty * line.unitPrice)}
                  </span>
                </li>
              ))}
            </ul>
            <p className="flex items-baseline justify-between gap-3 py-3 text-text">
              <span className="text-body font-semibold">{tsales('sales.checkout.total')}</span>
              <span className="tabular text-title font-semibold" data-testid={`${testId}.total`}>
                {formatMoney(order.total)}
              </span>
            </p>
          </>
        )}
      </div>
      <div className="flex flex-col gap-2 border-t border-border p-4">
        <ActionError errorCode={steps.runner.errorCode} onDismiss={steps.runner.clearError} />
        <Button
          label={tsales(
            typed === 'primary' ? 'sales.counterOrder.typed' : 'sales.counterOrder.new',
          )}
          variant="primary"
          size="lg"
          onClick={typed === 'primary' ? markTyped : onDone}
          busy={steps.runner.busy}
          className="w-full"
          data-testid={`${testId}.primary`}
        />
        {typed === 'secondary' ? (
          <Button
            label={tsales('sales.counterOrder.typed')}
            variant="secondary"
            onClick={markTyped}
            disabled={steps.runner.busy}
            className="w-full"
            data-testid={`${testId}.typed`}
          />
        ) : null}
        {change && order !== undefined ? (
          <Button
            label={tsales('sales.counterOrder.change')}
            variant="secondary"
            onClick={() => steps.change(order, onDone)}
            disabled={steps.runner.busy}
            className="w-full"
            data-testid={`${testId}.change`}
          />
        ) : null}
      </div>
    </aside>
  );
}

/** Over a cart filled from an order: whose it is, and the way to put it back on the list. */
export function OrderBanner({
  sale,
  testId,
}: {
  readonly sale: Sale;
  readonly testId: string;
}): React.JSX.Element | null {
  const banner = sale.order === null ? null : orderBanner(sale.order);
  if (banner === null) return null;
  return (
    <div className="pt-3" data-testid={`${testId}.orderFrom`}>
      <Banner
        tone={banner.tone}
        message={banner.message}
        action={
          sale.locked ? undefined : (
            <Button
              label={tsales(
                banner.tone === 'info' ? 'sales.counterOrder.giveBack' : 'sales.counterOrder.letGo',
              )}
              size="sm"
              variant="text"
              edge="start"
              onClick={sale.giveBackOrder}
              data-testid={`${testId}.giveBack`}
            />
          )
        }
      />
    </div>
  );
}

const SELF = 'self';

/** "Dilayani oleh": who a sale rung up by hand counts for, where the store has salespeople. */
export function ServedByField({
  sale,
  testId,
}: {
  readonly sale: Sale;
  readonly testId: string;
}): React.JSX.Element | null {
  const served = useServedBy(sale);
  if (served === null) return null;
  const { people } = served;
  const self = tsales('sales.counterOrder.servedBySelf');
  return (
    <div className="flex flex-col gap-1 pb-3">
      <span className="text-small font-semibold text-text">
        {tsales('sales.counterOrder.servedBy')}
      </span>
      <PickButton
        options={[
          { value: SELF, label: self },
          ...people.map(({ id, name }) => ({ value: id, label: name })),
        ]}
        value={sale.servedBy ?? SELF}
        onChange={(picked) => sale.setServedBy(picked === SELF ? null : picked)}
        placeholder={self}
        label={tsales('sales.counterOrder.servedBy')}
        field
        searchPlaceholder={t('core.action.search')}
        clearLabel={t('core.action.clearSearch')}
        testId={`${testId}.servedBy`}
      />
    </div>
  );
}
