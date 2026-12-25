/**
 * DeclineRequestStep — the store asked says no to a Permintaan barang, with why. The store that
 * asked sees the reason on its request.
 */
import { TextInput, color, space, type, Text } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { FlowScreen, type ScreenChrome } from '../../../screen-kit/screens/views.js';
import { ti } from '../../i18n.js';
import { requestSize, requestTitle, useDeclineRequest } from '../../transfers/request-forms.js';
import { MAX_REQUEST_NOTE, type StockRequestRow } from '../../transfers/requests.js';
import { useStores } from '../../transfers/stores.js';

export interface DeclineRequestStepProps {
  readonly chrome: ScreenChrome;
  readonly request: StockRequestRow;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

export function DeclineRequestStep({
  chrome,
  request,
  onDone,
  onCancel,
  testID = 'inventory.declineRequest',
}: DeclineRequestStepProps): React.JSX.Element {
  const form = useDeclineRequest(request, onDone);
  const stores = useStores();
  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.request.decline.title')}
      dirty={form.reason.trim() !== ''}
      onBack={onCancel}
      primaryLabel={ti('inventory.request.decline.confirm')}
      primaryVariant="destructive"
      onPrimary={form.save}
      primaryDisabled={!form.ready}
      primaryHint={ti('inventory.request.decline.reasonFirst')}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <Text style={styles.value} testID={`${testID}.reference`}>
        {requestTitle(request, stores)}
      </Text>
      <Text style={styles.meta}>{requestSize(request)}</Text>
      <View style={styles.reason}>
        <TextInput
          label={ti('inventory.request.decline.reason')}
          value={form.reason}
          onChangeText={form.setReason}
          multiline
          maxLength={MAX_REQUEST_NOTE}
          testID={`${testID}.reason`}
        />
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  value: { ...type.bodyBold, color: color.text },
  meta: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  reason: { marginTop: space.lg },
});
