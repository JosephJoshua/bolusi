// What the window shows: opening the data, registering the PC, choosing who is here and their PIN,
// then the counter. Which one is a pure function of the core's state (the phone's `resolveZone`), so
// a lock or a blocked PC can never leave someone's work on screen.
import {
  createSilentVoiceDeck,
  LeftAsProvider,
  SignInAgainContext,
  useOnLeave,
  voicePlaybackOf,
  type StaffChatFiles,
  type StaffChatVoices,
  type StoreVisits,
  type VisitStore,
  PersonPhotos,
} from '@bolusi/modules/screen-kit';
import { retryAfterDecision, type HeldPhone, PLATFORM_PERMISSION } from '@bolusi/core';
import { noteSignIn } from '@bolusi/modules/pay/desktop';
import type { PinOutcome } from '@bolusi/device/bootstrap/session';
import {
  createDemoAssistantControls,
  createDemoVoiceRecorder,
} from '@bolusi/device/models/assistant/demo';
import {
  createDemoChatController,
  DEMO_CHAT_ANI,
  DEMO_CHAT_JOSEPH,
  demoChatState,
} from '@bolusi/device/models/chat/demo';
import { createDemoPersonPhotos } from '@bolusi/device/models/person-photos-demo';
import type { LoginResult } from '@bolusi/device/models/enrollment/model';
import { tapTarget, type SwitcherUser } from '@bolusi/device/models/switcher/model';
import { resolveZone, type Zone } from '@bolusi/device/navigation/zone';
import { withDraft, type UserWorkspace } from '@bolusi/device/state/user-workspaces';
import { getLocale, setLocale, t, translateRoleKey } from '@bolusi/i18n';
import { REPAIR_MODULE_ID, parseIntakeDraft } from '@bolusi/modules/repair';
import {
  LessonSpeakerProvider,
  RepairRuntimeProvider,
  type IntakeDraft,
  type RepairRuntime,
} from '@bolusi/modules/repair/desktop';
import {
  parseSalesDraft,
  SALES_MODULE_ID,
  type SaleDraftKeeping,
} from '@bolusi/modules/sales/desktop';
import { dataArriving, dataStalled, type RefillOf } from '@bolusi/device/models/sync-status/model';
import { storeKindOf } from '@bolusi/device/models/staff/stores';
import { Button, PortalHost, setDataArriving, Spinner, StatePanel } from '@bolusi/ui-web';
import { CircleAlert, Lock, LogOut, RefreshCw, Users } from 'lucide-react';
import {
  Activity,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type CoreState, type SessionView, type SignOutOutcome } from '../core/api.js';
import type { CoreClient } from './core-client.js';
import { useBrowserAlerts, usePushOpened } from './browser-push.js';
import type { DesktopBridge } from '../main/bridge.js';
import { EnrolScreen } from './auth/EnrolScreen.js';
import { RequestWaitingScreen } from './auth/RequestWaitingScreen.js';
import { SignOutDialog } from './auth/SignOutDialog.js';
import { AuthLayout } from './auth/AuthLayout.js';
import { FirstPinScreen, PinScreen, type PinSubmitResult } from './auth/PinScreen.js';
import { SwitcherScreen } from './auth/SwitcherScreen.js';
import { createCaptureDialogs, type CaptureDialogs } from './capture-dialogs.js';
import { CloseGuard, holdsUnsaved } from './close-guard.js';
import { windowHandoff } from './phone-handoff.js';
import type { PcCapture } from './capture.js';
import { useDecisionPrompt, type ApprovalPinPort } from './approval-pin.js';
import { createCoreRepairRuntime, windowCapture } from './core-runtime.js';
import { printersBridge } from './print.js';
import type { SettingsAccess } from './settings/access.js';
import { useStayingHere } from './staying-here.js';
import { documentMimeOf } from '@bolusi/schemas';
import { forgetOpenedFiles } from './chat/files.js';
import { Counter, type CounterPerson } from './Counter.js';
import { lessonVoice } from './lesson-recordings.js';
import { PracticeCounter, usePractising, useWindowDrafts } from './practice.js';
import {
  DEMO_PEOPLE,
  DEMO_STORE,
  DEMO_AI_OFF,
  demoApprovalPinFor,
  demoRuntimeFor,
  demoAiLimitsFor,
  demoDevicesFor,
  demoStaffFor,
  demoRefusedSync,
  type DemoPerson,
} from './demo.js';
import { refuseStrayFiles } from './stray-files.js';
import { SyncStatusButton } from './SyncStatus.js';
import { useReportBusy } from './updates.js';
import { useCore } from './use-core.js';
import {
  useApprovalPin,
  useAssistantControls,
  useOverviewControls,
  useSettingsAccess,
  useStoreVisits,
  useWindowStaffChat,
} from './person-controls.js';
import { WINDOW_VOICE_DECK, WINDOW_VOICE_TUNING } from './window-voice.js';

const LESSON_VOICE = lessonVoice(WINDOW_VOICE_DECK);

/** The demo's documents: a made-up PDF or clip chosen at once, and an open and a save that touch
 * nothing. */
const DEMO_CHAT_FILES: StaffChatFiles = {
  pick: () =>
    Promise.resolve({
      kind: 'file',
      mediaId: '01920000-0000-7000-8000-c00000000001',
      sha256: 'c'.repeat(64),
      mime: 'application/pdf',
      sizeBytes: 1_300_000,
      name: 'Nota supplier 14 Desember.pdf',
    }),
  keep: async (file) => {
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return {
      kind: 'file',
      mediaId: '01920000-0000-7000-8000-c00000000002',
      sha256: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join(''),
      mime: documentMimeOf(file.name, file.type) ?? 'text/plain',
      sizeBytes: file.size,
      name: file.name,
    };
  },
  pickVideo: () =>
    Promise.resolve({
      kind: 'video',
      mediaId: '01920000-0000-7000-8000-c00000000003',
      sha256: 'd'.repeat(64),
      mime: 'video/mp4',
      sizeBytes: 6_100_000,
      durationMs: 24_000,
    }),
  handoff: {
    steps: () => ['open', 'save'],
    run: (step) => Promise.resolve(step === 'open' ? 'opened' : 'savedPlace'),
  },
};

let demoVoices = 0;
const demoVoiceId = (): string => {
  demoVoices += 1;
  return `01920000-0000-7000-8000-b${demoVoices.toString(16).padStart(11, '0')}`;
};

/** The demo's voice notes: a made-up voice, kept nowhere, played without sound. */
const DEMO_CHAT_VOICES: Omit<StaffChatVoices, 'load'> = {
  recorder: createDemoVoiceRecorder(),
  keep: () =>
    Promise.resolve({
      mediaId: demoVoiceId(),
      sha256: 'd'.repeat(64),
      mime: 'audio/webm',
      sizeBytes: 14_000,
    }),
  usePlayback: voicePlaybackOf(createSilentVoiceDeck(7_000), WINDOW_VOICE_TUNING),
};

export function App(): React.JSX.Element {
  // The webcam, signature and phone dialogs, once for the window; leaving the counter backs out.
  // A browser (the web app) has no printers of its own, and is used away from the store.
  const [dialogs] = useState(() =>
    createCaptureDialogs(windowHandoff(), { filesAlways: printersBridge() === undefined }),
  );
  useReportBusy();
  return (
    <LessonSpeakerProvider voice={LESSON_VOICE}>
      <Gate dialogs={dialogs} />
      <dialogs.Host />
      <CloseGuard />
    </LessonSpeakerProvider>
  );
}

function Gate({ dialogs }: { readonly dialogs: CaptureDialogs }): React.JSX.Element {
  const core = useCore();
  const capture = dialogs.capture;
  if (core.mode === 'demo') return <DemoApp capture={capture} />;
  if (core.mode === 'connecting') return <BootScreen failed={false} />;
  if (core.mode === 'unavailable') return <BootScreen failed />;
  if (core.mode === 'otherTab') return <OtherTabScreen />;
  if (core.mode === 'noStorage') return <NoStorageScreen />;
  const { state } = core;
  if (state === null || state.phase === 'booting') return <BootScreen failed={false} />;
  if (state.phase === 'failed') return <BootScreen failed />;
  return <LiveApp client={core.client} state={state} dialogs={dialogs} />;
}

function BootScreen({ failed }: { readonly failed: boolean }): React.JSX.Element {
  // A browser opens its data again with the page; the PC app has to be closed and opened.
  const web = (window as { bolusi?: Partial<DesktopBridge> }).bolusi?.browserInstall !== undefined;
  return (
    <AuthLayout testId={failed ? 'boot.failed' : 'boot'}>
      {failed ? (
        <StatePanel
          icon={CircleAlert}
          tone="danger"
          title={t(web ? 'auth.web.openFailed' : 'auth.pc.openFailed')}
          hint={t(web ? 'auth.web.openFailedHint' : 'auth.pc.openFailedHint')}
          action={web ? <ReloadButton testId="boot.failed.reload" /> : undefined}
        />
      ) : (
        <div className="flex flex-col items-center gap-4 py-6 text-center">
          <Spinner size={28} />
          <p className="text-body text-text-muted">{t('auth.pc.opening')}</p>
        </div>
      )}
    </AuthLayout>
  );
}

function ReloadButton({ testId }: { readonly testId: string }): React.JSX.Element {
  return (
    <Button
      label={t('auth.pc.reload')}
      variant="primary"
      icon={RefreshCw}
      onClick={() => window.location.reload()}
      data-testid={testId}
    />
  );
}

/** A browser that keeps no private storage cannot hold the web app's data. */
function NoStorageScreen(): React.JSX.Element {
  return (
    <AuthLayout testId="boot.noStorage">
      <StatePanel
        icon={CircleAlert}
        tone="danger"
        title={t('auth.pc.noStorage')}
        hint={t('auth.pc.noStorageHint')}
      />
    </AuthLayout>
  );
}

/** The web app holds the browser's data in one tab at a time. */
function OtherTabScreen(): React.JSX.Element {
  return (
    <AuthLayout testId="boot.otherTab">
      <StatePanel
        icon={CircleAlert}
        title={t('auth.pc.otherTab')}
        hint={t('auth.pc.otherTabHint')}
        action={<ReloadButton testId="boot.otherTab.reload" />}
      />
    </AuthLayout>
  );
}

function roleOf(user: SwitcherUser | undefined): string {
  const names = user?.roleKeys.map((key) => translateRoleKey(key)) ?? [];
  return names.filter((name) => name !== null).join(', ');
}

/** The counter a person has open, with the core's state it is drawn from. */
interface OpenCounter {
  readonly userId: string;
  readonly state: CoreState;
  /** Off while the screen is locked: the page waits, hidden, for the same person. */
  readonly shown: boolean;
  /** They pressed "Masuk lagi" on the page, to be back on it once the server takes their PIN. */
  readonly returning: boolean;
}

/**
 * The counter to keep mounted. An idle lock and "Masuk lagi" keep the page as it was, with what was
 * half filled in and the rights it was drawn with, until the same person's PIN brings it back.
 * "Kunci layar", a switch, anyone else signing in and a blocked PC let it go.
 */
function openCounter(held: OpenCounter | null, zone: Zone, state: CoreState): OpenCounter | null {
  const session = state.session;
  if (session === null || zone.kind === 'enrollment') return null;
  const userId = session.active?.userId ?? null;
  const same = held !== null && held.userId === userId;
  if (zone.kind === 'shell' && userId !== null) {
    // Their rights are read again just after the PIN; the page returns with them, not without.
    if (same && !held.shown && !session.rightsRead) return held;
    if (same && held.shown) return held.state === state ? held : { ...held, state };
    return { userId, state, shown: true, returning: false };
  }
  if (held === null) return null;
  const waits =
    userId === null
      ? session.lockReason === 'idle_lock' ||
        (session.lockReason === 'manual_lock' && held.returning)
      : same && !held.shown;
  if (!waits) return null;
  return held.shown ? { ...held, shown: false } : held;
}

function LiveApp({
  client,
  state,
  dialogs,
}: {
  readonly client: CoreClient;
  readonly state: CoreState;
  readonly dialogs: CaptureDialogs;
}): React.JSX.Element {
  const capture = dialogs.capture;
  const session = state.session;
  const active = session?.active ?? null;
  const [pinFor, setPinFor] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [reenrolling, setReenrolling] = useState(false);
  const zone = resolveZone({
    device: state.device,
    session: active,
    locked: session?.locked ?? false,
    pinFor,
    reenrolling,
    nobodyLeft: session?.users?.length === 0,
    switching,
    route: 'home',
  });
  const [held, setHeld] = useState<OpenCounter | null>(null);
  const markReturning = useCallback(
    () => setHeld((open) => (open === null ? null : { ...open, returning: true })),
    [],
  );
  const counter = openCounter(held, zone, state);
  if (counter !== held) setHeld(counter);
  // Whether the page waiting behind the lock holds something unsaved, asked as it is hidden: the
  // close guard and a quiet-time update leave it be.
  const waiting = counter !== null && !counter.shown;
  const [unsaved, setUnsaved] = useState(false);
  useLayoutEffect(() => setUnsaved(waiting && holdsUnsaved()), [waiting]);

  // Asked once this browser is registered: it may otherwise clear unsent work when space runs low.
  const keepData = state.platform === 'web' && state.device === 'active';
  useEffect(() => {
    if (keepData) navigator.storage?.persist?.().catch(() => undefined);
  }, [keepData]);

  useEffect(() => refuseStrayFiles(window), []);

  // Tables read it: while a new PC's first sync brings the store's data, empty is loading.
  const arriving = state.sync !== null && dataArriving(state.sync);
  const stalled = state.sync !== null && dataStalled(state.sync);
  useEffect(() => setDataArriving(arriving, stalled), [arriving, stalled]);

  // A new session (or none) starts from a clean gate: no half-open switch from before.
  const activeUserId = active?.userId ?? null;
  useEffect(() => {
    setSwitching(false);
    setPinFor(null);
  }, [activeUserId]);

  // The people list is read again each time it shows, so a colleague added on another device is there.
  const showingSwitcher = zone.kind === 'switcher';
  useEffect(() => {
    if (showingSwitcher) client.call('session.refresh').catch(() => undefined);
  }, [client, showingSwitcher]);

  // Typing and clicking keep the idle lock away, as touches do on the phone, and so does waiting on
  // the customer to sign or a photo from the phone, for a while.
  useStayingHere(client, dialogs.waitingSince);

  // Locked or switched: whatever was being captured is backed out of, not left over the lock.
  const inShell = zone.kind === 'shell';
  useEffect(() => {
    if (!inShell) dialogs.cancel();
  }, [inShell, dialogs]);
  // And the PC falls silent: a voice note playing stops, and none starts until someone is in.
  useEffect(() => {
    WINDOW_VOICE_DECK.hush(!inShell);
    return () => WINDOW_VOICE_DECK.hush(false);
  }, [inShell]);
  // What they opened from a chat goes with them, too.
  useOnLeave(inShell ? activeUserId : null, forgetOpenedFiles);

  const storeName = state.deviceInfo?.storeName ?? null;
  const users = session?.users ?? null;

  const gate = ((): React.JSX.Element | null => {
    switch (zone.kind) {
      case 'enrollment':
        if (state.request !== null) {
          return (
            <RequestWaitingScreen
              request={state.request}
              onCheck={() => client.call<void>('enrollment.checkRequest')}
              onCancel={() => client.call<void>('enrollment.cancelRequest')}
            />
          );
        }
        return (
          <EnrolScreen
            key={zone.revoked ? 'revoked' : 'enrol'}
            revoked={zone.revoked}
            web={state.platform === 'web'}
            onCancel={zone.voluntary ? () => setReenrolling(false) : undefined}
            calls={{
              login: (request) => client.call<LoginResult>('enrollment.login', request),
              enroll: (request) => client.call<void>('enrollment.enroll', request),
              request: (request) => client.call<void>('enrollment.request', request),
              heldPhone: () => client.call<HeldPhone | null>('enrollment.heldPhone'),
              leave: () => client.call<SignOutOutcome>('enrollment.leave'),
              finish() {
                setReenrolling(false);
                client.call('enrollment.finish').catch(() => undefined);
              },
            }}
          />
        );
      case 'switcher': {
        const current = users?.find((user) => user.id === activeUserId);
        return (
          <SwitcherScreen
            storeName={storeName}
            users={users}
            usersError={session?.usersError ?? null}
            pinRows={session?.pinRows ?? {}}
            lock={
              zone.mode === 'lock'
                ? {
                    reason: session?.lockReason ?? 'idle_lock',
                    removedName: session?.removedName ?? null,
                  }
                : null
            }
            current={current === undefined ? null : { id: current.id, name: current.name }}
            onPick={(user) => setPinFor(user.id)}
            onRetry={() => client.call('session.refresh').catch(() => undefined)}
            onBack={() => setSwitching(false)}
            onReenrol={() => setReenrolling(true)}
          />
        );
      }
      case 'pin':
        return (
          <PinGate
            client={client}
            storeName={storeName}
            user={users?.find((user) => user.id === zone.userId)}
            session={session}
            onOpened={() => {
              // Absen masuk is asked of whoever opens the PC with their PIN.
              noteSignIn(zone.userId);
              setPinFor(null);
              setSwitching(false);
              setReenrolling(false);
            }}
            onBack={() => setPinFor(null)}
          />
        );
      case 'shell':
        return counter?.shown === true ? null : <BootScreen failed={false} />;
    }
  })();
  const drawn = counter?.state.session ?? null;
  return (
    // Above the lock, so whoever unlocks again finds their pages as they left them.
    <LeftAsProvider personId={activeUserId}>
      {gate}
      {waiting && unsaved ? <div hidden data-unsaved="true" /> : null}
      {counter === null || drawn === null ? null : (
        // Hidden is out of sight, the keyboard and screen readers, dialogs included, and does no work.
        <PortalHost key={counter.userId} hidden={!counter.shown}>
          <Activity mode={counter.shown ? 'visible' : 'hidden'}>
            <LiveCounter
              client={client}
              state={counter.state}
              session={drawn}
              userId={counter.userId}
              user={drawn.users?.find((user) => user.id === counter.userId)}
              capture={capture}
              onSwitch={() => setSwitching(true)}
              onReenrol={() => setReenrolling(true)}
              onReturn={markReturning}
              shown={counter.shown}
            />
          </Activity>
        </PortalHost>
      )}
    </LeftAsProvider>
  );
}

function PinGate({
  client,
  storeName,
  user,
  session,
  onOpened,
  onBack,
}: {
  readonly client: CoreClient;
  readonly storeName: string | null;
  readonly user: SwitcherUser | undefined;
  readonly session: SessionView | null;
  readonly onOpened: () => void;
  readonly onBack: () => void;
}): React.JSX.Element {
  // Someone removed from the list while their PIN pad was open goes back to the list.
  const missing = user === undefined;
  useEffect(() => {
    if (missing) onBack();
  }, [missing, onBack]);
  if (user === undefined) return <BootScreen failed={false} />;

  const submit = async (pin: string): Promise<PinSubmitResult> => {
    const outcome = await client.call<PinOutcome>('session.submitPin', user.id, pin);
    switch (outcome.kind) {
      case 'opened':
        onOpened();
        return 'opened';
      case 'wrong':
        return 'wrong';
      case 'gated':
        return 'gated';
      case 'needs_first_pin':
        return 'needsFirstPin';
    }
  };

  if (tapTarget(user).kind === 'firstPinSetup') {
    return (
      <FirstPinScreen
        key={user.id}
        storeName={storeName}
        user={user}
        onSwitchUser={onBack}
        onSave={async (pin) => {
          await client.call('session.setFirstPin', user.id, pin);
          if ((await submit(pin)) !== 'opened')
            throw new Error('the new PIN did not open a session');
        }}
      />
    );
  }
  return (
    <PinScreen
      key={user.id}
      storeName={storeName}
      user={user}
      row={session?.pinRows[user.id] ?? null}
      onSubmit={submit}
      onSwitchUser={onBack}
      onReplaceForgotten={
        session?.personal === true
          ? (password, newPin) =>
              client.call<void>('session.replaceForgottenPin', user.id, password, newPin)
          : undefined
      }
    />
  );
}

function LiveCounter({
  client,
  state,
  session,
  userId,
  user,
  capture,
  onSwitch,
  onReenrol,
  onReturn,
  shown,
}: {
  readonly client: CoreClient;
  readonly state: CoreState;
  readonly session: SessionView;
  readonly userId: string;
  readonly user: SwitcherUser | undefined;
  readonly capture: PcCapture;
  readonly onSwitch: () => void;
  readonly onReenrol: () => void;
  /** The lock about to come is to sign in again: the page waits for the same person. */
  readonly onReturn: () => void;
  /** Off while the lock hides the counter. */
  readonly shown: boolean;
}): React.JSX.Element {
  const storeName = state.deviceInfo?.storeName ?? '';
  // The counter picks where the person starts when it opens, so it opens once what they may do is
  // read. It then stays: the core reading it again never takes their screen away.
  const [entered, setEntered] = useState(session.rightsRead);
  if (session.rightsRead && !entered) setEntered(true);
  // The back office in a browser: one person's own, signed out with "Keluar".
  const web = state.platform === 'web';
  // Chats, Tanya AI and the figures only the server answers do not wait behind a shared PC's lock:
  // their pages are gone, and open again from the server for the person's return.
  const holdsServerPages = shown || web;
  const [signingOut, setSigningOut] = useState(false);
  const { practising, leave: leavePractice, ...practice } = usePractising();
  // Locking or switching away closes an open capture: nothing of this person's stays on screen,
  // and a phone still recording for it is told the computer stopped waiting instead of "sent".
  useEffect(() => () => capture.backOut(), [capture]);
  // A new runtime when the person's grants change, so every screen re-derives what it offers.
  const grants = JSON.stringify({
    permissions: session.permissions,
    colleaguePermissions: session.colleaguePermissions,
    limits: session.limits,
    // Another store open is another runtime too: every screen reads that store from then on.
    visiting: session.stores?.visiting?.id ?? null,
  });
  const stores = useStoreVisits(client, session, userId);
  // Where the next store visit starts; kept here because a visit remounts the counter.
  const [visitLanding, setVisitLanding] = useState<'kas' | null>(null);
  const visiting = session.stores?.visiting != null;
  const users = session.users;
  const approval = useApprovalPin(client, session, userId);
  const decision = useDecisionPrompt({
    person: { userId, name: user?.name ?? '' },
    offline: state.sync?.isOffline === true,
    ...approval,
  });
  // Read at the ask, so the runtime is not rebuilt each time the prompt renders.
  const askDecision = useRef(decision.ask);
  askDecision.current = decision.ask;
  const usedToday = useRef(session.usedToday);
  usedToday.current = session.usedToday;
  const runtime = useMemo(
    () =>
      createCoreRepairRuntime({
        client,
        session: JSON.parse(grants) as Pick<
          SessionView,
          'permissions' | 'colleaguePermissions' | 'limits'
        >,
        usedToday: () => usedToday.current,
        userId,
        storeName,
        visiting,
        capture: windowCapture(client, userId, capture),
        statusSite: state.statusSite,
        askDecision: (about) => askDecision.current(about),
      }),
    [client, grants, userId, storeName, visiting, capture, state.statusSite],
  );

  const baseSettings = useSettingsAccess(client, state, session, userId, approval, (about) =>
    askDecision.current(about),
  );
  // A browser's notifications: switched in Pengaturan, offered on Perlu dicek; none on a PC.
  const browserAlerts = useBrowserAlerts(client, userId, state.deviceInfo?.deviceId ?? null);
  const settings = useMemo(
    () => (browserAlerts === undefined ? baseSettings : { ...baseSettings, browserAlerts }),
    [baseSettings, browserAlerts],
  );
  // The place a clicked notification is about, opened once the person is signed in.
  const [pushOpened, donePushOpened] = usePushOpened();
  const { chat, personPhotos, chatVoices, chatFiles } = useWindowStaffChat(
    client,
    userId,
    state.sync,
    holdsServerPages,
  );
  const lastSyncAt = state.sync?.state.lastSuccessfulSyncAt ?? null;
  const assistant = useAssistantControls(client, userId, session.canAskAi && holdsServerPages);
  const overview = useOverviewControls(
    client,
    userId,
    session.canSeeOverview && holdsServerPages,
    askDecision,
  );
  // The directory names everyone, the colleagues a personal browser never signs in included.
  const names = session.names;
  const nameOf = useCallback(
    (id: string) => names[id] ?? users?.find((other) => other.id === id)?.name ?? null,
    [names, users],
  );
  const [syncOpen, setSyncOpen] = useState(false);
  // A read the server refused this person's PIN for offers the lock screen, where the PIN they
  // enter goes to the server afresh.
  const signInAgain = useMemo(
    () => ({
      label: t('core.action.signInAgain'),
      hint: t('core.pinRefused.hint'),
      // A PIN changed on another device comes down with the next sync, so the lock screen knows it.
      onPress: () => {
        void client.call('sync.requestManual').catch(() => undefined);
        onReturn();
        void client.call('session.lock').catch(() => undefined);
      },
    }),
    [client, onReturn],
  );

  // The intake in progress belongs to this PC (Joseph, 2026-10-31): it survives a lock, a switch
  // to a colleague and a restart, and whoever signs in next may carry on with it. One kept in this
  // person's own workspace by an older version still comes back, and moves to the PC on its next
  // change.
  const workspace = session.workspace?.ownerUserId === userId ? session.workspace : null;
  const deviceDraft = session.deviceDrafts?.[REPAIR_MODULE_ID];
  const restoredDraft = useMemo<IntakeDraft | null>(
    () =>
      parseIntakeDraft(deviceDraft) ??
      (workspace === null ? null : parseIntakeDraft(workspace.drafts[REPAIR_MODULE_ID])),
    [deviceDraft, workspace],
  );
  // The core's copy arrives a moment after each write; a write repeating the last one is skipped.
  const sent = useRef<string>(JSON.stringify(deviceDraft ?? null));
  const legacy = useRef<UserWorkspace | null>(
    workspace !== null && workspace.drafts[REPAIR_MODULE_ID] !== undefined ? workspace : null,
  );
  const onDraftChange = useCallback(
    (draft: IntakeDraft | null) => {
      const held = legacy.current;
      if (held !== null) {
        legacy.current = null;
        client
          .call('session.updateWorkspace', withDraft(held, REPAIR_MODULE_ID, null))
          .catch(() => undefined);
      }
      const json = JSON.stringify(draft);
      if (json === sent.current) return;
      sent.current = json;
      client.call('session.updateDeviceDraft', REPAIR_MODULE_ID, draft).catch(() => undefined);
    },
    [client],
  );

  // The carts at Jual belong to this PC too: the one in hand and those held. Jual reads them each
  // time it opens, so they are the PC's as they are now, not as they were at sign-in.
  const deviceSales = session.deviceDrafts?.[SALES_MODULE_ID] ?? null;
  const salesSent = useRef<unknown>(deviceSales);
  salesSent.current = deviceSales;
  const salesKeeping = useMemo<SaleDraftKeeping>(
    () => ({
      restored: parseSalesDraft(deviceSales),
      onChange: (draft) => {
        if (JSON.stringify(salesSent.current) === JSON.stringify(draft)) return;
        salesSent.current = draft;
        client.call('session.updateDeviceDraft', SALES_MODULE_ID, draft).catch(() => undefined);
      },
    }),
    [deviceSales, client],
  );

  if (!entered) return <BootScreen failed={false} />;
  const syncInput = state.sync;
  const person: CounterPerson = {
    userId,
    name: user?.name ?? '',
    role: roleOf(user),
    roleKeys: user?.roleKeys,
  };
  // A clicked notification is about the real store, so it ends a practice.
  if (practising !== null && pushOpened === null) {
    return (
      <PracticeCounter
        records={runtime.conflicts}
        start={practising}
        person={person}
        onLeave={leavePractice}
      />
    );
  }

  return (
    <SignInAgainContext.Provider value={signInAgain}>
      <PersonPhotos
        photos={personPhotos}
        mayRemove={runtime.hasPermission(PLATFORM_PERMISSION.chatReadAll)}
      >
        <RepairRuntimeProvider runtime={runtime}>
          <Counter
            key={stores?.visiting?.id ?? 'home'}
            stores={stores}
            visitLanding={visitLanding}
            onVisitLanding={setVisitLanding}
            storeName={storeName}
            storeKind={
              stores?.visiting != null
                ? storeKindOf(stores.visiting)
                : (state.deviceInfo?.storeKind ?? 'store')
            }
            person={person}
            {...practice}
            nameOf={nameOf}
            inBrowser={web}
            menuItems={[
              // A personal browser has its one person: no one to switch to, and "Keluar" erases it.
              ...(web
                ? []
                : [
                    {
                      key: 'switch',
                      label: t('core.account.switchUser'),
                      icon: Users,
                      onSelect: onSwitch,
                    },
                  ]),
              {
                key: 'lock',
                label: t('auth.pc.lock'),
                icon: Lock,
                onSelect: () => void client.call('session.lock').catch(() => undefined),
              },
              ...(web
                ? [
                    {
                      key: 'signOut',
                      label: t('auth.web.signOut'),
                      icon: LogOut,
                      tone: 'danger' as const,
                      onSelect: () => setSigningOut(true),
                    },
                  ]
                : []),
            ]}
            sync={
              syncInput === null
                ? undefined
                : (refillOf, openTicket) => (
                    <SyncStatusButton
                      refillOf={refillOf}
                      onOpenTicket={openTicket}
                      input={syncInput}
                      open={syncOpen}
                      onOpenChange={setSyncOpen}
                      onSyncNow={() =>
                        void client.call('sync.requestManual').catch(() => undefined)
                      }
                      onMarkRejectedHandled={(opIds) =>
                        void client.call('sync.markRejectedHandled', opIds).catch(() => undefined)
                      }
                      onReenrol={onReenrol}
                    />
                  )
            }
            onOpenSyncStatus={() => setSyncOpen(true)}
            offline={state.sync?.isOffline === true}
            lastSyncAt={lastSyncAt}
            refused={state.sync?.rejected.length ?? 0}
            settings={settings}
            assistant={assistant}
            overview={overview}
            chat={chat}
            chatVoices={chatVoices}
            chatFiles={chatFiles}
            photoCapture={personPhotos === undefined ? undefined : capture}
            restoredDraft={restoredDraft}
            onDraftChange={onDraftChange}
            salesKeeping={salesKeeping}
            pushOpened={pushOpened}
            onPushOpened={donePushOpened}
            setupPending={state.setupFor === userId}
            onSetupDone={() => void client.call('device.finishSetup').catch(() => undefined)}
          />
          {decision.prompt}
          {web ? (
            <SignOutDialog
              open={signingOut}
              unsent={
                (state.sync?.pendingOperationCount ?? 0) + (state.sync?.pendingMediaCount ?? 0)
              }
              onSignOut={() => client.call<SignOutOutcome>('device.signOut', userId)}
              onClose={() => setSigningOut(false)}
            />
          ) : null}
        </RepairRuntimeProvider>
      </PersonPhotos>
    </SignInAgainContext.Provider>
  );
}

/** The other stores the demo's main owner may open. */
const DEMO_OTHER_STORES: readonly VisitStore[] = [
  { id: 'store-sentani', name: 'Servis Ponsel Maju Sentani' },
  { id: 'store-abepura', name: 'Servis Ponsel Maju Abepura Kotaraja' },
];

function demoNameOf(userId: string): string | null {
  return DEMO_PEOPLE.find((person) => person.userId === userId)?.name ?? null;
}

/** The seeded demo (the dev server in a browser, and the demo build): four people, no core. */
/** Status data in the made-up store, when its URL says work of it was refused. */
function DemoSync({
  refillOf,
  onOpenTicket,
}: {
  readonly refillOf: RefillOf;
  readonly onOpenTicket: ((ticketId: string) => void) | undefined;
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false);
  return demoRefusedSync === null ? null : (
    <SyncStatusButton
      input={demoRefusedSync}
      open={open}
      onOpenChange={setOpen}
      onSyncNow={() => undefined}
      onReenrol={() => undefined}
      onMarkRejectedHandled={() => undefined}
      refillOf={refillOf}
      onOpenTicket={onOpenTicket}
    />
  );
}

function DemoApp({ capture }: { readonly capture: PcCapture }): React.JSX.Element {
  const [person, setPerson] = useState<DemoPerson>(DEMO_PEOPLE[0]!);
  const [pushOpened, donePushOpened] = usePushOpened();
  const drafts = useWindowDrafts();
  const { practising, leave: leavePractice, ...practice } = usePractising();
  const approval = useMemo(() => demoApprovalPinFor(person), [person]);
  const decision = useDecisionPrompt({
    person: { userId: person.userId, name: person.name },
    port: approval?.port ?? NO_APPROVAL_PIN,
    proofKinds: approval?.proofKinds ?? [],
    owners: approval?.owners ?? [],
  });
  const askDecision = useRef(decision.ask);
  askDecision.current = decision.ask;
  const runtime = useMemo((): RepairRuntime => {
    const demo = demoRuntimeFor(person, capture);
    if (approval === undefined) return demo;
    // Owners' and managers' decisions ask for the approval PIN, as on the real PC.
    const run = ((name: string, input: unknown) =>
      retryAfterDecision(
        async () => {
          approval.guard(name);
          return demo.run(name as never, input as never);
        },
        (about) => askDecision.current(about),
      )) as RepairRuntime['run'];
    return { ...demo, run };
  }, [person, capture, approval]);
  // The main owner works at two more stores and opens them from here (a store visit).
  const [visit, setVisit] = useState<{
    readonly store: VisitStore;
    readonly runtime: RepairRuntime;
  } | null>(null);
  // Where the next store visit starts; kept here because a visit remounts the counter.
  const [visitLanding, setVisitLanding] = useState<'kas' | null>(null);
  const stores = useMemo((): StoreVisits | undefined => {
    if (person.role !== 'owner') return undefined;
    return {
      home: { id: 'store-home', name: DEMO_STORE.name },
      visiting: visit?.store ?? null,
      others: () => Promise.resolve(DEMO_OTHER_STORES),
      visit: (store) => {
        setVisit({ store, runtime: demoRuntimeFor(person, capture, true) });
        return Promise.resolve('opened');
      },
      leave: () => {
        setVisit(null);
        return Promise.resolve();
      },
    };
  }, [person, capture, visit]);
  const demoAssistant = useMemo(() => createDemoAssistantControls(), []);
  const demoBooks = useMemo(() => createDemoAssistantControls({ booksOnly: true }), []);
  const demoChat = useMemo(
    () => createDemoChatController(demoChatState(Date.now()), () => Date.now()),
    [],
  );
  const demoPhotos = useMemo(
    () =>
      createDemoPersonPhotos(person.userId, [
        DEMO_CHAT_ANI,
        DEMO_CHAT_JOSEPH,
        'u-yosua',
        'u-maria',
      ]),
    [person.userId],
  );
  // The demo has no core to keep the language: it switches the window, until the next load.
  const [, setDemoLocale] = useState(getLocale);
  const [deviceName, setDeviceName] = useState('Komputer Kasir');
  const settings = useMemo(
    (): SettingsAccess => ({
      // The demo keeps no PIN either: 000000 is the wrong one.
      changePin: (currentPin) =>
        currentPin === '000000'
          ? Promise.reject(Object.assign(new Error(), { code: 'NOT_AUTHENTICATED' }))
          : Promise.resolve(),
      approvalPin: approval,
      // The demo keeps no password: the main owner's change is always taken.
      changePassword: person.role === 'owner' ? () => Promise.resolve() : undefined,
      // The PC as it is registered: its facts on "Komputer ini".
      device: {
        deviceId: 'dev_7Q2K9Z4M',
        deviceName,
        storeName: DEMO_STORE.name,
        storeKind: DEMO_STORE.kind,
        tenantName: 'Maju Group',
        platform: 'windows',
        appVersion: '',
      },
      renameDevice:
        person.role === 'owner' || person.role === 'storeOwner'
          ? (name) => {
              setDeviceName(name);
              return Promise.resolve();
            }
          : undefined,
      staff: demoStaffFor(person),
      devices: demoDevicesFor(person),
      aiLimits: demoAiLimitsFor(person),
      chooseLocale: (next) => {
        setLocale(next);
        setDemoLocale(next);
        return Promise.resolve();
      },
    }),
    [person, approval, deviceName],
  );
  const shownAs: CounterPerson = {
    userId: person.userId,
    name: person.name,
    role: translateRoleKey(person.roleKey) ?? '',
  };
  if (practising !== null) {
    return (
      <PracticeCounter
        records={runtime.conflicts}
        start={practising}
        person={shownAs}
        onLeave={leavePractice}
      />
    );
  }
  return (
    <LeftAsProvider personId={person.userId}>
      <PersonPhotos photos={demoPhotos} mayRemove={person.role === 'owner'}>
        <RepairRuntimeProvider runtime={visit?.runtime ?? runtime}>
          <Counter
            key={`${person.userId}:${visit?.store.id ?? 'home'}`}
            stores={stores}
            visitLanding={visitLanding}
            onVisitLanding={setVisitLanding}
            storeName={DEMO_STORE.name}
            storeKind={DEMO_STORE.kind}
            person={shownAs}
            nameOf={demoNameOf}
            menuHeader={
              <span className="text-small font-semibold text-text-muted">
                {t('core.account.switchUser')}
              </span>
            }
            menuItems={DEMO_PEOPLE.filter((other) => other.userId !== person.userId).map(
              (other) => ({
                key: other.userId,
                label: other.name,
                onSelect: () => {
                  setVisit(null);
                  setPerson(other);
                },
              }),
            )}
            sync={
              demoRefusedSync === null
                ? undefined
                : (refillOf, openTicket) => (
                    <DemoSync refillOf={refillOf} onOpenTicket={openTicket} />
                  )
            }
            {...drafts}
            {...practice}
            pushOpened={pushOpened}
            onPushOpened={donePushOpened}
            settings={settings}
            chat={demoChat}
            chatVoices={DEMO_CHAT_VOICES}
            chatFiles={DEMO_CHAT_FILES}
            photoCapture={capture}
            assistant={
              person.role === 'counter' ||
              person.role === 'technician' ||
              person.role === 'accountant' ||
              DEMO_AI_OFF
                ? undefined
                : demoAssistant
            }
            overview={
              person.role === 'counter' || person.role === 'technician'
                ? undefined
                : person.role === 'accountant'
                  ? demoBooks
                  : demoAssistant
            }
          />
          {decision.prompt}
        </RepairRuntimeProvider>
      </PersonPhotos>
    </LeftAsProvider>
  );
}

/** For someone with no approval PIN to give: the prompt never opens for them. */
const NO_APPROVAL_PIN: ApprovalPinPort = {
  open: () => Promise.resolve('failed'),
  set: () => Promise.resolve(),
  isSet: () => Promise.resolve(false),
};
