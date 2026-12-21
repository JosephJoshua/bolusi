// One order beside the orders list: the supplier, each part with how many came, and every delivery.
// A draft is finished and placed from here; a placed order is received and sent to the supplier;
// either can be cancelled. Live like the phone's: a sync redraws it.
import { openLink } from '../../screen-kit/desktop/open-link.js';
import { t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  Chip,
  ConfirmDialog,
  IconButton,
  Menu,
  RecordNumber,
  Section,
  StatePanel,
  Timeline,
} from '@bolusi/ui-web';
import { Ellipsis, SearchX, Send, X } from 'lucide-react';
import { useState } from 'react';

import { useDoneNote } from '../../screen-kit/index.js';
import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { useOrderActions } from '../actions.js';
import { tp, type PurchasingKey } from '../i18n.js';
import { orderMessage, orderMessageUrl } from '../order-message.js';
import {
  STAGE_CHIP,
  offeredOrderActions,
  orderDates,
  orderHistory,
  orderMoreMoves,
  orderMoveId,
  orderMoveLabel,
  showsReceived,
  orderedQtyText,
} from '../order-form.js';
import { INVENTORY_PERMISSION } from '../../inventory/constants.js';
import { cameOver, type OrderDetailRow, type ReceiptCostRow, type ReceiptRow } from '../queries.js';
import { OrderCostsSection, PriceDialog } from './costs.js';
import { useOrderStoreName, usePurchasingQuery, usePurchasingRuntime } from '../runtime.js';
import { opensBills, sendsReturns as maySendReturns } from '../constants.js';
import type { BillDraft } from '../bills/bill-form.js';
import { billDraftForOrder } from '../bills/open-bill.js';
import { BillDialog, OrderBillsSection } from './bills.js';
import { OrderDialog, ReceiveDialog, VoidReceiptDialog } from './dialogs.js';
import { ReturnDialog } from './returns.js';
import { useInventoryRuntime } from '../../inventory/runtime.js';
import { overReturnFor } from '../over-orders.js';
import type { ReturnDraft } from '../returns/return-form.js';
import { STAGE_ICON } from './stage.js';

export interface OrderPaneProps {
  readonly orderId: string;
  readonly onClose: () => void;
  /** One of the order's bills, opened in the Tagihan list. */
  readonly onOpenBill: (billId: string) => void;
  /** What the list's last task did ("Pesanan dipesan."), shown until dismissed. */
  readonly notice: PurchasingKey | null;
  readonly onClearNotice: () => void;
  /** Opens on Terima barang: the order was just read from a nota, whose goods are here. */
  readonly receiving?: boolean | undefined;
}

type Task =
  | { readonly kind: 'none' | 'edit' | 'receive' | 'cancel' }
  | { readonly kind: 'bill'; readonly start: BillDraft }
  | { readonly kind: 'price'; readonly line: ReceiptCostRow }
  | { readonly kind: 'voidReceipt'; readonly receipts: readonly ReceiptRow[] }
  | { readonly kind: 'return'; readonly draft: ReturnDraft };

export function OrderPane({
  orderId,
  onClose,
  onOpenBill,
  notice,
  onClearNotice,
  receiving = false,
}: OrderPaneProps): React.JSX.Element {
  const runtime = usePurchasingRuntime();
  const actionsFor = useOrderActions({
    onPlaced: () => say('purchasing.done.placed'),
    onCancelled: () => say('purchasing.done.cancelled'),
  });
  const { runner } = actionsFor;
  const storeName = useOrderStoreName();
  const [reloadNonce, setReloadNonce] = useState(0);
  const [task, setTaskState] = useState<Task>({ kind: receiving ? 'receive' : 'none' });
  const setTask = (kind: 'none' | 'edit' | 'receive' | 'cancel'): void => setTaskState({ kind });
  const seesCosts = runtime.hasPermission(INVENTORY_PERMISSION.readCost);
  const sendsReturns = maySendReturns(runtime);
  const inventory = useInventoryRuntime();
  // What came in over the order, on a return to the supplier for the owner to say why.
  const returnOver = (row: OrderDetailRow): void => {
    say(null);
    void overReturnFor(inventory, row).then((draft) => setTaskState({ kind: 'return', draft }));
  };
  const { note: done, say: setDone } = useDoneNote<PurchasingKey>((key) => tp(key));
  const say = (key: PurchasingKey | null): void => {
    onClearNotice();
    setDone(key);
  };
  const query = usePurchasingQuery(
    async (rt) => (await rt.query('getOrder', { orderId })).rows[0],
    `desk.order:${orderId}:${String(reloadNonce)}`,
  );
  const order = query.status === 'ready' ? query.data : undefined;
  const shown = done ?? notice;
  const testId = 'purchasing.desk.order';

  const place = (row: OrderDetailRow): void => {
    say(null);
    actionsFor.place(row);
  };
  const cancel = (row: OrderDetailRow): void => {
    setTask('none');
    say(null);
    actionsFor.cancel(row);
  };
  // Opens WhatsApp on the supplier's number with the order written; without a number the message is
  // copied, to paste into whatever chat the supplier uses.
  // What the pane says stays until something new replaces it, so the button does not jump.
  const send = (row: OrderDetailRow): void => {
    const url = orderMessageUrl(row, storeName);
    if (url !== null) {
      openLink(url);
      return;
    }
    navigator.clipboard.writeText(orderMessage(row, storeName)).then(
      () => setDone('purchasing.desk.copied'),
      () => setDone('purchasing.desk.copyFailed'),
    );
  };

  const banner =
    runner.errorCode !== null ? (
      <ActionError errorCode={runner.errorCode} onDismiss={runner.clearError} />
    ) : shown !== null ? (
      <Banner
        tone={shown === 'purchasing.desk.copyFailed' ? 'danger' : 'success'}
        message={tp(shown)}
        onDismiss={() => say(null)}
        dismissLabel={t('core.action.close')}
      />
    ) : null;

  return (
    <section
      aria-label={order?.orderNumber ?? tp('purchasing.list.title')}
      data-testid={testId}
      // Focusable so Enter on the list can move the keyboard here.
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col border-l border-border bg-surface focus:outline-none"
    >
      <QueryPanel query={query} onRetry={() => setReloadNonce((n) => n + 1)}>
        {(row) =>
          row === undefined ? (
            <StatePanel
              icon={SearchX}
              title={t('core.errors.ENTITY_NOT_FOUND')}
              action={<Button label={t('core.action.close')} onClick={onClose} />}
              testId={`${testId}.missing`}
            />
          ) : (
            <>
              {renderHeader(row)}
              <div className="min-h-0 flex-1 overflow-y-auto">
                <div className="flex flex-col gap-8 px-6 pb-10 pt-4">
                  {banner}
                  {renderBody(row)}
                </div>
              </div>
            </>
          )
        }
      </QueryPanel>
      {order === undefined ? null : renderTask(order)}
    </section>
  );

  function renderHeader(row: OrderDetailRow): React.JSX.Element {
    const actions = offeredOrderActions(row.stage, runtime);
    // Cancel already ends the pane (below), so the menu does not offer it a second time.
    const more = orderMoreMoves(row, runtime).filter((move) => move.key !== 'cancel');
    const chip = STAGE_CHIP[row.stage];
    return (
      <header className="flex flex-col gap-4 border-b border-border px-6 pb-4 pt-4">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-title font-bold text-text" data-testid={`${testId}.supplier`}>
              {row.supplierName}
            </h2>
            <p>
              <RecordNumber value={row.orderNumber} muted testId={`${testId}.number`} />
            </p>
          </div>
          {/* The rarer moves ("Lainnya") wait quietly beside close, as on a servisan. */}
          <div className="-mr-2 flex shrink-0 items-center gap-1">
            {more.length === 0 ? null : (
              <Menu
                trigger={
                  <Button
                    size="sm"
                    icon={Ellipsis}
                    label={tp('purchasing.action.more')}
                    disabled={runner.busy}
                    data-testid={`${testId}.more`}
                  />
                }
                items={more.map((move) => ({
                  key: orderMoveId(move),
                  label: orderMoveLabel(move),
                  tone: 'danger' as const,
                  onSelect: () => {
                    say(null);
                    if (move.key === 'voidReceipt') {
                      setTaskState({ kind: 'voidReceipt', receipts: move.receipts });
                    } else setTask('cancel');
                  },
                }))}
              />
            )}
            <IconButton
              icon={X}
              label={tp('purchasing.desk.close')}
              onClick={onClose}
              data-testid={`${testId}.close`}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span data-testid={`${testId}.stage`}>
              <Chip
                label={tp(`purchasing.stage.${row.stage}`)}
                icon={STAGE_ICON[chip.icon]}
                tone={chip.tone}
              />
            </span>
            <span className="text-small text-text-muted">{orderDates(row).join(' · ')}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {actions.includes('send') ? (
              <Button
                label={tp('purchasing.action.send')}
                icon={Send}
                onClick={() => send(row)}
                disabled={runner.busy}
                data-testid={`${testId}.send`}
              />
            ) : null}
            {actions.includes('place') ? (
              <Button
                label={tp('purchasing.action.place')}
                variant="primary"
                onClick={() => place(row)}
                busy={runner.busy}
                disabled={runner.busy}
                data-testid={`${testId}.place`}
              />
            ) : null}
            {actions.includes('receive') ? (
              <Button
                label={tp('purchasing.action.receive')}
                variant="primary"
                onClick={() => {
                  say(null);
                  setTask('receive');
                }}
                disabled={runner.busy}
                data-testid={`${testId}.receive`}
              />
            ) : null}
          </div>
        </div>
      </header>
    );
  }

  function renderBody(row: OrderDetailRow): React.JSX.Element {
    const actions = offeredOrderActions(row.stage, runtime);
    const placed = showsReceived(row);
    return (
      <>
        {row.note === null && !cameOver(row.lines) ? null : (
          <div className="flex flex-col gap-2">
            {row.note === null ? null : (
              <p className="text-body text-text" data-testid={`${testId}.note`}>
                {row.note}
              </p>
            )}
            {cameOver(row.lines) ? (
              <div data-testid={`${testId}.overHint`}>
                <Banner
                  tone="warning"
                  message={tp('purchasing.order.overHint')}
                  action={
                    sendsReturns ? (
                      <Button
                        label={tp('purchasing.order.returnOver')}
                        size="sm"
                        variant="secondary"
                        onClick={() => returnOver(row)}
                        data-testid={`${testId}.returnOver`}
                      />
                    ) : undefined
                  }
                />
              </div>
            ) : null}
          </div>
        )}

        <Section
          title={tp('purchasing.order.lines')}
          action={
            actions.includes('edit') ? (
              <Button
                label={tp('purchasing.action.edit')}
                variant="text"
                size="sm"
                className="-my-1"
                onClick={() => {
                  say(null);
                  setTask('edit');
                }}
                disabled={runner.busy}
                data-testid={`${testId}.edit`}
              />
            ) : undefined
          }
          testId={`${testId}.lines`}
        >
          <ul>
            {row.lines.map((line) => (
              <li
                key={line.itemId}
                className="flex items-baseline gap-4 border-b border-border py-2 last:border-b-0"
                data-testid={`${testId}.line.${line.itemId}`}
              >
                <span className="min-w-0 flex-1 text-body text-text">{line.name}</span>
                <span
                  className={
                    placed && line.received > line.qty
                      ? 'tabular shrink-0 text-body font-semibold text-warning'
                      : 'tabular shrink-0 text-body text-text-muted'
                  }
                  data-testid={`${testId}.line.${line.itemId}.qty`}
                >
                  {placed
                    ? tp('purchasing.order.receivedOf', { received: line.received, qty: line.qty })
                    : orderedQtyText(line)}
                </span>
              </li>
            ))}
          </ul>
        </Section>

        {opensBills(runtime) && row.stage !== 'draft' ? (
          <OrderBillsSection
            order={row}
            onNewBill={() => {
              say(null);
              void billDraftForOrder(runtime, row).then((start) =>
                setTaskState({ kind: 'bill', start }),
              );
            }}
            onOpenBill={onOpenBill}
            testId={`${testId}.bills`}
          />
        ) : null}

        {!seesCosts || row.receipts.every((receipt) => receipt.voidedAt !== null) ? null : (
          <OrderCostsSection
            orderId={row.id}
            onPrice={(line) => {
              say(null);
              setTaskState({ kind: 'price', line });
            }}
            testId={testId}
          />
        )}

        {row.receipts.length === 0 ? null : (
          <Section title={tp('purchasing.order.receipts')} testId={`${testId}.receipts`}>
            <Timeline entries={orderHistory(row.receipts)} testId={`${testId}.timeline`} />
          </Section>
        )}

        {actions.includes('cancel') ? (
          // The last move on an order, centred at the end like every pane's final action.
          <div className="flex justify-center">
            <Button
              label={tp(
                row.stage === 'draft'
                  ? 'purchasing.action.deleteDraft'
                  : 'purchasing.action.cancel',
              )}
              variant="dangerText"
              onClick={() => setTask('cancel')}
              disabled={runner.busy}
              data-testid={`${testId}.cancel`}
            />
          </div>
        ) : null}
      </>
    );
  }

  function renderTask(row: OrderDetailRow): React.JSX.Element | null {
    switch (task.kind) {
      case 'price':
        return (
          <PriceDialog
            line={task.line}
            onClose={() => setTask('none')}
            onDone={() => {
              setTask('none');
              setDone('purchasing.done.priced');
            }}
          />
        );
      case 'voidReceipt':
        return (
          <VoidReceiptDialog
            order={row}
            receipts={task.receipts}
            onClose={() => setTask('none')}
            onDone={() => {
              setTask('none');
              setDone('purchasing.done.receiptVoided');
            }}
          />
        );
      case 'return':
        return (
          <ReturnDialog
            initial={task.draft}
            onClose={() => setTask('none')}
            onDone={() => {
              setTask('none');
              setDone('purchasing.return.done.sent');
            }}
          />
        );
      case 'none':
        return null;
      case 'edit':
        return (
          <OrderDialog
            order={row}
            onClose={() => setTask('none')}
            onDone={(_, placed) => {
              setTask('none');
              setDone(placed ? 'purchasing.done.placed' : 'purchasing.done.drafted');
            }}
          />
        );
      case 'bill':
        return (
          <BillDialog
            start={task.start}
            onClose={() => setTask('none')}
            onDone={() => {
              setTask('none');
              setDone('purchasing.done.billRecorded');
            }}
          />
        );
      case 'receive':
        return (
          <ReceiveDialog
            order={row}
            onClose={() => setTask('none')}
            onDone={() => {
              setTask('none');
              setDone('purchasing.done.received');
            }}
          />
        );
      case 'cancel': {
        const draft = row.stage === 'draft';
        return (
          <ConfirmDialog
            open
            title={tp(draft ? 'purchasing.cancel.draftTitle' : 'purchasing.cancel.title')}
            message={tp(draft ? 'purchasing.discard.message' : 'purchasing.cancel.message')}
            confirmLabel={tp(draft ? 'purchasing.action.deleteDraft' : 'purchasing.action.cancel')}
            cancelLabel={t('core.action.back')}
            closeLabel={t('core.action.close')}
            destructive
            onConfirm={() => cancel(row)}
            onCancel={() => setTask('none')}
            testId={`${testId}.cancelConfirm`}
          />
        );
      }
    }
  }
}
