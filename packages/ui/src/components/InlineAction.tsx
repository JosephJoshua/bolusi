/**
 * InlineAction — a line of text and the one action it leads to, on one row: "Cek terakhir 28/11
 * oleh Siti [Cek HP]", "Tidak ditemukan saat cek [Sudah ketemu]". The text takes the room left and
 * wraps; the action stays at the row's end, centred on the text. A button never drops onto a line
 * of its own under its text with the rest of that line empty: on a phone that costs a whole row of
 * height for nothing (layout check `stranded-action`). Only when the action would take more than half
 * the row (a long label at a large font) and the text does not fit in one line beside it does it go
 * under the text, at the end, so the text keeps the full width instead of a narrow column of short
 * lines (`besideMax` sets that share).
 */
import { isValidElement, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { space } from '../tokens.js';
import { TextButton } from './TextButton.js';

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
  // A text button's padding is hit area: its words, not its box, end on the row's edge.
  textEnd: { marginRight: -space.sm },
  // The text at its full length: beside it when they share a line, else under it at the end.
  wide: { flexWrap: 'wrap', columnGap: space.md, rowGap: space.xs },
  wideText: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', maxWidth: '100%' },
  wideAction: { marginLeft: 'auto', maxWidth: '100%' },
});

/** Past this share of the row, the action stands beside the text only when both fit whole. */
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
  const words =
    isValidElement<{ readonly edge?: unknown }>(action) &&
    action.type === TextButton &&
    action.props.edge === undefined;
  // The action's own width is the same beside or under the text, so the choice never flips back.
  const wide = !none && rowWidth > 0 && actionWidth > rowWidth * besideMax;
  return (
    <View
      style={[styles.row, wide ? styles.wide : null]}
      onLayout={(event) => setRowWidth(event.nativeEvent.layout.width)}
      testID={testID}
    >
      <View style={wide ? styles.wideText : styles.text}>{children}</View>
      {none ? null : (
        <View
          style={[styles.action, wide ? styles.wideAction : null, words ? styles.textEnd : null]}
          onLayout={(event) => setActionWidth(event.nativeEvent.layout.width)}
        >
          {action}
        </View>
      )}
    </View>
  );
}
