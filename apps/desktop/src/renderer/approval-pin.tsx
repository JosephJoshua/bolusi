// The approval PIN on the counter PC (owner decision 2026-11-25): asked when an owner's or
// manager's decision needs it, and set or changed from Settings › Akun. Only the server checks it,
// so every step here is online; the flows are the phone's (device models/approval-pin).
import { approvalPinFailure, type ApprovalPinProof, type DecisionAbout } from '@bolusi/core';
import { decisionAboutText } from '@bolusi/device/models/approval-pin/about';
import type { DecisionOpening } from '@bolusi/device/bootstrap/person-access';
import {
  ASK_START,
  askFeedbackKey,
  askPadKey,
  askPadState,
  askReducer,
  setupFailureKey,
  setupNewFeedbackKey,
  setupDoneKey,
  setupNewPromptKey,
  setupReducer,
  setupStart,
  type ProofKind,
  type SetupFailure,
  type SetupPhase,
} from '@bolusi/device/models/approval-pin/model';
import { newPinPadKey, newPinPadState } from '@bolusi/device/models/pin/new-pin';
import { t } from '@bolusi/i18n';
import { Button, Card, ChoiceList, Dialog, ForgottenWhenHidden, SecretField } from '@bolusi/ui-web';
import { CircleCheck, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';

import { PinSteps, usePinSideBySide } from './settings/AccountPanel.js';

/** Someone who may confirm a colleague's approval PIN here (an owner signed in on this PC). */
export interface ConfirmingOwner {
  readonly userId: string;
  readonly name: string;
}

export interface ApprovalPinPort {
  /** Open a decision session with the signed-in person's approval PIN. */
  readonly open: (approvalPin: string) => Promise<DecisionOpening>;
  /** Set their own; REJECTS with a `StaffAdminError`. */
  readonly set: (pin: string, proof: ApprovalPinProof | undefined) => Promise<void>;
  /** Whether they have one; REJECTS when it cannot be told (offline, say). */
  readonly isSet: () => Promise<boolean>;
}

interface Person {
  readonly userId: string;
  readonly name: string;
}

/**
 * The prompt a decision waits on: `ask` shows it and resolves whether a decision session opened.
 * One at a time; a second ask while one is open shares its answer.
 */
export function useDecisionPrompt(input: {
  readonly person: Person;
  readonly port: ApprovalPinPort;
  readonly proofKinds: readonly ProofKind[];
  readonly owners: readonly ConfirmingOwner[];
  /** No internet: only the server checks the PIN, so the pad waits and says so. */
  readonly offline?: boolean | undefined;
}): {
  readonly ask: (about: DecisionAbout | null) => Promise<boolean>;
  readonly prompt: React.JSX.Element | null;
} {
  // Open with what the waiting decision is (`decisionAboutText`), or '' when that is unknown.
  const [open, setOpen] = useState<string | null>(null);
  const pending = useRef<{ promise: Promise<boolean>; resolve: (opened: boolean) => void } | null>(
    null,
  );
  const ask = useCallback((about: DecisionAbout | null): Promise<boolean> => {
    if (pending.current !== null) return pending.current.promise;
    let resolve: (opened: boolean) => void = () => undefined;
    const promise = new Promise<boolean>((done) => (resolve = done));
    pending.current = { promise, resolve };
    setOpen(decisionAboutText(about) ?? '');
    return promise;
  }, []);
  const finish = useCallback((opened: boolean) => {
    const current = pending.current;
    pending.current = null;
    setOpen(null);
    current?.resolve(opened);
  }, []);
  // Leaving the screen (a lock, a switch) answers "not approved" and closes the prompt with it.
  useEffect(() => () => finish(false), [finish]);
  return {
    ask,
    prompt:
      open === null ? null : (
        <ApprovalPinAskDialog
          about={open === '' ? null : open}
          person={input.person}
          port={input.port}
          proofKinds={input.proofKinds}
          owners={input.owners}
          offline={input.offline === true}
          onDone={finish}
        />
      ),
  };
}

function ApprovalPinAskDialog({
  about,
  person,
  port,
  proofKinds,
  owners,
  offline,
  onDone,
}: {
  /** What is being approved ("Menyetujui: Diskon Rp 50.000"). */
  readonly about: string | null;
  readonly person: Person;
  readonly port: ApprovalPinPort;
  readonly proofKinds: readonly ProofKind[];
  readonly owners: readonly ConfirmingOwner[];
  readonly offline: boolean;
  readonly onDone: (opened: boolean) => void;
}): React.JSX.Element {
  const [phase, dispatch] = useReducer(askReducer, ASK_START);
  const [settingUp, setSettingUp] = useState(false);
  const portRef = useRef(port);
  portRef.current = port;
  const sideBySide = usePinSideBySide();

  // Read whether they have one as the pad opens; offline or failing, the pad stays and the PIN
  // itself answers.
  useEffect(() => {
    let cancelled = false;
    void portRef.current.isSet().then(
      (set) => !cancelled && dispatch({ kind: 'known', set }),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (phase.kind !== 'checking') return;
    let cancelled = false;
    void portRef.current.open(phase.pin).then(
      (outcome) => !cancelled && dispatch({ kind: 'checked', outcome }),
      () => !cancelled && dispatch({ kind: 'checked', outcome: 'failed' }),
    );
    return () => {
      cancelled = true;
    };
  }, [phase]);

  useEffect(() => {
    if (phase.kind === 'opened') onDone(true);
  }, [phase, onDone]);

  if (settingUp) {
    return (
      <ApprovalPinSetupDialog
        person={person}
        port={port}
        // They have none, or forgot it: their current one is no proof.
        proofKinds={proofKinds.filter((kind) => kind !== 'current')}
        owners={owners}
        openAfter
        onClose={(approved) => onDone(approved)}
      />
    );
  }

  const busy = phase.kind === 'checking';
  const feedback = askFeedbackKey(phase);
  const waiting = offline && !busy;
  return (
    <Dialog
      open
      onRequestClose={() => (busy ? undefined : onDone(false))}
      title={
        phase.kind === 'notSet' ? t('auth.approval.ask.notSetTitle') : t('auth.approval.ask.title')
      }
      closeLabel={t('core.action.close')}
      size={sideBySide && phase.kind !== 'notSet' ? 'md' : 'sm'}
      testId="desktop.approvalAsk"
      footer={
        phase.kind === 'notSet' ? (
          <>
            <Button label={t('core.action.back')} onClick={() => onDone(false)} />
            <Button
              label={t('auth.approval.ask.create')}
              variant="primary"
              autoFocus
              onClick={() => setSettingUp(true)}
              data-testid="desktop.approvalAsk.create"
            />
          </>
        ) : undefined
      }
    >
      {phase.kind === 'notSet' ? (
        <p className="text-body text-text" data-testid="desktop.approvalAsk.notSet">
          {t('auth.approval.ask.notSetBody')}
        </p>
      ) : (
        <PinSteps
          sideBySide={sideBySide}
          context={
            about === null ? undefined : (
              <p
                className="text-heading font-semibold text-text"
                data-testid="desktop.approvalAsk.about"
              >
                {about}
              </p>
            )
          }
          person={person}
          prompt={t('auth.approval.ask.prompt')}
          message={
            waiting
              ? t('auth.approval.ask.offlineNotice')
              : feedback === null
                ? undefined
                : t(feedback)
          }
          danger={waiting || (phase.kind === 'enter' && phase.feedback !== null)}
          padState={waiting ? 'locked' : askPadState(phase)}
          padKey={askPadKey(phase)}
          onComplete={(pin) => dispatch({ kind: 'entered', pin })}
          footer={
            <div className="flex flex-col items-center gap-1 text-center">
              <p className="text-small text-text-muted">{t('auth.approval.ask.body')}</p>
              <Button
                label={t('auth.approval.ask.forgot')}
                variant="text"
                size="sm"
                // Making a new one needs the internet too.
                disabled={busy || offline}
                onClick={() => setSettingUp(true)}
                data-testid="desktop.approvalAsk.forgot"
              />
            </div>
          }
          testId="desktop.approvalAsk"
        />
      )}
    </Dialog>
  );
}

/** Settings › Akun: what the approval PIN is for, and setting or changing it. */
export function ApprovalPinCard({
  person,
  port,
  proofKinds,
  owners,
}: {
  readonly person: Person;
  readonly port: ApprovalPinPort;
  readonly proofKinds: readonly ProofKind[];
  readonly owners: readonly ConfirmingOwner[];
}): React.JSX.Element {
  // The ways offered once it is known whether they have one: "the current one" only when they do.
  const [setting, setSetting] = useState<readonly ProofKind[] | null>(null);
  const [checking, setChecking] = useState(false);
  const start = (): void => {
    setChecking(true);
    void port
      .isSet()
      // Unknown (offline): offered, and the server says if it is wrong.
      .catch(() => true)
      .then((set) => {
        setChecking(false);
        setSetting(set ? proofKinds : proofKinds.filter((kind) => kind !== 'current'));
      });
  };
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-alt text-text-muted">
            <ShieldCheck size={18} aria-hidden />
          </span>
          <div className="flex min-w-0 flex-col">
            <p className="text-body font-semibold text-text">{t('auth.approval.title')}</p>
            <p className="text-small text-text-muted">{t('auth.approval.summary')}</p>
          </div>
        </div>
        <Button
          label={t('auth.approval.set')}
          onClick={start}
          busy={checking}
          data-testid="desktop.settings.approvalPin"
        />
      </div>
      {setting !== null ? (
        <ForgottenWhenHidden>
          <ApprovalPinSetupDialog
            person={person}
            port={port}
            proofKinds={setting}
            owners={owners}
            onClose={() => setSetting(null)}
          />
        </ForgottenWhenHidden>
      ) : null}
    </Card>
  );
}

/**
 * Setting the approval PIN: the proof the server asks for here, then the new PIN twice. With
 * `openAfter` (asked by a decision), the new PIN opens a decision session at once.
 */
export function ApprovalPinSetupDialog({
  person,
  port,
  proofKinds,
  owners,
  openAfter = false,
  onClose,
}: {
  readonly person: Person;
  readonly port: ApprovalPinPort;
  readonly proofKinds: readonly ProofKind[];
  readonly owners: readonly ConfirmingOwner[];
  readonly openAfter?: boolean;
  readonly onClose: (approved: boolean) => void;
}): React.JSX.Element {
  const [phase, dispatch] = useReducer(setupReducer, proofKinds, setupStart);
  const portRef = useRef(port);
  portRef.current = port;

  useEffect(() => {
    if (phase.kind !== 'saving') return;
    let cancelled = false;
    void (async () => {
      try {
        await portRef.current.set(phase.pin, phase.proof ?? undefined);
      } catch (error) {
        if (!cancelled) dispatch({ kind: 'failed', failure: approvalPinFailure(error) });
        return;
      }
      // From a decision, it goes ahead only if a session opened with the new PIN.
      const approved =
        !openAfter || (await portRef.current.open(phase.pin).catch(() => 'failed')) === 'opened';
      if (!cancelled) dispatch({ kind: 'saved', approved });
    })();
    return () => {
      cancelled = true;
    };
  }, [phase, openAfter]);

  const sideBySide = usePinSideBySide();
  const asksPin =
    phase.kind === 'new' ||
    phase.kind === 'saving' ||
    (phase.kind === 'proof' && phase.proofKind !== 'password');
  const saving = phase.kind === 'saving';
  const done = phase.kind === 'done';
  const approved = phase.kind === 'done' && phase.approved;
  return (
    <Dialog
      open
      onRequestClose={() => (saving ? undefined : onClose(approved))}
      title={t('auth.approval.setup.title')}
      closeLabel={t('core.action.close')}
      size={sideBySide && asksPin ? 'md' : 'sm'}
      testId="desktop.approvalSetup"
      footer={
        done ? (
          <Button
            label={t('auth.pin.staff.finish')}
            variant="primary"
            autoFocus
            onClick={() => onClose(approved)}
            data-testid="desktop.approvalSetup.finish"
          />
        ) : undefined
      }
    >
      <SetupBody
        sideBySide={sideBySide}
        person={person}
        phase={phase}
        owners={owners}
        dispatch={dispatch}
      />
    </Dialog>
  );
}

function SetupBody({
  sideBySide,
  person,
  phase,
  owners,
  dispatch,
}: {
  readonly sideBySide: boolean;
  readonly person: Person;
  readonly phase: SetupPhase;
  readonly owners: readonly ConfirmingOwner[];
  readonly dispatch: React.Dispatch<Parameters<typeof setupReducer>[1]>;
}): React.JSX.Element {
  switch (phase.kind) {
    case 'chooseProof':
      return (
        <div className="flex flex-col gap-3">
          <p className="text-body font-semibold text-text">
            {t('auth.approval.setup.chooseProof')}
          </p>
          <ChoiceList
            label={t('auth.approval.setup.chooseProof')}
            options={phase.kinds.map((kind) => ({
              value: kind,
              label: t(`auth.approval.setup.proof.${kind}`),
              detail: t(`auth.approval.setup.proofHint.${kind}`),
            }))}
            value={null}
            onChange={(proofKind) => dispatch({ kind: 'choseProof', proofKind })}
            testId="desktop.approvalSetup.proofs"
          />
        </div>
      );
    case 'proof':
      return (
        <ProofStep
          sideBySide={sideBySide}
          person={person}
          proofKind={phase.proofKind}
          refusedOwnerId={phase.ownerId}
          failure={phase.failure}
          tries={phase.tries}
          owners={owners}
          onProof={(proof) => dispatch({ kind: 'proved', proof })}
        />
      );
    case 'new':
    case 'saving': {
      const entry = phase.kind === 'new' ? phase.entry : null;
      const refused = phase.kind === 'new' ? (phase.failure ?? null) : null;
      const feedback =
        refused !== null
          ? setupFailureKey(refused, null)
          : entry === null
            ? null
            : setupNewFeedbackKey(entry);
      return (
        <PinSteps
          sideBySide={sideBySide}
          person={person}
          prompt={t(entry === null ? 'auth.approval.setup.repeat' : setupNewPromptKey(entry))}
          message={
            phase.kind === 'saving'
              ? t('auth.approval.setup.saving')
              : feedback === null
                ? undefined
                : t(feedback)
          }
          danger={refused !== null || (entry !== null && newPinPadState(entry) === 'error')}
          padState={entry === null ? 'busy' : newPinPadState(entry)}
          padKey={entry === null ? 'saving' : `new-${newPinPadKey(entry)}`}
          onComplete={(pin) => dispatch({ kind: 'enteredNew', pin })}
          testId="desktop.approvalSetup"
        />
      );
    }
    case 'done': {
      const note = setupDoneKey(phase);
      return (
        <div
          className="flex flex-col items-center gap-2 py-4 text-center"
          data-testid="desktop.approvalSetup.done"
        >
          <CircleCheck size={40} strokeWidth={1.5} aria-hidden className="text-success" />
          <p className="text-heading font-semibold text-text">{t('auth.approval.setup.done')}</p>
          {note === null ? null : <p className="text-body text-text-muted">{t(note)}</p>}
        </div>
      );
    }
  }
}

function ProofStep({
  sideBySide,
  person,
  proofKind,
  refusedOwnerId,
  failure,
  tries,
  owners,
  onProof,
}: {
  readonly sideBySide: boolean;
  readonly person: Person;
  readonly proofKind: ProofKind;
  /** The owner whose PIN was just refused, whose pad `failure` is about. */
  readonly refusedOwnerId: string | null;
  readonly failure: SetupFailure | null;
  readonly tries: number;
  readonly owners: readonly ConfirmingOwner[];
  readonly onProof: (proof: ApprovalPinProof) => void;
}): React.JSX.Element {
  const [password, setPassword] = useState('');
  const [ownerId, setOwnerId] = useState<string | null>(
    refusedOwnerId ?? (owners.length === 1 ? owners[0]!.userId : null),
  );
  const message = failure === null ? undefined : t(setupFailureKey(failure, proofKind));
  if (proofKind === 'current') {
    return (
      <PinSteps
        sideBySide={sideBySide}
        person={person}
        prompt={t('auth.approval.setup.currentPrompt')}
        message={message}
        danger={failure !== null}
        padState={failure === null ? 'entry' : 'error'}
        padKey={`current-${tries}`}
        onComplete={(pin) => onProof({ kind: 'current', pin })}
        testId="desktop.approvalSetup.current"
      />
    );
  }
  if (proofKind === 'password') {
    return (
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (password !== '') onProof({ kind: 'password', password });
        }}
      >
        <SecretField
          label={t('auth.approval.setup.passwordLabel')}
          showLabel={t('auth.pc.showPassword')}
          hideLabel={t('auth.pc.hidePassword')}
          value={password}
          maxLength={128}
          autoFocus
          // Typing again answers it.
          error={password === '' ? message : undefined}
          onChange={(event) => setPassword(event.target.value)}
          data-testid="desktop.approvalSetup.password"
        />
        <div className="flex justify-end">
          <Button
            type="submit"
            label={t('auth.approval.setup.next')}
            variant="primary"
            disabled={password === ''}
            data-testid="desktop.approvalSetup.passwordNext"
          />
        </div>
      </form>
    );
  }
  if (owners.length === 0) {
    return (
      <p className="text-body text-text" data-testid="desktop.approvalSetup.noOwner">
        {t('auth.approval.setup.noOwner')}
      </p>
    );
  }
  const owner = owners.find((candidate) => candidate.userId === ownerId) ?? null;
  if (owner === null) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-body text-text-muted">{t('auth.approval.setup.proofHint.owner')}</p>
        <ChoiceList
          label={t('auth.approval.setup.ownerLabel')}
          options={owners.map((candidate) => ({ value: candidate.userId, label: candidate.name }))}
          value={null}
          onChange={setOwnerId}
          testId="desktop.approvalSetup.owners"
        />
      </div>
    );
  }
  // Another owner's pad starts clean: the refusal was not theirs.
  const refused = owner.userId === refusedOwnerId ? message : undefined;
  return (
    <PinSteps
      sideBySide={sideBySide}
      person={{ userId: owner.userId, name: owner.name }}
      prompt={t('auth.approval.setup.ownerPrompt')}
      message={refused}
      danger={refused !== undefined}
      padState={refused === undefined ? 'entry' : 'error'}
      padKey={`owner-${owner.userId}-${tries}`}
      onComplete={(pin) => onProof({ kind: 'owner', userId: owner.userId, pin })}
      footer={
        owners.length === 1 ? null : (
          <Button
            label={t('auth.approval.setup.otherOwner')}
            variant="text"
            size="sm"
            className="self-center"
            onClick={() => setOwnerId(null)}
            data-testid="desktop.approvalSetup.otherOwner"
          />
        )
      }
      testId="desktop.approvalSetup.owner"
    />
  );
}
