// The note on a customer, on the PC: read where they are served, changed on their page.
import { t } from '@bolusi/i18n';
import { Button, Fact, TextArea } from '@bolusi/ui-web';

import { useCustomerNote, useCustomerNoteForm } from '../customer-note-form.js';
import { tn } from '../i18n.js';
import { CancelButton, StepDialog, useLeaveGuard } from './steps.js';

/** "Catatan: ..." on an intake or a servisan; nothing while nothing is noted. */
export function CustomerNoteLine({
  customerId,
  testId,
}: {
  readonly customerId: string;
  readonly testId: string;
}): React.JSX.Element | null {
  const read = useCustomerNote(customerId);
  if (read.status !== 'ready' || read.data === null) return null;
  return (
    <p className="whitespace-pre-line break-words text-small text-text-muted" data-testid={testId}>
      {tn('repair.customerNote.said', { note: read.data })}
    </p>
  );
}

/** The note among a customer's facts, with the way to change it. */
export function CustomerNoteFact({
  note,
  onChange,
  testId,
}: {
  readonly note: string | null;
  /** Absent for someone who may not change it. */
  readonly onChange?: (() => void) | undefined;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <Fact
      label={tn('repair.customerNote.title')}
      value={note ?? tn('repair.customerNote.none')}
      action={
        onChange === undefined ? undefined : (
          <Button
            variant="text"
            label={note === null ? tn('repair.customerNote.add') : t('core.action.edit')}
            onClick={onChange}
            data-testid={`${testId}.change`}
          />
        )
      }
      wide
      testId={testId}
    />
  );
}

export function CustomerNoteDialog({
  customerId,
  was,
  onDone,
  onClose,
}: {
  readonly customerId: string;
  readonly was: string | null;
  readonly onDone: () => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const form = useCustomerNoteForm(customerId, was, onDone);
  const leave = useLeaveGuard(form.changed, onClose);
  return (
    <>
      <StepDialog
        title={tn('repair.customerNote.title')}
        runner={form.runner}
        stale={null}
        onRequestClose={leave.requestClose}
        size="sm"
        testId="repair.desk.customerNote"
        footer={
          <>
            <CancelButton onClick={leave.requestClose} />
            <Button
              label={t('core.action.save')}
              variant="primary"
              onClick={form.submit}
              busy={form.runner.busy}
              disabled={!form.changed}
              data-testid="repair.desk.customerNote.submit"
            />
          </>
        }
      >
        <TextArea
          label={tn('repair.customerNote.label')}
          rows={4}
          maxLength={form.maxLength}
          value={form.note}
          onChange={(event) => form.setNote(event.target.value)}
          autoFocus
          data-testid="repair.desk.customerNote.note"
        />
        <p className="mt-1 text-small text-text-muted">{tn('repair.customerNote.hint')}</p>
      </StepDialog>
      {leave.confirm}
    </>
  );
}
