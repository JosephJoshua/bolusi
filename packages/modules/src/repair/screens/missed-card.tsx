/**
 * Beranda's card of "Servisan tanpa nota". On its own, apart from the module's screens, since Beranda
 * scrolls and must reach no list of theirs.
 */
import { InlineAction, Text, TextButton, color, radius, space, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { tn } from '../i18n.js';

export { useMissedHeadline } from '../missed-repairs-hook.js';

/** Ringkasan's card of it; the caller leaves it out while there is nothing to say. */
export function MissedRepairsCard({
  lines,
  onOpen,
}: {
  readonly lines: readonly string[];
  readonly onOpen: () => void;
}): React.JSX.Element {
  return (
    <View style={styles.home} testID="beranda-missed">
      <InlineAction
        action={
          <TextButton
            label={tn('repair.missed.card.open')}
            onPress={onOpen}
            testID="beranda-missed-open"
          />
        }
      >
        <Text style={styles.name}>{tn('repair.missed.title')}</Text>
        {lines.map((line) => (
          <Text key={line} style={styles.text}>
            {line}
          </Text>
        ))}
      </InlineAction>
    </View>
  );
}

const styles = StyleSheet.create({
  home: {
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.surface,
  },
  name: { ...type.name, color: color.text },
  text: { ...type.bodySm, color: color.text },
});
