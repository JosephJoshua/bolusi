// Signing in with a PIN, and the two cases where there is nothing to type yet: a PIN locked after
// too many wrong tries, and someone who has no PIN on this PC. The owner who registered the PC
// makes their own first PIN here. What the pad shows comes from the phone's PIN models, so the
// lockout rules read the same on both.
import { approvalPinFailure, type PinAttemptRow } from '@bolusi/core';
import { t, translateRoleKey } from '@bolusi/i18n';
import {
  forgottenPinFailureKey,
  forgottenPinReducer,
  forgottenPinStart,
} from '@bolusi/device/models/pin/forgotten-pin';
import {
  mayReplaceForgottenPin,
  pinHelpKeys,
  pinMessage,
  pinPadState,
  pinView,
  type LastAttempt,
} from '@bolusi/device/models/pin/model';
import {
  advanceNewPin,
  NEW_PIN_START,
  newPinFeedbackKey,
  newPinPadState,
  newPinPromptKey,
  type NewPinEntry,
  newPinPadKey,
} from '@bolusi/device/models/pin/new-pin';
import type { SwitcherUser } from '@bolusi/device/models/switcher/model';
import { Avatar, Button, PinPad, SecretField } from '@bolusi/ui-web';
import { clsx } from 'clsx';
import { KeyRound, Lock } from 'lucide-react';
import { useEffect, useReducer, useRef, useState } from 'react';

import { AuthLayout } from './AuthLayout.js';

/** What a PIN submission came to, as the screen needs it. */
export type PinSubmitResult = 'opened' | 'wrong' | 'gated' | 'needsFirstPin' | 'failed';

/** Re-render every second while a lockout counts down. */
function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [ticking]);
  return ticking ? now : Date.now();
}

function Person({ user }: { readonly user: SwitcherUser }): React.JSX.Element {
  const role = user.roleKeys.map((key) => translateRoleKey(key)).join(', ');
  return (
    <div className="flex flex-col items-center gap-2 text-center" data-testid="pin.person">
      <Avatar userId={user.id} name={user.name} size={56} />
      <p className="break-words text-heading font-semibold text-text">{user.name}</p>
      {role === '' ? null : <p className="-mt-1 text-small text-text-muted">{role}</p>}
    </div>
  );
}

/**
 * Who, the pad, and what else can be done; in a short window the pad stands beside the rest, so
 * nothing has to be scrolled to.
 */
function PinLayout({
  storeName,
  user,
  title,
  pad,
  children,
  testId,
}: {
  readonly storeName: string | null;
  readonly user: SwitcherUser;
  readonly title: string;
  readonly pad: React.ReactNode;
  readonly children: React.ReactNode;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <AuthLayout storeName={storeName} width="pin" testId={testId}>
      <div className="grid gap-x-8 gap-y-4 short:grid-cols-2">
        <div className="mb-2 short:mb-0 short:self-end">
          <Person user={user} />
        </div>
        <div className="short:col-start-2 short:row-span-2 short:row-start-1">
          <h1 className="mb-4 text-center text-title font-bold text-text">{title}</h1>
          {pad}
        </div>
        <div className="flex flex-col gap-2">{children}</div>
      </div>
    </AuthLayout>
  );
}

function Message({
  text,
  tone,
  testId,
}: {
  readonly text: string | undefined;
  readonly tone: 'muted' | 'danger';
  readonly testId: string;
}): React.JSX.Element {
  // The line keeps its height when empty, so the pad does not jump as messages come and go.
  return (
    <p
      role={tone === 'danger' ? 'alert' : undefined}
      data-testid={testId}
      className={clsx(
        'flex min-h-[44px] items-center text-center text-body',
        tone === 'danger' ? 'text-danger' : 'text-text-muted',
      )}
    >
      {text ?? ''}
    </p>
  );
}

export function PinScreen({
  storeName,
  user,
  row,
  onSubmit,
  onSwitchUser,
  onReplaceForgotten,
}: {
  readonly storeName: string | null;
  readonly user: SwitcherUser;
  readonly row: PinAttemptRow | null;
  readonly onSubmit: (pin: string) => Promise<PinSubmitResult>;
  readonly onSwitchUser: () => void;
  /** Given on a person's own browser: a main owner makes a new PIN with their account password. */
  readonly onReplaceForgotten?: ((password: string, newPin: string) => Promise<void>) | undefined;
}): React.JSX.Element {
  const [last, setLast] = useState<LastAttempt>('none');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const delayed = row?.notBefore !== null && row?.notBefore !== undefined;
  const now = useNow(delayed);
  const view = pinView(row, now, last);
  const switchUser = (
    <Button
      label={t('auth.pc.otherPerson')}
      variant="text"
      onClick={onSwitchUser}
      className="self-center"
      data-testid="pin.switch"
    />
  );

  const submit = async (pin: string): Promise<void> => {
    setBusy(true);
    setFailed(false);
    const result = await onSubmit(pin).catch((): PinSubmitResult => 'failed');
    setBusy(false);
    if (result === 'wrong') {
      setLast('wrong');
      setAttempt((n) => n + 1);
    } else if (result === 'failed') {
      setFailed(true);
    } else {
      setLast('none');
    }
  };

  const mayReplace = mayReplaceForgottenPin(user.roleKeys, onReplaceForgotten !== undefined);
  if (replacing && onReplaceForgotten !== undefined) {
    return (
      <ForgottenPinScreen
        storeName={storeName}
        user={user}
        onReplace={onReplaceForgotten}
        onDone={(pin) => {
          setReplacing(false);
          void submit(pin);
        }}
        onBack={() => setReplacing(false)}
      />
    );
  }

  if (view.kind === 'lockedOut' || user.needsFirstPin) {
    const lockedOut = view.kind === 'lockedOut';
    const Icon = lockedOut ? Lock : KeyRound;
    return (
      <AuthLayout storeName={storeName} testId={lockedOut ? 'pin.lockedOut' : 'pin.noPin'}>
        <Person user={user} />
        <div className="my-6 flex flex-col items-center gap-2 rounded-sm bg-surface-alt px-6 py-5 text-center">
          <Icon size={28} strokeWidth={1.75} aria-hidden className="text-text-muted" />
          <p className="text-heading font-semibold text-text">
            {t(lockedOut ? 'auth.pin.lockedOutTitle' : 'auth.pin.noPinTitle')}
          </p>
          <p className="text-body text-text-muted">
            {t(
              !lockedOut
                ? 'auth.pin.noPinBody'
                : mayReplace
                  ? 'auth.pin.forgotten.locked'
                  : pinHelpKeys(user.roleKeys).lockedOut,
            )}
          </p>
        </div>
        <div className="flex flex-col gap-2">
          {lockedOut && mayReplace ? (
            <Button
              label={t('auth.pin.forgotten.start')}
              variant="primary"
              onClick={() => setReplacing(true)}
              data-testid="pin.replaceForgotten"
            />
          ) : null}
          {/* Whoever can help signs in here, so choosing another person is the way on. */}
          <Button
            label={t('core.account.switchUser')}
            variant={lockedOut && mayReplace ? 'text' : 'secondary'}
            onClick={onSwitchUser}
            data-testid="pin.switch"
          />
        </div>
      </AuthLayout>
    );
  }

  const padState = busy ? 'busy' : pinPadState(view);
  const message = failed ? t('core.errors.UNEXPECTED') : pinMessage(view);
  return (
    <PinLayout
      storeName={storeName}
      user={user}
      title={t('auth.pin.title')}
      testId="pin"
      pad={
        <PinPad
          key={attempt}
          state={padState}
          onComplete={(pin) => void submit(pin)}
          label={t('auth.pin.title')}
          deleteLabel={t('core.action.delete')}
          message={
            <Message
              text={message}
              tone={view.kind === 'entry' && !failed ? 'muted' : 'danger'}
              testId="pin.message"
            />
          }
          testId="pin.pad"
        />
      }
    >
      <div className="flex items-center justify-center gap-2">
        {switchUser}
        <Button
          label={t('auth.pin.forgotTitle')}
          variant="text"
          aria-expanded={mayReplace ? undefined : forgotOpen}
          onClick={() => (mayReplace ? setReplacing(true) : setForgotOpen((open) => !open))}
          data-testid="pin.forgot"
        />
      </div>
      {forgotOpen ? (
        <p
          className="rounded-sm bg-surface-alt px-4 py-3 text-center text-body text-text"
          data-testid="pin.forgot.text"
        >
          {t(pinHelpKeys(user.roleKeys).forgot)}
        </p>
      ) : null}
    </PinLayout>
  );
}

/** The owner who registered this PC makes their own first PIN: type it, repeat it, then in. */
export function FirstPinScreen({
  storeName,
  user,
  onSave,
  onSwitchUser,
}: {
  readonly storeName: string | null;
  readonly user: SwitcherUser;
  readonly onSave: (pin: string) => Promise<void>;
  readonly onSwitchUser: () => void;
}): React.JSX.Element {
  const [entry, setEntry] = useState<NewPinEntry>(NEW_PIN_START);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const complete = (pin: string): void => {
    const next = advanceNewPin(entry, pin);
    setFailed(false);
    if (next.kind !== 'matched') {
      setEntry(next);
      return;
    }
    setSaving(true);
    onSave(next.pin).catch(() => {
      setSaving(false);
      setFailed(true);
      setEntry(NEW_PIN_START);
    });
  };

  const feedback = newPinFeedbackKey(entry);
  return (
    <PinLayout
      storeName={storeName}
      user={user}
      title={t(newPinPromptKey(entry))}
      testId="pin.setup"
      pad={
        <PinPad
          key={newPinPadKey(entry)}
          state={saving ? 'busy' : newPinPadState(entry)}
          onComplete={complete}
          label={t(newPinPromptKey(entry))}
          deleteLabel={t('core.action.delete')}
          message={
            <Message
              text={
                failed
                  ? t('auth.pin.setup.failed')
                  : saving
                    ? t('auth.pin.saving')
                    : feedback === null
                      ? undefined
                      : t(feedback)
              }
              tone={failed || newPinPadState(entry) === 'error' ? 'danger' : 'muted'}
              testId="pin.setup.message"
            />
          }
          testId="pin.setup.pad"
        />
      }
    >
      <Button
        label={t('auth.pc.otherPerson')}
        variant="text"
        onClick={onSwitchUser}
        disabled={saving}
        className="self-center"
        data-testid="pin.setup.switch"
      />
    </PinLayout>
  );
}

/**
 * A main owner who forgot their PIN, on their own browser (owner decision 2026-12-27): their account
 * password, the new PIN twice, then in. Only the server can say yes, so it needs the internet.
 */
export function ForgottenPinScreen({
  storeName,
  user,
  onReplace,
  onDone,
  onBack,
}: {
  readonly storeName: string | null;
  readonly user: SwitcherUser;
  readonly onReplace: (password: string, newPin: string) => Promise<void>;
  readonly onDone: (pin: string) => void;
  readonly onBack: () => void;
}): React.JSX.Element {
  const [phase, dispatch] = useReducer(forgottenPinReducer, undefined, forgottenPinStart);
  const [password, setPassword] = useState('');
  const calls = useRef({ onReplace, onDone });
  calls.current = { onReplace, onDone };

  useEffect(() => {
    if (phase.kind === 'done') calls.current.onDone(phase.pin);
    if (phase.kind !== 'saving' || phase.proof?.kind !== 'password') return undefined;
    let cancelled = false;
    void calls.current.onReplace(phase.proof.password, phase.pin).then(
      () => !cancelled && dispatch({ kind: 'saved', approved: true }),
      (error: unknown) => {
        if (cancelled) return;
        // The refusal is about an empty field, ready to be typed again.
        setPassword('');
        dispatch({ kind: 'failed', failure: approvalPinFailure(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [phase]);

  const back = (
    <Button
      label={t('core.action.back')}
      variant="text"
      onClick={onBack}
      disabled={phase.kind === 'saving' || phase.kind === 'done'}
      className="self-center"
      data-testid="pin.forgotten.back"
    />
  );
  if (phase.kind === 'proof') {
    return (
      <AuthLayout storeName={storeName} testId="pin.forgotten">
        <Person user={user} />
        <form
          className="mt-6 flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (password !== '')
              dispatch({ kind: 'proved', proof: { kind: 'password', password } });
          }}
        >
          <h1 className="text-center text-title font-bold text-text">
            {t('auth.pin.forgotten.title')}
          </h1>
          <p className="-mt-2 text-center text-body text-text">{t('auth.pin.forgotten.body')}</p>
          <SecretField
            label={t('auth.approval.setup.passwordLabel')}
            showLabel={t('auth.pc.showPassword')}
            hideLabel={t('auth.pc.hidePassword')}
            value={password}
            maxLength={128}
            autoFocus
            // Typing again answers it.
            error={
              password === '' && phase.failure !== null
                ? t(forgottenPinFailureKey(phase.failure))
                : undefined
            }
            onChange={(event) => setPassword(event.target.value)}
            data-testid="pin.forgotten.password"
          />
          <Button
            type="submit"
            label={t('auth.approval.setup.next')}
            variant="primary"
            disabled={password === ''}
            data-testid="pin.forgotten.next"
          />
          {back}
        </form>
      </AuthLayout>
    );
  }

  const entry = phase.kind === 'new' ? phase.entry : null;
  const feedback = entry === null ? null : newPinFeedbackKey(entry);
  const prompt = t(entry === null ? 'auth.pin.setup.repeat' : newPinPromptKey(entry));
  return (
    <PinLayout
      storeName={storeName}
      user={user}
      title={prompt}
      testId="pin.forgotten.new"
      pad={
        <PinPad
          key={entry === null ? 'saving' : newPinPadKey(entry)}
          state={entry === null ? 'busy' : newPinPadState(entry)}
          onComplete={(pin) => dispatch({ kind: 'enteredNew', pin })}
          label={prompt}
          deleteLabel={t('core.action.delete')}
          message={
            <Message
              text={
                entry === null ? t('auth.pin.saving') : feedback === null ? undefined : t(feedback)
              }
              tone={entry !== null && newPinPadState(entry) === 'error' ? 'danger' : 'muted'}
              testId="pin.forgotten.message"
            />
          }
          testId="pin.forgotten.pad"
        />
      }
    >
      {back}
    </PinLayout>
  );
}
