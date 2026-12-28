/**
 * SwitchRow — a setting that is on or off, as on iOS and Android settings screens: the label on the
 * left, a switch on the right, and the whole row toggles it. For a choice between two named things
 * use SegmentedControl; for picking items in a group use ToggleChip.
 */
import { Text } from '../text.js';
import { Pressable, Switch, StyleSheet, useWindowDimensions, View } from 'react-native';

import { color, space, touch, type } from '../tokens.js';

export interface SwitchRowProps {
  /** Already-localized. */
  readonly label: string;
  /** The label names a record in a list, over its details: bold. */
  readonly emphasis?: boolean | undefined;
  /** Already-localized, under the label (what the setting does, or why it is off). */
  readonly caption?: string | undefined;
  /**
   * Already-localized warning word ("Berisiko") that starts the caption in the warning colour and
   * weight: every risky row marks it in the same place, at the same height as the rest, and the word
   * carries it without colour.
   */
  readonly warning?: string | undefined;
  readonly value: boolean;
  readonly onValueChange: (value: boolean) => void;
  readonly testID?: string | undefined;
}

// react-native-web paints an "on" thumb in its own teal unless given `activeThumbColor`, a prop
// RN's types don't know.
const WEB_THUMB = { activeThumbColor: color.surface } as object;

/**
 * The switch's column: as wide as the widest platform switch (iOS, 51), each switch at its end, so
 * every switch in a list shares one right edge. Only the label stops short of it: the caption under
 * it has the row's whole width, so it does not wrap for a switch that is not beside it.
 */
const SWITCH_SLOT = 52;

const styles = StyleSheet.create({
  row: { minHeight: touch.rowMin, justifyContent: 'center', paddingVertical: space.sm },
  // The switch sits on the title's first line, not halfway down a title or caption that wraps.
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  label: { ...type.bodySm, color: color.text, flex: 1 },
  emphasis: { fontWeight: '700' },
  slot: { width: SWITCH_SLOT, alignItems: 'flex-end', justifyContent: 'center' },
  warning: { color: color.warning, fontWeight: '600' },
  caption: {
    ...type.caption,
    color: color.textMuted,
    marginTop: space.xs,
  },
});

export function SwitchRow({
  label,
  emphasis = false,
  caption,
  warning,
  value,
  onValueChange,
  testID = 'ui.switchRow',
}: SwitchRowProps): React.JSX.Element {
  // The title's first line at the system font size, so the switch centres on it.
  const { fontScale } = useWindowDimensions();
  const firstLine = { height: type.bodySm.lineHeight * fontScale };
  return (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityLabel={warning === undefined ? label : `${label}, ${warning}`}
      accessibilityHint={caption}
      accessibilityState={{ checked: value }}
      onPress={() => onValueChange(!value)}
      style={styles.row}
    >
      <View style={styles.top}>
        <Text style={[styles.label, emphasis ? styles.emphasis : null]}>{label}</Text>
        {/* The row is the control; the switch only shows the state, so it takes no touches itself. */}
        <View
          style={[styles.slot, firstLine]}
          pointerEvents="none"
          importantForAccessibility="no-hide-descendants"
        >
          <Switch
            testID={`${testID}.switch`}
            value={value}
            trackColor={{ false: color.border, true: color.primary }}
            thumbColor={color.surface}
            ios_backgroundColor={color.border}
            {...WEB_THUMB}
          />
        </View>
      </View>
      {caption === undefined ? null : (
        <Text style={styles.caption} testID={`${testID}.caption`}>
          {warning === undefined ? null : (
            <Text style={styles.warning} testID={`${testID}.warning`}>
              {`${warning} · `}
            </Text>
          )}
          {caption}
        </Text>
      )}
    </Pressable>
  );
}
