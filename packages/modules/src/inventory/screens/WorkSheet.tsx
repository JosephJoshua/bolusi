/** WorkSheet — "Ambil untuk kerja" on an item's page, or putting back what was not used. */
import { t } from '@bolusi/i18n';
import { Button, color, Sheet, space, Text, type } from '@bolusi/ui';
import { StyleSheet } from 'react-native';

import { useToastScope } from '../../screen-kit/index.js';
import { QuantityStepper } from '../../screen-kit/screens/quantity-stepper.js';
import { ActionErrorBanner } from '../../screen-kit/screens/views.js';
import { UnreadFields, useHasUnread } from '../../screen-kit/unread-fields.js';
import { ti } from '../i18n.js';
import type { ItemRow } from '../queries.js';
import { useWorkForm, type WorkTask } from '../work-take.js';

interface WorkSheetProps {
  readonly item: ItemRow;
  readonly task: WorkTask;
  readonly onDone: (said: string) => void;
  readonly onClose: () => void;
  readonly testID: string;
}

export function WorkSheet(props: WorkSheetProps): React.JSX.Element {
  return (
    <UnreadFields>
      <WorkForm {...props} />
    </UnreadFields>
  );
}

function WorkForm({ item, task, onDone, onClose, testID }: WorkSheetProps): React.JSX.Element {
  // A task of its own: the note about the step before it goes.
  useToastScope(`sheet:${testID}`, { over: true });
  const unread = useHasUnread();
  const form = useWorkForm(item, task, onDone);
  return (
    <Sheet
      title={form.title}
      subtitle={item.name}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      footer={
        <Button
          label={form.action}
          onPress={form.save}
          busy={form.runner.busy}
          disabled={unread}
          fill
          testID={`${testID}.save`}
        />
      }
      testID={testID}
    >
      {form.runner.errorCode !== null ? (
        <ActionErrorBanner
          errorCode={form.runner.errorCode}
          onDismiss={form.runner.clearError}
          testID={`${testID}.error`}
        />
      ) : null}
      <QuantityStepper
        label={ti('inventory.use.qty')}
        value={form.qty}
        onChange={form.setQty}
        min={1}
        max={form.max}
        decreaseLabel={ti('inventory.stepper.decrease')}
        increaseLabel={ti('inventory.stepper.increase')}
        caption={form.caption}
        testID={`${testID}.qty`}
      />
      <Text style={styles.message} testID={`${testID}.message`}>
        {form.message}
      </Text>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  message: { ...type.bodySm, color: color.textMuted, marginTop: space.lg },
});
