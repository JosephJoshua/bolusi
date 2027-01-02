// The phone app over the core of this tab: every read and write goes to the core as the person
// signed in, and what the phone app takes from the phone itself comes from the browser.
import {
  CORE_EVENTS,
  type CoreState,
  type RepairChange,
  type SessionView,
  type SignOutOutcome,
} from '@desktop/core/api.js';
import { browserName } from '@desktop/renderer/auth/browser-name.js';
import { pickQuestionFile } from '@desktop/renderer/assistant/QuestionFiles.js';
import { useBrowserInstall } from '@desktop/renderer/browser-install.js';
import { useBrowserAlerts } from '@desktop/renderer/browser-push.js';
import { chatSoundOn, setChatSoundOn } from '@desktop/renderer/chat-sound.js';
import { forgetOpenedFiles } from '@desktop/renderer/chat/files.js';
import type { CoreClient } from '@desktop/renderer/core-client.js';
import { createCoreRepairRuntime } from '@desktop/renderer/core-runtime.js';
import { lessonVoice } from '@desktop/renderer/lesson-recordings.js';
import {
  useApprovalPin,
  useAssistantControls,
  useOverviewControls,
  useSettingsAccess,
  useStoreVisits,
  useWindowStaffChat,
} from '@desktop/renderer/person-controls.js';
import { useStayingHere } from '@desktop/renderer/staying-here.js';
import { useWindowVoiceRecorder, WINDOW_VOICE_DECK } from '@desktop/renderer/window-voice.js';
import { PLATFORM_PERMISSION, type HeldPhone } from '@bolusi/core';
import type { EnrollmentController } from '@bolusi/device/bootstrap/enrollment';
import type { PinOutcome } from '@bolusi/device/bootstrap/session';
import { placeKeeping } from '@bolusi/device/state/kept-place';
import type { UserWorkspace } from '@bolusi/device/state/user-workspaces';
import type { LoginResult } from '@bolusi/device/models/enrollment/model';
import type { DeviceInfo } from '@bolusi/device/models/settings/model';
import { getLocale, t } from '@bolusi/i18n';
import { useOnLeave } from '@bolusi/modules/screen-kit';
import { markFresh } from '@bolusi/ui/fresh';
import type { AppProps } from '@mobile/App.js';
import { BrowserHostProvider, type BrowserHost } from '@mobile/src/browser/host.js';
import { useCaptureHost } from '@mobile/src/media/CaptureHost.js';
import { useScanHost, type ScanPlatform } from '@mobile/src/media/ScanHost.js';
import { useSignatureHost } from '@mobile/src/media/SignatureHost.js';
import { useVideoHost } from '@mobile/src/media/VideoHost.js';
import { AppWithPractice } from '@mobile/src/practice/AppWithPractice.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useTicking } from './activity.js';
import { useApprovalPrompt } from './approval-prompt.js';
import { browserCamera, browserVideo } from './camera.js';
import { useNewMessageSound } from './chat-arrivals.js';
import { usePersonPhotoPicker } from './crop.js';
import { browserLocation, coreLocation, pickSpreadsheet, pictureBase64 } from './device.js';
import { coreMedia } from './media.js';
import { useNotificationOffer, usePushTaps } from './notifications.js';

const LESSON_VOICE = lessonVoice(WINDOW_VOICE_DECK);

/** Nobody signed in yet: what the hooks below read of a session. */
const NO_SESSION: SessionView = {
  active: null,
  users: null,
  usersError: null,
  names: {},
  pinRows: {},
  locked: false,
  lockReason: null,
  removedName: null,
  workspace: null,
  deviceDrafts: null,
  canUnlock: false,
  canReset: false,
  canManageStaff: false,
  canSetLimits: false,
  canAskAi: false,
  canSeeOverview: false,
  canRenameDevice: false,
  canBlockDevices: false,
  tenantAdmin: false,
  makesDecisions: false,
  stores: null,
  rightsRead: false,
  permissions: [],
  colleaguePermissions: {},
  limits: {},
  usedToday: [],
  personal: false,
};

const NOT_REGISTERED: DeviceInfo = {
  deviceName: '',
  storeName: '',
  storeKind: 'store',
  tenantName: '',
  appVersion: '',
  platform: 'web',
  deviceId: '',
};

/** Where the person was, for when this page is loaded again. */
const KEPT_PLACE = placeKeeping(window.sessionStorage);

const quietly = (asked: Promise<unknown>): void => void asked.catch(() => undefined);

export interface PhoneWindowProps {
  readonly client: CoreClient;
  readonly state: CoreState;
  readonly sync: NonNullable<CoreState['sync']>;
  readonly scanner: ScanPlatform | null;
}

export function PhoneWindow({ client, state, sync, scanner }: PhoneWindowProps): React.JSX.Element {
  const session = state.session ?? NO_SESSION;
  const signedIn = session.active !== null && !session.locked;
  const userId = (signedIn ? session.active?.userId : undefined) ?? '';
  const deviceId = state.deviceInfo?.deviceId ?? null;

  // What the person takes: with the camera, the pad and the recorder, kept by the core as theirs.
  const media = useMemo(
    () => (signedIn ? coreMedia(client, userId) : null),
    [client, signedIn, userId],
  );
  const identity = useMemo(
    () => (signedIn ? { userId, tenantId: '', storeId: null, deviceId: deviceId ?? '' } : null),
    [signedIn, userId, deviceId],
  );
  const camera = useCaptureHost({ media, platform: browserCamera, identity });
  const signature = useSignatureHost({
    media,
    identity,
    platform: browserCamera,
    takePhoto: camera.capturePhoto,
  });
  const video = useVideoHost({ media, platform: browserVideo, identity });
  const scan = useScanHost(scanner);
  const { capturePhoto } = camera;
  const { captureSignature } = signature;
  const { recordVideo, playVideo } = video;
  const { scanCode } = scan;

  const pin = useApprovalPin(client, session, userId);
  const approval = useApprovalPrompt({
    person: session.users?.find(({ id }) => id === userId) ?? null,
    offline: sync.isOffline,
    ...pin,
  });
  const askDecision = useRef(approval.ask);
  askDecision.current = approval.ask;
  const usedToday = useRef(session.usedToday);
  usedToday.current = session.usedToday;

  // A new runtime when the person's grants change, so every screen re-derives what it offers.
  const grants = JSON.stringify({
    permissions: session.permissions,
    colleaguePermissions: session.colleaguePermissions,
    limits: session.limits,
  });
  const visiting = session.stores?.visiting?.id ?? null;
  const storeName = state.deviceInfo?.storeName ?? '';
  const { statusSite } = state;
  const ready = signedIn && session.rightsRead;
  const repair = useMemo(() => {
    if (!ready) return undefined;
    const runtime = createCoreRepairRuntime({
      client,
      session: JSON.parse(grants) as Pick<
        SessionView,
        'permissions' | 'colleaguePermissions' | 'limits'
      >,
      usedToday: () => usedToday.current,
      userId,
      storeName,
      visiting: visiting !== null,
      capture: {
        capturePhoto,
        captureSignature,
        scanCode,
        ...(browserVideo === null ? {} : { recordVideo, playVideo }),
      },
      statusSite,
      askDecision: (about) => askDecision.current(about),
    });
    return {
      ...runtime,
      location: coreLocation(client),
      ...(runtime.inventory === undefined
        ? {}
        : { inventory: { ...runtime.inventory, pickSpreadsheet } }),
    };
  }, [
    client,
    ready,
    grants,
    userId,
    storeName,
    visiting,
    statusSite,
    capturePhoto,
    captureSignature,
    recordVideo,
    playVideo,
    scanCode,
  ]);

  const stores = useStoreVisits(client, session, userId);
  const settings = useSettingsAccess(client, state, session, userId, pin, (about) =>
    askDecision.current(about),
  );
  const { chat, personPhotos, chatVoices, chatFiles } = useWindowStaffChat(
    client,
    userId,
    sync,
    signedIn,
    true,
  );
  const assistant = useAssistantControls(client, userId, signedIn && session.canAskAi);
  const overview = useOverviewControls(
    client,
    userId,
    signedIn && session.canSeeOverview,
    askDecision,
  );
  const chatVideos = useMemo(
    () => (browserVideo === null ? undefined : { record: recordVideo, play: playVideo }),
    [recordVideo, playVideo],
  );
  const facePicker = usePersonPhotoPicker(userId);
  const alerts = useBrowserAlerts(client, userId, signedIn ? deviceId : null);
  const offer = useNotificationOffer(alerts);
  const tapped = usePushTaps();
  useNewMessageSound(chat);

  // What the person was doing comes back with them. The core holds it; the last write is shown at
  // once, before the core has answered it.
  const work = useRef<UserWorkspace | null>(null);
  const drafts = useRef<{ readonly userId: string; readonly by: Record<string, unknown> }>({
    userId: '',
    by: {},
  });
  if (work.current?.ownerUserId !== userId) work.current = null;
  if (drafts.current.userId !== userId) drafts.current = { userId, by: {} };
  const onWorkspaceChange = useCallback(
    (next: UserWorkspace) => {
      work.current = next;
      quietly(client.call('session.updateWorkspace', next));
    },
    [client],
  );
  const onDeviceDraftChange = useCallback(
    (moduleId: string, draft: unknown) => {
      drafts.current.by[moduleId] = draft;
      quietly(client.call('session.updateDeviceDraft', moduleId, draft));
    },
    [client],
  );

  const capturing = (camera.surface ?? signature.surface ?? video.surface ?? scan.surface) !== null;
  const capturingSince = useRef<number | null>(null);
  if (!capturing) capturingSince.current = null;
  else capturingSince.current ??= Date.now();
  useStayingHere(client, () => capturingSince.current);
  const now = useTicking(state.device === 'active' && !signedIn);
  // Asked once this browser is registered: it may otherwise clear unsent work when space runs low.
  const registered = state.device === 'active';
  useEffect(() => {
    if (registered) navigator.storage.persist().catch(() => undefined);
  }, [registered]);
  // The people list is read again as it shows, so a change made on another device is there.
  useEffect(() => {
    if (registered && !signedIn) quietly(client.call('session.refresh'));
  }, [client, registered, signedIn]);
  // Locked, the phone falls silent, and what was opened from a chat goes with its person.
  useEffect(() => {
    WINDOW_VOICE_DECK.hush(!signedIn);
    return () => WINDOW_VOICE_DECK.hush(false);
  }, [signedIn]);
  useOnLeave(signedIn ? userId : null, forgetOpenedFiles);
  // What a colleague just changed on another device glows once wherever it shows.
  useEffect(
    () =>
      client.on(CORE_EVENTS.repairChanged, (change) => {
        for (const id of (change as RepairChange | null)?.freshIds ?? []) markFresh(id);
      }),
    [client],
  );

  const enrollment = useMemo(
    (): EnrollmentController => ({
      login: (request) => client.call<LoginResult>('enrollment.login', request),
      heldPhone: () => client.call<HeldPhone | null>('enrollment.heldPhone'),
      enroll: ({ storeId, deviceName }) =>
        client.call<void>('enrollment.enroll', { storeId, deviceName }),
      finish: () => quietly(client.call('enrollment.finish')),
    }),
    [client],
  );

  const install = useBrowserInstall();
  const [soundOn, setSoundOn] = useState(chatSoundOn);
  const { request } = state;
  const name = browserName(navigator.userAgent, (browser, system) =>
    t('auth.web.browserOn', { browser, system }),
  );
  const browser = useMemo(
    (): BrowserHost => ({
      name,
      request,
      ask: (asked) => client.call<void>('enrollment.request', asked),
      checkRequest: () => client.call<void>('enrollment.checkRequest'),
      cancelRequest: () => client.call<void>('enrollment.cancelRequest'),
      leave: () => client.call<SignOutOutcome>('enrollment.leave'),
      signOut: () => client.call<SignOutOutcome>('device.signOut', userId),
      alerts:
        alerts === undefined || alerts.status === 'checking' || alerts.status === 'unavailable'
          ? undefined
          : { ...alerts, status: alerts.status },
      install,
      chatSound: {
        on: soundOn,
        set: (on) => {
          setChatSoundOn(on);
          setSoundOn(on);
        },
      },
    }),
    [client, request, userId, alerts, install, soundOn, name],
  );

  const syncNow = (): void => quietly(client.call('sync.requestManual'));
  const { staffPins } = settings;
  const { staff, devices, aiLimits } = settings;
  const notTheirs = (): Promise<never> => Promise.reject(new Error('no rights to a PIN'));
  const app: AppProps = {
    ownPhone: true,
    device: state.device,
    users: session.users,
    usersError: session.usersError,
    names: session.names,
    pinRow: (id) => session.pinRows[id] ?? null,
    now,
    session: signedIn ? { userId } : null,
    repair,
    stores: signedIn ? stores : undefined,
    locked: session.locked,
    lockReason: session.lockReason,
    removedName: session.removedName,
    sync,
    onSyncNow: syncNow,
    // One push sends the photos too.
    onRetryMedia: syncNow,
    onMarkRejectedHandled: (opIds) => quietly(client.call('sync.markRejectedHandled', opIds)),
    onRetryUsers: () => quietly(client.call('session.refresh')),
    capture: camera.surface,
    signature: signature.surface,
    scan: scan.surface,
    video: video.surface,
    approval: approval.surface,
    onOpenApprovalPin: session.makesDecisions ? approval.openSetup : undefined,
    workspace: work.current ?? session.workspace,
    onWorkspaceChange,
    deviceDrafts:
      session.deviceDrafts === null ? null : { ...session.deviceDrafts, ...drafts.current.by },
    onDeviceDraftChange,
    onSubmitPin: async (id, entered) =>
      (await client.call<PinOutcome>('session.submitPin', id, entered)).kind === 'opened',
    onSetFirstPin: (id, entered) => client.call<void>('session.setFirstPin', id, entered),
    onReplaceForgottenPin: (id, password, entered) =>
      client.call<void>('session.replaceForgottenPin', id, password, entered),
    // A PIN changed on another device comes down with the next sync, so the lock screen knows it.
    onLock: () => {
      syncNow();
      quietly(client.call('session.lock'));
    },
    onChangePin: settings.changePin ?? notTheirs,
    onChangePassword: settings.changePassword,
    canUnlock: staffPins?.canUnlock ?? false,
    canReset: staffPins?.canReset ?? false,
    canDecideConflicts: session.permissions.includes(PLATFORM_PERMISSION.conflictAcknowledge),
    listPinTargets: staffPins?.list ?? (() => Promise.resolve([])),
    onClearLockout: staffPins?.clearLockout ?? notTheirs,
    onResetPin: staffPins?.resetPin ?? notTheirs,
    staff,
    devices,
    aiLimits,
    onRenameDevice: settings.renameDevice,
    assistant,
    overview,
    chat,
    personPhotos,
    personPhotoPicker: facePicker.picker,
    chatVoices,
    chatVideos,
    chatFiles,
    chatLocation: browserLocation,
    useVoiceRecorder: useWindowVoiceRecorder,
    fileBase64: pictureBase64,
    pickQuestionFile,
    onSelectLocale: (chosen) => quietly(client.call('device.setLocale', chosen)),
    locale: getLocale(),
    placeKept: KEPT_PLACE,
    deviceInfo: state.deviceInfo ?? NOT_REGISTERED,
    enrollment,
    // A tapped notification waits for its person and their places.
    pushRoute: ready ? tapped.route : null,
    onPushRouteTaken: tapped.taken,
    onAnswerNotifications: ready ? offer : null,
  };
  return (
    <BrowserHostProvider value={browser}>
      <View style={styles.fill}>
        <AppWithPractice
          {...app}
          lessonVoice={LESSON_VOICE}
          // Another store open is read live: nothing of it stays behind the lock.
          keepsThroughLock={signedIn && visiting === null}
        />
        {facePicker.page === null ? null : (
          <View style={StyleSheet.absoluteFill}>{facePicker.page}</View>
        )}
      </View>
    </BrowserHostProvider>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
