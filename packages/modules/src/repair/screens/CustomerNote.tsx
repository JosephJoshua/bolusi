// The note on a customer, on the phone: read where they are served, changed on their page.
import { t } from '@bolusi/i18n';
import { Fact, Text, TextButton, TextInput } from '@bolusi/ui';

import { useCustomerNote, useCustomerNoteForm } from '../customer-note-form.js';
import { tn } from '../i18n.js';
import { useRepairQuery } from '../runtime.js';
import { FlowScreen, repairStyles, type RepairChrome } from './parts.js';

/** "Catatan: ..." on an intake or a servisan; nothing while nothing is noted. */
export function CustomerNoteLine({
  customerId,
  testID,
}: {
  readonly customerId: string;
  readonly testID: string;
}): React.JSX.Element | null {
  const note = useCustomerNote(customerId);
  if (note === null) return null;
  return (
    <Text style={repairStyles.muted} testID={testID}>
      {tn('repair.customerNote.said', { note })}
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

/** Writing the note: it opens once what it says now is read. */
export function CustomerNoteStep({
  chrome,
  customerId,
  onDone,
  testID,
}: {
  readonly chrome: RepairChrome;
  readonly customerId: string;
  readonly onDone: () => void;
  readonly testID: string;
}): React.JSX.Element | null {
  const read = useRepairQuery(
    async (rt) => (await rt.query('customerNote', { customerId })).rows[0]?.note ?? null,
    `customerNoteStep:${customerId}`,
  );
  const form = useCustomerNoteForm(customerId, read.status === 'ready' ? read.data : null, onDone);
  if (read.status !== 'ready') return null;
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.customerNote.title')}
      dirty={form.changed}
      onBack={onDone}
      primaryLabel={t('core.action.save')}
      onPrimary={form.submit}
      primaryDisabled={!form.changed}
      primaryHint={tn('repair.customerNote.unchanged')}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <TextInput
        label={tn('repair.customerNote.label')}
        value={form.note}
        maxLength={500}
        onChangeText={form.setNote}
        multiline
        autoFocus
        testID={`${testID}.note`}
      />
      <Text style={repairStyles.muted}>{tn('repair.customerNote.hint')}</Text>
    </FlowScreen>
  );
}
