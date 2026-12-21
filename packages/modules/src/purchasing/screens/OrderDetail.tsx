/**
 * OrderDetail — one order: who it is from, each part with how many have arrived, and every
 * delivery. A draft is finished and placed from here; a placed order is received and sent to the
 * supplier on WhatsApp; either can be cancelled. What arrived stays in stock whatever happens next.
 */
import { openLink, shareText } from '../../screen-kit/screens/open-link.js';
import { t } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  BottomActions,
  Button,
  Card,
  Chip,
  color,
  Columns,
  ConfirmSheet,
  numeric,
  space,
  Text,
  TextButton,
  TextInput,
  Timeline,
  type,
  Rows,
} from '@bolusi/ui';
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { useDoneNote, useJustReplaced } from '../../screen-kit/index.js';
import {
  ActionErrorBanner,
  FlowScreen,
  MoreSheet,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import { useOrderActions, useVoidReceipt } from '../actions.js';
import { tp, type PurchasingKey } from '../i18n.js';
import { orderMessage, orderMessageUrl } from '../order-message.js';
import { whatsAppAppUrl, whatsAppUrl } from '../../shared/whatsapp.js';
import {
  STAGE_CHIP,
  offeredOrderActions,
  orderDates,
  orderHistory,
  orderMoreMoves,
  orderMoveId,
  orderMoveLabel,
  receiptChoiceLabel,
  receiptItemsLine,
  showsReceived,
  type OrderMove,
  orderedQtyText,
} from '../order-form.js';
import { wholeParts } from '../payments/pay-form.js';
import { INVENTORY_PERMISSION } from '../../inventory/constants.js';
import { cameOver, type OrderDetailRow, type ReceiptCostRow, type ReceiptRow } from '../queries.js';
import { OrderCosts } from './OrderCosts.js';
import { MAX_PURCHASING_NOTE, opensBills, sendsReturns } from '../constants.js';
import { OrderBills } from './OrderBills.js';
import { useOrderStoreName, usePurchasingQuery, usePurchasingRuntime } from '../runtime.js';

export interface OrderDetailProps {
  readonly orderId: string;
  readonly chrome: ScreenChrome;
  readonly onBack: () => void;
  readonly onEdit: (order: OrderDetailRow) => void;
  readonly onReceive: (order: OrderDetailRow) => void;
  /** Record the supplier's bill for this order (owners only see it). */
  readonly onNewBill: (order: OrderDetailRow) => void;
  readonly onOpenBill: (billId: string) => void;
  /** Fill in or fix a delivered part's buy price (for those who may see buy prices). */
  readonly onPrice: (line: ReceiptCostRow) => void;
  /** Send back to the supplier what came in over the order. */
  readonly onReturnOver: (order: OrderDetailRow) => void;
  /** Void the newest delivery that still stands, recorded by mistake (owners). */
  readonly onVoidReceipt: (order: OrderDetailRow, receipt: ReceiptRow) => void;
  /** What the last step did ("Pesanan dipesan."), shown until dismissed. */
  readonly notice: PurchasingKey | null;
  readonly onClearNotice: () => void;
  /** Placed just now from the order form: sending it to the supplier is the next step. */
  readonly justPlaced?: boolean | undefined;
  /** Beside the list on a wide screen: the list is in view, so there is no back arrow. */
  readonly hideBack?: boolean | undefined;
  readonly testID?: string | undefined;
}

export function OrderDetail({
  orderId,
  chrome,
  onBack,
  onEdit,
  onReceive,
  onNewBill,
  onOpenBill,
  onPrice,
  onReturnOver,
  onVoidReceipt,
  notice,
  onClearNotice,
  justPlaced = false,
  hideBack = false,
  testID = 'purchasing.order',
}: OrderDetailProps): React.JSX.Element {
  const runtime = usePurchasingRuntime();
  const actionsFor = useOrderActions({
    onPlaced: () => say('purchasing.done.placed'),
    onCancelled: () => say('purchasing.done.cancelled'),
  });
  const { runner } = actionsFor;
  const storeName = useOrderStoreName();
  const seesCosts = runtime.hasPermission(INVENTORY_PERMISSION.readCost);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  // Which delivery to void, when more than one can be.
  const [voidChoice, setVoidChoice] = useState<readonly ReceiptRow[] | null>(null);
  const { note: done, say: setDone } = useDoneNote<PurchasingKey>((key) => tp(key));
  const query = usePurchasingQuery(
    async (rt) => (await rt.query('getOrder', { orderId })).rows[0],
    `order:${orderId}:${String(reloadNonce)}`,
  );
  const order = query.status === 'ready' ? query.data : undefined;
  const actions = order === undefined ? [] : offeredOrderActions(order.stage, runtime);
  const more = order === undefined ? [] : orderMoreMoves(order, runtime);
  const shownNotice = done ?? notice;
  const say = (key: PurchasingKey | null): void => {
    onClearNotice();
    setDone(key);
  };

  // Placed just now, here or from the order form: the next step is sending it to the supplier, so
  // that leads until it is sent; receiving the goods comes after.
  const [sendNext, setSendNext] = useState(justPlaced);
  const place = (row: OrderDetailRow): void => {
    say(null);
    setSendNext(true);
    actionsFor.place(row);
  };

  const perform = (row: OrderDetailRow, move: OrderMove): void => {
    if (move.key === 'cancel') setConfirmCancel(true);
    else if (move.receipts.length === 1) onVoidReceipt(row, move.receipts[0]!);
    else setVoidChoice(move.receipts);
  };

  const cancel = (row: OrderDetailRow): void => {
    setConfirmCancel(false);
    say(null);
    actionsFor.cancel(row);
  };

  // Writes the order and opens WhatsApp on the supplier's number, or the share sheet without one;
  // the buyer checks it and sends. As a servisan's messages: a phone opens the app itself, so one
  // without WhatsApp says so instead of landing in a browser; the web preview keeps wa.me.
  // What the screen says stays until something new replaces it, so the button does not jump out
  // from under the tap.
  const send = (row: OrderDetailRow): void => {
    const url = orderMessageUrl(
      row,
      storeName,
      Platform.OS === 'web' ? whatsAppUrl : whatsAppAppUrl,
    );
    const opened = url === null ? shareText(orderMessage(row, storeName)) : openLink(url);
    // Sent or not (no WhatsApp here), receiving leads after this press; the order's own "Kirim ke
    // supplier" stays for another try.
    setSendNext(false);
    opened.catch(() => setDone('purchasing.message.sendFailed'));
  };

  const primary =
    order === undefined
      ? null
      : actions.includes('place')
        ? 'place'
        : sendNext && actions.includes('send')
          ? 'send'
          : actions.includes('receive')
            ? 'receive'
            : null;
  // "Pesan" becomes "Terima barang" in the same spot: a double tap does not open the next step.
  const primaryHeld = useJustReplaced(primary);
  // With nothing left to place or receive, the likeliest next step leads instead.
  const followUp = useOrderFollowUp(primary === null ? order : undefined);

  return (
    <AppShell
      scrollable
      // Wide only with receipts or bills to put beside the order; otherwise one readable column.
      wide={
        (order?.receipts.length ?? 0) > 0 ||
        (opensBills(runtime) && order !== undefined && order.stage !== 'draft')
      }
      title={tp('purchasing.order.title')}
      titleVariant="detail"
      onBack={hideBack ? undefined : onBack}
      backLabel={t('core.action.back')}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      pageBanner={
        order !== undefined && cameOver(order.lines) ? (
          <Banner
            variant="warning"
            message={tp('purchasing.order.overHint')}
            {...(sendsReturns(runtime)
              ? {
                  actionLabel: tp('purchasing.order.returnOver'),
                  onAction: () => onReturnOver(order),
                }
              : {})}
            testID={`${testID}.overHint`}
          />
        ) : undefined
      }
      banner={
        runner.errorCode !== null ? (
          <ActionErrorBanner
            errorCode={runner.errorCode}
            onDismiss={runner.clearError}
            testID={`${testID}.error`}
          />
        ) : shownNotice !== null ? (
          <Banner
            variant="info"
            message={tp(shownNotice)}
            onPress={() => say(null)}
            testID={`${testID}.notice`}
          />
        ) : undefined
      }
      bottomAction={
        order === undefined ||
        (primary === null && followUp === null && more.length === 0) ? undefined : (
          <BottomActions
            primary={
              primary === null ? (
                followUp === null ? undefined : followUp.kind === 'price' ? (
                  <Button
                    label={tp('purchasing.action.fillPrice')}
                    onPress={() => onPrice(followUp.line)}
                    disabled={runner.busy}
                    testID={`${testID}.fillPrice`}
                  />
                ) : (
                  <Button
                    label={tp('purchasing.bill.new')}
                    onPress={() => onNewBill(order)}
                    disabled={runner.busy}
                    testID={`${testID}.newBill`}
                  />
                )
              ) : primary === 'send' ? (
                <Button
                  label={tp('purchasing.action.send')}
                  onPress={() => {
                    if (!primaryHeld) send(order);
                  }}
                  disabled={runner.busy}
                  testID={`${testID}.sendPrimary`}
                />
              ) : primary === 'place' ? (
                <Button
                  label={tp('purchasing.action.place')}
                  onPress={() => place(order)}
                  busy={runner.busy}
                  disabled={runner.busy}
                  testID={`${testID}.place`}
                />
              ) : (
                <Button
                  label={tp('purchasing.action.receive')}
                  // Ignored, not greyed, for that moment: the button does not flash.
                  onPress={() => {
                    if (!primaryHeld) onReceive(order);
                  }}
                  disabled={runner.busy}
                  testID={`${testID}.receive`}
                />
              )
            }
            more={
              more.length === 0 ? undefined : (
                <Button
                  label={tp('purchasing.action.more')}
                  variant="secondary"
                  onPress={() => setMoreOpen(true)}
                  disabled={runner.busy}
                  testID={`${testID}.more.open`}
                />
              )
            }
          />
        )
      }
      overlay={
        moreOpen && order !== undefined ? (
          <MoreSheet
            title={tp('purchasing.action.more')}
            moves={more.map((move) => ({
              key: orderMoveId(move),
              label: orderMoveLabel(move),
              danger: true,
              onPress: () => perform(order, move),
            }))}
            onClose={() => setMoreOpen(false)}
            testID={`${testID}.more`}
          />
        ) : voidChoice !== null && order !== undefined ? (
          <MoreSheet
            title={tp('purchasing.receiptVoid.title')}
            moves={voidChoice.map((receipt) => ({
              key: receipt.id,
              label: receiptChoiceLabel(receipt),
              detail: receiptItemsLine(receipt),
              onPress: () => onVoidReceipt(order, receipt),
            }))}
            onClose={() => setVoidChoice(null)}
            testID={`${testID}.voidChoice`}
          />
        ) : confirmCancel && order !== undefined ? (
          <ConfirmSheet
            title={tp(
              order.stage === 'draft' ? 'purchasing.cancel.draftTitle' : 'purchasing.cancel.title',
            )}
            message={order.stage === 'draft' ? undefined : tp('purchasing.cancel.message')}
            confirmLabel={tp(
              order.stage === 'draft'
                ? 'purchasing.action.deleteDraft'
                : 'purchasing.action.cancel',
            )}
            tone="destructive"
            onConfirm={() => cancel(order)}
            cancelLabel={t('core.action.back')}
            onCancel={() => setConfirmCancel(false)}
            testID={`${testID}.cancelConfirm`}
          />
        ) : undefined
      }
      testID={testID}
    >
      <QueryView
        query={query}
        onBack={onBack}
        onRetry={() => setReloadNonce((n) => n + 1)}
        testID={testID}
      >
        {(row) => (row === undefined ? null : renderOrder(row))}
      </QueryView>
    </AppShell>
  );

  function renderOrder(row: OrderDetailRow): React.JSX.Element {
    const stage = STAGE_CHIP[row.stage];
    const draft = row.stage === 'draft';
    // A placed order's nota is billed by whoever reads bills; a draft has nothing to bill yet.
    const billable = opensBills(runtime) && !draft;
    return (
      <View testID={`${testID}.content`}>
        {/* On a tablet what came in sits beside the order instead of under it. */}
        <Columns
          testID={`${testID}.columns`}
          start={
            <>
              <Card testID={`${testID}.summary`}>
                <View style={styles.summaryTop}>
                  <Text style={styles.number}>{row.supplierName}</Text>
                  <Chip
                    label={tp(`purchasing.stage.${row.stage}`)}
                    icon={stage.icon}
                    tone={stage.tone}
                    testID={`${testID}.stage`}
                  />
                </View>
                <Text style={styles.meta}>{wholeParts([row.orderNumber, ...orderDates(row)])}</Text>
                {row.note === null ? null : <Text style={styles.note}>{row.note}</Text>}
                {row.stage === 'cancelled' && row.cancelReason !== null ? (
                  <Text style={styles.meta}>{row.cancelReason}</Text>
                ) : null}
                {actions.includes('send') && primary !== 'send' ? (
                  <View style={styles.send}>
                    <TextButton
                      label={tp('purchasing.action.send')}
                      icon="share"
                      edge="end"
                      onPress={() => send(row)}
                      disabled={runner.busy}
                      testID={`${testID}.send`}
                    />
                  </View>
                ) : null}
              </Card>

              <Section
                title={tp('purchasing.order.lines')}
                action={
                  actions.includes('edit') ? (
                    <TextButton
                      label={tp('purchasing.action.edit')}
                      onPress={() => onEdit(row)}
                      disabled={runner.busy}
                      testID={`${testID}.edit`}
                    />
                  ) : undefined
                }
                testID={`${testID}.lines`}
              >
                <Rows>
                  {row.lines.map((line) => (
                    <View
                      key={line.itemId}
                      style={styles.line}
                      testID={`${testID}.line.${line.itemId}`}
                    >
                      <Text style={styles.lineName}>{line.name}</Text>
                      <Text
                        style={[styles.lineQty, line.received > line.qty ? styles.over : null]}
                        testID={`${testID}.line.${line.itemId}.qty`}
                      >
                        {showsReceived(row)
                          ? tp('purchasing.order.receivedOf', {
                              received: line.received,
                              qty: line.qty,
                            })
                          : orderedQtyText(line)}
                      </Text>
                    </View>
                  ))}
                </Rows>
              </Section>
            </>
          }
          end={
            <>
              {billable ? (
                <OrderBills
                  order={row}
                  onNewBill={() => onNewBill(row)}
                  onOpenBill={onOpenBill}
                  onBack={onBack}
                  testID={`${testID}.bills`}
                />
              ) : null}
              {row.receipts.length === 0 ? null : (
                <>
                  {seesCosts && row.receipts.some((receipt) => receipt.voidedAt === null) ? (
                    <OrderCosts
                      orderId={row.id}
                      onPrice={onPrice}
                      onBack={onBack}
                      testID={testID}
                    />
                  ) : null}
                  <Section title={tp('purchasing.order.receipts')} testID={`${testID}.receipts`}>
                    <Timeline entries={orderHistory(row.receipts)} testID={`${testID}.timeline`} />
                  </Section>
                </>
              )}
            </>
          }
        />

        {actions.includes('cancel') ? (
          // Apart and centred at the end; the rarer corrections wait under "Lainnya".
          <View style={styles.cancel}>
            <TextButton
              label={tp(draft ? 'purchasing.action.deleteDraft' : 'purchasing.action.cancel')}
              tone="danger"
              onPress={() => setConfirmCancel(true)}
              disabled={runner.busy}
              testID={`${testID}.cancel`}
            />
          </View>
        ) : null}
      </View>
    );
  }
}

/** What an order leads with once nothing is left to place or receive. */
type FollowUp =
  { readonly kind: 'price'; readonly line: ReceiptCostRow } | { readonly kind: 'bill' } | null;

/**
 * The likeliest next step on an order whose parts are in, for the bottom bar: a part's buy price
 * still to fill in (for those who see buy prices), else the supplier's bill when none is recorded
 * (for those who record bills). Null for an order still to place or receive (`undefined`), one with
 * nothing standing, or when neither can be read here; the sections below say why.
 */
function useOrderFollowUp(order: OrderDetailRow | undefined): FollowUp {
  const runtime = usePurchasingRuntime();
  const standing = order?.receipts.some((receipt) => receipt.voidedAt === null) === true;
  const seesCosts = runtime.hasPermission(INVENTORY_PERMISSION.readCost);
  const bills = opensBills(runtime);
  const asks = order !== undefined && standing && order.stage !== 'cancelled';
  const query = usePurchasingQuery(
    async (rt): Promise<FollowUp> => {
      if (!asks) return null;
      try {
        if (seesCosts) {
          const costs = (await rt.query('orderCosts', { orderId: order.id })).rows;
          const unpriced = costs.find((line) => line.unitCost === null);
          if (unpriced !== undefined) return { kind: 'price', line: unpriced };
        }
        if (bills) {
          const recorded = await rt.query('listBills', {
            filter: 'open',
            orderId: order.id,
            limit: 1,
            offset: 0,
          });
          if (recorded.rows.length === 0) return { kind: 'bill' };
        }
      } catch {
        // Costs or bills this device cannot read: their own sections say so.
      }
      return null;
    },
    `orderFollowUp:${order?.id ?? ''}:${String(asks)}`,
  );
  return query.status === 'ready' ? query.data : null;
}

export interface VoidReceiptStepProps {
  readonly chrome: ScreenChrome;
  readonly order: OrderDetailRow;
  readonly receipt: ReceiptRow;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

/** Batalkan penerimaan: a delivery recorded by mistake, with why. It stays in the history. */
export function VoidReceiptStep({
  chrome,
  order,
  receipt,
  onDone,
  onCancel,
  testID = 'purchasing.voidReceipt',
}: VoidReceiptStepProps): React.JSX.Element {
  const form = useVoidReceipt(order, receipt, onDone);
  return (
    <FlowScreen
      chrome={chrome}
      title={tp('purchasing.receiptVoid.title')}
      onBack={onCancel}
      primaryLabel={tp('purchasing.receiptVoid.confirm')}
      primaryVariant="destructive"
      onPrimary={form.save}
      primaryDisabled={!form.ready}
      primaryHint={tp('purchasing.bill.voidReasonFirst')}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      {/* When it came leads, whole on its line; the order and what came sit muted under it. */}
      <Text style={styles.stepValue} testID={`${testID}.reference`}>
        {form.when}
      </Text>
      <Text style={styles.meta}>{order.orderNumber}</Text>
      <Text style={styles.meta}>{form.summary}</Text>
      <Text style={[styles.meta, styles.stepHint]}>{form.consequence}</Text>
      <View style={styles.stepReason}>
        <TextInput
          label={tp('purchasing.bill.voidReason')}
          value={form.reason}
          onChangeText={form.setReason}
          multiline
          maxLength={MAX_PURCHASING_NOTE}
          testID={`${testID}.reason`}
        />
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  stepValue: { ...type.bodyBold, color: color.text },
  stepHint: { marginTop: space.md },
  stepReason: { marginTop: space.lg },
  // The supplier wraps rather than squeezing; a stage chip that does not fit beside it moves under it.
  summaryTop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  number: { ...type.heading, color: color.text, flexShrink: 1 },
  meta: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  note: { ...type.body, color: color.text, marginTop: space.sm },
  // At the end of the card, as an action under its text sits (`InlineAction`): at the start, a wide
  // column leaves it alone on a row with most of the row empty.
  send: { marginTop: space.sm, alignItems: 'flex-end' },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm,
  },
  lineName: { ...type.body, color: color.text, flex: 1 },
  lineQty: { ...type.bodySm, color: color.textMuted, ...numeric },
  over: { color: color.warning },
  cancel: { marginTop: space['2xl'], alignItems: 'center' },
});
