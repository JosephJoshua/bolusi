// "Biaya toko" in Batas wewenang on the phone: its row in the list, and the one-field form it opens.
import { ListRow, Text, color, space, type } from '@bolusi/ui';
import { StyleSheet } from 'react-native';

import type { DiscardGuard } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { FlowScreen } from '../../screen-kit/screens/views.js';

import { MAX_AMOUNT } from '../constants.js';
import { costLimitSummary, useCostLimit, useCostLimitForm } from '../cost-limit.js';
import { tm } from '../i18n.js';

import { AmountField } from './KasSteps.js';

export function CostLimitRow({
  onPress,
  testID,
}: {
  readonly onPress: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const saved = useCostLimit();
  return (
    <ListRow
      primaryText={tm('money.costLimit.title')}
      emphasis
      secondaryText={saved === null ? undefined : costLimitSummary(saved)}
      onPress={onPress}
      testID={testID}
    />
  );
}

export function CostLimitSurface({
  onClose,
  onSaved,
  onRegisterDiscardGuard,
}: {
  readonly onClose: () => void;
  /** Gets the notice to show. */
  readonly onSaved: (notice: string) => void;
  readonly onRegisterDiscardGuard: (guard: DiscardGuard | null) => void;
}): React.JSX.Element {
  const testID = 'money.costLimit';
  const form = useCostLimitForm(useCostLimit());
  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: {
      title: tm('money.discard.title'),
      message: tm('money.discard.message'),
      confirm: tm('money.discard.confirm'),
      keep: tm('money.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });
  const save = async (): Promise<void> => {
    const changed = form.dirty;
    if (!(await form.save())) return;
    if (changed) onSaved(tm('money.costLimit.saved'));
    else onClose();
  };
  return (
    <FlowScreen
      chrome={{ syncChip: null, avatar: null }}
      title={tm('money.costLimit.formTitle')}
      dirty="asks"
      onBack={() => discard.requestLeave(onClose)}
      overlay={discard.overlay}
      primaryLabel={tm('money.methods.save')}
      onPrimary={() => void save()}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <AmountField
        label={tm('money.costLimit.label')}
        digits={form.amount === null ? '' : String(form.amount)}
        onChange={(digits) =>
          form.setAmount(digits === '' ? null : Math.min(Number(digits), MAX_AMOUNT))
        }
        errorMessage={form.error}
        testID={`${testID}.amount`}
      />
      <Text style={styles.hint}>{tm('money.costLimit.hint')}</Text>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  hint: { ...type.bodySm, color: color.textMuted, marginTop: space.sm },
});
