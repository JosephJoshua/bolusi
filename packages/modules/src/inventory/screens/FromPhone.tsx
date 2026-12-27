/** Parts taken out of a dead phone the shop may keep: what came out of it, and taking one. */
import { color, Rows, space, Text, TextButton, type } from '@bolusi/ui';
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

import { PartSearchList } from './UsedParts.js';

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
  const { search, picked, pick, pickCode, take, runner } = useTakeFromPhone(phone, device, onDone);
  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.fromPhone.takeTitle')}
      dirty={picked !== null}
      onBack={onCancel}
      primaryLabel={ti('inventory.fromPhone.takeAction')}
      onPrimary={take}
      primaryDisabled={picked === null}
      primaryHint={ti('inventory.use.pickFirst')}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Text style={[styles.muted, styles.hint]}>{ti('inventory.fromPhone.hint')}</Text>
      <PartSearchList
        search={search}
        device={device}
        pickedId={picked?.id ?? null}
        onPick={pick}
        onScanned={async (code) => {
          search.setText(code);
          await pickCode(code);
        }}
        onBack={onCancel}
        testID={testID}
      />
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  row: { paddingVertical: space.sm },
  name: { ...type.bodySm, fontWeight: '600', color: color.text },
  muted: { ...type.bodySm, color: color.textMuted },
  hint: { marginBottom: space.md },
});
