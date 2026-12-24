// What the customer paid the last time for the same repair, above the price being typed.
import { StyleSheet, View } from 'react-native';

import { color, space, Text, type } from '@bolusi/ui';

import type { LastPaidFact } from '../last-paid.js';

export function LastPaidNote({
  fact,
  testID,
}: {
  readonly fact: LastPaidFact;
  readonly testID: string;
}): React.JSX.Element {
  // Plain text, with no fill: the fields under it are grey boxes, and this is not one to fill in.
  return (
    <View style={styles.box} testID={testID}>
      <View style={styles.row}>
        <Text style={styles.title}>{fact.title}</Text>
        <Text style={styles.amount}>{fact.amount}</Text>
      </View>
      <Text style={styles.source}>{fact.source}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    marginBottom: space.xl,
    gap: space.xs,
  },
  // At a large font the figure goes under its words rather than squeezing them.
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md },
  title: { ...type.bodySm, color: color.text, flexGrow: 1 },
  amount: { ...type.body, fontWeight: '700', color: color.text },
  source: { ...type.caption, color: color.textMuted },
});
