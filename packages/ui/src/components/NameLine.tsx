/**
 * NameLine — the name of an item in a list or a form, with what belongs to it on the right (its
 * price, its stock, how many). A name like "Baterai Samsung Galaxy A10s/A20s Original" is long and
 * tells two items apart, so it is never squeezed into the room its price leaves: beside each other
 * while both fit on one line, else the name has the row's whole width and the rest goes on the line
 * under it, beside the item's details. `AmountRow` does the same for a label and its amount.
 */
import { Children, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Text, ValueText } from '../text.js';
import { textWidth } from '../text-width.js';
import { color, space, type } from '../tokens.js';
import { useViewport } from '../viewport.js';

export interface NameLineProps {
  readonly name: string;
  /** More of the name in the same line of text ("· Rusak"). */
  readonly suffix?: ReactNode;
  /**
   * `warning`: something is wrong with what it names, never told by the colour alone. `muted`: it
   * steps back from the rows that open.
   */
  readonly tone?: 'warning' | 'muted' | undefined;
  /** The most lines a name someone typed takes before it is cut; whole when left out. */
  readonly lines?: number | undefined;
  /** At the end of the line. It never shrinks. */
  readonly end?: ReactNode;
  /**
   * `under`: the end always stands on the line under the name, so every row of a list reads alike
   * whatever the length of its name.
   */
  readonly endAt?: 'fit' | 'under' | undefined;
  /** The details under the name. */
  readonly children?: ReactNode;
  readonly testID?: string | undefined;
}

const NAME = { ...type.bodySm, fontWeight: '600' } as const;

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'flex-start', columnGap: space.md },
  words: { flex: 1, minWidth: 0 },
  end: { flexShrink: 0, maxWidth: '100%' },
  name: { ...NAME, color: color.text },
  warning: { color: color.warning },
  muted: { color: color.textMuted },
});

/**
 * Whether a name `wide` on one line stands beside its amount, which leaves it `room` of the `row`.
 * One that needs two lines on the whole row too keeps the amount beside them when nothing stands
 * under it (`alone`): on a line of its own the amount would only make the row taller.
 */
export function besideName(wide: number, row: number, room: number, alone: boolean): boolean {
  // Lines break between words, so two of them never fill whole.
  return wide <= room || (alone && wide > row && wide <= 1.7 * room);
}

export function NameLine({
  name,
  suffix,
  tone,
  lines,
  end,
  endAt = 'fit',
  children,
  testID,
}: NameLineProps): React.JSX.Element {
  const { textScale, width } = useViewport();
  const [row, setRow] = useState(width - 2 * space.lg);
  const [endWidth, setEndWidth] = useState(0);
  const none = end === undefined || end === null || end === false;
  const nameStyle = [styles.name, tone === undefined ? null : styles[tone]];
  const words =
    lines === undefined ? (
      <Text style={nameStyle} testID={testID}>
        {name}
        {suffix}
      </Text>
    ) : (
      <ValueText lines={lines} style={nameStyle} testID={testID}>
        {name}
      </ValueText>
    );
  const alone = Children.toArray(children).length === 0;
  const beside =
    (endAt === 'fit' || alone) &&
    besideName(textWidth(name, NAME, textScale), row, row - space.md - endWidth, alone);
  const tail = none ? null : (
    // As wide wherever it stands, so the choice never flips back.
    <View style={styles.end} onLayout={(event) => setEndWidth(event.nativeEvent.layout.width)}>
      {end}
    </View>
  );
  return (
    <View onLayout={(event) => setRow(event.nativeEvent.layout.width)}>
      {none || beside ? null : words}
      <View style={styles.line}>
        <View style={styles.words}>
          {none || beside ? words : null}
          {children}
        </View>
        {tail}
      </View>
    </View>
  );
}
