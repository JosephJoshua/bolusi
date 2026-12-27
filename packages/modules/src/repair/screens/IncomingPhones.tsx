// The phones other stores of the business sent here to repair, over the board until someone takes
// each one in: the store, the phone, what is wrong, and "Terima HP", which starts its intake.
import {
  Button,
  color,
  Icon,
  InlineAction,
  radius,
  size,
  space,
  Text,
  TextButton,
  type,
} from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import type { IntakeDraft } from '../flows.js';
import { tn } from '../i18n.js';
import type { IncomingPhonesShown } from '../store-jobs-view.js';

export function IncomingPhones({
  onTake,
  incoming,
  testID,
}: {
  readonly onTake: (draft: IntakeDraft) => void;
  readonly incoming: IncomingPhonesShown;
  readonly testID: string;
}): React.JSX.Element | null {
  const { phones, more } = incoming;
  if (phones.length === 0) return null;
  return (
    <View style={styles.all} testID={testID}>
      {phones.map((phone, index) => (
        <View key={phone.id} style={styles.phone} testID={`${testID}.${String(index)}`}>
          <View style={styles.store}>
            <Icon name="shipping" size={size.iconInline} color={color.info} />
            <Text style={styles.from}>{phone.from}</Text>
          </View>
          <InlineAction
            action={
              <Button
                label={tn('repair.storeJob.take')}
                variant="secondary"
                size="compact"
                onPress={() => onTake(phone.intake)}
                testID={`${testID}.${String(index)}.take`}
              />
            }
          >
            <Text style={styles.device}>{phone.device}</Text>
          </InlineAction>
          {phone.lines.map((line) => (
            <Text key={line} style={styles.line}>
              {line}
            </Text>
          ))}
        </View>
      ))}
      {more === null ? null : (
        <TextButton label={more.label} onPress={more.show} testID={`${testID}.all`} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  all: { gap: space.sm, marginTop: space.xs, marginBottom: space.sm },
  store: { flexDirection: 'row', alignItems: 'center', columnGap: space.sm },
  phone: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.sm,
    backgroundColor: color.infoBg,
  },
  from: { ...type.bodySm, color: color.text, flex: 1 },
  device: { ...type.bodyBold, color: color.text },
  line: { ...type.bodySm, color: color.textMuted },
});
