/**
 * OpeningCostStep — Modal awal: what a part's counted stock cost a piece, typed by an
 * owner while the part has no buy price in this store, and corrected later if it was mistyped.
 */
import { color, space, Text, TextInput, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { type DiscardGuard } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { ti } from '../i18n.js';
import { openingNote, useOpeningCost } from '../item-actions.js';
import type { ItemRow } from '../queries.js';

export interface OpeningCostStepProps {
  readonly chrome: ScreenChrome;
  readonly part: Pick<ItemRow, 'id' | 'name'>;
  /** The one typed before, to correct; null for the first. */
  readonly saved: number | null;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function OpeningCostStep({
  chrome,
  part,
  saved,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'inventory.openingStep',
}: OpeningCostStepProps): React.JSX.Element {
  const form = useOpeningCost(part.id, saved, onDone);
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
        <Text style={styles.hint}>{openingNote(saved)}</Text>
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  name: { ...type.heading, color: color.text, marginBottom: space.lg },
  hint: { ...type.caption, color: color.textMuted, marginTop: space.xs },
});
