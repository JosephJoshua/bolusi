/**
 * "Garansi" opened from Pengaturan on the phone: each item category's warranty in days, saved
 * together. The fields and the save live in `useWarrantySettings`.
 */
import { space, Text, TextInput, color, type } from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useDoneNote, type DiscardGuard } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { FlowScreen, QueryView, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { tsales } from '../i18n.js';
import { useWarrantySettings } from '../warranty-settings.js';

export interface WarrantiesSurfaceProps {
  readonly chrome: ScreenChrome;
  readonly onClose: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

export function WarrantiesSurface({
  chrome,
  onClose,
  onRegisterDiscardGuard,
}: WarrantiesSurfaceProps): React.JSX.Element {
  const [retry, setRetry] = useState(0);
  const settings = useWarrantySettings(retry);
  const { note, say } = useDoneNote();
  const testID = 'sales.warranties';
  const discard = useDiscardConfirm({
    dirty: settings.dirty,
    copy: {
      title: tsales('sales.discard.title'),
      message: tsales('sales.discard.message'),
      confirm: tsales('sales.discard.confirm'),
      keep: tsales('sales.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.warranty.title')}
      help={tsales('sales.warranty.hint')}
      dirty="asks"
      onBack={() => discard.requestLeave(onClose)}
      overlay={discard.overlay}
      notice={note}
      onClearNotice={() => say(null)}
      primaryLabel={settings.fields.length === 0 ? undefined : tsales('sales.warranty.save')}
      onPrimary={() => settings.save(say)}
      primaryDisabled={!settings.dirty || settings.blocked}
      busy={settings.runner.busy}
      errorCode={settings.runner.errorCode}
      onClearError={settings.runner.clearError}
      testID={testID}
    >
      <QueryView
        query={settings.query}
        onBack={onClose}
        onRetry={() => setRetry((n) => n + 1)}
        testID={`${testID}.query`}
      >
        {() =>
          settings.fields.length === 0 ? (
            <Text style={styles.hint}>{tsales('sales.warranty.empty')}</Text>
          ) : (
            <View style={styles.fields}>
              {settings.fields.map((field) => (
                <TextInput
                  key={field.categoryId}
                  label={field.name}
                  suffix={tsales('sales.warranty.dayUnit')}
                  value={field.text}
                  onChangeText={(text) => settings.setText(field.categoryId, text)}
                  keyboardType="number-pad"
                  selectTextOnFocus
                  errorMessage={field.error ?? undefined}
                  testID={`${testID}.days.${field.categoryId}`}
                />
              ))}
            </View>
          )
        }
      </QueryView>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  fields: { gap: space.lg },
  hint: { ...type.bodySm, color: color.textMuted },
});
