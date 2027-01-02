// "Akun": who is signed in and their own PIN. Changing it asks for the current PIN, then the new
// one twice, through the phone's change-PIN model: a wrong current PIN counts towards the lockout
// exactly as at sign-in, and only a confirmed new PIN is ever saved.
import { t } from '@bolusi/i18n';
import {
  CHANGE_PIN_START,
  changeFeedbackKey,
  changePadState,
  changePinFailure,
  changePinReducer,
  changePromptKey,
  type ChangePinPhase,
} from '@bolusi/device/models/pin/change-pin.model';
import { newPinPadKey } from '@bolusi/device/models/pin/new-pin';
import {
  Avatar,
  Button,
  Card,
  Dialog,
  ForgottenWhenHidden,
  PinPad,
  SettingsPanel,
} from '@bolusi/ui-web';
import { clsx } from 'clsx';
import { CircleCheck, KeyRound, Lock } from 'lucide-react';
import {
  useEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

import type { CounterPerson } from '../Counter.js';
import { ChangePasswordDialog } from './ChangePassword.js';

export function AccountPanel({
  person,
  changePin,
  changePassword,
  approvalPin,
}: {
  readonly person: CounterPerson;
  readonly changePin: ((currentPin: string, newPin: string) => Promise<void>) | undefined;
  /** The account password, for the main owner; REJECTS with a `PasswordChangeError`. */
  readonly changePassword?:
    ((currentPassword: string, newPassword: string) => Promise<void>) | undefined;
  /** The approval PIN's card, for someone who makes decisions (approval-pin.tsx). */
  readonly approvalPin?: ReactNode;
}): React.JSX.Element {
  const [changing, setChanging] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  return (
    <SettingsPanel title={t('auth.pc.settings.account')} testId="desktop.settings.account">
      <Card>
        <div className="flex items-center gap-4" data-testid="desktop.settings.account.who">
          <Avatar userId={person.userId} name={person.name} size={56} />
          <div className="flex min-w-0 flex-col">
            <p className="break-words text-heading font-semibold text-text">{person.name}</p>
            {person.role === '' ? null : (
              <p className="break-words text-body text-text-muted">{person.role}</p>
            )}
          </div>
        </div>
      </Card>
      {changePin === undefined ? null : (
        <Card>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-alt text-text-muted">
                <KeyRound size={18} aria-hidden />
              </span>
              <div className="flex min-w-0 flex-col">
                <p className="text-body font-semibold text-text">
                  {t('auth.pc.settings.pinTitle')}
                </p>
                <p className="text-small text-text-muted">{t('auth.pin.change.summary')}</p>
              </div>
            </div>
            <Button
              label={t('auth.pin.change.title')}
              onClick={() => setChanging(true)}
              data-testid="desktop.settings.changePin"
            />
          </div>
        </Card>
      )}
      {approvalPin}
      {changePassword === undefined ? null : (
        <Card>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-alt text-text-muted">
                <Lock size={18} aria-hidden />
              </span>
              <div className="flex min-w-0 flex-col">
                <p className="text-body font-semibold text-text">{t('auth.password.cardTitle')}</p>
                <p className="text-small text-text-muted">{t('auth.password.summary')}</p>
              </div>
            </div>
            <Button
              label={t('auth.password.title')}
              onClick={() => setChangingPassword(true)}
              data-testid="desktop.settings.changePassword"
            />
          </div>
        </Card>
      )}
      {changingPassword && changePassword !== undefined ? (
        <ForgottenWhenHidden>
          <ChangePasswordDialog
            onChange={changePassword}
            onClose={() => setChangingPassword(false)}
          />
        </ForgottenWhenHidden>
      ) : null}
      {changing && changePin !== undefined ? (
        <ForgottenWhenHidden>
          <ChangePinDialog
            person={person}
            changePin={changePin}
            onClose={() => setChanging(false)}
          />
        </ForgottenWhenHidden>
      ) : null}
    </SettingsPanel>
  );
}

function ChangePinDialog({
  person,
  changePin,
  onClose,
}: {
  readonly person: CounterPerson;
  readonly changePin: (currentPin: string, newPin: string) => Promise<void>;
  readonly onClose: () => void;
}): React.JSX.Element {
  const [phase, dispatch] = useReducer(changePinReducer, CHANGE_PIN_START);
  // The latest call, so a re-render while saving never cancels and reruns the change.
  const change = useRef(changePin);
  change.current = changePin;

  useEffect(() => {
    if (phase.kind !== 'submitting') return;
    let cancelled = false;
    void change.current(phase.currentPin, phase.newPin).then(
      () => {
        if (!cancelled) dispatch({ kind: 'settled', result: { ok: true } });
      },
      (error: unknown) => {
        if (!cancelled) dispatch({ kind: 'settled', result: changePinFailure(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [phase]);

  const done = phase.kind === 'done';
  const submitting = phase.kind === 'submitting';
  const prompt = changePromptKey(phase);
  const feedback = changeFeedbackKey(phase, person.roleKeys);
  const padState = submitting ? 'busy' : changePadState(phase);
  const sideBySide = usePinSideBySide();
  return (
    <Dialog
      open
      // Leaving while it saves would hide whether the PIN changed.
      onRequestClose={() => (submitting ? undefined : onClose())}
      title={t('auth.pin.change.title')}
      closeLabel={t('core.action.close')}
      size={sideBySide && !done ? 'md' : 'sm'}
      testId="desktop.changePin"
      footer={
        done ? (
          <Button
            label={t('auth.pin.staff.finish')}
            variant="primary"
            onClick={onClose}
            autoFocus
            data-testid="desktop.changePin.finish"
          />
        ) : undefined
      }
    >
      {done ? (
        <div
          className="flex flex-col items-center gap-2 py-4 text-center"
          data-testid="desktop.changePin.done"
        >
          <CircleCheck size={40} strokeWidth={1.5} aria-hidden className="text-success" />
          <p className="text-heading font-semibold text-text">{t('auth.pin.change.done')}</p>
        </div>
      ) : (
        <PinSteps
          sideBySide={sideBySide}
          person={person}
          prompt={t(prompt ?? 'auth.pin.setup.repeat')}
          message={submitting ? t('auth.pin.saving') : feedback === null ? undefined : t(feedback)}
          danger={padState === 'error' || padState === 'locked'}
          padState={padState}
          padKey={padKey(phase)}
          onComplete={(pin) => {
            if (phase.kind === 'current') dispatch({ kind: 'enteredCurrent', pin });
            else if (phase.kind === 'new') dispatch({ kind: 'enteredNew', pin });
          }}
          testId="desktop.changePin"
        />
      )}
    </Dialog>
  );
}

/** A fresh pad for each of current, new and repeat, so digits never carry over between them. */
function padKey(phase: ChangePinPhase): string {
  if (phase.kind === 'new') {
    return `new-${newPinPadKey(phase.entry)}`;
  }
  if (phase.kind === 'current') return `current-${phase.feedback}`;
  return phase.kind;
}

// The theme's `short:` window, where a dialog holding a whole pad would scroll to its keys.
const SHORT = '(max-height: 760px) and (min-width: 640px)';
const shortWindow = (): MediaQueryList | null =>
  typeof window.matchMedia === 'function' ? window.matchMedia(SHORT) : null;
function onShortChange(listener: () => void): () => void {
  const query = shortWindow();
  query?.addEventListener('change', listener);
  return () => query?.removeEventListener('change', listener);
}

/** In a short window a PIN dialog is wider (`md`), with its pad beside the rest (`PinSteps`). */
export function usePinSideBySide(): boolean {
  return useSyncExternalStore(onShortChange, () => shortWindow()?.matches === true);
}

/** Whose PIN it is, the question, the pad and the line under its dots: one PIN step in a dialog. */
export function PinSteps({
  person,
  prompt,
  message,
  danger,
  padState,
  padKey: key,
  onComplete,
  context,
  footer,
  sideBySide = false,
  testId,
}: {
  readonly person: { readonly userId: string; readonly name: string };
  readonly prompt: string;
  readonly message: string | undefined;
  readonly danger: boolean;
  readonly padState: 'entry' | 'error' | 'locked' | 'busy';
  readonly padKey: string;
  readonly onComplete: (pin: string) => void;
  /**
   * What the PIN approves. It stands in the question's place, which is then only spoken with the
   * dots: the dialog's title names the PIN.
   */
  readonly context?: ReactNode;
  /** What else can be done, under the pad. */
  readonly footer?: ReactNode;
  /** The pad beside the rest (`usePinSideBySide`), in an `md` dialog. */
  readonly sideBySide?: boolean | undefined;
  readonly testId: string;
}): React.JSX.Element {
  const words = (
    <div className="flex flex-col items-center gap-3 text-center">
      {context}
      <div className="flex max-w-full items-center gap-2">
        <Avatar userId={person.userId} name={person.name} size={32} />
        <p className="min-w-0 break-words text-body font-semibold text-text">{person.name}</p>
      </div>
      {context === undefined ? (
        <p className="text-heading font-semibold text-text" data-testid={`${testId}.prompt`}>
          {prompt}
        </p>
      ) : null}
      {sideBySide ? footer : null}
    </div>
  );
  return (
    <div className={sideBySide ? 'grid grid-cols-2 items-center gap-4' : 'flex flex-col gap-3'}>
      {words}
      <PinPad
        key={key}
        state={padState}
        onComplete={onComplete}
        label={prompt}
        deleteLabel={t('core.action.delete')}
        message={
          // The line keeps its height, so the pad does not jump as messages come and go.
          <p
            role={danger ? 'alert' : undefined}
            data-testid={`${testId}.message`}
            className={clsx(
              'flex min-h-[44px] items-center text-center text-body',
              danger ? 'text-danger' : 'text-text-muted',
            )}
          >
            {message ?? ''}
          </p>
        }
        testId={`${testId}.pad`}
      />
      {sideBySide ? null : footer}
    </div>
  );
}
