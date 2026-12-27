/**
 * VoidArrivalStep — an owner of the receiving store voids an arrival recorded by mistake, with why.
 * Its parts leave this store's stock again and the transfer waits for them; it stays in the history.
 */
import { TextInput, color, space, type, Text } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { FlowScreen, type ScreenChrome } from '../../../screen-kit/screens/views.js';
import { ti } from '../../i18n.js';
import { useVoidArrival } from '../../transfers/actions.js';
import { MAX_TRANSFER_NOTE } from '../../transfers/operations.js';
import type { TransferArrivalRow, TransferDetailRow } from '../../transfers/queries.js';

export interface VoidArrivalStepProps {
  readonly chrome: ScreenChrome;
  readonly transfer: TransferDetailRow;
  readonly arrival: TransferArrivalRow;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

export function VoidArrivalStep({
  chrome,
  transfer,
  arrival,
  onDone,
  onCancel,
  testID = 'inventory.voidArrival',
}: VoidArrivalStepProps): React.JSX.Element {
  const form = useVoidArrival(transfer, arrival, onDone);
  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.transfer.voidArrival.title')}
      dirty={form.reason.trim() !== ''}
      onBack={onCancel}
      primaryLabel={ti('inventory.transfer.voidArrival.confirm')}
      primaryVariant="destructive"
      onPrimary={form.save}
      primaryDisabled={!form.ready}
      primaryHint={ti('inventory.transfer.voidArrival.reasonFirst')}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <Text style={styles.value} testID={`${testID}.reference`}>
        {form.reference}
      </Text>
      <Text style={styles.meta}>{form.summary}</Text>
      <Text style={[styles.meta, styles.hint]}>{form.consequence}</Text>
      <View style={styles.reason}>
        <TextInput
          label={ti('inventory.transfer.voidArrival.reason')}
          value={form.reason}
          onChangeText={form.setReason}
          multiline
          maxLength={MAX_TRANSFER_NOTE}
          testID={`${testID}.reason`}
        />
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  value: { ...type.bodyBold, color: color.text },
  meta: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  hint: { marginTop: space.md },
  reason: { marginTop: space.lg },
});
