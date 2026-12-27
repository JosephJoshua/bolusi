/** Parts taken out of a dead phone the shop may keep: what came out of it, and taking one. */
import { bleedMargins, color, Rows, space, Text, TextButton, type, useBleed } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import {
  FlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import { usePartsFromPhone, useTakeFromPhone } from '../from-phone.js';
import { ti } from '../i18n.js';
import type { DonorPhone } from '../queries.js';

import { PartChoice } from './PartChoice.js';

export function PartsFromPhoneSection({
  phone,
  onTake,
  testID = 'inventory.fromPhone',
}: {
  readonly phone: DonorPhone;
  readonly onTake: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element | null {
  const { query, parts, takeable, hidden, retry } = usePartsFromPhone(phone);
  if (hidden) return null;
  return (
    <Section
      title={ti('inventory.fromPhone.title')}
      action={
        takeable ? (
          <TextButton
            label={ti('inventory.fromPhone.take')}
            accessibilityLabel={ti('inventory.fromPhone.takeTitle')}
            onPress={onTake}
            testID={`${testID}.take`}
          />
        ) : undefined
      }
      testID={testID}
    >
      <QueryView query={query} onBack={() => undefined} onRetry={retry} testID={testID}>
        {() =>
          parts.length === 0 ? (
            <Text style={styles.muted}>{ti('inventory.fromPhone.none')}</Text>
          ) : (
            <Rows>
              {parts.map((part) => (
                <View key={part.itemId} style={styles.row}>
                  <Text style={styles.name} testID={`${testID}.part.${part.itemId}`}>
                    {part.name}
                  </Text>
                </View>
              ))}
            </Rows>
          )
        }
      </QueryView>
    </Section>
  );
}

export function TakeFromPhoneStep({
  chrome,
  phone,
  device,
  onDone,
  onCancel,
  testID = 'inventory.takeFromPhone',
}: {
  readonly chrome: ScreenChrome;
  readonly phone: DonorPhone;
  readonly device: { readonly brand: string; readonly model: string };
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const { query, retry, none, picked, pick, take, runner } = useTakeFromPhone(
    phone,
    device,
    onDone,
  );
  const bleed = useBleed();
  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.fromPhone.takeTitle')}
      dirty={picked !== null}
      onBack={onCancel}
      primaryLabel={ti('inventory.fromPhone.takeAction')}
      onPrimary={take}
      primaryDisabled={picked === null}
      primaryHint={none === null ? ti('inventory.use.pickFirst') : undefined}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      {none === null ? (
        <Text style={[styles.muted, styles.hint]}>{ti('inventory.fromPhone.hint')}</Text>
      ) : null}
      <QueryView query={query} onBack={onCancel} onRetry={retry} testID={testID}>
        {(rows) =>
          none !== null ? (
            <Text style={styles.none}>{none}</Text>
          ) : (
            <Rows style={bleedMargins(bleed)}>
              {rows.map((row) => (
                <PartChoice
                  key={row.id}
                  row={row}
                  note={null}
                  selected={picked?.id === row.id}
                  onPress={() => pick(row)}
                  testID={`${testID}.choice.${row.id}`}
                />
              ))}
            </Rows>
          )
        }
      </QueryView>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  row: { paddingVertical: space.sm },
  name: { ...type.bodySm, fontWeight: '600', color: color.text },
  muted: { ...type.bodySm, color: color.textMuted },
  hint: { marginBottom: space.md },
  none: { ...type.body, color: color.text },
});
