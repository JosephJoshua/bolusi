/**
 * StockElsewhereSection: on a part, how many every other store holds now, read live, each with
 * "Minta" for whoever may ask a store for parts (elsewhere-view.tsx).
 */
import { border, color, numeric, space, Text, TextButton, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { Section } from '../../screen-kit/screens/views.js';
import { useStockElsewhere, type StockAsk } from '../elsewhere-view.js';
import { ti } from '../i18n.js';

export function StockElsewhereSection({
  part,
  onAsk,
  testID,
}: {
  readonly part: {
    readonly id: string;
    readonly name: string;
    readonly onHand: number;
    /** A Jasa keeps no stock: nothing to list or ask for. */
    readonly service: boolean;
  };
  /** Opens Minta barang filled for that store; absent where this place cannot open it. */
  readonly onAsk?: ((ask: StockAsk) => void) | undefined;
  readonly testID: string;
}): React.JSX.Element | null {
  const elsewhere = useStockElsewhere(part);
  if (!elsewhere.shown) return null;
  const { state } = elsewhere;
  const failed = state.kind === 'offline' || state.kind === 'unavailable';
  return (
    <Section
      title={ti('inventory.elsewhere.title')}
      action={
        failed ? (
          <TextButton
            label={ti('inventory.elsewhere.retry')}
            onPress={elsewhere.retry}
            testID={`${testID}.retry`}
          />
        ) : undefined
      }
      testID={testID}
    >
      {elsewhere.empty !== null ? (
        <Text style={styles.muted} testID={`${testID}.empty`}>
          {elsewhere.empty}
        </Text>
      ) : null}
      {state.kind === 'listed'
        ? state.stores.map((store, index) => (
            <View
              key={store.storeId}
              style={index === 0 ? styles.row : [styles.row, styles.divided]}
              testID={`${testID}.store.${store.storeId}`}
            >
              <Text style={styles.name}>{elsewhere.label(store)}</Text>
              <Text style={styles.count}>{elsewhere.value(store)}</Text>
              {elsewhere.asks && onAsk !== undefined ? (
                <TextButton
                  label={ti('inventory.elsewhere.ask')}
                  onPress={() => onAsk(elsewhere.askOf(store))}
                  edge="end"
                  testID={`${testID}.ask.${store.storeId}`}
                />
              ) : null}
            </View>
          ))
        : null}
    </Section>
  );
}

const styles = StyleSheet.create({
  muted: { ...type.bodySm, color: color.textMuted },
  // As Harga jual: the store on the left, its pieces on the right, a hairline between stores.
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm },
  divided: { borderTopWidth: border.hairline, borderTopColor: color.border },
  name: { ...type.body, fontWeight: '600', color: color.text, flex: 1 },
  count: { ...type.body, fontWeight: '600', color: color.text, ...numeric, flexShrink: 0 },
});
