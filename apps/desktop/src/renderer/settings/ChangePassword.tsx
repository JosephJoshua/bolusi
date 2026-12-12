// Changing the account password from Settings > Akun, for the main owner, who registers a new phone
// or PC with it. Online only: the server checks the current password and keeps the new one; a
// refusal keeps the dialog open with the reason.
import { passwordChangeFailure, type PasswordChangeFailure } from '@bolusi/core';
import {
  EMPTY_PASSWORD_DRAFT,
  PASSWORD_FAILURE_KEY,
  PASSWORD_PROBLEM_KEY,
  passwordProblems,
  type PasswordDraft,
} from '@bolusi/device/models/settings/password';
import { t } from '@bolusi/i18n';
import { Banner, Button, Dialog, SecretField } from '@bolusi/ui-web';
import { CircleCheck } from 'lucide-react';
import { useState } from 'react';

const FIELDS = [
  { field: 'current', label: 'auth.password.current' },
  { field: 'next', label: 'auth.password.new' },
  { field: 'repeat', label: 'auth.password.repeat' },
] as const;

export function ChangePasswordDialog({
  onChange,
  onClose,
}: {
  /** REJECTS with a `PasswordChangeError`. */
  readonly onChange: (currentPassword: string, newPassword: string) => Promise<void>;
  readonly onClose: () => void;
}): React.JSX.Element {
  const [draft, setDraft] = useState<PasswordDraft>(EMPTY_PASSWORD_DRAFT);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [failure, setFailure] = useState<PasswordChangeFailure | null>(null);
  const problems = passwordProblems(draft);

  const save = (): void => {
    setAttempted(true);
    if (Object.keys(problems).length > 0 || busy) return;
    setBusy(true);
    setFailure(null);
    onChange(draft.current, draft.next).then(
      () => {
        setBusy(false);
        setDone(true);
      },
      (error: unknown) => {
        setBusy(false);
        setFailure(passwordChangeFailure(error));
      },
    );
  };

  // The server's answer about the current password belongs under that field.
  const wrongPassword = failure === 'wrongPassword';
  return (
    <Dialog
      open
      // Leaving while it saves would hide whether the password changed.
      onRequestClose={() => (busy ? undefined : onClose())}
      title={t('auth.password.title')}
      closeLabel={t('core.action.close')}
      size="sm"
      testId="desktop.changePassword"
      banner={
        failure === null || wrongPassword ? undefined : (
          <Banner
            tone={failure === 'offline' ? 'warning' : 'danger'}
            message={
              failure === 'offline'
                ? t('auth.pc.settings.staffOffline')
                : t(PASSWORD_FAILURE_KEY[failure])
            }
          />
        )
      }
      footer={
        done ? (
          <Button
            label={t('auth.pin.staff.finish')}
            variant="primary"
            onClick={onClose}
            autoFocus
            data-testid="desktop.changePassword.finish"
          />
        ) : (
          <>
            <Button label={t('core.action.back')} onClick={onClose} disabled={busy} />
            <Button
              label={t('auth.password.title')}
              variant="primary"
              onClick={save}
              busy={busy}
              data-testid="desktop.changePassword.save"
            />
          </>
        )
      }
    >
      {done ? (
        <div
          className="flex flex-col items-center gap-2 py-4 text-center"
          data-testid="desktop.changePassword.done"
        >
          <CircleCheck size={40} strokeWidth={1.5} aria-hidden className="text-success" />
          <p className="text-heading font-semibold text-text">{t('auth.password.done')}</p>
          <p className="text-body text-text-muted">{t('auth.password.doneBody')}</p>
        </div>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          {FIELDS.map(({ field, label }) => {
            const problem = attempted ? problems[field] : undefined;
            return (
              <SecretField
                key={field}
                label={t(label)}
                showLabel={t('auth.pc.showPassword')}
                hideLabel={t('auth.pc.hidePassword')}
                hint={field === 'next' ? t('auth.password.hint') : undefined}
                error={
                  problem !== undefined
                    ? t(PASSWORD_PROBLEM_KEY[problem])
                    : field === 'current' && wrongPassword
                      ? t(PASSWORD_FAILURE_KEY.wrongPassword)
                      : undefined
                }
                value={draft[field]}
                maxLength={128}
                onChange={(event) => {
                  setFailure(null);
                  setDraft({ ...draft, [field]: event.target.value });
                }}
                disabled={busy}
                autoFocus={field === 'current'}
                data-testid={`desktop.changePassword.${field}`}
              />
            );
          })}
          {/* Enter in a field saves: a form with several fields submits only through a button. */}
          <button type="submit" hidden tabIndex={-1} aria-hidden />
        </form>
      )}
    </Dialog>
  );
}
