/**
 * One record in a phone list of records (orders, bills, returns, transfers, stock counts): who or
 * what it is with its amount beside it, where it stands as a chip on its own line under that, then
 * how far it got (words, then a bar) and the line that finds it (its number and date). Every such list draws its rows
 * with this, so the chip never sits beside the title on one list and under it on the next.
 */
import {
  Chip,
  Progress,
  STACK_AMOUNT_SCALE,
  Text,
  ValueText,
  color,
  space,
  touch,
  type,
  useViewport,
  CoachedPressable,
} from '@bolusi/ui';
import type { ComponentProps, ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

export interface RecordRowProps {
  /** Who or what the record is: the supplier, the other store, what was counted. */
  readonly title: string;
  /** Beside the title, on its right: the record's amount. */
  readonly trailing?: ReactNode;
  /**
   * What the amount is, when the list does not say ("Titipan"): under it, beside the details, so a
   * row with one keeps the spacing of a row without.
   */
  readonly trailingNote?: string | undefined;
  /** Read aloud for the trailing amount ("Sisa Rp 540.000"). */
  readonly spoken?: string | undefined;
  /** Where it stands; left out where the list's view already says it. */
  readonly chip: Pick<ComponentProps<typeof Chip>, 'label' | 'icon' | 'tone'> | null;
  /** What it holds or how it stands, in words ("2 barang", "Jatuh tempo 02/08/2026"). */
  readonly details?: string | null | undefined;
  /** How far it got, as a bar after the words ("4/9 diterima"). */
  readonly progress?:
    Pick<ComponentProps<typeof Progress>, 'done' | 'total' | 'unit' | 'label'> | null | undefined;
  /** The line that finds it: its number and date. */
  readonly meta: string;
  /** The one move on the record, at the end of its last line: a compact button. */
  readonly action?: ReactNode;
  /** Open beside the list on a wide screen. */
  readonly selected: boolean;
  readonly onPress: () => void;
  readonly testID: string;
}

export function RecordRow({
  title,
  trailing,
  trailingNote,
  chip,
  details = null,
  progress = null,
  meta,
  action,
  selected,
  onPress,
  testID,
  spoken,
}: RecordRowProps): React.JSX.Element {
  const { textScale } = useViewport();
  const stacked = trailing !== undefined && textScale >= STACK_AMOUNT_SCALE;
  return (
    <CoachedPressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={[
        title,
        spoken ?? null,
        chip?.label ?? null,
        details,
        progress?.label ?? null,
        meta,
      ]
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
      {/* At a very large font the title takes the row's width and what trails it (an amount)
          sits under it at the end, as on every money row; beside it the title was cut short. */}
      <View style={[styles.top, stacked && styles.topStacked]}>
        <ValueText lines={2} style={[styles.title, stacked && styles.titleStacked]}>
          {title}
        </ValueText>
        {trailing}
      </View>
      {chip === null ? null : (
        <View style={styles.chipLine}>
          <Chip label={chip.label} icon={chip.icon} tone={chip.tone} />
        </View>
      )}
      {/* A short detail and the row's small print share a line; each wraps whole when they do not fit. */}
      <View style={[styles.under, action === undefined ? null : styles.underAction]}>
        <View style={styles.detailLine}>
          {details === null ? null : <Text style={styles.details}>{details}</Text>}
          {progress === null ? null : <Progress {...progress} testID={`${testID}.progress`} />}
          {progress === null ? <Text style={styles.meta}>{meta}</Text> : null}
        </View>
        {trailingNote === undefined ? null : <Text style={styles.meta}>{trailingNote}</Text>}
        {action}
      </View>
      {progress === null ? null : <Text style={styles.meta}>{meta}</Text>}
    </CoachedPressable>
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
  topStacked: { flexDirection: 'column', alignItems: 'flex-end', gap: space.xs },
  titleStacked: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', alignSelf: 'stretch' },
  title: { ...type.name, color: color.text, flex: 1 },
  chipLine: { flexDirection: 'row' },
  // The words and what follows them share a line while they fit, and stand under each other when not.
  under: { flexDirection: 'row', alignItems: 'flex-start', columnGap: space.md },
  // A button needs more room from the chip above it than words do.
  underAction: { alignItems: 'center', marginTop: space.xs },
  detailLine: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space.md,
    rowGap: space.xs,
  },
  details: { ...type.bodySm, color: color.text },
  meta: { ...type.caption, color: color.textMuted },
});
