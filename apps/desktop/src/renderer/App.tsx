// What the window shows: opening the data, registering the PC, choosing who is here and their PIN,
// then the counter. Which one is a pure function of the core's state (the phone's `resolveZone`), so
// a lock or a blocked PC can never leave someone's work on screen.
import {
  createSilentVoiceDeck,
  createVoiceTuning,
  LeftAsProvider,
  SignInAgainContext,
  useOnLeave,
  voicePlaybackOf,
  useStaffChatActive,
  type StaffChatFiles,
  type StaffChatKeptVoice,
  type StaffChatVoices,
  type VoiceClip,
  type StoreVisits,
  type VisitOutcome,
  type VisitStore,
  PersonPhotos,
} from '@bolusi/modules/screen-kit';
import {
  derivePinAuthState,
  needsApprovalPin,
  retryAfterDecision,
  type DecisionAbout,
  type HeldPhone,
  type BusinessStores,
  type StaffDirectory,
  PLATFORM_PERMISSION,
} from '@bolusi/core';
import { noteSignIn } from '@bolusi/modules/pay/desktop';
import type { DecisionOpening } from '@bolusi/device/bootstrap/person-access';
import type { PinOutcome } from '@bolusi/device/bootstrap/session';
import { proofKindsFor, type ProofKind } from '@bolusi/device/models/approval-pin/model';
import type { StaffControls } from '@bolusi/device/bootstrap/staff';
import type { AiLimitsView } from '@bolusi/device/models/ai-limits/model';
import type {
  AssistantControls,
  OverviewControls,
  ChartsOutcome,
  ConversationsOutcome,
  MemoriesOutcome,
  RemindersOutcome,
  OpeningOutcome,
  OpenConversationOutcome,
  LatestSummaryOutcome,
  AheadOutcome,
  OverviewOutcome,
  ReportOutcome,
  RemoveChartOutcome,
  SaveChartOutcome,
} from '@bolusi/device/bootstrap/assistant';
import { askSent } from '@bolusi/device/bootstrap/ai-transport';
import type {
  ChartsFailure,
  ReminderRefusal,
  MonthOutcome,
  TranscribeOutcome,
} from '@bolusi/device/bootstrap/ai-transport';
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
import type { AssistantOutcome } from '@bolusi/device/models/assistant/model';
import type { DeviceList, StillHere } from '@bolusi/device/models/devices/model';
import type { PinTargetUser } from '@bolusi/device/models/pin/pin-target';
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
  type PracticeStart,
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

import {
  CORE_EVENTS,
  type AskProgress,
  type CoreState,
  type SessionView,
  type SignOutOutcome,
  type CoreMethod,
} from '../core/api.js';
import type { CoreClient } from './core-client.js';
import { useBrowserAlerts, usePushOpened } from './browser-push.js';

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
import { useDecisionPrompt, type ApprovalPinPort, type ConfirmingOwner } from './approval-pin.js';
import { createCoreRepairRuntime } from './core-runtime.js';
import { printersBridge } from './print.js';
import type { SettingsAccess } from './settings/access.js';
import { createWindowChat } from './chat/controller.js';
import { useWindowInFront } from './chat/presence.js';
import { documentMimeOf } from '@bolusi/schemas';
import { createWindowPersonPhotos } from './person-photos.js';
import { createWindowChatFiles, forgetOpenedFiles } from './chat/files.js';
import { Counter, type CounterPerson } from './Counter.js';
import { lessonVoice } from './lesson-recordings.js';
import { PracticeCounter, useWindowDrafts } from './practice.js';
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
import { WINDOW_VOICE_DECK } from './window-voice.js';

/** How fast voice notes play on this PC or in this browser. */
const VOICE_RATE_KEY = 'bolusi.chat.voiceRate';
const VOICE_TUNING = createVoiceTuning({
  store: {
    read: () => window.localStorage.getItem(VOICE_RATE_KEY),
    write: (value) => window.localStorage.setItem(VOICE_RATE_KEY, value),
  },
  ear: false,
});
const WINDOW_VOICE_PLAYBACK = voicePlaybackOf(WINDOW_VOICE_DECK, VOICE_TUNING);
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
  usePlayback: voicePlaybackOf(createSilentVoiceDeck(7_000), VOICE_TUNING),
};

/** How often typing and clicking count as "still here" for the idle lock. */
const ACTIVITY_EVERY_MS = 5_000;
/**
 * How long a photo or signature being waited for (the customer signing on the paired phone) keeps
 * the idle lock away without a click: a hand-off takes minutes, a PC left open must still lock.
 */
const CAPTURE_KEEPS_AWAKE_MS = 15 * 60_000;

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
  return (
    <AuthLayout testId={failed ? 'boot.failed' : 'boot'}>
      {failed ? (
        <StatePanel
          icon={CircleAlert}
          tone="danger"
          title={t('auth.pc.openFailed')}
          hint={t('auth.pc.openFailedHint')}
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
        action={
          <Button
            label={t('auth.pc.reload')}
            variant="primary"
            icon={RefreshCw}
            onClick={() => window.location.reload()}
            data-testid="boot.otherTab.reload"
          />
        }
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
  /** Off while the screen is idle-locked: the page waits, hidden, for the same person. */
  readonly shown: boolean;
}

/**
 * The counter to keep mounted. An idle lock keeps the page as it was, with what was half filled in
 * and the rights it was drawn with, until the same person's PIN brings it back. "Kunci layar", a
 * switch, anyone else signing in and a blocked PC let it go.
 */
function openCounter(held: OpenCounter | null, zone: Zone, state: CoreState): OpenCounter | null {
  const session = state.session;
  if (session === null || zone.kind === 'enrollment') return null;
  const userId = session.active?.userId ?? null;
  const same = held !== null && held.userId === userId;
  if (zone.kind === 'shell' && userId !== null) {
    // Their rights are read again just after the PIN; the page returns with them, not without.
    if (same && !held.shown && !session.rightsRead) return held;
    return same && held.shown && held.state === state ? held : { userId, state, shown: true };
  }
  if (held === null) return null;
  const waits = userId === null ? session.lockReason === 'idle_lock' : same && !held.shown;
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

  // Typing and clicking keep the idle lock away, as touches do on the phone.
  useEffect(() => {
    let last = 0;
    const onActivity = (): void => {
      const now = Date.now();
      if (now - last < ACTIVITY_EVERY_MS) return;
      last = now;
      client.call('session.recordActivity').catch(() => undefined);
    };
    window.addEventListener('pointerdown', onActivity, true);
    window.addEventListener('keydown', onActivity, true);
    // Waiting on the customer to sign or a photo from the phone is being here too, for a while.
    const waiting = window.setInterval(() => {
      const since = dialogs.waitingSince();
      if (since !== null && Date.now() - since < CAPTURE_KEEPS_AWAKE_MS) onActivity();
    }, ACTIVITY_EVERY_MS);
    return () => {
      window.removeEventListener('pointerdown', onActivity, true);
      window.removeEventListener('keydown', onActivity, true);
      window.clearInterval(waiting);
    };
  }, [client, dialogs]);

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
  /** Off while the idle lock hides the counter. */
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
  const [practising, setPractising] = useState<PracticeStart | null>(null);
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
  // The store switch (a store visit): the core opens and closes it as this person.
  const storesJson = JSON.stringify(session.stores);
  // Where the next store visit starts; kept here because a visit remounts the counter.
  const [visitLanding, setVisitLanding] = useState<'kas' | null>(null);
  const stores = useMemo((): StoreVisits | undefined => {
    const view = JSON.parse(storesJson) as SessionView['stores'];
    if (view === null) return undefined;
    return {
      home: view.home,
      visiting: view.visiting,
      others: () => Promise.resolve(view.others),
      visit: (store) => client.call<VisitOutcome>('stores.visit', userId, store.id),
      leave: () => client.call<void>('stores.leave', userId),
    };
  }, [storesJson, client, userId]);
  const visiting = session.stores?.visiting != null;
  const users = session.users;
  const approval = useApprovalPin(client, session, userId);
  const decision = useDecisionPrompt({
    person: { userId, name: user?.name ?? '' },
    ...approval,
  });
  // Read at the ask, so the runtime is not rebuilt each time the prompt renders.
  const askDecision = useRef(decision.ask);
  askDecision.current = decision.ask;
  const runtime = useMemo(
    () =>
      createCoreRepairRuntime({
        client,
        session: JSON.parse(grants) as Pick<
          SessionView,
          'permissions' | 'colleaguePermissions' | 'limits'
        >,
        userId,
        storeName,
        visiting,
        capture,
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
  // The person's staff chat: held by this window while they are signed in, fetched through the
  // core, and asked again after every sync cycle (the server's poke starts one).
  const chat = useMemo(
    () => (holdsServerPages ? createWindowChat(client, userId) : undefined),
    [client, userId, holdsServerPages],
  );
  // Colleagues' profile photos, following the people of the chats.
  const personPhotos = useMemo(
    () => (chat === undefined ? undefined : createWindowPersonPhotos(client, userId, chat)),
    [client, userId, chat],
  );
  // Voice notes: the core keeps a recording as this person; the window's one player plays them.
  const chatVoices = useMemo(
    () => ({
      keep: (clip: VoiceClip) =>
        client.call<StaffChatKeptVoice | null>('chat.keepVoice', userId, clip),
      usePlayback: WINDOW_VOICE_PLAYBACK,
    }),
    [client, userId],
  );
  const chatFiles = useMemo(() => createWindowChatFiles(client, userId), [client, userId]);
  useEffect(() => {
    void chat?.start();
  }, [chat]);
  const lastSyncAt = state.sync?.state.lastSuccessfulSyncAt ?? null;
  useEffect(() => {
    if (lastSyncAt !== null) void chat?.sync();
  }, [chat, lastSyncAt]);
  // This part of the window is taken down while it is locked, so nobody is said to be here then.
  useStaffChatActive(chat ?? null, useWindowInFront() && state.sync?.isOffline !== true);
  // "Tanya AI": the core asks the server as this person; a call that fails is an answer it explains.
  const canAskAi = session.canAskAi && holdsServerPages;
  const assistant = useMemo(
    (): AssistantControls | undefined =>
      canAskAi
        ? {
            ask: async (question, conversationId, follow) => {
              // The core answers as the words come; this window hears its own question's only.
              const askId = crypto.randomUUID();
              const stopListening = client.on(CORE_EVENTS.askProgress, (event) => {
                const progress = event as AskProgress;
                if (progress.askId !== askId) return;
                if ('step' in progress) follow?.onStep?.(progress.step);
                else follow?.onText?.(progress.text);
              });
              const stop = () =>
                void client.call('assistant.stopAsk', askId).catch(() => undefined);
              follow?.signal?.addEventListener('abort', stop);
              try {
                return await client.call<AssistantOutcome>(
                  'assistant.ask',
                  userId,
                  question,
                  conversationId,
                  askId,
                  askSent(follow),
                );
              } catch {
                return { kind: 'unavailable' };
              } finally {
                stopListening();
                follow?.signal?.removeEventListener('abort', stop);
              }
            },
            conversations: (search, after) =>
              client
                .call<ConversationsOutcome>('assistant.conversations', userId, search, after)
                .catch((): ConversationsOutcome => ({ kind: 'unavailable' })),
            questionPhoto: (conversationId, photoId) =>
              client
                .call<string | null>('assistant.questionPhoto', userId, conversationId, photoId)
                .catch(() => null),
            openConversation: (id) =>
              client
                .call<OpenConversationOutcome>('assistant.openConversation', userId, id)
                .catch((): OpenConversationOutcome => ({ kind: 'unavailable' })),
            openSummary: (day) =>
              client
                .call<OpenConversationOutcome>('assistant.openSummary', userId, day)
                .catch((): OpenConversationOutcome => ({ kind: 'unavailable' })),
            removeConversation: (id) =>
              client
                .call<'removed' | ChartsFailure>('assistant.removeConversation', userId, id)
                .catch((): ChartsFailure => 'unavailable'),
            memories: () =>
              client
                .call<MemoriesOutcome>('assistant.memories', userId)
                .catch((): MemoriesOutcome => ({ kind: 'unavailable' })),
            forgetMemory: (id) =>
              client
                .call<'removed' | ChartsFailure>('assistant.forgetMemory', userId, id)
                .catch((): ChartsFailure => 'unavailable'),
            shareMemory: (id) =>
              client
                .call<'shared' | ChartsFailure>('assistant.shareMemory', userId, id)
                .catch((): ChartsFailure => 'unavailable'),
            sawMemories: (ids) =>
              client.call<void>('assistant.sawMemories', userId, ids).catch(() => undefined),
            setLearning: (learns) =>
              client
                .call<'saved' | ChartsFailure>('assistant.setLearning', userId, learns)
                .catch((): ChartsFailure => 'unavailable'),
            reminders: () =>
              client
                .call<RemindersOutcome>('assistant.reminders', userId)
                .catch((): RemindersOutcome => ({ kind: 'unavailable' })),
            startReminder: (turnId) =>
              client
                .call<'started' | ReminderRefusal | ChartsFailure>(
                  'assistant.startReminder',
                  userId,
                  turnId,
                )
                .catch((): ChartsFailure => 'unavailable'),
            switchReminder: (id, active) =>
              client
                .call<'switched' | ReminderRefusal | ChartsFailure>(
                  'assistant.switchReminder',
                  userId,
                  id,
                  active,
                )
                .catch((): ChartsFailure => 'unavailable'),
            removeReminder: (id) =>
              client
                .call<'removed' | ChartsFailure>('assistant.removeReminder', userId, id)
                .catch((): ChartsFailure => 'unavailable'),
            rateTurn: (conversationId, turnId, helpful) =>
              client
                .call<'rated' | ChartsFailure>(
                  'assistant.rateTurn',
                  userId,
                  conversationId,
                  turnId,
                  helpful,
                )
                .catch((): ChartsFailure => 'unavailable'),
            dropDraft: (conversationId, turnId) =>
              client
                .call<'dropped' | ChartsFailure>(
                  'assistant.dropDraft',
                  userId,
                  conversationId,
                  turnId,
                )
                .catch((): ChartsFailure => 'unavailable'),
            judgeFinding: (findingId, verdict) =>
              client
                .call<'judged' | ChartsFailure>(
                  'assistant.judgeFinding',
                  userId,
                  findingId,
                  verdict,
                )
                .catch((): ChartsFailure => 'unavailable'),
            transcribe: (recording) =>
              client
                .call<TranscribeOutcome>('assistant.transcribe', userId, recording)
                .catch((): TranscribeOutcome => ({ kind: 'unavailable' })),
            charts: () =>
              client
                .call<ChartsOutcome>('assistant.charts', userId)
                .catch((): ChartsOutcome => ({ kind: 'unavailable' })),
            saveChart: (spec) =>
              client
                .call<SaveChartOutcome>('assistant.saveChart', userId, spec)
                .catch((): SaveChartOutcome => 'unavailable'),
            removeChart: (id) =>
              client
                .call<RemoveChartOutcome>('assistant.removeChart', userId, id)
                .catch((): RemoveChartOutcome => 'unavailable'),
            opening: () =>
              client
                .call<OpeningOutcome>('assistant.opening', userId)
                .catch((): OpeningOutcome => ({ kind: 'unavailable' })),
            latestSummary: () =>
              client
                .call<LatestSummaryOutcome>('assistant.latestSummary', userId)
                .catch((): LatestSummaryOutcome => ({ kind: 'unavailable' })),
          }
        : undefined,
    [canAskAi, client, userId],
  );
  // Beranda's cards, for owners and Manajer with Tanya AI on or off: counted on the server as them.
  const canSeeOverview = session.canSeeOverview && holdsServerPages;
  const overview = useMemo(
    (): OverviewControls | undefined =>
      canSeeOverview
        ? {
            overview: (period, storeId) =>
              client
                .call<OverviewOutcome>('assistant.overview', userId, period, storeId)
                .catch((): OverviewOutcome => ({ kind: 'unavailable' })),
            report: (report, range, storeId, open) =>
              client
                .call<ReportOutcome>('assistant.report', userId, report, range, storeId, open)
                .catch((): ReportOutcome => ({ kind: 'unavailable' })),
            // Tutup bulan asks for the approval PIN on this shared PC, then is sent once more.
            month: (req) =>
              retryAfterDecision(
                () => client.call<MonthOutcome>('assistant.month', userId, req),
                (about) => askDecision.current(about),
              ).catch((error: unknown): MonthOutcome => {
                if (needsApprovalPin(error)) throw error;
                return 'unavailable';
              }),
            // So is Pajak's settings.
            tax: (settings) =>
              retryAfterDecision(
                () => client.call<'saved' | ChartsFailure>('assistant.tax', userId, settings),
                (about) => askDecision.current(about),
              ).catch((error: unknown): ChartsFailure => {
                if (needsApprovalPin(error)) throw error;
                return 'unavailable';
              }),
            ahead: (storeId) =>
              client
                .call<AheadOutcome>('assistant.ahead', userId, storeId)
                .catch((): AheadOutcome => ({ kind: 'unavailable' })),
            aheadSettings: (settings) =>
              retryAfterDecision(
                () =>
                  client.call<'saved' | ChartsFailure>('assistant.aheadSettings', userId, settings),
                (about) => askDecision.current(about),
              ).catch((error: unknown): ChartsFailure => {
                if (needsApprovalPin(error)) throw error;
                return 'unavailable';
              }),
          }
        : undefined,
    [canSeeOverview, client, userId],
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
        void client.call('session.lock').catch(() => undefined);
      },
    }),
    [client],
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
        onLeave={() => setPractising(null)}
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
            onPractice={setPractising}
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
                : (refillOf) => (
                    <SyncStatusButton
                      refillOf={refillOf}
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

/**
 * The signed-in person's approval PIN on this PC, a shared device: opening a decision session with
 * it, and setting it with a proof (their password as the main owner, else an owner here confirming).
 */
function useApprovalPin(
  client: CoreClient,
  session: SessionView,
  userId: string,
): {
  readonly port: ApprovalPinPort;
  readonly proofKinds: readonly ProofKind[];
  readonly owners: readonly ConfirmingOwner[];
} {
  const { tenantAdmin, users } = session;
  const port = useMemo(
    (): ApprovalPinPort => ({
      open: (pin) => client.call<DecisionOpening>('session.openDecision', userId, pin),
      set: (pin, proof) => client.call<void>('approvalPin.set', userId, pin, proof),
      isSet: () => client.call<boolean>('approvalPin.isSet', userId),
    }),
    [client, userId],
  );
  const owners = useMemo(
    () =>
      (users ?? [])
        .filter((other) => other.id !== userId && other.roleKeys.some(isOwnerRole))
        .map((other) => ({ userId: other.id, name: other.name })),
    [users, userId],
  );
  const proofKinds = useMemo(
    () => proofKindsFor({ personalDevice: false, tenantAdmin, mayHaveOne: true }),
    [tenantAdmin],
  );
  return { port, proofKinds, owners };
}

function isOwnerRole(roleKey: string): boolean {
  return roleKey === 'main_owner' || roleKey === 'store_owner';
}

/**
 * What Settings may do for the person signed in, each part only when the core says they may: their
 * own PIN always, colleagues' PINs with unlock or reset, "Karyawan" with staff rights. Every call
 * names the person, and the core refuses it for anyone else.
 */
function useSettingsAccess(
  client: CoreClient,
  state: CoreState,
  session: SessionView,
  userId: string,
  approval: SettingsAccess['approvalPin'],
  /** Asks for the approval PIN when an owner's change was refused for want of it. */
  askDecision: (about: DecisionAbout | null) => Promise<boolean>,
): SettingsAccess {
  // Read at the ask, so the controls are not rebuilt each time the prompt renders.
  const askDecisionRef = useRef(askDecision);
  askDecisionRef.current = askDecision;
  const {
    canUnlock,
    canReset,
    canManageStaff,
    canSetLimits,
    canRenameDevice,
    canBlockDevices,
    tenantAdmin,
    makesDecisions,
    pinRows,
  } = session;
  // Colleagues whose PIN is locked here, from the same lockout machine as the PIN pad.
  const lockedCount = Object.entries(pinRows).filter(
    ([id, row]) => id !== userId && derivePinAuthState(row) === 'locked_out',
  ).length;
  const device = state.deviceInfo;
  return useMemo((): SettingsAccess => {
    const call = <T,>(method: CoreMethod, ...args: readonly unknown[]): Promise<T> =>
      client.call<T>(method, userId, ...args);
    // An owner's change the server takes only with the approval PIN on this shared PC asks for it
    // and is sent once more (core port.ts `retryAfterDecision`).
    const decide = <T,>(method: CoreMethod, ...args: readonly unknown[]): Promise<T> =>
      retryAfterDecision(
        () => call<T>(method, ...args),
        (about) => askDecisionRef.current(about),
      );
    const staff: StaffControls | undefined = canManageStaff
      ? {
          tenantAdmin,
          load: () => call<StaffDirectory>('staff.list'),
          onCreate: (draft) => decide<{ readonly userId: string }>('staff.create', draft),
          onUpdate: (memberId, change) => decide<void>('staff.update', memberId, change),
          workplaces: () =>
            call<Awaited<ReturnType<StaffControls['workplaces']>>>('staff.workplaces'),
          onSetActive: (memberId, active) => decide<void>('staff.setActive', memberId, active),
          canSetLimits,
          onSetLimits: (roleId, limits) => decide<void>('staff.setLimits', roleId, limits),
          onCreateRole: (name, copyFromRoleId) =>
            decide<{ readonly roleId: string }>('staff.createRole', name, copyFromRoleId),
          onUpdateRole: (roleId, change) => decide<void>('staff.updateRole', roleId, change),
          onDeleteRole: (roleId) => decide<void>('staff.deleteRole', roleId),
          loadStores: () => call<BusinessStores>('staff.stores'),
          onAddStore: (name, kind) =>
            decide<{ readonly storeId: string }>('staff.addStore', name, kind),
          onRenameStore: (storeId, name) => decide<void>('staff.renameStore', storeId, name),
          beforeLeaving: (memberId) =>
            call<Awaited<ReturnType<StaffControls['beforeLeaving']>>>(
              'staff.beforeLeaving',
              memberId,
            ),
          webLogin: {
            read: (memberId) => call<string | null>('staff.webLogin', memberId),
            set: (memberId, login, password) =>
              decide<void>('staff.setWebLogin', memberId, login, password),
            clear: (memberId) => decide<void>('staff.clearWebLogin', memberId),
          },
          auditLog: (query) =>
            call<Awaited<ReturnType<StaffControls['auditLog']>>>('audit.read', query),
          heldWork: {
            list: () =>
              call<Awaited<ReturnType<StaffControls['heldWork']['list']>>>('heldWork.list'),
            decide: (group, decision) =>
              decide<Awaited<ReturnType<StaffControls['heldWork']['decide']>>>(
                'heldWork.decide',
                { deviceId: group.deviceId, userId: group.userId, storeId: group.storeId },
                decision,
              ),
          },
        }
      : undefined;
    return {
      changePin: (currentPin, newPin) => call<void>('session.changePin', currentPin, newPin),
      changePassword: tenantAdmin
        ? (currentPassword, newPassword) =>
            call<void>('account.changePassword', currentPassword, newPassword)
        : undefined,
      staffPins:
        canUnlock || canReset
          ? {
              canUnlock,
              canReset,
              lockedCount,
              list: () => call<readonly PinTargetUser[]>('session.listPinTargets'),
              clearLockout: (targetUserId) => call<void>('session.clearLockout', targetUserId),
              resetPin: (targetUserId, newPin) =>
                call<void>('session.resetPin', targetUserId, newPin),
            }
          : undefined,
      staff,
      device,
      renameDevice: canRenameDevice ? (name) => decide<void>('device.rename', name) : undefined,
      devices: canBlockDevices
        ? {
            load: () => call<DeviceList>('devices.list'),
            block: (deviceId) => decide<void>('devices.block', deviceId),
            decide: (requestId, approve) => decide<void>('devices.decide', requestId, approve),
            move: () => decide<StillHere>('devices.move'),
          }
        : undefined,
      aiLimits: canSetLimits
        ? {
            load: () => call<AiLimitsView>('aiLimits.load'),
            set: (target, monthlyRp) => decide<void>('aiLimits.set', target, monthlyRp),
          }
        : undefined,
      chooseLocale: (locale) => call<void>('device.setLocale', locale),
      approvalPin: makesDecisions ? approval : undefined,
    };
  }, [
    approval,
    makesDecisions,
    client,
    userId,
    canUnlock,
    canReset,
    canManageStaff,
    canSetLimits,
    canRenameDevice,
    canBlockDevices,
    tenantAdmin,
    lockedCount,
    device,
  ]);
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
function DemoSync({ refillOf }: { readonly refillOf: RefillOf }): React.JSX.Element | null {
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
    />
  );
}

function DemoApp({ capture }: { readonly capture: PcCapture }): React.JSX.Element {
  const [person, setPerson] = useState<DemoPerson>(DEMO_PEOPLE[0]!);
  const [pushOpened, donePushOpened] = usePushOpened();
  const drafts = useWindowDrafts();
  const [practising, setPractising] = useState<PracticeStart | null>(null);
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
  const settings = useMemo(
    (): SettingsAccess => ({
      approvalPin: approval,
      // The demo keeps no password: the main owner's change is always taken.
      changePassword: person.role === 'owner' ? () => Promise.resolve() : undefined,
      staff: demoStaffFor(person),
      devices: demoDevicesFor(person),
      aiLimits: demoAiLimitsFor(person),
      chooseLocale: (next) => {
        setLocale(next);
        setDemoLocale(next);
        return Promise.resolve();
      },
    }),
    [person, approval],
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
        onLeave={() => setPractising(null)}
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
              demoRefusedSync === null ? undefined : (refillOf) => <DemoSync refillOf={refillOf} />
            }
            {...drafts}
            onPractice={setPractising}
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
