/**
 * "Kirim ke kasir" on the phone: the cashier's list of what waits to be paid, and for a salesperson
 * the order just sent, how far it got, and today's others. The rules live in counter-order-flow.tsx.
 */
import { formatMoney, formatNumber, t } from '@bolusi/i18n';
import {
  AmountRow,
  Banner,
  border,
  color,
  Icon,
  ListRow,
  numeric,
  OutcomeState,
  radius,
  Rows,
  Sheet,
  size,
  space,
  Text,
  TextButton,
  touch,
  type,
} from '@bolusi/ui';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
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

/** Over Jual's list: how many orders wait for the cashier, or were sent today, opening them. */
export function CounterOrdersLine({
  waiting,
  sent,
  onOpenWaiting,
  onOpenSent,
  testID,
}: {
  readonly waiting: readonly CounterOrderRow[];
  readonly sent: readonly SentOrder[];
  readonly onOpenWaiting: () => void;
  readonly onOpenSent: () => void;
  readonly testID: string;
}): React.JSX.Element | null {
  const own = waiting.length === 0;
  const count = own ? sent.length : waiting.length;
  if (count === 0) return null;
  const label = tsales(own ? 'sales.counterOrder.sentCount' : 'sales.counterOrder.waitingCount', {
    count: formatNumber(count),
  });
  return (
    <Pressable
      onPress={own ? onOpenSent : onOpenWaiting}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.line,
        own ? null : styles.waiting,
        pressed ? styles.pressed : null,
      ]}
      testID={`${testID}.${own ? 'sentOpen' : 'waitingOpen'}`}
    >
      <Icon name="bill" size={size.iconInline} color={own ? color.textMuted : color.info} />
      <Text style={styles.lineText}>{label}</Text>
      <Icon name="chevron" size={size.iconInline} color={color.textMuted} />
    </Pressable>
  );
}

/** "Menunggu bayar": whoever came first is first; a tap fills the cart and goes on to pay. */
export function WaitingOrdersStep({
  chrome,
  sale,
  orders,
  onBack,
  onTaken,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly sale: Sale;
  readonly orders: readonly CounterOrderRow[];
  readonly onBack: () => void;
  readonly onTaken: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const open = useOpenOrder(sale);
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.counterOrder.waiting')}
      dirty={false}
      onBack={onBack}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      {orders.length === 0 ? (
        <Text style={styles.muted} testID={`${testID}.none`}>
          {tsales('sales.counterOrder.none')}
        </Text>
      ) : (
        <Rows>
          {orders.map((order) => {
            const taken = orderTaken(order);
            const { title, from } = orderTitle(order);
            return (
              <AmountRow
                key={order.id}
                label={title}
                named
                value={order.total}
                detail={from === null ? orderHolds(order) : `${from}\n${orderHolds(order)}`}
                detailWide
                flag={taken === null ? null : { text: taken, tone: 'warning' }}
                onPress={() => {
                  if (open(order)) onTaken();
                }}
                testID={`${testID}.${order.id}`}
              />
            );
          })}
        </Rows>
      )}
    </FlowScreen>
  );
}

/** "Terkirim ke kasir": what this salesperson sent today, each with how far it got. */
export function SentOrdersStep({
  chrome,
  orders,
  onBack,
  onOpen,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly orders: readonly SentOrder[];
  readonly onBack: () => void;
  readonly onOpen: (orderId: string) => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.counterOrder.sentTitle')}
      dirty={false}
      onBack={onBack}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <Rows>
        {orders.map((order) => {
          const { title, tone } = sentCopy(order);
          return (
            <AmountRow
              key={order.id}
              label={sentWhen(order)}
              named
              value={order.total}
              detail={orderHolds(order)}
              detailWide
              flag={{ text: title, tone: tone === 'warning' ? 'warning' : 'text' }}
              onPress={() => onOpen(order.id)}
              testID={`${testID}.${order.id}`}
            />
          );
        })}
      </Rows>
    </FlowScreen>
  );
}

/** One order this salesperson sent: how far it got, and what is in it for the cashier to read. */
export function SentOrderStep({
  chrome,
  sale,
  orderId,
  orders,
  onDone,
  onChange,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly sale: Sale;
  readonly orderId: string;
  readonly orders: readonly SentOrder[];
  readonly onDone: () => void;
  /** Its goods are back in the cart. */
  readonly onChange: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const steps = useSentOrderSteps(sale);
  const order = orders.find((one) => one.id === orderId);
  const { typed, change } = sentSteps(order);
  const markTyped = (): void => {
    if (order !== undefined) steps.typed(order, onDone);
  };
  const copy = order === undefined ? null : sentCopy(order);
  return (
    <FlowScreen
      chrome={chrome}
      // Not "sent": the screen below says how far it got.
      title={tsales('sales.counterOrder.send')}
      dirty={false}
      onBack={onDone}
      primaryLabel={tsales(
        typed === 'primary' ? 'sales.counterOrder.typed' : 'sales.counterOrder.new',
      )}
      onPrimary={typed === 'primary' ? markTyped : onDone}
      secondary={
        typed === 'secondary'
          ? {
              label: tsales('sales.counterOrder.typed'),
              onPress: markTyped,
              testID: `${testID}.typed`,
            }
          : change && order !== undefined
            ? {
                label: tsales('sales.counterOrder.change'),
                onPress: () => steps.change(order, onChange),
                testID: `${testID}.change`,
              }
            : undefined
      }
      busy={steps.runner.busy}
      errorCode={steps.runner.errorCode}
      onClearError={steps.runner.clearError}
      testID={testID}
    >
      {order === undefined || copy === null ? null : (
        <>
          <OutcomeState
            // Each state lands anew, so an order that arrives is seen to.
            key={order.state}
            tone={copy.tone}
            icon={
              copy.tone === 'success' ? 'success' : copy.tone === 'warning' ? 'warning' : 'clock'
            }
            title={copy.title}
            message={copy.message}
            testID={`${testID}.state`}
          />
          <View style={styles.goods}>
            {order.customer === null ? null : (
              <Text style={styles.buyer}>{order.customer.name}</Text>
            )}
            <Rows>
              {order.lines.map((line) => (
                <AmountRow
                  key={line.itemId}
                  label={line.name}
                  value={line.qty * line.unitPrice}
                  detail={tsales('sales.receipt.lineDetail', {
                    qty: formatNumber(line.qty),
                    price: formatMoney(line.unitPrice),
                  })}
                  testID={`${testID}.line.${line.itemId}`}
                />
              ))}
            </Rows>
            <View style={styles.total}>
              <Text style={styles.totalLabel}>{tsales('sales.checkout.total')}</Text>
              <Text style={styles.totalAmount} testID={`${testID}.total`}>
                {formatMoney(order.total)}
              </Text>
            </View>
          </View>
        </>
      )}
    </FlowScreen>
  );
}

/** Over a cart filled from an order: whose it is, and the way to put it back on the list. */
export function OrderBanner({
  sale,
  onGiveBack,
  testID,
}: {
  readonly sale: Sale;
  readonly onGiveBack: () => void;
  readonly testID: string;
}): React.JSX.Element | null {
  const banner = sale.order === null ? null : orderBanner(sale.order);
  if (banner === null) return null;
  return (
    <View style={styles.banner}>
      <Banner
        variant={banner.tone}
        message={banner.message}
        footer={
          sale.locked ? undefined : (
            <TextButton
              label={tsales(
                banner.tone === 'info' ? 'sales.counterOrder.giveBack' : 'sales.counterOrder.letGo',
              )}
              onPress={onGiveBack}
              edge="start"
              testID={`${testID}.giveBack`}
            />
          )
        }
        testID={`${testID}.orderFrom`}
      />
    </View>
  );
}

/** "Dilayani oleh": who a sale rung up by hand counts for, where the store has salespeople. */
export function ServedByLine({
  sale,
  onPick,
  testID,
}: {
  readonly sale: Sale;
  readonly onPick: () => void;
  readonly testID: string;
}): React.JSX.Element | null {
  const served = useServedBy(sale);
  if (served === null) return null;
  const { name } = served;
  return (
    <Pressable
      onPress={onPick}
      disabled={sale.locked}
      accessibilityRole="button"
      accessibilityLabel={`${tsales('sales.counterOrder.servedBy')}: ${name}`}
      style={({ pressed }) => [styles.line, styles.servedLine, pressed ? styles.pressed : null]}
      testID={testID}
    >
      <Icon name="staff" size={size.iconInline} color={color.textMuted} />
      <View style={styles.served}>
        <Text style={styles.servedLabel}>{tsales('sales.counterOrder.servedBy')}</Text>
        <Text style={styles.servedName}>{name}</Text>
      </View>
      <Text style={styles.lineAction}>{tsales('sales.sell.changeCustomer')}</Text>
    </Pressable>
  );
}

export function ServedBySheet({
  sale,
  onClose,
  testID,
}: {
  readonly sale: Sale;
  readonly onClose: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const people = useServedBy(sale)?.people ?? [];
  const pick = (userId: string | null): void => {
    sale.setServedBy(userId);
    onClose();
  };
  return (
    <Sheet
      title={tsales('sales.counterOrder.servedBy')}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      testID={testID}
    >
      <Rows>
        <ListRow
          primaryText={tsales('sales.counterOrder.servedBySelf')}
          selected={sale.servedBy === null}
          onPress={() => pick(null)}
          testID={`${testID}.self`}
        />
        {people.map((person) => (
          <ListRow
            key={person.id}
            primaryText={person.name}
            selected={sale.servedBy === person.id}
            onPress={() => pick(person.id)}
            testID={`${testID}.${person.id}`}
          />
        ))}
      </Rows>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: touch.min,
    paddingVertical: space.xs,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surface,
  },
  waiting: { backgroundColor: color.infoBg, borderColor: color.infoBg },
  lineText: { ...type.bodySm, flex: 1, fontWeight: '600', color: color.text },
  lineAction: { ...type.bodySm, fontWeight: '600', color: color.primary },
  servedLine: { marginTop: space.lg },
  served: { flex: 1 },
  servedLabel: { ...type.caption, color: color.textMuted },
  servedName: { ...type.bodySm, fontWeight: '600', color: color.text },
  pressed: { opacity: 0.7 },
  banner: { marginBottom: space.md },
  muted: { ...type.body, color: color.textMuted, marginTop: space.md },
  goods: { marginTop: space.xl },
  buyer: { ...type.heading, color: color.text, marginBottom: space.xs },
  total: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: space.sm,
    borderTopWidth: border.hairline,
    borderTopColor: color.border,
    paddingTop: space.md,
  },
  totalLabel: { ...type.body, fontWeight: '600', color: color.text },
  totalAmount: { ...type.title, color: color.text, ...numeric },
});
