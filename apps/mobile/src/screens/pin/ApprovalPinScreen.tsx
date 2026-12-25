/**
 * The approval PIN on a phone (owner decision 2026-11-25): asked when an owner's or manager's
 * decision on a shared phone needs it, and set or changed from Settings. Only the server checks it,
 * so every step is online. The flows are the PC's (device models/approval-pin); this screen only
 * wires them to `PinEntry` and the port.
 *
 * Shown over the screen that asked (an overlay, like the camera), so that screen keeps its state
 * and its save runs once more when a decision session opened (core port.ts `retryAfterDecision`).
 */
import { approvalPinFailure, type ApprovalPinProof } from '@bolusi/core';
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
  type SetupEvent,
  type SetupPhase,
} from '@bolusi/device/models/approval-pin/model';
import { newPinPadKey, newPinPadState } from '@bolusi/device/models/pin/new-pin';
import { t } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  bleedMargins,
  Button,
  ListRow,
  Rows,
  TextButton,
  useBleed,
  OutcomeState,
  Text,
  TextInput,
  space,
  type as typeScale,
  color,
} from '@bolusi/ui';
import { useEffect, useReducer, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useLatestCallback } from '../../hooks/useLatestCallback.js';
import { PinEntry, type PinEntryPerson } from './PinEntry.js';

/** An owner signed in on this phone who may confirm a colleague's approval PIN. */
export interface ConfirmingOwner {
  readonly userId: string;
  readonly name: string;
}

export interface ApprovalPinPort {
  /** Open a decision session with the signed-in person's approval PIN. */
  readonly open: (approvalPin: string) => Promise<DecisionOpening>;
  /** Set their own; REJECTS with an `ApprovalPinError`. */
  readonly set: (pin: string, proof: ApprovalPinProof | undefined) => Promise<void>;
  /** Whether they have one; REJECTS when it cannot be told (offline, say). */
  readonly isSet: () => Promise<{ readonly set: boolean }>;
}

export interface ApprovalPinScreenProps {
  /** `ask`: a decision is waiting on it. `setup`: Settings, to set or change it. */
  readonly mode: 'ask' | 'setup';
  readonly person: PinEntryPerson;
  readonly port: ApprovalPinPort;
  readonly proofKinds: readonly ProofKind[];
  readonly owners: readonly ConfirmingOwner[];
  /** Leave: `true` once a decision session opened (ask) or the PIN was saved (setup). */
  readonly onDone: (ok: boolean) => void;
  /**
   * What the waiting decision is ("Menyetujui: Diskon Rp 50.000",
   * `decisionAboutText`), said above the pad; null when unknown.
   */
  readonly about?: string | null | undefined;
  /** No internet: only the server checks the PIN, so the pad waits and says why. */
  readonly offline?: boolean | undefined;
}

export function ApprovalPinScreen(props: ApprovalPinScreenProps): React.JSX.Element {
  const [settingUp, setSettingUp] = useState(props.mode === 'setup');
  // Made a new PIN from a decision, but the decision did not go through with it: back to the
  // decision's pad with that said, never a success page over a failure.
  const [notApproved, setNotApproved] = useState(false);
  if (settingUp) {
    return (
      <ApprovalPinSetup
        {...props}
        onNotApproved={() => {
          setNotApproved(true);
          setSettingUp(false);
        }}
        // Asked by a decision: they have none, so their current one is no proof.
        proofKinds={
          props.mode === 'ask'
            ? props.proofKinds.filter((kind) => kind !== 'current')
            : props.proofKinds
        }
        openAfter={props.mode === 'ask'}
      />
    );
  }
  return (
    <ApprovalPinAsk
      {...props}
      notApproved={notApproved}
      onSetUp={() => {
        setNotApproved(false);
        setSettingUp(true);
      }}
    />
  );
}

function ApprovalPinAsk({
  person,
  port,
  onDone,
  onSetUp,
  about,
  offline = false,
  notApproved,
}: ApprovalPinScreenProps & {
  readonly onSetUp: () => void;
  readonly notApproved: boolean;
}): React.JSX.Element {
  const [phase, dispatch] = useReducer(askReducer, ASK_START);
  const open = useLatestCallback(port.open);
  const isSet = useLatestCallback(port.isSet);
  const done = useLatestCallback(onDone);

  // Read whether they have one as the pad opens; offline or failing, the pad stays and the PIN
  // itself answers.
  useEffect(() => {
    let cancelled = false;
    void isSet().then(
      ({ set }) => !cancelled && dispatch({ kind: 'known', set }),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [isSet]);

  useEffect(() => {
    if (phase.kind === 'opened') {
      done(true);
      return;
    }
    if (phase.kind !== 'checking') return;
    let cancelled = false;
    void open(phase.pin).then(
      (outcome) => !cancelled && dispatch({ kind: 'checked', outcome }),
      () => !cancelled && dispatch({ kind: 'checked', outcome: 'failed' }),
    );
    return () => {
      cancelled = true;
    };
  }, [phase, open, done]);

  const feedback = askFeedbackKey(phase);
  const checking = phase.kind === 'checking';
  // One lasting state in the banner slot: no internet, or the new PIN that did not approve.
  const notice = offline
    ? t('auth.approval.ask.offlineNotice')
    : notApproved
      ? t('auth.approval.ask.notApproved')
      : null;
  return (
    <AppShell
      scrollable
      title={t('auth.approval.ask.title')}
      titleVariant="detail"
      onBack={() => (phase.kind === 'checking' ? undefined : onDone(false))}
      backLabel={t('core.action.back')}
      syncChip={null}
      avatar={<View testID="approval-ask-no-avatar" />}
      banner={
        notice === null || phase.kind === 'notSet' ? undefined : (
          <Banner variant="warning" message={notice} testID="approval-ask-notice" />
        )
      }
      bottomAction={
        phase.kind === 'notSet' ? (
          <Button
            label={t('auth.approval.ask.create')}
            onPress={onSetUp}
            testID="approval-ask-create"
          />
        ) : undefined
      }
      testID="approval-ask-screen"
    >
      {phase.kind === 'notSet' ? (
        <OutcomeState
          tone="neutral"
          icon="lock"
          title={t('auth.approval.ask.notSetTitle')}
          message={t('auth.approval.ask.notSetBody')}
          testID="approval-ask-not-set"
        />
      ) : (
        <PinEntry
          person={person}
          context={about ?? undefined}
          prompt={t('auth.approval.ask.prompt')}
          // While the server checks, the pad stays where it is with "Mengecek…" in its message
          // slot, never a blank page.
          message={
            checking ? t('auth.approval.ask.checking') : feedback === null ? undefined : t(feedback)
          }
          state={offline ? 'locked' : padStateOf(askPadState(phase))}
          onComplete={(pin) => dispatch({ kind: 'entered', pin })}
          padKey={askPadKey(phase)}
          backspaceLabel={t('core.action.delete')}
          personSize="compact"
          footer={
            <View style={styles.askFooter}>
              <Text style={styles.note}>{t('auth.approval.ask.body')}</Text>
              <TextButton
                label={t('auth.approval.ask.forgot')}
                onPress={onSetUp}
                // Making a new one needs the internet too.
                disabled={checking || offline}
                testID="approval-ask-forgot"
              />
            </View>
          }
          testID="approval-ask"
        />
      )}
    </AppShell>
  );
}

function ApprovalPinSetup({
  person,
  port,
  proofKinds,
  owners,
  openAfter,
  onDone,
  onNotApproved,
}: ApprovalPinScreenProps & {
  readonly openAfter: boolean;
  readonly onNotApproved: () => void;
}): React.JSX.Element {
  const [phase, dispatch] = useReducer(setupReducer, proofKinds, setupStart);
  // Held here so "Lanjut" sits in the bottom bar like every step's main action.
  const [password, setPassword] = useState('');
  // The last try's password goes once it was refused, so its message is about an empty field.
  const [refusedAt, setRefusedAt] = useState(0);
  if (phase.kind === 'proof' && phase.tries !== refusedAt) {
    setRefusedAt(phase.tries);
    setPassword('');
  }
  const askingPassword = phase.kind === 'proof' && phase.proofKind === 'password';
  const submitPassword = (): void => {
    if (password !== '') dispatch({ kind: 'proved', proof: { kind: 'password', password } });
  };
  const set = useLatestCallback(port.set);
  const open = useLatestCallback(port.open);
  const notApproved = useLatestCallback(onNotApproved);
  const finished = useLatestCallback(onDone);
  // From a decision the step ends where it began: approved, it closes; saved but not approved, it
  // goes back to the decision's pad. Only Settings shows the "tersimpan" page.
  useEffect(() => {
    if (!openAfter || phase.kind !== 'done') return;
    if (phase.approved) finished(true);
    else notApproved();
  }, [openAfter, phase, finished, notApproved]);

  useEffect(() => {
    if (phase.kind !== 'saving') return;
    let cancelled = false;
    void (async () => {
      try {
        await set(phase.pin, phase.proof ?? undefined);
      } catch (error) {
        if (!cancelled) dispatch({ kind: 'failed', failure: approvalPinFailure(error) });
        return;
      }
      // From a decision, it goes ahead only if a session opened with the new PIN.
      const approved = !openAfter || (await open(phase.pin).catch(() => 'failed')) === 'opened';
      if (!cancelled) dispatch({ kind: 'saved', approved });
    })();
    return () => {
      cancelled = true;
    };
  }, [phase, set, open, openAfter]);

  return (
    <AppShell
      scrollable
      title={t('auth.approval.setup.title')}
      titleVariant="detail"
      onBack={() =>
        phase.kind === 'saving' ? undefined : onDone(phase.kind === 'done' && phase.approved)
      }
      backLabel={t('core.action.back')}
      syncChip={null}
      avatar={<View testID="approval-setup-no-avatar" />}
      bottomAction={
        phase.kind === 'done' ? (
          <Button
            label={t('auth.pin.staff.finish')}
            onPress={() => onDone(phase.approved)}
            testID="approval-setup-finish"
          />
        ) : askingPassword ? (
          <Button
            label={t('auth.approval.setup.next')}
            disabled={password === ''}
            onPress={submitPassword}
            testID="approval-setup-password-next"
          />
        ) : undefined
      }
      testID="approval-setup-screen"
    >
      <SetupBody
        person={person}
        phase={phase}
        owners={owners}
        dispatch={dispatch}
        password={password}
        onPasswordChange={setPassword}
        onPasswordSubmit={submitPassword}
      />
    </AppShell>
  );
}

function SetupBody({
  person,
  phase,
  owners,
  dispatch,
  password,
  onPasswordChange,
  onPasswordSubmit,
}: {
  readonly person: PinEntryPerson;
  readonly phase: SetupPhase;
  readonly owners: readonly ConfirmingOwner[];
  readonly dispatch: (event: SetupEvent) => void;
  readonly password: string;
  readonly onPasswordChange: (password: string) => void;
  readonly onPasswordSubmit: () => void;
}): React.JSX.Element {
  const bleed = useBleed();
  switch (phase.kind) {
    case 'chooseProof':
      return (
        <View testID="approval-setup-proofs">
          <Text style={styles.heading} accessibilityRole="header">
            {t('auth.approval.setup.chooseProof')}
          </Text>
          {/* Edge to edge like every list, so the rows' text lines up with the heading. */}
          <Rows style={bleedMargins(bleed)}>
            {phase.kinds.map((kind) => (
              <ListRow
                key={kind}
                primaryText={t(`auth.approval.setup.proof.${kind}`)}
                secondaryText={t(`auth.approval.setup.proofHint.${kind}`)}
                onPress={() => dispatch({ kind: 'choseProof', proofKind: kind })}
                emphasis
                bleed={bleed}
                testID={`approval-setup-proof-${kind}`}
              />
            ))}
          </Rows>
        </View>
      );
    case 'proof':
      return (
        <ProofStep
          person={person}
          proofKind={phase.proofKind}
          refusedOwnerId={phase.ownerId}
          failure={
            phase.failure === null ? null : t(setupFailureKey(phase.failure, phase.proofKind))
          }
          tries={phase.tries}
          owners={owners}
          onProof={(proof) => dispatch({ kind: 'proved', proof })}
          password={password}
          onPasswordChange={onPasswordChange}
          onPasswordSubmit={onPasswordSubmit}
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
        <PinEntry
          person={person}
          busyLabel={phase.kind === 'saving' ? t('auth.approval.setup.saving') : undefined}
          prompt={t(entry === null ? 'auth.approval.setup.repeat' : setupNewPromptKey(entry))}
          message={feedback === null ? undefined : t(feedback)}
          state={entry === null ? 'locked' : refused !== null ? 'error' : newPinPadState(entry)}
          onComplete={(pin) => dispatch({ kind: 'enteredNew', pin })}
          padKey={entry === null ? 'saving' : `new-${newPinPadKey(entry)}`}
          backspaceLabel={t('core.action.delete')}
          personSize="compact"
          testID="approval-setup"
        />
      );
    }
    case 'done': {
      const note = setupDoneKey(phase);
      return (
        <OutcomeState
          tone="success"
          icon="success"
          title={t('auth.approval.setup.done')}
          message={note === null ? undefined : t(note)}
          testID="approval-setup-done"
        />
      );
    }
  }
}

function ProofStep({
  person,
  proofKind,
  refusedOwnerId,
  failure,
  tries,
  owners,
  onProof,
  password,
  onPasswordChange,
  onPasswordSubmit,
}: {
  readonly person: PinEntryPerson;
  readonly proofKind: ProofKind;
  /** The owner whose PIN was just refused, whose pad `failure` is about. */
  readonly refusedOwnerId: string | null;
  readonly failure: string | null;
  readonly tries: number;
  readonly owners: readonly ConfirmingOwner[];
  readonly onProof: (proof: ApprovalPinProof) => void;
  readonly password: string;
  readonly onPasswordChange: (password: string) => void;
  readonly onPasswordSubmit: () => void;
}): React.JSX.Element {
  const bleed = useBleed();
  const [ownerId, setOwnerId] = useState<string | null>(
    refusedOwnerId ?? (owners.length === 1 ? owners[0]!.userId : null),
  );
  if (proofKind === 'current') {
    return (
      <PinEntry
        person={person}
        prompt={t('auth.approval.setup.currentPrompt')}
        message={failure ?? undefined}
        state={failure === null ? 'entry' : 'error'}
        onComplete={(pin) => onProof({ kind: 'current', pin })}
        padKey={`current-${tries}`}
        backspaceLabel={t('core.action.delete')}
        personSize="compact"
        testID="approval-setup-current"
      />
    );
  }
  if (proofKind === 'password') {
    // The screen title says what this is for; the field's own label is the only heading it needs.
    // "Lanjut" is in the bottom bar. The keyboard opens when the field is tapped (design guide §4).
    return (
      <TextInput
        label={t('auth.approval.setup.passwordLabel')}
        value={password}
        onChangeText={onPasswordChange}
        secureTextEntry
        revealLabels={{
          show: t('auth.approval.setup.showPassword'),
          hide: t('auth.approval.setup.hidePassword'),
        }}
        autoCorrect={false}
        autoCapitalize="none"
        // Typing again answers it.
        errorMessage={password === '' ? (failure ?? undefined) : undefined}
        onSubmitEditing={onPasswordSubmit}
        testID="approval-setup-password"
      />
    );
  }
  if (owners.length === 0) {
    return (
      <OutcomeState
        tone="neutral"
        icon="lock"
        title={t('auth.approval.setup.proof.owner')}
        message={t('auth.approval.setup.noOwner')}
        testID="approval-setup-no-owner"
      />
    );
  }
  const owner = owners.find((candidate) => candidate.userId === ownerId) ?? null;
  if (owner === null) {
    return (
      <View testID="approval-setup-owners">
        <Text style={styles.body}>{t('auth.approval.setup.proofHint.owner')}</Text>
        <Rows style={bleedMargins(bleed)}>
          {owners.map((candidate) => (
            <ListRow
              key={candidate.userId}
              primaryText={candidate.name}
              onPress={() => setOwnerId(candidate.userId)}
              emphasis
              bleed={bleed}
              testID={`approval-setup-owner-${candidate.userId}`}
            />
          ))}
        </Rows>
      </View>
    );
  }
  // Another owner's pad starts clean: the refusal was not theirs.
  const refused = owner.userId === refusedOwnerId ? failure : null;
  return (
    <PinEntry
      person={{ id: owner.userId, name: owner.name }}
      prompt={t('auth.approval.setup.ownerPrompt', { name: owner.name })}
      message={refused ?? t('auth.approval.setup.proofHint.owner')}
      state={refused === null ? 'entry' : 'error'}
      onComplete={(pin) => onProof({ kind: 'owner', userId: owner.userId, pin })}
      padKey={`owner-${owner.userId}-${tries}`}
      backspaceLabel={t('core.action.delete')}
      personSize="compact"
      footer={
        owners.length === 1 ? undefined : (
          <TextButton
            label={t('auth.approval.setup.otherOwner')}
            onPress={() => setOwnerId(null)}
            testID="approval-setup-other-owner"
          />
        )
      }
      testID="approval-setup-owner"
    />
  );
}

/** The phone's pad has no busy look: a check under way shows `busyLabel` instead of the pad. */
function padStateOf(state: 'entry' | 'error' | 'locked' | 'busy'): 'entry' | 'error' | 'locked' {
  return state === 'busy' ? 'locked' : state;
}

const styles = StyleSheet.create({
  gap: { gap: space.md },
  body: { ...typeScale.body, color: color.textMuted },
  note: { ...typeScale.bodySm, color: color.textMuted, textAlign: 'center' },
  askFooter: { alignItems: 'center', gap: space.xs },
  heading: { ...typeScale.heading, color: color.text, marginBottom: space.sm },
});
