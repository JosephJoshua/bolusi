/**
 * AddStepper: puts an item from a list in the cart and takes it out again, in one place. A plus
 * while there is none; with some, minus, the count and plus. The last one's minus is a bin, so it
 * says the item leaves. The buttons stand where they stood whatever the count, and neither is ever
 * hidden behind the next step. A count to type is `QuantityStepper`'s.
 */
import { Animated, Pressable, StyleSheet, View } from 'react-native';

import { usePop } from '../motion.js';
import { Text } from '../text.js';
import { border, color, numeric, radius, size, space, touch, type } from '../tokens.js';
import { Icon } from './Icon.js';

export interface AddStepperProps {
  readonly count: number;
  /** The count as shown, already formatted. */
  readonly countText: string;
  readonly onAdd: () => void;
  readonly onTakeOne: () => void;
  /** Already-localized accessible names, naming the item ("Tambah Lem B7000"). */
  readonly addLabel: string;
  readonly takeOneLabel: string;
  readonly testID?: string | undefined;
}

const HIT = (touch.min - size.control) / 2;
const HIT_SLOP = { top: HIT, bottom: HIT, left: HIT, right: HIT } as const;

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: space.xs },
  button: {
    width: size.control,
    height: size.control,
    borderRadius: radius.full,
    borderWidth: border.hairline,
    borderColor: color.primary,
    backgroundColor: color.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  takeOne: { borderColor: color.border },
  pressed: { opacity: 0.7 },
  count: { minWidth: size.control, alignItems: 'center' },
  countText: { ...type.bodyBold, ...numeric, color: color.text, textAlign: 'center' },
});

/** The count lands with a small pop each time it changes: mounted anew for every count. */
function Count({ text, testID }: { readonly text: string; readonly testID: string }) {
  const pop = usePop();
  return (
    <Animated.View style={[styles.count, pop]}>
      <Text style={styles.countText} accessibilityLiveRegion="polite" testID={testID}>
        {text}
      </Text>
    </Animated.View>
  );
}

export function AddStepper({
  count,
  countText,
  onAdd,
  onTakeOne,
  addLabel,
  takeOneLabel,
  testID = 'ui.addStepper',
}: AddStepperProps): React.JSX.Element {
  return (
    <View style={styles.row} testID={testID}>
      {count === 0 ? null : (
        <>
          <Pressable
            onPress={onTakeOne}
            accessibilityRole="button"
            accessibilityLabel={takeOneLabel}
            hitSlop={HIT_SLOP}
            style={({ pressed }) => [styles.button, styles.takeOne, pressed && styles.pressed]}
            testID={`${testID}.takeOne`}
          >
            <Icon
              name={count === 1 ? 'discard' : 'decrease'}
              size={size.iconInline}
              color={count === 1 ? color.danger : color.text}
            />
          </Pressable>
          <Count key={countText} text={countText} testID={`${testID}.count`} />
        </>
      )}
      <Pressable
        onPress={onAdd}
        accessibilityRole="button"
        accessibilityLabel={addLabel}
        hitSlop={HIT_SLOP}
        style={({ pressed }) => [styles.button, pressed && styles.pressed]}
        testID={`${testID}.add`}
      >
        <Icon name="add" size={size.iconInline} color={color.primary} />
      </Pressable>
    </View>
  );
}
