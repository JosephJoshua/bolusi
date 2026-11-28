/**
 * InlineAction — a line of text and the one action it leads to, on one row: "Cek terakhir 28/11
 * oleh Siti [Cek HP]", "Tidak ditemukan saat cek [Sudah ketemu]". The text takes the room left and
 * wraps; the action stays at the row's end, centred on the text. A button never drops onto a line
 * of its own under its text with the rest of that line empty: on a phone that costs a whole row of
 * height for nothing (layout check `stranded-action`).
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { space } from '../tokens.js';

export interface InlineActionProps {
  /** The text, already laid out (one `Text`, or a few stacked). It wraps; it never truncates. */
  readonly children: ReactNode;
  /** A compact `Button` or a `TextButton`; null leaves the text the whole row. */
  readonly action: ReactNode;
  readonly testID?: string | undefined;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  text: { flex: 1, minWidth: 0 },
  // Never squeezed: its label stays whole and the text beside it wraps instead. Capped so that at
  // a large font the text still keeps a readable share of the row.
  action: { flexShrink: 0, maxWidth: '60%' },
});

export function InlineAction({ children, action, testID }: InlineActionProps): React.JSX.Element {
  return (
    <View style={styles.row} testID={testID}>
      <View style={styles.text}>{children}</View>
      {action === null || action === undefined ? null : <View style={styles.action}>{action}</View>}
    </View>
  );
}
