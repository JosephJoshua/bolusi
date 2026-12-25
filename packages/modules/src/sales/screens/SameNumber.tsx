/** Another customer has the number just typed, with the way to them: picked for the sale, or joined. */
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
  readonly action: string;
  /** Absent for someone who may only be told. */
  readonly onAct: (() => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <InlineAction
      action={
        onAct === undefined ? null : (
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
      <Text style={styles.text}>{tsales('sales.customers.sameNumber', { name })}</Text>
    </InlineAction>
  );
}

const styles = StyleSheet.create({
  text: { ...type.bodySm, fontWeight: '600', color: color.warning },
});
