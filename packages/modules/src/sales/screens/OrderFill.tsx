/**
 * "Isi dari pesan" on the phone: paste a buyer's WhatsApp message or pick chat screenshots, the
 * server's AI reads the order, and each line shows the item it was matched to. A line is changed
 * or left out with a tap; the lines go in the cart together. The rules live in `useOrderFill`.
 */
import { t } from '@bolusi/i18n';
import {
  color,
  Icon,
  ListRow,
  Rows,
  SearchField,
  space,
  Text,
  TextButton,
  TextInput,
  type,
  ValueText,
} from '@bolusi/ui';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { ti } from '../../inventory/i18n.js';
import { useSettledValue } from '../../screen-kit/index.js';
import { QuantityStepper } from '../../screen-kit/screens/quantity-stepper.js';
import { FlowScreen, Section, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { MAX_SALE_QTY } from '../constants.js';
import { overStock, pickStock } from '../pick-stock.js';
import { tsales } from '../i18n.js';
import {
  orderApplyLabel,
  orderLineMissing,
  orderNote,
  orderFillStatus,
  orderSaidText,
  useOrderItemSearch,
  type OrderFill,
  type OrderFillLine,
} from '../order-fill.js';
import type { CartPick } from '../sale.js';

export function OrderFillStep({
  chrome,
  fill,
  onDone,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly fill: OrderFill;
  /** Back to the list, the cart filled or not. */
  readonly onDone: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const [picking, setPicking] = useState<OrderFillLine | null>(null);
  if (picking !== null) {
    return (
      <PickItemStep
        chrome={chrome}
        line={picking}
        onPick={(pick) => {
          fill.choose(picking.key, pick);
          setPicking(null);
        }}
        onBack={() => setPicking(null)}
        testID={`${testID}.pick`}
      />
    );
  }
  const status = orderFillStatus(fill);
  // Nothing read yet from a typed message: reading it is the step, not filling the cart.
  const readFirst = fill.lines.length === 0 && fill.text.trim() !== '' && fill.textStage !== 'read';
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.order.title')}
      dirty={false}
      onBack={onDone}
      primaryLabel={readFirst ? tsales('sales.order.read') : orderApplyLabel(fill)}
      onPrimary={
        readFirst
          ? fill.readText
          : () => {
              fill.apply();
              onDone();
            }
      }
      primaryDisabled={readFirst ? fill.textStage === 'reading' : !fill.canApply}
      primaryHint={
        fill.lines.length === 0 && fill.text.trim() === '' ? tsales('sales.order.start') : undefined
      }
      // Lines that go in past stock, said over the button so none goes in unseen.
      question={orderNote(fill) ?? undefined}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <View testID={`${testID}.message`}>
        <TextInput
          label={tsales('sales.order.message')}
          value={fill.text}
          onChangeText={fill.setText}
          placeholder={tsales('sales.order.placeholder')}
          multiline
          maxLength={4000}
          autoCorrect={false}
          testID={`${testID}.text`}
        />
        {/* Reading the message is the bottom button until it is read (as on the PC); a screenshot
            reads itself once picked. */}
        {fill.shots === null ? null : (
          <View style={styles.actions}>
            <TextButton
              label={tsales('sales.order.shot')}
              icon="photos"
              edge="start"
              onPress={fill.shots.pick}
              testID={`${testID}.shot`}
            />
          </View>
        )}
        {fill.shots === null || fill.shots.pages.length === 0 ? null : (
          <View style={styles.shots}>
            {fill.shots.pages.map((page, i) => (
              <View
                key={page.mediaId}
                style={styles.shot}
                testID={`${testID}.shot.${String(i + 1)}`}
              >
                {page.stage === 'reading' ? (
                  <ActivityIndicator size="small" color={color.primary} />
                ) : (
                  <Icon name="photos" size={18} color={color.textMuted} />
                )}
                <Text style={styles.shotText}>
                  {tsales('sales.order.shotNumber', { number: i + 1 })}
                </Text>
                <TextButton
                  label={tsales('sales.checkout.remove')}
                  accessibilityLabel={tsales('sales.order.removeShot', { number: i + 1 })}
                  tone="danger"
                  onPress={() => fill.shots?.remove(page.mediaId)}
                  testID={`${testID}.shot.${String(i + 1)}.remove`}
                />
              </View>
            ))}
          </View>
        )}
        {status.text === null ? null : (
          <View style={styles.status}>
            <Text
              style={status.problem ? styles.problem : styles.muted}
              testID={`${testID}.status`}
            >
              {status.text}
            </Text>
            {status.again === null ? null : (
              <TextButton
                label={tsales('sales.order.again')}
                onPress={status.again}
                edge="end"
                testID={`${testID}.again`}
              />
            )}
          </View>
        )}
      </View>
      {fill.lines.length === 0 ? null : (
        <Section title={tsales('sales.order.lines')} testID={`${testID}.lines`}>
          <Rows>
            {fill.lines.map((line) => (
              <OrderLineRow
                key={line.key}
                line={line}
                fill={fill}
                onChange={() => setPicking(line)}
                testID={`${testID}.line.${line.key}`}
              />
            ))}
          </Rows>
        </Section>
      )}
    </FlowScreen>
  );
}

/** One read line: the item it goes in as, the buyer's words, how many, and the way to change it. */
function OrderLineRow({
  line,
  fill,
  onChange,
  testID,
}: {
  readonly line: OrderFillLine;
  readonly fill: OrderFill;
  readonly onChange: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const name = line.pick?.name ?? orderLineMissing(line);
  const learned = line.found === 'learned' && !line.byHand;
  return (
    <View style={styles.line} testID={testID}>
      <ValueText
        lines={3}
        style={line.pick === null ? styles.lineMissing : styles.lineName}
        testID={`${testID}.name`}
      >
        {name}
      </ValueText>
      <View style={styles.saidRow}>
        <View style={styles.names}>
          <ValueText lines={3} style={styles.details}>
            {orderSaidText(line)}
          </ValueText>
          {learned ? (
            <Text style={styles.learned} testID={`${testID}.learned`}>
              {tsales('sales.order.learned')}
            </Text>
          ) : null}
        </View>
        <TextButton
          label={tsales(line.pick === null ? 'sales.order.pick' : 'sales.order.change')}
          accessibilityLabel={tsales('sales.order.pickFor', { said: line.said })}
          onPress={onChange}
          edge="end"
          testID={`${testID}.change`}
        />
      </View>
      {line.pick === null ? null : (
        // Stock and how many on one row: the count sits by the number it is checked against.
        <View style={styles.qtyRow}>
          {overStock({ qty: line.qty, onHand: line.pick.onHand }) ? (
            <Text style={[styles.overStock, styles.stock]} testID={`${testID}.overStock`}>
              {tsales('sales.order.overStock', { stock: pickStock(line.pick.onHand) })}
            </Text>
          ) : (
            <Text style={[styles.details, styles.stock]}>{pickStock(line.pick.onHand)}</Text>
          )}
          <QuantityStepper
            label={tsales('sales.order.qtyOf', { said: line.said })}
            labelShown={false}
            value={line.qty}
            onChange={(qty) => fill.setQty(line.key, qty)}
            min={1}
            max={MAX_SALE_QTY}
            decreaseLabel={ti('inventory.stepper.decrease')}
            increaseLabel={ti('inventory.stepper.increase')}
            testID={`${testID}.qty`}
          />
        </View>
      )}
    </View>
  );
}

/** The item a line goes in as: the stock list searched from the buyer's words, or none. */
function PickItemStep({
  chrome,
  line,
  onPick,
  onBack,
  testID,
}: {
  readonly chrome: ScreenChrome;
  readonly line: OrderFillLine;
  readonly onPick: (pick: CartPick | null) => void;
  readonly onBack: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const search = useOrderItemSearch();
  const [text, setText] = useState(
    line.colour === null ? line.said : `${line.said} ${line.colour}`,
  );
  const settled = useSettledValue(text.trim());
  const [found, setFound] = useState<readonly CartPick[]>([]);
  useEffect(() => {
    let live = true;
    void search(settled).then(
      (rows) => {
        if (live) setFound(rows);
      },
      () => {
        if (live) setFound([]);
      },
    );
    return () => {
      live = false;
    };
  }, [search, settled]);
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.order.pick')}
      dirty={false}
      onBack={onBack}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <Text style={styles.details}>{orderSaidText(line)}</Text>
      <View style={styles.search}>
        <SearchField
          placeholder={tsales('sales.sell.search')}
          accessibilityLabel={t('core.action.search')}
          clearLabel={t('core.action.clearSearch')}
          value={text}
          onChangeText={setText}
          testID={`${testID}.search`}
        />
      </View>
      <Rows style={styles.bleed}>
        {found.map((pick) => (
          <ListRow
            key={pick.itemId}
            primaryText={pick.name}
            item
            secondaryText={pickStock(pick.onHand)}
            selected={line.pick?.itemId === pick.itemId}
            onPress={() => onPick(pick)}
            testID={`${testID}.item.${pick.itemId}`}
          />
        ))}
        {found.length === 0 ? <Text style={styles.muted}>{t('core.status.noMatches')}</Text> : null}
        {line.pick === null ? null : (
          <ListRow
            primaryText={tsales('sales.order.leaveOut')}
            selected={false}
            onPress={() => onPick(null)}
            testID={`${testID}.leaveOut`}
          />
        )}
      </Rows>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  // Choice rows reach through the gutter, so their text sits on the column's edge.
  bleed: { marginHorizontal: -space.lg },
  actions: { flexDirection: 'row', marginTop: space.sm },
  shots: { marginTop: space.md, gap: space.xs },
  shot: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  shotText: { ...type.body, color: color.text, flex: 1 },
  status: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    marginTop: space.md,
  },
  problem: { ...type.bodySm, color: color.warning, flexShrink: 1 },
  muted: { ...type.bodySm, color: color.textMuted, flexShrink: 1 },
  line: { paddingVertical: space.md, gap: space.sm },
  saidRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  names: { flex: 1, gap: space.xs },
  // At a large font the count goes under a long stock line, at the end, never past the edge.
  qtyRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: space.md,
  },
  stock: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto' },
  lineName: { ...type.bodySm, fontWeight: '600', color: color.text },
  lineMissing: { ...type.body, color: color.warning, fontWeight: '600' },
  details: { ...type.bodySm, color: color.textMuted },
  overStock: { ...type.bodySm, color: color.warning },
  learned: { ...type.bodySm, color: color.success },
  search: { marginVertical: space.md },
});
