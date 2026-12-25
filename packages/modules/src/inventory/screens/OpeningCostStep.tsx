/**
 * OpeningCostStep — Modal awal: what a part's counted stock cost a piece, for an owner to type once
 * while the part has no buy price in this store. It becomes the average cost.
 */
import { color, space, Text, TextInput, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { type DiscardGuard } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { ti } from '../i18n.js';
import { useOpeningCost } from '../item-actions.js';
import type { ItemRow } from '../queries.js';

export interface OpeningCostStepProps {
  readonly chrome: ScreenChrome;
  readonly part: Pick<ItemRow, 'id' | 'name'>;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function OpeningCostStep({
  chrome,
  part,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'inventory.openingStep',
}: OpeningCostStepProps): React.JSX.Element {
  const form = useOpeningCost(part.id, onDone);
  const discard = useDiscardConfirm({
    dirty: form.text !== '',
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
      title={ti('inventory.opening.title')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      primaryLabel={ti('inventory.opening.save')}
      onPrimary={form.save}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      overlay={discard.overlay}
      testID={testID}
    >
      <Text style={styles.name} testID={`${testID}.part`}>
        {part.name}
      </Text>
      <View>
        <TextInput
          label={ti('inventory.opening.field')}
          value={form.text}
          onChangeText={form.setText}
          keyboardType="number-pad"
          selectTextOnFocus
          prefix={ti('inventory.cost.currency')}
          errorMessage={form.missing ? ti('inventory.opening.empty') : undefined}
          testID={`${testID}.amount`}
        />
        <Text style={styles.hint}>{ti('inventory.opening.note')}</Text>
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  name: { ...type.heading, color: color.text, marginBottom: space.lg },
  hint: { ...type.caption, color: color.textMuted, marginTop: space.xs },
});
