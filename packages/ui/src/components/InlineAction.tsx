/**
 * InlineAction — a line of text and the one action it leads to, on one row: "Cek terakhir 28/11
 * oleh Siti [Cek HP]", "Tidak ditemukan saat cek [Sudah ketemu]". The text takes the room left and
 * wraps; the action stays at the row's end, centred on the text. A button never drops onto a line
 * of its own under its text with the rest of that line empty: on a phone that costs a whole row of
 * height for nothing (layout check `stranded-action`). Only when the action would take more than half
 * the row (a long label at a large font) does it go under the text, at the end, so the text keeps the
 * full width instead of a narrow column of short lines (`besideMax` sets that share).
 */
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { space } from '../tokens.js';

export interface InlineActionProps {
  /** The text, already laid out (one `Text`, or a few stacked). It wraps; it never truncates. */
  readonly children: ReactNode;
  /** A compact `Button` or a `TextButton`; null leaves the text the whole row. */
  readonly action: ReactNode;
  /**
   * The largest share of the row the action takes beside the text before it goes under it. A
   * banner keeps its message the wider column (1/3); a row of facts allows more.
   */
  readonly besideMax?: number | undefined;
  readonly testID?: string | undefined;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  text: { flex: 1, minWidth: 0 },
  // Never squeezed: its label stays on one line and the text beside it wraps instead. One that would
  // take more than its share goes under the text (`BESIDE_MAX`), never wrapping inside its button.
  action: { flexShrink: 0 },
  stacked: { gap: space.xs },
  under: { alignSelf: 'flex-end', maxWidth: '100%' },
});

/** Past this share of the row, the action goes under the text instead of beside it. */
const BESIDE_MAX = 0.55;

export function InlineAction({
  children,
  action,
  besideMax = BESIDE_MAX,
  testID,
}: InlineActionProps): React.JSX.Element {
  const [rowWidth, setRowWidth] = useState(0);
  const [actionWidth, setActionWidth] = useState(0);
  const none = action === null || action === undefined;
  // The action's own width is the same beside or under the text, so the choice never flips back.
  const under = !none && rowWidth > 0 && actionWidth > rowWidth * besideMax;
  return (
    <View
      style={under ? styles.stacked : styles.row}
      onLayout={(event) => setRowWidth(event.nativeEvent.layout.width)}
      testID={testID}
    >
      <View style={under ? null : styles.text}>{children}</View>
      {none ? null : (
        <View
          style={under ? styles.under : styles.action}
          onLayout={(event) => setActionWidth(event.nativeEvent.layout.width)}
        >
          {action}
        </View>
      )}
    </View>
  );
}
