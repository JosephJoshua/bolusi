/**
 * A key fact on a detail screen: a small label over its value, laid out two to a row by `FactGrid`
 * (the servisan's technician and due date, this phone's name and store). A fact can carry the one
 * action that changes it ("Ganti" for the technician): at the end of its label's line, so it never
 * wraps under the value onto a line of its own and the values side by side stay level. A `wide` fact
 * takes the whole row, whatever its length (a list one per line). Values wrap, never truncate; one
 * too long for one line in half the row ("Li-Po 5000 mAh, 15W wired") takes the whole row by itself.
 */
import { useCoachTarget } from '../coach.js';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { Text } from '../text.js';
import { Pressable, StyleSheet, View } from 'react-native';

import { textWidth } from '../text-width.js';
import { color, size, space, touch, type } from '../tokens.js';
import { useViewport } from '../viewport.js';

/** The grid's own width once it is laid out; until then a phone's content width. */
const GridWidth = createContext<number | null>(null);

/**
 * How far a TextButton (drawn `size.control` tall) reaches past a line of text it sits on: it takes
 * only the line's height in the layout, so a fact with an action is as tall as one without and the
 * values beside each other line up. Its touch area still reaches the floor through its own slop.
 */
const onLine = (lineHeight: number): number => -(size.control - lineHeight) / 2;

export interface FactProps {
  /** Already-localized. */
  readonly label: string;
  readonly value: string;
  readonly action?: ReactNode;
  /** The value stands for a record: it reads as a link, and pressing it opens the record. */
  readonly opens?:
    | { readonly label: string; readonly onPress: () => void; readonly testID?: string | undefined }
    | undefined;
  readonly wide?: boolean | undefined;
  /** Drawn under the value, e.g. a note that belongs to this fact. */
  readonly children?: ReactNode;
  readonly testID?: string | undefined;
}

const VALUE = { ...type.bodySm, fontWeight: '600' } as const;

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: space.md },
  fact: { width: '50%', paddingRight: space.sm },
  wide: { width: '100%', paddingRight: 0 },
  label: { ...type.caption, color: color.textMuted },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  labelAction: { marginVertical: onLine(type.caption.lineHeight) },
  // A wide fact has no column gap to keep: the TextButton's padding hangs past the edge instead.
  labelActionWide: { marginRight: -space.sm },
  value: { ...VALUE, color: color.text, flexShrink: 1 },
  link: { color: color.primary },
  // Its hit area hangs over the lines around it, so the value stays right under its label.
  opens: {
    alignSelf: 'flex-start',
    justifyContent: 'center',
    minHeight: touch.min,
    marginVertical: -(touch.min - type.bodySm.lineHeight) / 2,
  },
});

export function Fact({
  label,
  value,
  action,
  opens,
  wide = false,
  children,
  testID,
}: FactProps): React.JSX.Element {
  const { textScale, width } = useViewport();
  const half = (useContext(GridWidth) ?? width - 2 * space.lg) / 2 - space.sm;
  const coached = useCoachTarget(testID, { plain: true });
  const whole = wide || textWidth(value, VALUE, textScale) > half;
  return (
    <View ref={coached} collapsable={false} style={[styles.fact, whole ? styles.wide : null]}>
      {action === undefined || action === null ? (
        <Text style={styles.label}>{label}</Text>
      ) : (
        <View style={styles.labelRow}>
          <Text style={styles.label}>{label}</Text>
          {/* A TextButton's padding is hit area: its text lines up with the value's right edge. */}
          <View style={[styles.labelAction, whole ? styles.labelActionWide : null]}>{action}</View>
        </View>
      )}
      {opens === undefined ? (
        <Text style={styles.value} testID={testID} selectable>
          {value}
        </Text>
      ) : (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={opens.label}
          onPress={opens.onPress}
          style={styles.opens}
          testID={opens.testID}
        >
          <Text style={[styles.value, styles.link]} testID={testID}>
            {value}
          </Text>
        </Pressable>
      )}
      {children}
    </View>
  );
}

export function FactGrid({ children }: { readonly children: ReactNode }): React.JSX.Element {
  const [width, setWidth] = useState<number | null>(null);
  return (
    <GridWidth.Provider value={width}>
      <View style={styles.grid} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
        {children}
      </View>
    </GridWidth.Provider>
  );
}
