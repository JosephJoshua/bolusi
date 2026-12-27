/**
 * RusakStep — damaged parts set aside into Rusak, or (owners) back from Rusak into stock. The
 * number starts at one piece and what stock and Rusak will be is said as it changes; every move
 * says why.
 */
import { TextInput, color, space, type, Text } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import type { DiscardGuard } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { QuantityStepper } from '../../screen-kit/screens/quantity-stepper.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { useMoveRusak, type RusakMove } from '../item-actions.js';
import { ti } from '../i18n.js';
import { MAX_NOTE } from '../operations.js';
import type { ItemRow } from '../queries.js';
import { RusakCausePicker } from './RusakCausePicker.js';

export interface RusakStepProps {
  readonly chrome: ScreenChrome;
  readonly part: ItemRow;
  readonly move: RusakMove;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function RusakStep({
  chrome,
  part,
  move,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'inventory.rusakStep',
}: RusakStepProps): React.JSX.Element {
  const form = useMoveRusak(part, move, onDone);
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
      title={ti(`inventory.rusak.${move}.title`)}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={ti(`inventory.rusak.${move}.save`)}
      onPrimary={form.save}
      primaryDisabled={form.problem !== null}
      primaryHint={form.problem ?? undefined}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      overlay={discard.overlay}
      testID={testID}
    >
      <Text style={styles.name} testID={`${testID}.part`}>
        {part.name}
      </Text>
      <View style={styles.fields}>
        {move === 'toRusak' ? (
          <RusakCausePicker
            value={form.cause}
            onChange={form.setCause}
            testID={`${testID}.cause`}
          />
        ) : null}
        <QuantityStepper
          label={ti('inventory.rusak.qty')}
          value={form.qty}
          onChange={form.setQty}
          min={1}
          max={form.max}
          decreaseLabel={ti('inventory.stepper.decrease')}
          increaseLabel={ti('inventory.stepper.increase')}
          caption={form.caption}
          testID={`${testID}.qty`}
        />
        <TextInput
          label={ti('inventory.rusak.reason')}
          value={form.note}
          onChangeText={form.setNote}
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
