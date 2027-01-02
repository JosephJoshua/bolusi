/**
 * The screen × state registry the react-native-web visual harness renders (task 116).
 *
 * Each entry renders ONE real screen component (imported, never modified — the harness RENDERS the
 * shipping screens, it does not fork them) in ONE state, wrapped in `ApproxFrame` so every screenshot
 * carries the "RNW browser approximation — NOT device-verified" label and a stable outer testID the
 * Playwright suite navigates by (`?screen=<screen>&state=<state>`).
 *
 * Most entries are STATIC (fixed demo props → a deterministic state for the four-states screenshots).
 * A few are INTERACTIVE wrappers (`PinInteractive`, `SettingsInteractive`, `EnrollmentInteractive`)
 * that hold the small piece of React state a genuine interaction needs — a PIN key press, an ID↔EN
 * language toggle, opening the discard `ConfirmSheet` — so the browser-rendered screen actually
 * RESPONDS and the suite can assert real DOM changes rather than "a screenshot was taken".
 */
/* eslint-disable bolusi/no-hardcoded-strings --
 * This is a DEV-ONLY visual harness (task 116), never shipped and never in the native bundle. Its
 * strings — demo screen titles, seeded names, and harness chrome (the camera
 * placeholder) — must NOT go through @bolusi/i18n: the catalog is for shipping UI and is guarded by
 * the id/en parity gate (07-i18n §7.3), which pollution with dev copy would corrupt. The REAL screens
 * this harness renders resolve every user-visible label through the catalog, unchanged. */
import { createDemoAssistantControls } from '@bolusi/device/models/assistant/demo';
import { decisionAboutText } from '@bolusi/device/models/approval-pin/about';
import {
  formatMoney,
  getLocale,
  setLocale,
  t,
  translateErrorCode,
  type Locale,
} from '@bolusi/i18n';
import { ApprovalPinError, type PinAttemptRow } from '@bolusi/core';
import {
  EmptyState,
  ErrorState,
  List,
  OutcomeState,
  RollingText,
  SignInAgainContext,
  Text,
  border,
  color,
  setDataArriving,
  space,
  type,
} from '@bolusi/ui';
import type { ChatTone } from '@bolusi/schemas';
import { useCallback, useEffect, useMemo, useReducer, useState, type ReactNode } from 'react';
import { offeredOnVisit } from '@bolusi/modules';
import type { RepairRuntime } from '@bolusi/modules/repair/screens';
import type { StoreVisits, VisitStore } from '@bolusi/modules/screen-kit';
import { StyleSheet, View } from 'react-native';

import { BrandIntro } from '../bootstrap/BrandIntro.js';
import { CaptureScreen, type CaptureScreenState } from '../media/CaptureScreen.js';
import { ScanScreen } from '../media/ScanScreen.js';
import { SignaturePadScreen, type SignaturePadState } from '../media/SignaturePadScreen.js';
import {
  initialEnrollmentState,
  needsDiscardConfirm,
  type EnrollmentState,
  type EnrollmentStep,
} from '@bolusi/device/models/enrollment/model';
import { EnrollmentScreen } from '../screens/enrollment/EnrollmentScreen.js';
import { ChangePinScreen } from '../screens/pin/ChangePinScreen.js';
import { ChangePasswordScreen } from '../screens/settings/ChangePasswordScreen.js';
import type { PinTargetUser } from '@bolusi/device/models/pin/pin-target';
import type { SwitcherUser } from '@bolusi/device/models/switcher/model';
import { ApprovalPinScreen } from '../screens/pin/ApprovalPinScreen.js';
import { PinScreen } from '../screens/pin/PinScreen.js';
import { PinSetupScreen } from '../screens/pin/PinSetupScreen.js';
import { StaffPinScreen } from '../screens/pin/StaffPinScreen.js';
import { createNativeVoiceDeck } from '../media/native-voice.js';
import { AppWithPractice } from '../practice/AppWithPractice.js';
import { lessonVoice } from '../practice/lesson-recordings.js';
import { SettingsScreen } from '../screens/settings/SettingsScreen.js';
import { SyncStatusScreen } from '../screens/sync-status/SyncStatusScreen.js';
import { SwitcherScreen } from '../screens/switcher/SwitcherScreen.js';
import type { AppProps } from '../../App.js';
import type { PermissionPort } from '../push/permission.js';
import { resolvePushRequest } from '../push/router.js';

import {
  DEMO_REPAIR_ROLES,
  demoRepairRuntime,
  demoRoleOf,
  demoBusy,
  demoMessaging,
  demoBetweenStores,
  demoKonterBon,
  demoLateDevice,
  demoManyBanks,
  demoRefused,
  demoRefusedRows,
  demoSharedBank,
  demoNewStore,
  demoNewHere,
  demoOwnPhone,
  demoFlaggedCash,
  demoTicketCount,
  type DemoRepairRole,
} from '@bolusi/modules/repair/demo';
import {
  heldWorkStaff,
  newStoreStaff,
  LimitsDemo,
  RolesDemo,
  IdleLockDemo,
  StoresDemo,
  STAFF_ACTOR,
  STAFF_DEMO,
  STAFF_MANY,
  StaffDemo,
} from './staff-demo.js';
import type { ApprovalPinPort } from '../screens/pin/ApprovalPinScreen.js';
import { proofKindsFor } from '@bolusi/device/models/approval-pin/model';
import { createDemoAiLimitControls } from '@bolusi/device/models/ai-limits/demo';
import { AiLimitsDemo } from './ai-limits-demo.js';
import { AssistantDemo, BerandaDemo, AheadDemo, ReportsDemo } from './assistant-demo.js';
import {
  CHAT_DEMO_STATES,
  ChatDemo,
  createDemoShellChat,
  demoJpeg,
  demoPersonPhotos,
  DEMO_PHOTO_PICKER,
} from './chat-demo.js';
import { createDemoDeviceControls, DEVICES_DEMO, DevicesDemo } from './devices-demo.js';
import {
  DEMO_DEVICE_INFO,
  demoDeviceAt,
  DEMO_LOGIN,
  DEMO_PIN_ROWS,
  DEMO_REJECTED_OP_ID,
  DEMO_USERS,
  HARNESS_NOW,
  SYNC_STATUS_STATES,
  demoSyncInput,
  demoNotesRuntime,
  fakeEnrollmentController,
} from './seed.js';

/** Latihan speaks in the preview as it does in the app. */
const LESSON_VOICE = lessonVoice(createNativeVoiceDeck());

const harnessClock = (): number => HARNESS_NOW;

function noop(): void {
  /* harness stub — the shipping wiring lives in Root.tsx / the screens' callers. */
}

const CURRENT_USER = { id: 'u-andi', initials: 'AP' } as const;
/** The same person as Settings shows them: name and role. */
const CURRENT_PERSON = { id: 'u-andi', name: 'Andi Pratama', roleKeys: ['main_owner'] } as const;

/** A busy store's roster: enough staff that the switcher grows a search box, with long names. */
const MANY_STAFF: readonly SwitcherUser[] = [
  ...DEMO_USERS,
  ...[
    'Yohanis Mandowen',
    'Maria Kogoya',
    'Petrus Yikwa',
    'Ester Mandowen',
    'Agustinus Wenda',
    'Fransiska Rumbiak',
    'Kristian Tabuni',
    'Natalia Wamafma Rumbekwan',
    'Lukas Enembe',
    'Selfina Ayomi',
  ].map((name, index) => ({
    id: `u-staff-${String(index)}`,
    name,
    photoMediaId: null,
    lastActiveAt: index < 4 ? HARNESS_NOW - (index + 5) * 3_600_000 : null,
    needsFirstPin: false,
    roleKeys: index % 3 === 0 ? ['technician'] : ['cashier'],
  })),
];

/** A ReactNode slot the harness fills where a screen wants a chip/avatar it does not screenshot. */
function slot(testID: string): ReactNode {
  return <View testID={testID} />;
}

/**
 * The mandatory label every artifact carries (task 116 / design-system): a thin top strip stating
 * this is the browser approximation, never the device lane. Rendered in the DOM so it is captured in
 * every screenshot and assertable by the suite.
 */
function BrandIntroDemo(): React.JSX.Element {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const ms = Number(new URLSearchParams(window.location.search).get('ready') ?? 800);
    const timer = setTimeout(() => setReady(true), ms);
    return () => clearTimeout(timer);
  }, []);
  return (
    <View style={{ height: 560 }}>
      <View style={{ padding: space.lg }}>
        <Text style={{ ...type.title, color: color.text }}>Pilih siapa yang pakai</Text>
      </View>
      <BrandIntro ready={ready} />
    </View>
  );
}

/** The payment moments: the paid tick drawing itself, then the balance rolling down to Rp 0. */
function PaidDemo(): React.JSX.Element {
  const [balance, setBalance] = useState(250_000);
  useEffect(() => {
    const timer = setTimeout(() => setBalance(0), 600);
    return () => clearTimeout(timer);
  }, []);
  return (
    <View style={{ padding: space.lg, gap: space.lg }}>
      <OutcomeState tone="success" icon="success" title="Pembayaran diterima" />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ ...type.body, color: color.text }}>Sisa</Text>
        <RollingText
          value={balance}
          style={{ ...type.heading, color: color.text }}
          testID="paid.balance"
        >
          {formatMoney(balance)}
        </RollingText>
      </View>
    </View>
  );
}

function ApproxFrame({
  screen,
  state,
  children,
}: {
  readonly screen: string;
  readonly state: string;
  readonly children: ReactNode;
}): React.JSX.Element {
  return (
    <View testID={`web-harness-${screen}-${state}`} style={styles.frame}>
      <View testID="rnw-approx-label" style={styles.label}>
        <Text style={styles.labelText}>RNW browser approximation — NOT device-verified</Text>
      </View>
      <View style={styles.body}>{children}</View>
    </View>
  );
}

// ── Interactive wrappers ─────────────────────────────────────────────────────────────────────────

/**
 * PIN pad — the pad is internally stateful (buffers key presses, exposes progress as the entry
 * region's `aria-valuenow`), so the interaction assertion (`tap a key → count goes up`) works with no
 * wrapper state. The wrapper adds only a visible proof of the value's ONE egress: `onComplete` fires
 * on the 6th digit and the harness shows a marker — never the PIN itself (PinPad's contract: the
 * entered value has exactly one egress and is never rendered as text).
 */
function PinInteractive(): React.JSX.Element {
  const [submitted, setSubmitted] = useState(false);
  return (
    <View style={styles.body}>
      <PinScreen
        userId="u-andi"
        userName="Andi Pratama"
        row={null}
        now={HARNESS_NOW}
        lastAttempt="none"
        onSubmit={() => setSubmitted(true)}
        onSwitchUser={noop}
        syncChip="synced"
        pendingCount={0}
      />
      {submitted ? <Text testID="pin-submitted">PIN submitted (value never rendered)</Text> : null}
    </View>
  );
}

/**
 * Settings with a LIVE language toggle. `onSelectLocale` calls the real `setLocale` (i18next
 * `changeLanguage`, applied synchronously — `initAsync: false`) and forces a re-render, exactly what
 * `Root.tsx` does on a device. So tapping the English row switches every `t()` label from Indonesian
 * to English — the ID↔EN interaction the suite asserts.
 */
function SettingsInteractive(): React.JSX.Element {
  const [, force] = useReducer((n: number) => n + 1, 0);
  const locale: Locale = getLocale();
  const [section, setSection] = useState<string | null>(null);
  const [tone, setTone] = useState<ChatTone>('ting');
  return (
    <SettingsScreen
      section={section}
      onSection={setSection}
      locale={locale}
      chatTone={{ tone, choose: setTone, done: noop }}
      onSelectLocale={(next) => {
        setLocale(next);
        force();
      }}
      onOpenNotificationSettings={noop}
      device={DEMO_DEVICE_INFO}
      currentUser={CURRENT_PERSON}
      onBack={noop}
      onOpenSwitcher={noop}
      onOpenChangePin={noop}
      onOpenStores={noop}
      modules={[
        {
          section: 'Servisan',
          testID: 'settings-section-repair',
          icon: 'repair',
          rows: [
            {
              icon: 'list',
              title: 'Pilihan saat terima HP',
              summary: 'Cek fungsi, kelengkapan, sisi HP yang difoto',
              onOpen: noop,
              testID: 'settings-intake-options',
            },
            {
              icon: 'money',
              title: 'Biaya pembatalan',
              summary: 'Sebelum dan sesudah mulai dikerjakan',
              onOpen: noop,
              testID: 'settings-cancel-fees',
            },
          ],
        },
        {
          section: 'Kas',
          testID: 'settings-section-money',
          icon: 'money',
          rows: [
            {
              icon: 'paymentMethods',
              title: 'Metode pembayaran',
              summary: 'QRIS, EDC, dan rekening transfer',
              onOpen: noop,
              testID: 'settings-payment-methods',
            },
          ],
        },
      ]}
      syncChip="synced"
      pendingCount={0}
      onOpenSync={noop}
    />
  );
}

/**
 * The enrollment wizard, driven far enough to open the real discard `ConfirmSheet`. The harness
 * "back" control runs the SAME gate the shell runs on a device (`needsDiscardConfirm` — a back press
 * on typed input asks first, §8.1); when it fires, `discardPrompt` flips and the screen renders its
 * real `ConfirmSheet`. Confirm resets the wizard, cancel dismisses the sheet — both the real handlers.
 */
function EnrollmentInteractive({
  revoked,
  step,
  over = {},
}: {
  readonly revoked: boolean;
  readonly step: EnrollmentStep;
  /** A case on top of the step: one store, a picked store, a failed attempt. */
  readonly over?: Partial<EnrollmentState>;
}): React.JSX.Element {
  const [state, setState] = useState<EnrollmentState>(() => ({ ...initial(), ...over }));
  function initial(): EnrollmentState {
    const base = initialEnrollmentState(revoked);
    if (step === 'confirm') {
      return {
        ...base,
        step,
        login: DEMO_LOGIN,
        // Two stores: nothing is preselected, as in the app (App.tsx runLogin).
        selectedStoreId: null,
      };
    }
    if (step === 'done') {
      return {
        ...base,
        step,
        login: DEMO_LOGIN,
        selectedStoreId: DEMO_LOGIN.stores[0]?.id ?? null,
      };
    }
    return base;
  }
  const [discardPrompt, setDiscardPrompt] = useState(false);
  // Web has no Android hardware back, so Escape stands in for it and goes through the shell's real
  // back gate. A key rather than a drawn link, so nothing that is not the screen shows in a shot.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && needsDiscardConfirm(state)) setDiscardPrompt(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [state]);
  return (
    <View style={styles.body}>
      <EnrollmentScreen
        state={state}
        onChange={(patch) => setState((s) => ({ ...s, ...patch }))}
        onLogin={() =>
          setState((s) => ({
            ...s,
            step: 'confirm',
            login: DEMO_LOGIN,
            selectedStoreId: null,
          }))
        }
        onEnroll={() => setState((s) => ({ ...s, step: 'done' }))}
        onFinish={() => setState(initialEnrollmentState())}
        onBack={() => {
          if (needsDiscardConfirm(state)) setDiscardPrompt(true);
        }}
        discardPrompt={discardPrompt}
        onConfirmDiscard={() => {
          setDiscardPrompt(false);
          setState(initialEnrollmentState(revoked));
        }}
        onCancelDiscard={() => setDiscardPrompt(false)}
      />
    </View>
  );
}

/** The preview opens on any PIN, so nobody there waits for an owner to make theirs. */
const PREVIEW_USERS: readonly SwitcherUser[] = DEMO_USERS.map((user) => ({
  ...user,
  needsFirstPin: false,
}));

/**
 * App-mode: the FULL prop-driven `App` (its RootNavigator gate → real screens), fed the demo seed.
 * `session: null` lands on the User Switcher (the enrolled-device happy path); a `session` value
 * lands on the shell home surface — which, since task 119, IS the notes module surface: `App.notes`
 * receives a `NotesRuntime`, so `app/shell` now screenshots the real `NotesList` over demo data
 * instead of the empty `shell-home` placeholder it used to render. Proves the whole navigation gate
 * renders real screens from fake data, not just isolated components.
 */
function AppMode({
  session,
  repairRole,
  setup = false,
  withAssistant = false,
}: {
  readonly session: AppProps['session'];
  /** Tanya AI over canned answers, for the flows that start there. */
  readonly withAssistant?: boolean;
  /** Puts the repair module on the home surface, signed in as this demo role. */
  readonly repairRole?: DemoRepairRole;
  /** Opens on the new-phone setup, as for the owner who just registered the phone. */
  readonly setup?: boolean;
}): React.JSX.Element {
  const [, force] = useReducer((n: number) => n + 1, 0);
  const [assistant] = useState(() => (withAssistant ? createDemoAssistantControls() : undefined));
  // An accountant's app is Laporan alone.
  const [overview] = useState(() =>
    repairRole === 'accountant' ? createDemoAssistantControls({ booksOnly: true }) : assistant,
  );
  const [chat] = useState(createDemoShellChat);
  // One runtime per mount, so a create/edit interaction accumulates instead of resetting each render.
  const [notes] = useState(() => demoNotesRuntime());
  const [repair] = useState(() =>
    repairRole === undefined
      ? undefined
      : demoRepairRuntime(repairRole, {
          now: HARNESS_NOW,
          messaging: demoMessaging(typeof window === 'undefined' ? '' : window.location.search),
          betweenStores: demoBetweenStores(
            typeof window === 'undefined' ? '' : window.location.search,
          ),
          konterBon: demoKonterBon(typeof window === 'undefined' ? '' : window.location.search),
          sharedBank: demoSharedBank(typeof window === 'undefined' ? '' : window.location.search),
          manyBanks: demoManyBanks(typeof window === 'undefined' ? '' : window.location.search),
          lateDevice: demoLateDevice(typeof window === 'undefined' ? '' : window.location.search),
          labelSheets: true,
          newStore: demoNewStore(typeof window === 'undefined' ? '' : window.location.search),
          newHere: demoNewHere(typeof window === 'undefined' ? '' : window.location.search),
          tickets: demoTicketCount(typeof window === 'undefined' ? '' : window.location.search),
          ...(demoBusy(typeof window === 'undefined' ? '' : window.location.search)
            ? {
                volume: 'store' as const,
                busyAttention: true,
                flaggedCash: ['m-1', 'm-2', 'm-3', 'm-4', 'm-5', 'm-6', 'm-7'],
              }
            : {
                flaggedCash: demoFlaggedCash(
                  typeof window === 'undefined' ? '' : window.location.search,
                ),
              }),
        }),
  );
  // "Switch user" works: any PIN opens the chosen person, who acts on the same demo tickets.
  const [current, setCurrent] = useState(session);
  const personPhotos = useMemo(() => demoPersonPhotos(current?.userId ?? ''), [current?.userId]);
  const [setupPending, setSetupPending] = useState(setup);
  // `?store=warehouse` or `?store=warehouse_only` shows what a Gudang offers.
  const [deviceInfo, setDeviceInfo] = useState(() =>
    demoDeviceAt(typeof window === 'undefined' ? '' : window.location.search),
  );
  // `?visits=1`: the owner works at two more stores and can open them from here (a store visit).
  const [visit, setVisit] = useState<{ store: VisitStore; repair: RepairRuntime } | null>(null);
  const stores = useMemo((): StoreVisits | undefined => {
    if (repairRole === undefined || !/[?&]visits=1\b/.test(window.location.search))
      return undefined;
    return {
      home: { id: 'store-home', name: DEMO_DEVICE_INFO.storeName },
      visiting: visit?.store ?? null,
      others: () => Promise.resolve(DEMO_OTHER_STORES),
      visit: (store) => {
        if (store.id === DEMO_UNREACHABLE_STORE) return Promise.resolve('offline');
        setVisit({
          store,
          repair: demoRepairRuntime(repairRole, { busyAttention: true, offers: offeredOnVisit }),
        });
        return Promise.resolve('opened');
      },
      leave: () => {
        setVisit(null);
        return Promise.resolve();
      },
    };
  }, [repairRole, visit]);
  // `?tap=<requestId>@<storeId>`: the app opened from that request's notification.
  const [pushRoute, setPushRoute] = useState(() => {
    const tap = /[?&]tap=([^&@]+)@([^&]+)/.exec(window.location.search);
    return tap === null
      ? null
      : resolvePushRequest({
          category: 'approval',
          route: 'approvals',
          params: { requestId: tap[1], storeId: tap[2] },
        });
  });
  // A `demo-tap` event is a notification tapped while the app is open; its detail is the payload.
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onTap = (event: Event): void =>
      setPushRoute(resolvePushRequest((event as CustomEvent<unknown>).detail));
    window.addEventListener('demo-tap', onTap);
    return () => window.removeEventListener('demo-tap', onTap);
  }, []);
  // `?new=1`: a store before its first day, its Manajer's limits still at Rp 0.
  // `?held=1`: a former cashier's changes wait in the owner's Perlu dicek; with `main`, they are the
  // main owner, whose Pengaturan has the stores and Servisan tanpa nota.
  const [staff] = useState(() =>
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('held')
      ? {
          ...heldWorkStaff(HARNESS_NOW),
          tenantAdmin: new URLSearchParams(window.location.search).has('main'),
        }
      : typeof window !== 'undefined' && demoNewStore(window.location.search)
        ? newStoreStaff(HARNESS_NOW)
        : undefined,
  );
  // `?browsers=1`: Rina's browser waits for the owner's approval, said in Perlu dicek.
  const [devices] = useState(() =>
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('browsers')
      ? createDemoDeviceControls()
      : undefined,
  );
  // Who decides sets their approval PIN from Pengaturan; the demo takes any PIN.
  const [approvalOpen, setApprovalOpen] = useState(false);
  const person = PREVIEW_USERS.find((user) => user.id === current?.userId);
  const decides = person?.roleKeys.some((role) => DECIDING_ROLES.has(role)) === true;
  const [aiLimits] = useState(() =>
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('main')
      ? createDemoAiLimitControls()
      : undefined,
  );
  // What the phone keeps for whoever signs in next (a cart held at Jual, an unfinished intake).
  const [deviceDrafts, setDeviceDrafts] = useState<Readonly<Record<string, unknown>>>({});
  const onDeviceDraftChange = useCallback(
    (moduleId: string, draft: unknown) =>
      setDeviceDrafts((drafts) => ({ ...drafts, [moduleId]: draft })),
    [],
  );
  const [camera] = useState(() => previewPermission(false));
  const [notifications] = useState(() => previewPermission(true));
  const onSubmitPin = (userId: string): Promise<boolean> => {
    const role = demoRoleOf(userId);
    if (role !== undefined) repair?.actAs(role);
    setCurrent({ userId });
    return Promise.resolve(true);
  };
  return (
    <AppWithPractice
      keepsThroughLock
      lessonVoice={LESSON_VOICE}
      ownPhone={demoOwnPhone(window.location.search)}
      device="active"
      users={PREVIEW_USERS}
      usersError={null}
      pinRow={() => null}
      now={HARNESS_NOW}
      // The made-up store's own time: it stands still, so ages on screen stay put, and it is later
      // than each step done in it.
      clock={repair?.inventory?.now ?? harnessClock}
      session={current}
      deviceDrafts={current === null ? null : deviceDrafts}
      onDeviceDraftChange={onDeviceDraftChange}
      notes={notes}
      repair={visit?.repair ?? repair}
      fileBase64={demoJpeg}
      stores={stores}
      pushRoute={pushRoute}
      onPushRouteTaken={() => setPushRoute(null)}
      devices={devices}
      locked={false}
      sync={demoSyncInput(
        demoRefused(window.location.search) ? { rejected: demoRefusedRows(HARNESS_NOW) } : {},
      )}
      onSyncNow={noop}
      onRetryMedia={noop}
      onRetryUsers={noop}
      onSubmitPin={onSubmitPin}
      onChangePin={() => Promise.resolve()}
      canUnlock
      listPinTargets={() => Promise.resolve([])}
      onClearLockout={() => Promise.resolve()}
      canReset
      onResetPin={() => Promise.resolve()}
      onSelectLocale={(next) => {
        setLocale(next);
        force();
      }}
      locale={getLocale()}
      deviceInfo={deviceInfo}
      onRenameDevice={(deviceName) => {
        setDeviceInfo((current) => ({ ...current, deviceName }));
        return Promise.resolve();
      }}
      // The demo keeps no password: the main owner's change is always taken.
      onChangePassword={
        PREVIEW_USERS.find((user) => user.id === current?.userId)?.roleKeys.includes(
          'main_owner',
        ) === true
          ? () => Promise.resolve()
          : undefined
      }
      enrollment={fakeEnrollmentController()}
      setupPending={setupPending}
      onSetupDone={() => setSetupPending(false)}
      cameraPermission={camera}
      notificationPermission={notifications}
      assistant={assistant}
      overview={overview}
      chat={chat}
      personPhotos={personPhotos}
      personPhotoPicker={DEMO_PHOTO_PICKER}
      staff={staff}
      aiLimits={aiLimits}
      onOpenApprovalPin={decides ? () => setApprovalOpen(true) : undefined}
      approval={
        !approvalOpen || person === undefined
          ? null
          : {
              mode: 'setup',
              person,
              port: DEMO_APPROVAL_PORT,
              proofKinds: proofKindsFor({
                personalDevice: false,
                tenantAdmin: aiLimits !== undefined,
                mayHaveOne: true,
              }),
              owners: [],
              onDone: () => setApprovalOpen(false),
            }
      }
    />
  );
}

/** The roles whose decisions ask for the approval PIN. */
const DECIDING_ROLES: ReadonlySet<string> = new Set(['main_owner', 'store_owner', 'manager']);

const DEMO_APPROVAL_PORT: ApprovalPinPort = {
  open: () => Promise.resolve('opened'),
  set: () => Promise.resolve(),
  isSet: () => Promise.resolve({ set: true }),
};

/** The other stores the demo owner may open; the last one cannot be reached, to show that case. */
const DEMO_UNREACHABLE_STORE = 'store-biak';
const DEMO_OTHER_STORES: readonly VisitStore[] = [
  { id: 'store-sentani', name: 'Servis Ponsel Maju Sentani' },
  { id: 'store-abepura', name: 'Servis Ponsel Maju Abepura Kotaraja' },
  { id: DEMO_UNREACHABLE_STORE, name: 'Servis Ponsel Maju Biak' },
];

/** A permission the browser preview grants on the first ask; `refused` starts it blocked for good. */
function previewPermission(refused: boolean): PermissionPort {
  let granted = false;
  return {
    status: () => Promise.resolve({ granted, canAskAgain: !refused }),
    request: () => {
      if (!refused) granted = true;
      return Promise.resolve();
    },
  };
}

// ── The registry ─────────────────────────────────────────────────────────────────────────────────

export interface HarnessEntry {
  readonly screen: string;
  readonly state: string;
  readonly render: () => React.JSX.Element;
}

/** A `PinAttemptRow` that is unlocked-but-just-wrong (failures < 3) — drives the pad's `wrong` view. */
const PIN_WRONG_ROW: PinAttemptRow = {
  userId: 'u-andi',
  deviceId: DEMO_DEVICE_INFO.deviceId,
  consecutiveFailures: 2,
  windowStartedAt: HARNESS_NOW - 60_000,
  notBefore: null,
};

/** The approval PIN over a decision (`ask`) or from Settings (`setup`); the server is never reached. */
function approvalPinScreen(
  mode: 'ask' | 'setup',
  state: string = mode,
  extra: { readonly about?: string | null; readonly offline?: boolean } = {},
): React.JSX.Element {
  return (
    <ApproxFrame screen="approvalPin" state={state}>
      <ApprovalPinScreen
        mode={mode}
        {...extra}
        person={{ id: 'u-andi', name: 'Andi Pratama', roleKeys: ['main_owner'] }}
        port={{
          open: () => Promise.resolve('wrong'),
          set: () => Promise.resolve(),
          isSet: () => Promise.resolve({ set: true }),
        }}
        proofKinds={['current', 'password', 'owner']}
        owners={[]}
        onDone={noop}
      />
    </ApproxFrame>
  );
}

/** A Manajer sets theirs with an owner confirming, and that owner's PIN is refused. */
function approvalPinOwnerRefused(): React.JSX.Element {
  return (
    <ApproxFrame screen="approvalPin" state="setupOwnerRefused">
      <ApprovalPinScreen
        mode="setup"
        person={{ id: 'u-maria', name: 'Maria Kogoya', roleKeys: ['manager'] }}
        port={{
          open: () => Promise.resolve('wrong'),
          set: () => Promise.reject(new ApprovalPinError('wrongProof')),
          isSet: () => Promise.resolve({ set: false }),
        }}
        proofKinds={['owner']}
        owners={[
          { userId: 'u-andi', name: 'Andi Pratama' },
          { userId: 'u-yosua', name: 'Yosua Wonda' },
        ]}
        onDone={noop}
      />
    </ApproxFrame>
  );
}

function pinScreen(
  state: string,
  row: PinAttemptRow | null,
  lastAttempt: 'none' | 'wrong',
  needsFirstPin = false,
  notChecked = false,
  ownPhone = false,
): React.JSX.Element {
  return (
    <ApproxFrame screen="pin" state={state}>
      <PinScreen
        userId="u-andi"
        userName="Andi Pratama"
        roleKeys={['main_owner']}
        needsFirstPin={needsFirstPin}
        row={row}
        now={HARNESS_NOW}
        lastAttempt={lastAttempt}
        notChecked={notChecked}
        onReplaceForgotten={
          ownPhone ? () => Promise.reject(new ApprovalPinError('wrongProof')) : undefined
        }
        onSubmit={noop}
        onSwitchUser={noop}
        syncChip="synced"
        pendingCount={0}
      />
    </ApproxFrame>
  );
}

function captureScreen(state: string, kind: CaptureScreenState, ofSelf = false): React.JSX.Element {
  return (
    <ApproxFrame screen="capture" state={state}>
      <CaptureScreen
        title={ofSelf ? 'Foto absen masuk' : 'Foto kerusakan'}
        state={kind}
        // A camera cannot be faked meaningfully in a browser — a real photo here would be a lie
        // (task 116: "render a clearly-labelled placeholder — do not fake a photo").
        preview={
          <View testID="capture-web-placeholder" style={styles.cameraPlaceholder}>
            <Text style={styles.cameraPlaceholderText}>
              Camera preview unavailable on web (device-only) — RNW approximation
            </Text>
          </View>
        }
        syncChip={slot('harness-capture-chip')}
        avatar={slot('harness-capture-avatar')}
        onShutter={noop}
        onRetake={noop}
        onUsePhoto={noop}
        onRetry={noop}
        onSwitchCamera={ofSelf ? noop : undefined}
        onBack={noop}
      />
    </ApproxFrame>
  );
}

/** The IMEI scan, which also reads the IMEI printed on the box. */
function imeiScanScreen(state: string, read: 'idle' | 'reading' | 'missing'): React.JSX.Element {
  return (
    <ApproxFrame screen="scan" state={state}>
      <ScanScreen
        state={{ kind: 'scanning' }}
        hint="Pindai barcode IMEI di dus atau layar *#06#."
        preview={
          <View testID="scan-web-placeholder" style={styles.cameraPlaceholder}>
            <Text style={styles.cameraPlaceholderText}>
              Camera preview unavailable on web (device-only) — RNW approximation
            </Text>
          </View>
        }
        syncChip={slot('harness-scan-chip')}
        avatar={slot('harness-scan-avatar')}
        onBack={noop}
        onRetry={noop}
        onTyped={() => false}
        digits
        readText={noop}
        readTextLabel="Baca angka IMEI"
        reading={read === 'reading'}
        textMissing={
          read === 'missing' ? 'IMEI gagal dibaca. Dekatkan kamera ke angka IMEI.' : undefined
        }
      />
    </ApproxFrame>
  );
}

function signatureScreen(state: string, kind: SignaturePadState): React.JSX.Element {
  return (
    <ApproxFrame screen="signature" state={state}>
      <SignaturePadScreen
        title="Tanda tangan pelanggan"
        state={kind}
        strokes={[]}
        syncChip={slot('harness-sig-chip')}
        avatar={slot('harness-sig-avatar')}
        onStrokeStart={noop}
        onStrokeMove={noop}
        onStrokeEnd={noop}
        onClear={noop}
        onSave={noop}
        onRetry={noop}
        onBack={noop}
      />
    </ApproxFrame>
  );
}

function switcherScreen(
  state: string,
  screenState: Parameters<typeof SwitcherScreen>[0]['state'],
  mode: 'choose' | 'lock' = 'choose',
  lock: Pick<
    Parameters<typeof SwitcherScreen>[0],
    'lockReason' | 'removedName' | 'workDropped'
  > = {},
): React.JSX.Element {
  const locked: ReadonlySet<string> = new Set(['u-yosua']);
  return (
    <ApproxFrame screen="switcher" state={state}>
      <SwitcherScreen
        state={screenState}
        mode={mode}
        {...lock}
        onBack={mode === 'lock' ? null : noop}
        onSelect={noop}
        onRetry={noop}
        onUnauthorizedBack={noop}
        syncChip="synced"
        pendingCount={0}
        currentUserId={mode === 'lock' ? null : 'u-andi'}
        lockedUserIds={locked}
      />
    </ApproxFrame>
  );
}

function syncScreen(
  state: string,
  input: ReturnType<typeof demoSyncInput>,
  /** The §8.4-item-4 disclosure, open for this op id (task 130). `null` renders the collapsed list. */
  expandedRejectedOpId: string | null = null,
): React.JSX.Element {
  return (
    <ApproxFrame screen="sync-status" state={state}>
      <SyncStatusScreen
        input={input}
        currentUser={CURRENT_USER}
        onBack={noop}
        onSyncNow={noop}
        onOpenRejected={noop}
        onRetryMedia={noop}
        onMarkRejectedHandled={noop}
        onOpenTicket={noop}
        onOpenSwitcher={noop}
        onReenroll={noop}
        onCheckForUpdate={() => Promise.resolve('none')}
        expandedRejectedOpId={expandedRejectedOpId}
      />
    </ApproxFrame>
  );
}

/** The acting owner for the PIN-management demos, excluded from reset targets. */
const PIN_ADMIN_ACTOR = 'u-ocep';

/** A store's directory for the owner PIN screens: the acting owner, a locked colleague, an open one. */
const PIN_TARGETS: readonly PinTargetUser[] = [
  { id: PIN_ADMIN_ACTOR, name: 'Ocep Wanggai', roleKeys: ['store_owner'], lockedOut: false },
  { id: 'u-ani', name: 'Ani Koibur', roleKeys: ['cashier'], lockedOut: true },
  { id: 'u-budi', name: 'Budi Rumbewas', roleKeys: ['technician'], lockedOut: false },
  {
    id: 'u-maria',
    name: 'Maria Wenda',
    roleKeys: ['cashier'],
    lockedOut: false,
    needsFirstPin: true,
  },
];

/** The other stores of someone whom this store's owner may not manage. */
const ALSO_AT = ['Toko Jayapura Abepura', 'Toko Manokwari'];

/** A read whose data is not on the phone: "Perlu internet", or the PIN the server did not take. */
function readScreen(state: 'notOnDevice' | 'pinRefused'): React.JSX.Element {
  const code = state === 'pinRefused' ? 'PIN_REFUSED' : 'NOT_ON_DEVICE';
  return (
    <ApproxFrame screen="read" state={state}>
      <SignInAgainContext.Provider
        value={{
          label: t('core.action.signInAgain'),
          hint: t('core.pinRefused.hint'),
          onPress: noop,
        }}
      >
        <ErrorState
          title={translateErrorCode(code)}
          errorCode={code}
          detailsLabel={t('core.status.supportDetails')}
          retryLabel={t('core.action.retry')}
          onRetry={noop}
        />
      </SignInAgainContext.Provider>
    </ApproxFrame>
  );
}

/** A record a notification opened before it was synced here, as every record screen says it. */
function notYetHereScreen(): React.JSX.Element {
  return (
    <ApproxFrame screen="read" state="notYetHere">
      <EmptyState
        title={t('core.notYetHere.title')}
        hint={t('core.notYetHere.hint')}
        testID="read.empty"
      />
    </ApproxFrame>
  );
}

/** Any list on a new phone whose first syncs fail. */
function StalledList(): React.JSX.Element {
  useEffect(() => {
    setDataArriving(true, true);
    return () => setDataArriving(false);
  }, []);
  return (
    <ApproxFrame screen="read" state="stalled">
      <List<string>
        state={{ kind: 'empty', empty: { title: 'Belum ada servisan' } }}
        keyExtractor={(id) => id}
        renderRow={(id) => <Text>{id}</Text>}
        testID="read-list"
      />
    </ApproxFrame>
  );
}

function changePinScreen(state: string): React.JSX.Element {
  return (
    <ApproxFrame screen="change-pin" state={state}>
      <ChangePinScreen
        person={CURRENT_PERSON}
        onChangePin={() => Promise.resolve()}
        onClose={noop}
      />
    </ApproxFrame>
  );
}

function staffPinScreen(
  state: string,
  opts: { canUnlock: boolean; canReset: boolean; users: readonly PinTargetUser[] },
): React.JSX.Element {
  return (
    <ApproxFrame screen="staff-pins" state={state}>
      <StaffPinScreen
        canUnlock={opts.canUnlock}
        canReset={opts.canReset}
        loading={false}
        error={null}
        users={opts.users}
        actorUserId={PIN_ADMIN_ACTOR}
        onClearLockout={() => Promise.resolve()}
        onResetPin={() => Promise.resolve()}
        onReload={noop}
        onClose={noop}
      />
    </ApproxFrame>
  );
}

/** A new staff member making their first PIN. */
function pinSetupScreen(state: string): React.JSX.Element {
  return (
    <ApproxFrame screen="pin-setup" state={state}>
      <PinSetupScreen
        userId="u-budi"
        userName="Budi Santoso"
        roleKeys={['staff']}
        onSetFirstPin={() => Promise.resolve()}
        onSignIn={noop}
        onBack={noop}
        syncChip="synced"
        pendingCount={0}
      />
    </ApproxFrame>
  );
}

export const ENTRIES: readonly HarnessEntry[] = [
  // A read whose data the phone does not have: offline, or the server refused the person's PIN.
  { screen: 'read', state: 'notOnDevice', render: () => readScreen('notOnDevice') },
  { screen: 'read', state: 'pinRefused', render: () => readScreen('pinRefused') },
  { screen: 'read', state: 'notYetHere', render: notYetHereScreen },
  { screen: 'read', state: 'stalled', render: () => <StalledList /> },
  // Switcher — the four §5 states + the data-backed happy path.
  {
    screen: 'switcher',
    state: 'loading',
    render: () => switcherScreen('loading', { kind: 'loading' }),
  },
  { screen: 'switcher', state: 'empty', render: () => switcherScreen('empty', { kind: 'empty' }) },
  {
    screen: 'switcher',
    state: 'error',
    render: () => switcherScreen('error', { kind: 'error', code: 'UNEXPECTED' }),
  },
  {
    screen: 'switcher',
    state: 'unauthorized',
    render: () => switcherScreen('unauthorized', { kind: 'unauthorized' }),
  },
  {
    screen: 'switcher',
    state: 'ready',
    render: () => switcherScreen('ready', { kind: 'ready', users: DEMO_USERS }),
  },
  {
    screen: 'switcher',
    state: 'many',
    render: () => switcherScreen('many', { kind: 'ready', users: MANY_STAFF }),
  },
  {
    screen: 'switcher',
    state: 'lock',
    render: () => switcherScreen('lock', { kind: 'ready', users: DEMO_USERS }, 'lock'),
  },
  // The other reasons it locks, and the idle lock that kept nothing.
  ...(
    [
      ['lockDropped', { workDropped: true }],
      ['lockManual', { lockReason: 'manual_lock' }],
      ['lockEnded', { lockReason: 'session_ended' }],
      ['lockRemoved', { lockReason: 'removed', removedName: 'Bartholomeus Rumbewas' }],
    ] as const
  ).map(([state, lock]) => ({
    screen: 'switcher',
    state,
    render: () => switcherScreen(state, { kind: 'ready', users: DEMO_USERS }, 'lock', lock),
  })),

  // PIN — the pad's real states + the interactive pad.
  { screen: 'pin', state: 'entry', render: () => pinScreen('entry', DEMO_PIN_ROWS.clean, 'none') },
  { screen: 'pin', state: 'wrong', render: () => pinScreen('wrong', PIN_WRONG_ROW, 'wrong') },
  {
    screen: 'pin',
    state: 'notChecked',
    render: () => pinScreen('notChecked', DEMO_PIN_ROWS.clean, 'none', false, true),
  },
  {
    screen: 'pin',
    state: 'needsFirstPin',
    render: () => pinScreen('needsFirstPin', DEMO_PIN_ROWS.clean, 'none', true),
  },
  {
    screen: 'pin',
    state: 'delayed',
    render: () => pinScreen('delayed', DEMO_PIN_ROWS.delayed, 'none'),
  },
  {
    screen: 'pin',
    state: 'lockedOut',
    render: () => pinScreen('lockedOut', DEMO_PIN_ROWS.lockedOut, 'none'),
  },
  {
    screen: 'pin',
    state: 'lockedOutOwnPhone',
    render: () =>
      pinScreen('lockedOutOwnPhone', DEMO_PIN_ROWS.lockedOut, 'none', false, false, true),
  },
  { screen: 'approvalPin', state: 'ask', render: () => approvalPinScreen('ask') },
  { screen: 'approvalPin', state: 'setup', render: () => approvalPinScreen('setup') },
  { screen: 'approvalPin', state: 'setupOwnerRefused', render: approvalPinOwnerRefused },
  {
    screen: 'approvalPin',
    state: 'askAbout',
    render: () =>
      approvalPinScreen('ask', 'askAbout', {
        about: decisionAboutText({
          opType: 'repair.ticket_opened',
          permissionId: 'repair.discount',
          amount: 50_000,
        }),
      }),
  },
  {
    screen: 'approvalPin',
    state: 'askOffline',
    render: () =>
      approvalPinScreen('ask', 'askOffline', {
        about: decisionAboutText({
          opType: 'repair.ticket_cancelled',
          permissionId: 'repair.cancel',
          amount: null,
        }),
        offline: true,
      }),
  },
  {
    screen: 'pin',
    state: 'interactive',
    render: () => (
      <ApproxFrame screen="pin" state="interactive">
        <PinInteractive />
      </ApproxFrame>
    ),
  },

  // Change PIN — the interactive current → new → repeat → done flow (task 138 item 1).
  { screen: 'change-pin', state: 'interactive', render: () => changePinScreen('interactive') },

  // The main owner's account password: current, new and repeat, then done.
  {
    screen: 'change-password',
    state: 'interactive',
    render: () => (
      <ApproxFrame screen="change-password" state="interactive">
        <ChangePasswordScreen onChange={() => Promise.resolve()} onClose={noop} />
      </ApproxFrame>
    ),
  },

  // First PIN for someone who has none (api/02-auth §6.6).
  { screen: 'pin-setup', state: 'interactive', render: () => pinSetupScreen('interactive') },

  // Staff PINs (owner) — one list for unlock and reset. Unauthorized ≠ Empty: a non-owner sees the
  // lock, not a blank list. Ready leaves out the acting owner and puts locked PINs first.
  {
    screen: 'staff-pins',
    state: 'unauthorized',
    render: () =>
      staffPinScreen('unauthorized', { canUnlock: false, canReset: false, users: PIN_TARGETS }),
  },
  {
    screen: 'staff-pins',
    state: 'empty',
    render: () =>
      staffPinScreen('empty', {
        canUnlock: true,
        canReset: true,
        users: PIN_TARGETS.filter((user) => user.id === PIN_ADMIN_ACTOR),
      }),
  },
  {
    screen: 'staff-pins',
    state: 'ready',
    render: () => staffPinScreen('ready', { canUnlock: true, canReset: true, users: PIN_TARGETS }),
  },
  // Someone who works at other stores too: this owner may only see who can help.
  {
    screen: 'staff-pins',
    state: 'elsewhere',
    render: () =>
      staffPinScreen('elsewhere', {
        canUnlock: true,
        canReset: true,
        users: PIN_TARGETS.map((user) =>
          user.id === 'u-ani' ? { ...user, alsoAt: ALSO_AT } : user,
        ),
      }),
  },
  {
    screen: 'staff-pins',
    state: 'many',
    render: () =>
      staffPinScreen('many', {
        canUnlock: true,
        canReset: true,
        users: [
          ...PIN_TARGETS,
          ...MANY_STAFF.map((user, index) => ({
            id: user.id,
            name: user.name,
            roleKeys: user.roleKeys,
            lockedOut: index === 6,
          })),
        ],
      }),
  },

  // Karyawan (owner) — add, edit, deactivate, reactivate, over an in-memory server. A store owner
  // sees owners but cannot open them; the main owner can. `offline` refuses every change.
  ...(
    [
      ['ready', { members: STAFF_DEMO }],
      ['main-owner', { members: STAFF_DEMO, tenantAdmin: true }],
      ['many', { members: STAFF_MANY }],
      ['empty', { members: STAFF_DEMO.filter((m) => m.id === STAFF_ACTOR) }],
      ['offline', { members: STAFF_DEMO, offline: true }],
      ['unreachable', { members: STAFF_DEMO, unreachable: true }],
      ['unsynced', { members: STAFF_DEMO, unsynced: true }],
      [
        'elsewhere',
        {
          members: STAFF_DEMO.map((m) =>
            m.id === 'u-maria' ? { ...m, elsewhere: { stores: ALSO_AT, managers: [] } } : m,
          ),
        },
      ],
    ] as const
  ).map(([state, props]) => ({
    screen: 'staff',
    state,
    render: () => (
      <ApproxFrame screen="staff" state={state}>
        <StaffDemo {...props} />
      </ApproxFrame>
    ),
  })),

  // Perangkat (owner) — the store's devices, blocking a lost one over an in-memory server.
  ...(
    [
      ['ready', {}],
      ['alone', { devices: DEVICES_DEMO.filter((d) => d.id === 'd-this') }],
      ['offline', { offline: true }],
    ] as const
  ).map(([state, props]) => ({
    screen: 'devices',
    state,
    render: () => (
      <ApproxFrame screen="devices" state={state}>
        <DevicesDemo {...props} />
      </ApproxFrame>
    ),
  })),

  // Batas biaya AI (owner) — the month against the limit and where it went; offline.
  ...(
    [
      ['ready', {}],
      ['offline', { offline: true }],
    ] as const
  ).map(([state, props]) => ({
    screen: 'ai-limits',
    state,
    render: () => (
      <ApproxFrame screen="ai-limits" state={state}>
        <AiLimitsDemo {...props} />
      </ApproxFrame>
    ),
  })),

  // Tanya AI (owner, Manajer) — a question answered from two figures; no connection; opened from
  // the evening summary's notification on its store day.
  ...(
    [
      ['ready', {}],
      ['offline', { offline: true }],
      ['summary', { summaryDay: '2026-11-30' }],
    ] as const
  ).map(([state, props]) => ({
    screen: 'assistant',
    state,
    render: () => (
      <ApproxFrame screen="assistant" state={state}>
        <AssistantDemo {...props} />
      </ApproxFrame>
    ),
  })),

  // Chat (everyone) — the list, a conversation of each kind, and the steps that start one.
  ...CHAT_DEMO_STATES.map((state) => ({
    screen: 'chat',
    state,
    render: () => (
      <ApproxFrame screen="chat" state={state}>
        <ChatDemo state={state} />
      </ApproxFrame>
    ),
  })),

  // Beranda (owner, Manajer) — two saved charts counted now; none yet; no connection.
  ...(
    [
      ['ready', { charts: 'some' }],
      ['empty', { charts: 'none' }],
      ['offline', { charts: 'some', offline: true }],
      ['no-ai', { charts: 'some', ai: false }],
    ] as const
  ).map(([state, props]) => ({
    screen: 'beranda',
    state,
    render: () => (
      <ApproxFrame screen="beranda" state={state}>
        <BerandaDemo {...props} />
      </ApproxFrame>
    ),
  })),

  // Perkiraan uang (owner) — money short, enough, too few records yet, no connection.
  ...(
    [
      ['short', { ahead: 'short' }],
      ['enough', { ahead: 'enough' }],
      ['early', { ahead: 'early' }],
      ['offline', { ahead: 'short', offline: true }],
    ] as const
  ).map(([state, props]) => ({
    screen: 'ahead',
    state,
    render: () => (
      <ApproxFrame screen="ahead" state={state}>
        <AheadDemo {...props} />
      </ApproxFrame>
    ),
  })),

  // Laporan (owner) — Perbandingan toko, Uang, no connection.
  ...(
    [
      ['stores', {}],
      ['profit', { report: 'profit' }],
      ['months', { report: 'months' }],
      ['balance', { report: 'balance' }],
      ['cashflow', { report: 'cashflow' }],
      ['accountant', { report: 'accountant' }],
      ['money', { report: 'money' }],
      ['sales', { report: 'sales' }],
      ['repairs', { report: 'repairs' }],
      ['returns', { report: 'returns' }],
      ['staff', { report: 'staff' }],
      ['stock', { report: 'stock' }],
      ['tax', { report: 'tax' }],
      ['offline', { offline: true }],
    ] as const
  ).map(([state, props]) => ({
    screen: 'reports',
    state,
    render: () => (
      <ApproxFrame screen="reports" state={state}>
        <ReportsDemo {...props} />
      </ApproxFrame>
    ),
  })),

  // Batas wewenang (store owner) — the store's cost limit, then the limited roles.
  ...(
    [
      ['ready', {}],
      ['list', { extraRole: true }],
      ['offline', { offline: true }],
      ['unreachable', { unreachable: true }],
    ] as const
  ).map(([state, props]) => ({
    screen: 'limits',
    state,
    render: () => (
      <ApproxFrame screen="limits" state={state}>
        <LimitsDemo {...props} />
      </ApproxFrame>
    ),
  })),

  // The opening cover over the splash: holds, then the app is "ready" after `?ready=<ms>` (default
  // 800), so the disc hop and the fade can be watched or captured frame by frame.
  {
    screen: 'brand-intro',
    state: 'play',
    render: () => (
      <ApproxFrame screen="brand-intro" state="play">
        <BrandIntroDemo />
      </ApproxFrame>
    ),
  },

  // The paid tick and the rolling balance, to watch frame by frame.
  {
    screen: 'paid',
    state: 'play',
    render: () => (
      <ApproxFrame screen="paid" state="play">
        <PaidDemo />
      </ApproxFrame>
    ),
  },

  // Tugas karyawan (main owner) — the roles, each opening its switches; offline refuses saving.
  ...(
    [
      ['ready', {}],
      ['offline', { offline: true }],
      ['unreachable', { unreachable: true }],
    ] as const
  ).map(([state, props]) => ({
    screen: 'roles',
    state,
    render: () => (
      <ApproxFrame screen="roles" state={state}>
        <RolesDemo {...props} />
      </ApproxFrame>
    ),
  })),

  // Toko & Gudang (main owner) — the business's stores, added and renamed; offline refuses saving.
  ...(
    [
      ['ready', {}],
      ['offline', { offline: true }],
      ['unreachable', { unreachable: true }],
    ] as const
  ).map(([state, props]) => ({
    screen: 'stores',
    state,
    render: () => (
      <ApproxFrame screen="stores" state={state}>
        <StoresDemo {...props} />
      </ApproxFrame>
    ),
  })),

  // Kunci layar otomatis (main owner): a tap saves; offline refuses.
  ...(
    [
      ['ready', {}],
      ['offline', { offline: true }],
    ] as const
  ).map(([state, props]) => ({
    screen: 'idle-lock',
    state,
    render: () => (
      <ApproxFrame screen="idle-lock" state={state}>
        <IdleLockDemo {...props} />
      </ApproxFrame>
    ),
  })),

  // Settings — the live ID↔EN language toggle.
  {
    screen: 'settings',
    state: 'ready',
    render: () => (
      <ApproxFrame screen="settings" state="ready">
        <SettingsInteractive />
      </ApproxFrame>
    ),
  },

  // Sync-status — healthy, offline-but-safe, saved-here, actively-syncing, needs-attention.
  {
    screen: 'sync-status',
    state: 'allSent',
    render: () => syncScreen('allSent', SYNC_STATUS_STATES.allSent()),
  },
  {
    screen: 'sync-status',
    state: 'savedHere',
    render: () => syncScreen('savedHere', SYNC_STATUS_STATES.savedHere()),
  },
  {
    screen: 'sync-status',
    state: 'photosPending',
    render: () => syncScreen('photosPending', SYNC_STATUS_STATES.photosPending()),
  },
  {
    screen: 'sync-status',
    state: 'offline',
    render: () => syncScreen('offline', SYNC_STATUS_STATES.offline()),
  },
  {
    screen: 'sync-status',
    state: 'offlineForDays',
    render: () => syncScreen('offlineForDays', SYNC_STATUS_STATES.offlineForDays()),
  },
  {
    screen: 'sync-status',
    state: 'photosFailed',
    render: () => syncScreen('photosFailed', SYNC_STATUS_STATES.photosFailed()),
  },
  {
    screen: 'sync-status',
    state: 'halted',
    render: () => syncScreen('halted', SYNC_STATUS_STATES.halted()),
  },
  {
    screen: 'sync-status',
    state: 'quarantined',
    render: () => syncScreen('quarantined', SYNC_STATUS_STATES.quarantined()),
  },
  {
    screen: 'sync-status',
    state: 'updateNeeded',
    render: () => syncScreen('updateNeeded', SYNC_STATUS_STATES.updateNeeded()),
  },
  {
    screen: 'sync-status',
    state: 'severalProblems',
    render: () => syncScreen('severalProblems', SYNC_STATUS_STATES.severalProblems()),
  },
  {
    screen: 'sync-status',
    state: 'unreached',
    render: () => syncScreen('unreached', SYNC_STATUS_STATES.unreached()),
  },
  {
    screen: 'sync-status',
    state: 'syncing',
    render: () => syncScreen('syncing', SYNC_STATUS_STATES.syncing()),
  },
  {
    screen: 'sync-status',
    state: 'firstSyncPreparing',
    render: () => syncScreen('firstSyncPreparing', SYNC_STATUS_STATES.firstSyncPreparing()),
  },
  {
    screen: 'sync-status',
    state: 'firstSyncInstalling',
    render: () => syncScreen('firstSyncInstalling', SYNC_STATUS_STATES.firstSyncInstalling()),
  },
  {
    screen: 'sync-status',
    state: 'stalled',
    render: () => syncScreen('stalled', SYNC_STATUS_STATES.stalled()),
  },
  {
    screen: 'sync-status',
    state: 'attention',
    render: () => syncScreen('attention', SYNC_STATUS_STATES.attention()),
  },
  {
    screen: 'sync-status',
    state: 'clockFast',
    render: () => syncScreen('clockFast', SYNC_STATUS_STATES.clockFast()),
  },
  {
    screen: 'sync-status',
    state: 'clockFastRefused',
    render: () => syncScreen('clockFastRefused', SYNC_STATUS_STATES.clockFastRefused()),
  },
  {
    screen: 'sync-status',
    state: 'heldForOwner',
    render: () => syncScreen('heldForOwner', SYNC_STATUS_STATES.heldForOwner()),
  },
  {
    screen: 'sync-status',
    state: 'colleagueRefused',
    render: () => syncScreen('colleagueRefused', SYNC_STATUS_STATES.colleagueRefused()),
  },
  {
    screen: 'sync-status',
    state: 'leaverRefused',
    render: () => syncScreen('leaverRefused', SYNC_STATUS_STATES.leaverRefused()),
  },
  {
    screen: 'sync-status',
    state: 'colleagueAndOwnRefused',
    render: () => syncScreen('colleagueAndOwnRefused', SYNC_STATUS_STATES.colleagueAndOwnRefused()),
  },
  {
    // The rejected row with its technical detail disclosed (task 130). Rendered to PIXELS because
    // this is copy stacked under a `danger` section on a 360 dp screen, and "does the server's own
    // sentence fit and stay subordinate to the row above it" is a question no assertion answers.
    screen: 'sync-status',
    state: 'rejectedDetail',
    render: () => syncScreen('rejectedDetail', SYNC_STATUS_STATES.attention(), DEMO_REJECTED_OP_ID),
  },

  {
    screen: 'sync-status',
    state: 'unrecognised',
    render: () => syncScreen('unrecognised', SYNC_STATUS_STATES.unrecognised()),
  },

  // Enrollment — steps + revoked banner + the interactive discard ConfirmSheet.
  {
    screen: 'enrollment',
    state: 'credentials',
    render: () => (
      <ApproxFrame screen="enrollment" state="credentials">
        <EnrollmentInteractive revoked={false} step="credentials" />
      </ApproxFrame>
    ),
  },
  {
    screen: 'enrollment',
    state: 'confirm',
    render: () => (
      <ApproxFrame screen="enrollment" state="confirm">
        <EnrollmentInteractive revoked={false} step="confirm" />
      </ApproxFrame>
    ),
  },
  {
    screen: 'enrollment',
    state: 'done',
    render: () => (
      <ApproxFrame screen="enrollment" state="done">
        <EnrollmentInteractive revoked={false} step="done" />
      </ApproxFrame>
    ),
  },
  {
    screen: 'enrollment',
    state: 'confirmPicked',
    render: () => (
      <ApproxFrame screen="enrollment" state="confirmPicked">
        <EnrollmentInteractive
          revoked={false}
          step="confirm"
          over={{ selectedStoreId: DEMO_LOGIN.stores[1]?.id ?? null, deviceName: 'HP Kasir 1' }}
        />
      </ApproxFrame>
    ),
  },
  {
    // Set up as a staff member's own phone: only they sign in, and it holds what they may see.
    screen: 'enrollment',
    state: 'confirmPersonal',
    render: () => (
      <ApproxFrame screen="enrollment" state="confirmPersonal">
        <EnrollmentInteractive
          revoked={false}
          step="confirm"
          over={{
            selectedStoreId: DEMO_LOGIN.stores[0]?.id ?? null,
            personalUserId: 'staff-yosua',
            deviceName: 'HP Yosua',
          }}
        />
      </ApproxFrame>
    ),
  },
  {
    screen: 'enrollment',
    state: 'confirmOneStore',
    render: () => (
      <ApproxFrame screen="enrollment" state="confirmOneStore">
        <EnrollmentInteractive
          revoked={false}
          step="confirm"
          over={{
            login: { ...DEMO_LOGIN, stores: DEMO_LOGIN.stores.slice(0, 1) },
            selectedStoreId: DEMO_LOGIN.stores[0]?.id ?? null,
          }}
        />
      </ApproxFrame>
    ),
  },
  {
    screen: 'enrollment',
    state: 'wrongPassword',
    render: () => (
      <ApproxFrame screen="enrollment" state="wrongPassword">
        <EnrollmentInteractive
          revoked={false}
          step="credentials"
          over={{
            loginIdentifier: 'maju',
            password: 'salah-sandi-1',
            failure: { kind: 'credentials' },
          }}
        />
      </ApproxFrame>
    ),
  },
  {
    screen: 'enrollment',
    state: 'offline',
    render: () => (
      <ApproxFrame screen="enrollment" state="offline">
        <EnrollmentInteractive
          revoked={false}
          step="credentials"
          over={{
            loginIdentifier: 'maju',
            password: 'sandi-benar-1',
            failure: { kind: 'offline' },
          }}
        />
      </ApproxFrame>
    ),
  },
  {
    screen: 'enrollment',
    state: 'notOwner',
    render: () => (
      <ApproxFrame screen="enrollment" state="notOwner">
        <EnrollmentInteractive
          revoked={false}
          step="credentials"
          over={{
            loginIdentifier: 'kasir',
            password: 'sandi-benar-1',
            failure: { kind: 'notPermitted' },
          }}
        />
      </ApproxFrame>
    ),
  },
  {
    // Re-enrolling a phone that holds a store's data: that store only, and whose unsent changes go
    // with it, above the bind button.
    screen: 'enrollment',
    state: 'reenrolWithChanges',
    render: () => (
      <ApproxFrame screen="enrollment" state="reenrolWithChanges">
        <EnrollmentInteractive
          revoked={false}
          step="confirm"
          over={{
            login: { ...DEMO_LOGIN, stores: DEMO_LOGIN.stores.slice(0, 1) },
            selectedStoreId: DEMO_LOGIN.stores[0]?.id ?? null,
            deviceName: 'HP Kasir 1',
            phone: {
              storeId: DEMO_LOGIN.stores[0]?.id ?? '',
              storeName: DEMO_LOGIN.stores[0]?.name ?? null,
              replacesDeviceId: null,
              pendingMedia: 0,
              unsynced: [
                {
                  userId: 'u-andi',
                  name: 'Andi Pratama',
                  count: 12,
                  types: [
                    'repair.ticket_opened',
                    'repair.work_photos_added',
                    'repair.work_started',
                  ],
                },
                {
                  userId: 'u-maria',
                  name: 'Maria Wenda',
                  count: 3,
                  types: ['repair.quote_changed'],
                },
                { userId: 'u-old', name: null, count: 1, types: ['repair.marked_repaired'] },
              ],
            },
          }}
        />
      </ApproxFrame>
    ),
  },
  {
    screen: 'enrollment',
    state: 'revoked',
    render: () => (
      <ApproxFrame screen="enrollment" state="revoked">
        <EnrollmentInteractive revoked step="credentials" />
      </ApproxFrame>
    ),
  },

  // Capture (media) — loading / unauthorized / error / ready, camera as a labelled placeholder.
  {
    screen: 'capture',
    state: 'loading',
    render: () => captureScreen('loading', { kind: 'permission_pending' }),
  },
  {
    screen: 'capture',
    state: 'unauthorized',
    render: () => captureScreen('unauthorized', { kind: 'permission_denied' }),
  },
  {
    screen: 'capture',
    state: 'ready',
    render: () => captureScreen('ready', { kind: 'ready', band: 'normal' }),
  },
  {
    screen: 'capture',
    state: 'error',
    render: () => captureScreen('error', { kind: 'failed', code: 'CAPTURE_FAILED' }),
  },
  {
    screen: 'capture',
    state: 'ofSelf',
    render: () => captureScreen('ofSelf', { kind: 'ready', band: 'normal' }, true),
  },
  {
    screen: 'capture',
    state: 'noFrontCamera',
    render: () =>
      captureScreen('noFrontCamera', { kind: 'failed', code: 'CAMERA_UNAVAILABLE' }, true),
  },
  {
    screen: 'capture',
    state: 'lowStorage',
    render: () => captureScreen('lowStorage', { kind: 'refused_low_storage' }),
  },

  // IMEI scan — the camera looking, reading the printed text, and text with no IMEI in it.
  { screen: 'scan', state: 'imei', render: () => imeiScanScreen('imei', 'idle') },
  { screen: 'scan', state: 'reading', render: () => imeiScanScreen('reading', 'reading') },
  { screen: 'scan', state: 'missing', render: () => imeiScanScreen('missing', 'missing') },

  // Signature (media) — loading / unauthorized / ready / error.
  {
    screen: 'signature',
    state: 'loading',
    render: () => signatureScreen('loading', { kind: 'loading' }),
  },
  {
    screen: 'signature',
    state: 'unauthorized',
    render: () => signatureScreen('unauthorized', { kind: 'unauthorized' }),
  },
  {
    screen: 'signature',
    state: 'ready',
    render: () => signatureScreen('ready', { kind: 'ready' }),
  },
  {
    screen: 'signature',
    state: 'error',
    render: () => signatureScreen('error', { kind: 'failed', code: 'SIGN_FAILED' }),
  },

  // App-mode — the full RootNavigator gate over the demo seed.
  {
    screen: 'app',
    state: 'switcher',
    render: () => (
      <ApproxFrame screen="app" state="switcher">
        <AppMode session={null} />
      </ApproxFrame>
    ),
  },
  {
    screen: 'app',
    state: 'shell',
    render: () => (
      <ApproxFrame screen="app" state="shell">
        <AppMode session={{ userId: 'u-andi' }} />
      </ApproxFrame>
    ),
  },

  // New-phone setup — what the owner who registered the phone sees first: the camera still to allow,
  // notifications refused for good, then the slip paper and its test page.
  {
    screen: 'app',
    state: 'setup',
    render: () => (
      <ApproxFrame screen="app" state="setup">
        <AppMode session={{ userId: 'u-andi' }} repairRole="owner" setup />
      </ApproxFrame>
    ),
  },

  // Repair — the full App with the repair module home, one entry per role. The flows behind the
  // board (ticket, steps, intake, handover) are reached by tapping, over an in-memory runtime.
  ...(Object.keys(DEMO_REPAIR_ROLES) as DemoRepairRole[]).map((role) => ({
    screen: 'repair',
    state: role,
    render: () => (
      <ApproxFrame screen="repair" state={role}>
        <AppMode session={{ userId: DEMO_REPAIR_ROLES[role].userId }} repairRole={role} />
      </ApproxFrame>
    ),
  })),
  // The owner with Tanya AI: a store cost drafted in the chat opens filled on Kas.
  {
    screen: 'repair',
    state: 'owner-ai',
    render: () => (
      <ApproxFrame screen="repair" state="owner-ai">
        <AppMode
          session={{ userId: DEMO_REPAIR_ROLES.owner.userId }}
          repairRole="owner"
          withAssistant
        />
      </ApproxFrame>
    ),
  },
];

export function findEntry(screen: string, state: string): HarnessEntry | undefined {
  return ENTRIES.find((entry) => entry.screen === screen && entry.state === state);
}

const styles = StyleSheet.create({
  frame: { flex: 1, backgroundColor: color.surface },
  body: { flex: 1 },
  label: {
    backgroundColor: color.danger,
    paddingVertical: space.xs,
    paddingHorizontal: space.sm,
    alignItems: 'center',
  },
  labelText: { ...type.caption, color: color.onDanger, fontWeight: '700' },
  cameraPlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.xl,
    borderWidth: border.focus,
    borderColor: color.border,
    borderStyle: 'dashed',
  },
  cameraPlaceholderText: { ...type.bodySm, color: color.textMuted, textAlign: 'center' },
});
