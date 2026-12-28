/**
 * CountStep — what is on the shelf for one part. The number starts at what the store has recorded,
 * so a matching count is one tap, and the difference is said as it changes. Saving records the
 * count; takes another phone has not synced yet still come off once they arrive.
 */
import { TextInput, color, space, type, Text } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import type { DiscardGuard } from '../../screen-kit/index.js';
import { AskedPart } from '../../screen-kit/screens/asked-part.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { QuantityStepper } from '../../screen-kit/screens/quantity-stepper.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { MAX_TYPED_COUNT } from '../constants.js';
import { useCountStock } from '../item-actions.js';
import { ti } from '../i18n.js';
import { MAX_NOTE } from '../operations.js';
import type { ItemRow } from '../queries.js';

export interface CountStepProps {
  readonly chrome: ScreenChrome;
  readonly part: ItemRow;
  readonly onDone: (matched: boolean) => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function CountStep({
  chrome,
  part,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'inventory.countStep',
}: CountStepProps): React.JSX.Element {
  const {
    runner,
    counted,
    setCounted,
    setInvalid,
    invalid,
    note,
    setNote,
    caption,
    dirty,
    needsReason,
    reasonMissing,
    farAbove,
    save,
  } = useCountStock(part, onDone);
  const discard = useDiscardConfirm({
    dirty,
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
      title={ti('inventory.count.title')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={ti('inventory.count.save')}
      onPrimary={save}
      primaryDisabled={counted === null}
      primaryHint={ti('inventory.count.fixFirst')}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      overlay={discard.overlay}
      testID={testID}
    >
      <Text style={styles.name} testID={`${testID}.part`}>
        {part.name}
      </Text>
      <View style={styles.fields}>
        <AskedPart asked={counted === null}>
          <QuantityStepper
            label={ti('inventory.count.counted')}
            value={counted}
            onChange={setCounted}
            onInvalid={setInvalid}
            max={MAX_TYPED_COUNT}
            decreaseLabel={ti('inventory.stepper.decrease')}
            increaseLabel={ti('inventory.stepper.increase')}
            caption={invalid ?? (farAbove ? ti('inventory.count.farAbove') : caption)}
            captionTone={
              invalid !== null ? 'danger' : needsReason || farAbove ? 'warning' : 'muted'
            }
            testID={`${testID}.counted`}
          />
        </AskedPart>
        <TextInput
          label={ti(needsReason ? 'inventory.count.reason' : 'inventory.count.note')}
          value={note}
          onChangeText={setNote}
          errorMessage={reasonMissing ? ti('inventory.count.reasonMissing') : undefined}
          maxLength={MAX_NOTE}
          multiline
          testID={`${testID}.note`}
        />
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  name: { ...type.heading, color: color.text, marginBottom: space.lg },
  fields: { gap: space.lg },
});
