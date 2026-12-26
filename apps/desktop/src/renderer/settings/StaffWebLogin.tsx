// "Akses web" (owner decision 2026-12-13): an owner gives a Manajer or bookkeeper an account name and
// a first password for the web app, gives a new password, or takes the sign-in away, which blocks
// the browsers it opened. Read and changed on the server, as the signed-in owner.
import {
  ACCOUNT_PASSWORD_MAX,
  ACCOUNT_PASSWORD_MIN,
  webLoginFailure,
  type StaffMember,
  type WebLoginFailure,
} from '@bolusi/core';
import type { WebLoginControls } from '@bolusi/device/bootstrap/staff';
import {
  suggestedWebLogin,
  webLoginFailureText,
  webLoginProblems,
  webLoginStatus,
  type WebLoginRead,
} from '@bolusi/device/models/staff/model';
import { t } from '@bolusi/i18n';
import { Banner, Button, ConfirmDialog, Dialog, TextField } from '@bolusi/ui-web';
import { Globe } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

function failureText(failure: WebLoginFailure): string {
  return failure === 'offline' ? t('auth.pc.settings.staffOffline') : webLoginFailureText(failure);
}

/** The person dialog's "Akses web" row, and the dialogs it opens in place of that dialog. */
export function useStaffWebLogin({
  member,
  controls,
  leaveFor,
  onDone,
}: {
  readonly member: StaffMember | null;
  readonly controls: WebLoginControls | undefined;
  /** Runs what leaves the person dialog, once its unsaved changes may be dropped. */
  readonly leaveFor: (go: () => void) => void;
  /** The change went through: the panel says so and closes the person dialog. */
  readonly onDone: (message: string) => void;
}): {
  /** A dialog of this row is open: the person dialog steps aside for it. */
  readonly open: boolean;
  readonly row: React.JSX.Element | null;
  readonly dialogs: React.JSX.Element | null;
} {
  const [read, setRead] = useState<WebLoginRead>({ kind: 'loading' });
  const [asking, setAsking] = useState<'set' | 'clear' | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<WebLoginFailure | null>(null);
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [attempted, setAttempted] = useState(false);
  const latest = useRef(controls);
  latest.current = controls;
  const memberId = member?.id;

  useEffect(() => {
    if (memberId === undefined || latest.current === undefined) return undefined;
    let live = true;
    latest.current.read(memberId).then(
      (current) => {
        if (live) setRead({ kind: 'ready', login: current });
      },
      () => {
        if (live) setRead({ kind: 'failed' });
      },
    );
    return () => {
      live = false;
    };
  }, [memberId]);

  // The idle lock hides the page: a password being typed does not wait behind it.
  useEffect(() => () => setPassword(''), []);

  if (member === null || controls === undefined) return { open: false, row: null, dialogs: null };
  const current = read.kind === 'ready' ? read.login : null;

  const start = (): void => {
    setLogin(current ?? suggestedWebLogin(member.name));
    setPassword('');
    setAttempted(false);
    setFailure(null);
    setAsking('set');
  };
  const run = (work: () => Promise<void>, message: string): void => {
    setBusy(true);
    setFailure(null);
    void work().then(
      () => {
        setBusy(false);
        setAsking(null);
        onDone(message);
      },
      (error: unknown) => {
        setBusy(false);
        setFailure(webLoginFailure(error));
      },
    );
  };
  const { login: loginProblem, password: passwordProblem } = webLoginProblems(login, password);
  const save = (): void => {
    setAttempted(true);
    if (busy || loginProblem !== undefined || passwordProblem !== undefined) return;
    const name = login.trim();
    run(
      () => controls.set(member.id, name, password),
      t('auth.staff.webLoginSaved', { name: member.name, login: name }),
    );
  };

  const row = (
    <div
      className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-border px-4 py-3"
      data-testid="desktop.staff.edit.web"
    >
      <div className="flex min-w-0 flex-1 basis-56 items-start gap-3">
        <Globe className="mt-0.5 size-5 shrink-0 text-text-muted" aria-hidden />
        <div className="flex min-w-0 flex-col">
          <p className="text-body font-semibold text-text">{t('auth.staff.webTitle')}</p>
          <p className="break-words text-small text-text-muted">{webLoginStatus(read)}</p>
        </div>
      </div>
      {read.kind !== 'ready' ? null : (
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {current === null ? null : (
            <Button
              label={t('auth.staff.webClear')}
              variant="dangerText"
              size="sm"
              onClick={() =>
                leaveFor(() => {
                  setFailure(null);
                  setAsking('clear');
                })
              }
              data-testid="desktop.staff.edit.web.clear"
            />
          )}
          <Button
            label={t(current === null ? 'auth.staff.webGive' : 'auth.staff.webNewPassword')}
            size="sm"
            onClick={() => leaveFor(start)}
            data-testid="desktop.staff.edit.web.set"
          />
        </div>
      )}
    </div>
  );

  const dialogs = (
    <>
      <Dialog
        open={asking === 'set'}
        onRequestClose={() => {
          if (!busy) setAsking(null);
        }}
        title={t('auth.staff.webSetTitle', { name: member.name })}
        description={t('auth.staff.webSetLead', { name: member.name })}
        closeLabel={t('core.action.close')}
        size="sm"
        testId="desktop.staff.web"
        banner={
          failure === null ? undefined : (
            <Banner
              tone={failure === 'offline' ? 'warning' : 'danger'}
              message={failureText(failure)}
            />
          )
        }
        footer={
          <>
            <Button label={t('core.action.back')} onClick={() => setAsking(null)} disabled={busy} />
            <Button
              label={t(current === null ? 'auth.staff.webGive' : 'auth.staff.webSave')}
              variant="primary"
              onClick={save}
              busy={busy}
              data-testid="desktop.staff.web.save"
            />
          </>
        }
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <TextField
            label={t('auth.enroll.identifierField')}
            value={login}
            maxLength={64}
            error={attempted ? loginProblem : undefined}
            onChange={(event) => {
              setFailure(null);
              setLogin(event.target.value);
            }}
            autoComplete="off"
            spellCheck={false}
            disabled={busy || current !== null}
            data-testid="desktop.staff.web.login"
          />
          <TextField
            label={t(
              current === null ? 'auth.staff.webPassword' : 'auth.staff.webNewPasswordField',
            )}
            hint={t('auth.staff.webPasswordHint', { count: ACCOUNT_PASSWORD_MIN })}
            value={password}
            maxLength={ACCOUNT_PASSWORD_MAX}
            error={attempted ? passwordProblem : undefined}
            onChange={(event) => {
              setFailure(null);
              setPassword(event.target.value);
            }}
            autoComplete="new-password"
            spellCheck={false}
            disabled={busy}
            autoFocus
            data-testid="desktop.staff.web.password"
          />
          <button type="submit" hidden />
        </form>
      </Dialog>
      <ConfirmDialog
        open={asking === 'clear'}
        title={t('auth.staff.webClearTitle', { name: member.name })}
        message={t('auth.staff.webClearBody', { name: member.name })}
        confirmLabel={t('auth.staff.webClear')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() =>
          run(() => controls.clear(member.id), t('auth.staff.webCleared', { name: member.name }))
        }
        onCancel={() => setAsking(null)}
        testId="desktop.staff.webClear"
      />
    </>
  );
  return { open: asking !== null, row, dialogs };
}
