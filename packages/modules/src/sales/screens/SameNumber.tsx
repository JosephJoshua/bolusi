/** Another customer has the number just typed, with the way to join the two where there is one. */
import { Button, color, InlineAction, Text, type } from '@bolusi/ui';
import { StyleSheet } from 'react-native';

import { tsales } from '../i18n.js';

export function SameNumber({
  name,
  action,
  onAct,
  testID,
}: {
  readonly name: string;
  /** What to do about it, when the screen's own buttons do not offer it. */
  readonly action?: string | undefined;
  readonly onAct?: (() => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  // Beside its own button whose number it is says enough; otherwise the screen's buttons answer the question.
  const said = tsales(
    action === undefined ? 'sales.customers.sameNumber' : 'sales.customers.numberOf',
    { name },
  );
  return (
    <InlineAction
      action={
        action === undefined || onAct === undefined ? null : (
          <Button
            label={action}
            variant="secondary"
            size="compact"
            onPress={onAct}
            testID={`${testID}.act`}
          />
        )
      }
      testID={testID}
    >
      <Text style={styles.text}>{said}</Text>
    </InlineAction>
  );
}

const styles = StyleSheet.create({
  text: { ...type.bodySm, fontWeight: '600', color: color.warning },
});
