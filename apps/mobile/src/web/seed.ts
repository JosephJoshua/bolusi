/**
 * The in-memory demo seed for the react-native-web visual harness (task 116).
 *
 * ── WHAT THIS IS (and the seam it uses) ─────────────────────────────────────────────────────────
 * The device app boots a real SQLCipher DB, mints keys with quick-crypto, and reads native ports
 * (op-sqlite / expo-secure-store / expo-camera). NONE of those load in a browser. But every screen
 * in this app is a PURE FUNCTION OF ITS PROPS — `App` "takes every input as a prop (so it is drivable
 * from fakes)" (bootstrap/Root.tsx header), and each screen takes its data as props too. So the web
 * bootstrap does not fake the native modules one by one; it binds the SEAM those modules ultimately
 * feed — the screen/`App` prop interfaces — with in-memory demo data. That is the same seam the test
 * lane drives (test-renderer), one layer of fidelity up: real DOM instead of a component tree.
 *
 * Every value below is typed against the REAL interface the shipping code already defines
 * (`SwitcherUser`, `DeviceInfo`, `SyncStatusInput`, `SyncState`, `PinAttemptRow`, `LoginResult`,
 * `EnrollmentController`). No new port shape is invented (CLAUDE.md §2.8); this file only supplies
 * instances of them.
 *
 * ── HONEST CEILING ──────────────────────────────────────────────────────────────────────────────
 * This is a browser APPROXIMATION, NOT a device. Fonts, shadows, safe-area insets, gestures and Yoga
 * layout differ from a real 2 GB Android. It does not replace the device gates (27a/27b) or the
 * native E2E (117). It is a fast visual+interaction feedback loop, and every artifact it produces is
 * labelled "RNW browser approximation — NOT device-verified" so it is never mistaken for the device
 * lane.
 */
import type { PinAttemptRow, SyncState } from '@bolusi/core';
import { HELD_FOR_OWNER_REASON, StoreKindSchema } from '@bolusi/schemas';
import type { NoteRow } from '@bolusi/modules/notes';
import type { NotesRuntime } from '@bolusi/modules/notes/screens';

import type { LoginResult } from '@bolusi/device/models/enrollment/model';
import type { DeviceInfo } from '@bolusi/device/models/settings/model';
import type { RejectedOpRow, SyncStatusInput } from '@bolusi/device/models/sync-status/model';
import type { SwitcherUser } from '@bolusi/device/models/switcher/model';
import type { EnrollmentController } from '@bolusi/device/bootstrap/enrollment';

/**
 * A FIXED clock instant for every timestamp the harness renders. Screenshots must be byte-stable
 * across runs, so nothing here reads `Date.now()` — a "5 menit lalu" that drifts to "6 menit lalu"
 * between runs would make a pinned screenshot flap and a relative-time assertion flaky.
 * `?today=2027-01-02` puts the whole made-up store on another day.
 */
export const HARNESS_NOW = harnessNow(typeof window === 'undefined' ? '' : window.location.search);

function harnessNow(search: string): number {
  const today = /[?&]today=(\d{4}-\d{2}-\d{2})/.exec(search)?.[1];
  return today === undefined ? Date.UTC(2026, 6, 21, 3, 0, 0) : Date.parse(`${today}T03:00:00Z`);
}

const MINUTE = 60_000;

/**
 * The demo switcher roster — the DATA-BACKED screen the "fake feed drives the render" falsification
 * uses (the notes list of task 96 is not merged yet; the switcher is the data screen that exists
 * now). `PROBE_USER_NAME` is asserted verbatim by the visual suite, so changing this array changes
 * what the browser renders — the property the falsification proves. Sorted-by-recency is the
 * screen's own job (`sortByRecency`); this is just the unsorted seed.
 */
export const PROBE_USER_NAME = 'Andi Pratama';

export const DEMO_USERS: readonly SwitcherUser[] = [
  {
    id: 'u-andi',
    name: PROBE_USER_NAME,
    photoMediaId: null,
    lastActiveAt: HARNESS_NOW - 2 * MINUTE,
    needsFirstPin: false,
    roleKeys: ['main_owner'],
  },
  {
    id: 'u-siti',
    name: 'Siti Rahayu',
    photoMediaId: null,
    lastActiveAt: HARNESS_NOW - 45 * MINUTE,
    needsFirstPin: false,
    roleKeys: ['cashier'],
  },
  {
    id: 'u-budi',
    name: 'Budi Santoso',
    photoMediaId: null,
    lastActiveAt: null,
    needsFirstPin: true,
    roleKeys: ['technician'],
  },
  {
    id: 'u-maria',
    name: 'Maria Kogoya',
    photoMediaId: null,
    lastActiveAt: HARNESS_NOW - 90 * MINUTE,
    needsFirstPin: false,
    roleKeys: ['manager'],
  },
  {
    id: 'u-yosua',
    name: 'Yosua Wonda',
    photoMediaId: null,
    lastActiveAt: HARNESS_NOW - 3 * 60 * MINUTE,
    needsFirstPin: false,
    roleKeys: ['store_owner'],
  },
  {
    id: 'u-rut',
    name: 'Rut Mandacan',
    photoMediaId: null,
    lastActiveAt: HARNESS_NOW - 26 * 60 * MINUTE,
    needsFirstPin: false,
    roleKeys: ['accountant'],
  },
];

/** The Settings device block for an enrolled demo device (task 94's real shape, demo values). */
export const DEMO_DEVICE_INFO: DeviceInfo = {
  deviceId: 'dev_7Q2K9Z4M',
  deviceName: 'Konter Depan',
  storeName: 'Servis Ponsel Maju',
  storeKind: 'store',
  tenantName: 'Maju Group',
  platform: 'android',
  appVersion: '0.0.0 (web-approx)',
};

/** The demo device at the store `?store=` names: a shop unless it names a kind of Gudang. */
export function demoDeviceAt(search: string): DeviceInfo {
  const asked = StoreKindSchema.safeParse(new URLSearchParams(search).get('store'));
  if (!asked.success || asked.data === 'store') return DEMO_DEVICE_INFO;
  return { ...DEMO_DEVICE_INFO, storeName: 'Gudang Jakarta', storeKind: asked.data };
}

/** A logged-in owner with two stores to bind — drives the enrollment confirm step. */
export const DEMO_LOGIN: LoginResult = {
  controlSession: 'demo-control-session',
  tenantId: 'tenant-maju',
  tenantName: 'Maju Group',
  user: { id: 'owner-1', name: 'Pemilik Toko' },
  stores: [
    {
      id: 'store-depan',
      name: 'Servis Ponsel Maju',
      // Who a phone here may be set up for as their own: the owner, then staff who have a PIN.
      people: [
        { id: 'owner-1', name: 'Pemilik Toko' },
        { id: 'staff-yosua', name: 'Yosua Wonda' },
        { id: 'staff-maria', name: 'Maria Kambu' },
        { id: 'staff-agus', name: 'Agus Rumbiak' },
        { id: 'staff-natalia', name: 'Natalia Mandacan' },
      ],
    },
    {
      id: 'store-cabang',
      name: 'Cabang Pasar Baru',
      people: [{ id: 'owner-1', name: 'Pemilik Toko' }],
    },
  ],
};

/** A `SyncState` with every field real (10-db §9.3's row shape), demo values, overridable per state. */
export function demoSyncState(overrides: Partial<SyncState> = {}): SyncState {
  return {
    cursor: 128,
    devicesDirectoryVersion: 4,
    lastSuccessfulSyncAt: HARNESS_NOW - 4 * MINUTE,
    lastPushAt: HARNESS_NOW - 4 * MINUTE,
    lastPullAt: HARNESS_NOW - 4 * MINUTE,
    lastServerTime: HARNESS_NOW - 4 * MINUTE,
    lastServerTimeReceivedAt: HARNESS_NOW - 4 * MINUTE,
    pushHalted: false,
    syncDisabled: false,
    syncDisabledReason: null,
    lastSyncError: null,
    backoffUntil: null,
    tokenRejectedSince: null,
    tokenRejectedCount: 0,
    readSet: null,
    backfill: null,
    resendRefusedAfter: null,
    ...overrides,
  };
}

/** The `SyncStatusInput` the sync-status screen reads, with the empty derived-query defaults. */
export function demoSyncInput(overrides: Partial<SyncStatusInput> = {}): SyncStatusInput {
  return {
    state: demoSyncState(),
    loopState: 'idle',
    pendingOperationCount: 0,
    pendingMediaCount: 0,
    rejected: [],
    colleagueRefusals: [],
    quarantined: [],
    media: [],
    isOffline: false,
    manualSyncBusy: false,
    manualSyncError: null,
    firstSync: null,
    now: HARNESS_NOW,
    ...overrides,
  };
}

/** The demo rejected op's id — exported so the gallery can open its §8.4 detail (task 130). */
export const DEMO_REJECTED_OP_ID = 'op_9f3a';

const DEMO_REJECTED: readonly RejectedOpRow[] = [
  {
    // Started on a ticket the cashier had already cancelled from the counter PC.
    opId: DEMO_REJECTED_OP_ID,
    type: 'repair.work_started',
    at: HARNESS_NOW - 12 * MINUTE,
    rejectionCode: 'RULE_VIOLATED',
    rejectionReason: 'repair.refusal.cancelled',
    subject: 'Servisan K7Q-0042',
    ticketId: 'ticket-0042',
  },
  {
    opId: 'op_7c21',
    type: 'repair.quote_changed',
    at: HARNESS_NOW - 40 * MINUTE,
    rejectionCode: 'CLOCK_AHEAD',
    rejectionReason: 'timestamp is ahead of the server clock',
    subject: 'Servisan K7Q-0039',
  },
];

/** Work made before the person's role changed, which the server holds for the owner. */
const DEMO_HELD: readonly RejectedOpRow[] = [
  {
    opId: 'op_h1',
    type: 'repair.work_started',
    at: HARNESS_NOW - 25 * MINUTE,
    rejectionCode: 'PERMISSION_DENIED',
    rejectionReason: HELD_FOR_OWNER_REASON,
    subject: 'Servisan C8M-0003',
  },
  {
    opId: 'op_h2',
    type: 'repair.quote_changed',
    at: HARNESS_NOW - 20 * MINUTE,
    rejectionCode: 'PERMISSION_DENIED',
    rejectionReason: HELD_FOR_OWNER_REASON,
    subject: 'Servisan C8M-0003',
  },
];

const fastClock = () =>
  demoSyncState({
    lastServerTime: HARNESS_NOW - 2 * 60 * MINUTE,
    lastServerTimeReceivedAt: HARNESS_NOW,
  });

const DEMO_COLLEAGUE_REFUSALS: SyncStatusInput['colleagueRefusals'] = [
  { userId: 'u-rina', name: 'Rina', count: 4, toCheck: null },
  { userId: 'u-yohanis', name: 'Yohanis Kristianus Wanggai', count: 12, toCheck: null },
];

/**
 * The meaningful sync-status shapes: healthy-and-synced, saved-here (ops pending), photos-pending
 * (ops sent but media still draining, FR-1138 — task 147), offline-but-safe, actively-syncing (the
 * loop pushing, task 144 item 5), needs-attention.
 */
export const SYNC_STATUS_STATES = {
  allSent: () => demoSyncInput(),
  savedHere: () => demoSyncInput({ pendingOperationCount: 3, loopState: 'idle' }),
  photosPending: () => demoSyncInput({ pendingMediaCount: 3, pendingOperationCount: 0 }),
  offline: () => demoSyncInput({ isOffline: true, pendingOperationCount: 2 }),
  // Two days without internet: calm still, and it says the data may be old.
  offlineForDays: () =>
    demoSyncInput({
      isOffline: true,
      pendingOperationCount: 41,
      pendingMediaCount: 12,
      state: demoSyncState({ lastSuccessfulSyncAt: HARNESS_NOW - 48 * 60 * MINUTE }),
    }),
  photosFailed: () =>
    demoSyncInput({
      pendingMediaCount: 2,
      media: ['a', 'b'].map((mediaId) => ({
        mediaId,
        uploadStatus: 'failed' as const,
        progressPercent: null,
      })),
    }),
  // Each alone is the page's own headline.
  halted: () =>
    demoSyncInput({ pendingOperationCount: 5, state: demoSyncState({ pushHalted: true }) }),
  quarantined: () => demoSyncInput({ quarantined: [{ opId: 'op-q', deviceId: 'device-2' }] }),
  updateNeeded: () =>
    demoSyncInput({ state: demoSyncState({ lastSyncError: 'APP_UPDATE_REQUIRED' }) }),
  // Together they are listed under it.
  severalProblems: () =>
    demoSyncInput({
      rejected: DEMO_REJECTED.slice(0, 1),
      quarantined: [{ opId: 'op-q', deviceId: 'device-2' }],
      state: demoSyncState({ lastSyncError: 'APP_UPDATE_REQUIRED' }),
    }),
  // Wi-Fi without internet behind it, or a server that does not answer: nothing gets through.
  unreached: () => demoSyncInput({ loopState: 'backoff' }),
  // A new phone that has reached nothing yet, with work of its own waiting.
  stalled: () =>
    demoSyncInput({
      state: demoSyncState({ lastSuccessfulSyncAt: null, lastSyncError: 'NETWORK' }),
      loopState: 'backoff',
      pendingOperationCount: 3,
    }),
  // The live loop actively pushing (03 §10's in-memory loop state) with nothing wrong: `syncChipState`
  // ranks `syncing` above the pending count, so the chip reads "Mengirim…" and the header title
  // "Sedang Mengirim". This is the one chip state the visual matrix had never screenshotted (item 5).
  syncing: () => demoSyncInput({ loopState: 'pushing' }),
  // A new phone setting up from the server's ready copy: the server builds it, then it downloads.
  firstSyncPreparing: () =>
    demoSyncInput({
      loopState: 'pulling',
      state: demoSyncState({ lastSuccessfulSyncAt: null, cursor: 0 }),
      firstSync: { stage: 'preparing', percent: 46 },
    }),
  firstSyncInstalling: () =>
    demoSyncInput({
      loopState: 'pulling',
      state: demoSyncState({ lastSuccessfulSyncAt: null, cursor: 0 }),
      firstSync: { stage: 'installing', percent: 62 },
    }),
  attention: () => demoSyncInput({ rejected: DEMO_REJECTED }),
  // The phone's clock runs two hours ahead: alone it is the page's answer, else a line over the list.
  clockFast: () => demoSyncInput({ state: fastClock() }),
  clockFastRefused: () => demoSyncInput({ state: fastClock(), rejected: DEMO_REJECTED }),
  // Synced, but held for the owner: calm, and not "everyone can see it".
  heldForOwner: () => demoSyncInput({ rejected: DEMO_HELD }),
  // Colleagues whose refused work waits for them: the reader's own work is all sent.
  colleagueRefused: () => demoSyncInput({ colleagueRefusals: DEMO_COLLEAGUE_REFUSALS }),
  colleagueAndOwnRefused: () =>
    demoSyncInput({
      rejected: DEMO_REJECTED.slice(0, 1),
      colleagueRefusals: DEMO_COLLEAGUE_REFUSALS,
    }),
  // To an owner, a colleague who left can be opened and marked checked.
  leaverRefused: () =>
    demoSyncInput({
      colleagueRefusals: [
        { userId: 'u-rina', name: 'Rina', count: DEMO_REJECTED.length, toCheck: DEMO_REJECTED },
        DEMO_COLLEAGUE_REFUSALS[1]!,
      ],
    }),
  // The server no longer recognises this phone: work goes on, nothing sends until it is re-enrolled.
  unrecognised: () =>
    demoSyncInput({
      pendingOperationCount: 7,
      state: {
        ...demoSyncState(),
        syncDisabled: true,
        syncDisabledReason: 'device_unrecognised',
      },
    }),
} as const;

/** A clean PIN row (entry) and a lockout-bearing row (delayed) — the pad's real states. */
export const DEMO_PIN_ROWS = {
  /** No streak — a clean slate, keys live. */
  clean: null as PinAttemptRow | null,
  /** 3 ≤ failures < 10 with a future `notBefore` ⇒ `delayed`; the pad disables its keys. */
  delayed: {
    userId: 'u-andi',
    deviceId: DEMO_DEVICE_INFO.deviceId,
    consecutiveFailures: 4,
    windowStartedAt: HARNESS_NOW - 3 * MINUTE,
    notBefore: HARNESS_NOW + 30_000,
  } satisfies PinAttemptRow,
  /** failures ≥ 10 ⇒ `locked_out`; keys dead, forgot-affordance shown. */
  lockedOut: {
    userId: 'u-andi',
    deviceId: DEMO_DEVICE_INFO.deviceId,
    consecutiveFailures: 10,
    windowStartedAt: HARNESS_NOW - 10 * MINUTE,
    notBefore: HARNESS_NOW + 5 * MINUTE,
  } satisfies PinAttemptRow,
} as const;

/**
 * A fake enrollment controller for app-mode. It resolves against the demo login/enroll rather than
 * hitting a server — reused, not reinvented: it satisfies the SAME `EnrollmentController` interface
 * `App` drives on a device (the real one binds transports + keystore + the command runtime).
 */
export function fakeEnrollmentController(): EnrollmentController {
  return {
    login: () => Promise.resolve(DEMO_LOGIN),
    enroll: () => Promise.resolve(),
    heldPhone: () => Promise.resolve(null),
    // The demo never hands off to a real sync loop (it has no `onEnrolled` to fire) — Continue is a
    // no-op here, matching "resolves against the demo rather than hitting a server".
    finish: () => undefined,
  };
}

/** The demo notes, seeded so the app-mode shell renders a POPULATED list rather than the empty state. */
const DEMO_NOTES: readonly NoteRow[] = [
  {
    id: 'note-demo-1',
    title: 'Stok kopi menipis',
    body: 'Sisa 4 karung di gudang belakang. Pesan ulang sebelum akhir minggu.',
    mediaId: null,
    mediaSha256: null,
    mediaMime: null,
    archived: false,
    editCount: 0,
    createdBy: 'u-andi',
    createdByName: 'Andi',
    createdAt: HARNESS_NOW - 12 * MINUTE,
    lastEditedBy: 'u-andi',
    lastEditedAt: HARNESS_NOW - 12 * MINUTE,
  },
  {
    id: 'note-demo-2',
    title: 'Ganti LCD — Pak Budi',
    body: 'Unit ditinggal, ambil besok sore.',
    mediaId: 'media-demo-1',
    mediaSha256: 'e'.repeat(64),
    mediaMime: 'image/jpeg',
    archived: false,
    editCount: 2,
    createdBy: 'u-siti',
    createdByName: 'Siti',
    createdAt: HARNESS_NOW - 3 * 60 * MINUTE,
    lastEditedBy: 'u-andi',
    lastEditedAt: HARNESS_NOW - 40 * MINUTE,
  },
];

/**
 * A `NotesRuntime` over in-memory demo data, for app-mode in the browser harness (task 116 + 119).
 *
 * WHY A FAKE HERE AND A REAL ONE ON DEVICE. `createSessionNotesRuntime` composes over the SQLCipher
 * database through better-sqlite3/op-sqlite — neither loads in a browser, which is the whole reason
 * this harness binds the SEAM rather than the native modules (see this file's header). So the browser
 * lane renders the REAL screens over fake data, exactly as it already does for the switcher and the
 * sync-status screen; the device lane runs the real runtime. Writes mutate the in-memory array and
 * notify subscribers, so the create/edit interactions genuinely re-render the list.
 */
export function demoNotesRuntime(): NotesRuntime {
  let rows: NoteRow[] = [...DEMO_NOTES];
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of listeners) listener();
  };
  const touch = (id: string, patch: Partial<NoteRow>): { readonly noteId: string } => {
    rows = rows.map((row) => (row.id === id ? { ...row, ...patch } : row));
    notify();
    return { noteId: id };
  };

  return {
    listNotes: (input) =>
      Promise.resolve({
        rows: rows.filter((row) => row.archived === (input.filter?.archived ?? false)),
        nextCursor: null,
      }),
    getNote: (input) =>
      Promise.resolve({ rows: rows.filter((row) => row.id === input.noteId), nextCursor: null }),
    createNote: (input) => {
      const id = `note-demo-${String(rows.length + 1)}`;
      rows = [
        {
          id,
          title: input.title,
          body: input.body,
          mediaId: input.mediaRef?.mediaId ?? null,
          mediaSha256: input.mediaRef?.sha256 ?? null,
          mediaMime: input.mediaRef?.mime ?? null,
          archived: false,
          editCount: 0,
          createdBy: 'u-andi',
          createdByName: 'Andi',
          createdAt: HARNESS_NOW,
          lastEditedBy: 'u-andi',
          lastEditedAt: HARNESS_NOW,
        },
        ...rows,
      ];
      notify();
      return Promise.resolve({ noteId: id });
    },
    editNoteBody: (input) =>
      Promise.resolve(touch(input.noteId, { body: input.body, lastEditedAt: HARNESS_NOW })),
    archiveNote: (input) => Promise.resolve(touch(input.noteId, { archived: true })),
    noteSyncStatuses: () => Promise.resolve({ 'note-demo-1': ['local'] }),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hasPermission: () => true,
    // A browser has no camera flow and no verified-media pipeline; both answer the honest "not here"
    // rather than a fabricated photo (this file's "do not fake a photo" rule).
    capturePhoto: () => Promise.resolve(null),
    loadThumbnail: () => Promise.resolve({ kind: 'unavailable' }),
  };
}
