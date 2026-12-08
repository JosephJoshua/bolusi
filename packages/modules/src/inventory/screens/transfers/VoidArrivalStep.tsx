/**
 * VoidArrivalStep — an owner of the receiving store voids an arrival recorded by mistake, with why.
 * Its parts leave this store's stock again and the transfer waits for them; it stays in the history.
 */
import { formatDateTime } from '@bolusi/i18n';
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
  const { runner, reason, setReason, summary, save } = useVoidArrival(transfer, arrival, onDone);
  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.transfer.voidArrival.title')}
      onBack={onCancel}
      primaryLabel={ti('inventory.transfer.voidArrival.confirm')}
      primaryVariant="destructive"
      onPrimary={save}
      primaryDisabled={reason.trim() === ''}
      primaryHint={ti('inventory.transfer.voidArrival.reasonFirst')}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Text style={styles.value}>
        {transfer.transferNumber} · {formatDateTime(arrival.at)}
      </Text>
      <Text style={styles.meta}>{summary}</Text>
      <Text style={[styles.meta, styles.hint]}>{ti('inventory.transfer.voidArrival.hint')}</Text>
      <View style={styles.reason}>
        <TextInput
          label={ti('inventory.transfer.voidArrival.reason')}
          value={reason}
          onChangeText={setReason}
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
