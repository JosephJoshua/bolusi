/**
 * TrackingStep — the sender notes how a Kiriman travels: the carrier, the resi, how many boxes, and
 * in how many days it should arrive. Everything is optional; what is left empty is not noted.
 */
import { SegmentedControl, Text, TextInput, color, space, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import type { DiscardGuard } from '../../../screen-kit/index.js';
import { useDiscardConfirm } from '../../../screen-kit/screens/discard.js';
import { FlowScreen, Section, type ScreenChrome } from '../../../screen-kit/screens/views.js';
import { ti } from '../../i18n.js';
import type { TransferDetailRow } from '../../transfers/queries.js';
import {
  ARRIVAL_PICKS,
  useTrackingForm,
  type ArrivalPick,
} from '../../transfers/tracking-forms.js';

const PICKS: readonly ArrivalPick[] = ['none', ...ARRIVAL_PICKS, 'other'];

export function arrivalPickLabel(pick: ArrivalPick): string {
  return pick === 'none'
    ? ti('inventory.tracking.none')
    : pick === 'other'
      ? ti('inventory.tracking.other')
      : ti('inventory.tracking.inDays', { count: pick });
}

export function TrackingStep({
  chrome,
  transfer,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'inventory.tracking',
}: {
  readonly chrome: ScreenChrome;
  readonly transfer: TransferDetailRow;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const form = useTrackingForm(transfer, onDone);
  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: {
      title: ti('inventory.discard.title'),
      message: ti('inventory.discard.message'),
      confirm: ti('inventory.discard.confirm'),
      keep: ti('inventory.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });
  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.tracking.title')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={ti('inventory.tracking.save')}
      onPrimary={form.save}
      primaryDisabled={!form.dirty}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      overlay={discard.overlay}
      testID={testID}
    >
      <Section title={ti('inventory.tracking.arrival')} testID={`${testID}.arrival`}>
        <SegmentedControl
          options={PICKS.map((pick) => ({ value: String(pick), label: arrivalPickLabel(pick) }))}
          value={String(form.pick)}
          onChange={(picked) =>
            form.setPick(PICKS.find((pick) => String(pick) === picked) ?? 'none')
          }
          testID={`${testID}.pick`}
        />
        {form.pick === 'other' ? (
          <View style={styles.field}>
            <TextInput
              label={ti('inventory.tracking.daysField')}
              value={form.days}
              onChangeText={form.setDays}
              keyboardType="number-pad"
              errorMessage={form.daysError}
              testID={`${testID}.days`}
            />
          </View>
        ) : null}
        {form.arrivalText === null ? null : (
          <Text style={styles.caption} testID={`${testID}.by`}>
            {form.arrivalText}
          </Text>
        )}
      </Section>
      <View style={styles.fields}>
        <TextInput
          label={ti('inventory.tracking.carrier')}
          value={form.carrier}
          onChangeText={form.setCarrier}
          placeholder={ti('inventory.tracking.carrierPlaceholder')}
          testID={`${testID}.carrier`}
        />
        <TextInput
          label={ti('inventory.tracking.resi')}
          value={form.resi}
          onChangeText={form.setResi}
          autoCapitalize="characters"
          autoCorrect={false}
          testID={`${testID}.resi`}
        />
        <TextInput
          label={ti('inventory.tracking.boxes')}
          value={form.boxes}
          onChangeText={form.setBoxes}
          keyboardType="number-pad"
          testID={`${testID}.boxes`}
        />
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  field: { marginTop: space.md },
  caption: { ...type.caption, color: color.textMuted, marginTop: space.sm },
  fields: { gap: space.md, marginTop: space.lg },
});
