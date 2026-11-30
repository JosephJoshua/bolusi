/**
 * One record in a phone list of records (orders, bills, returns, transfers, stock counts): who or
 * what it is with its amount beside it, where it stands as a chip on its own line under that, then
 * how far it got and the line that finds it (its number and date). Every such list draws its rows
 * with this, so the chip never sits beside the title on one list and under it on the next.
 */
import { Chip, Text, ValueText, color, space, touch, type } from '@bolusi/ui';
import type { ComponentProps, ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

export interface RecordRowProps {
  /** Who or what the record is: the supplier, the other store, what was counted. */
  readonly title: string;
  /** Beside the title, on its right: the record's amount. */
  readonly trailing?: ReactNode;
  /** Read aloud for the trailing amount ("Sisa Rp 540.000"). */
  readonly spoken?: string | undefined;
  /** Where it stands; left out where the list's view already says it. */
  readonly chip: Pick<ComponentProps<typeof Chip>, 'label' | 'icon' | 'tone'> | null;
  /** How far it got ("4/9 diterima"). */
  readonly details?: string | null | undefined;
  /** The line that finds it: its number and date. */
  readonly meta: string;
  /** Open beside the list on a wide screen. */
  readonly selected: boolean;
  readonly onPress: () => void;
  readonly testID: string;
}

export function RecordRow({
  title,
  trailing,
  chip,
  details = null,
  meta,
  selected,
  onPress,
  testID,
  spoken,
}: RecordRowProps): React.JSX.Element {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={[title, spoken ?? null, chip?.label ?? null, details, meta]
        .filter((part): part is string => part !== null && part !== '')
        .join(', ')}
      accessibilityState={{ selected }}
      onPress={onPress}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? color.surfaceAlt : selected ? color.infoBg : color.surface },
      ]}
    >
      <View style={styles.top}>
        <ValueText lines={2} style={styles.title}>
          {title}
        </ValueText>
        {trailing}
      </View>
      {chip === null ? null : (
        <View style={styles.chipLine}>
          <Chip label={chip.label} icon={chip.icon} tone={chip.tone} />
        </View>
      )}
      {details === null ? null : <Text style={styles.details}>{details}</Text>}
      <Text style={styles.meta}>{meta}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: touch.rowMin,
    marginHorizontal: -space.lg,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    gap: space.xs,
  },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  title: { ...type.bodyBold, color: color.text, flex: 1 },
  chipLine: { flexDirection: 'row' },
  details: { ...type.bodySm, color: color.text },
  meta: { ...type.caption, color: color.textMuted },
});
