// The note on a customer, on the phone: read where they are served, changed on their page.
import { t } from '@bolusi/i18n';
import { Fact, Text, TextButton, TextInput, space } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { useCustomerNote, useCustomerNoteForm } from '../customer-note-form.js';
import { tn } from '../i18n.js';
import { FlowScreen, QueryView, repairStyles, type RepairChrome } from './parts.js';

/** "Catatan: ..." on an intake or a servisan; nothing while nothing is noted. */
export function CustomerNoteLine({
  customerId,
  testID,
}: {
  readonly customerId: string;
  readonly testID: string;
}): React.JSX.Element | null {
  const read = useCustomerNote(customerId);
  if (read.status !== 'ready' || read.data === null) return null;
  return (
    <Text style={repairStyles.muted} testID={testID}>
      {tn('repair.customerNote.said', { note: read.data })}
    </Text>
  );
}

/** The note among a customer's facts, with the way to change it. */
export function CustomerNoteFact({
  note,
  onChange,
  testID,
}: {
  readonly note: string | null;
  /** Absent for someone who may not change it. */
  readonly onChange?: (() => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <Fact
      label={tn('repair.customerNote.title')}
      value={note ?? tn('repair.customerNote.none')}
      action={
        onChange === undefined ? undefined : (
          <TextButton
            label={note === null ? tn('repair.customerNote.add') : t('core.action.edit')}
            onPress={onChange}
            testID={`${testID}.change`}
          />
        )
      }
      wide
      testID={testID}
    />
  );
}

/** Writing the note, from what it says now. */
export function CustomerNoteStep({
  chrome,
  customerId,
  onSaved,
  onBack,
  testID,
}: {
  readonly chrome: RepairChrome;
  readonly customerId: string;
  readonly onSaved: () => void;
  readonly onBack: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const read = useCustomerNote(customerId);
  const ready = read.status === 'ready';
  const form = useCustomerNoteForm(customerId, ready ? read.data : null, onSaved);
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.customerNote.title')}
      dirty={form.changed}
      onBack={onBack}
      primaryLabel={t('core.action.save')}
      onPrimary={form.submit}
      primaryDisabled={!ready || !form.changed}
      primaryHint={ready ? tn('repair.customerNote.unchanged') : undefined}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <QueryView query={read} onBack={onBack} onRetry={onBack} testID={testID}>
        {() => (
          <View style={styles.field}>
            <TextInput
              label={tn('repair.customerNote.label')}
              value={form.note}
              maxLength={form.maxLength}
              onChangeText={form.setNote}
              multiline
              autoFocus
              testID={`${testID}.note`}
            />
            <Text style={repairStyles.muted}>{tn('repair.customerNote.hint')}</Text>
          </View>
        )}
      </QueryView>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({ field: { gap: space.xs } });
