// Demo data for the desktop build, which runs the counter screens over the in-memory repair demo
// before the offline core is wired in. Names here are seeded data, not interface copy.
import type { AiLimitControls } from '@bolusi/device/bootstrap/ai-limits';
import { createDemoAiLimitControls } from '@bolusi/device/models/ai-limits/demo';
import {
  DECISION_NEEDS_PIN,
  RuleRefusal,
  StaffAdminError,
  type DeviceRequest,
  type RegisteredDevice,
} from '@bolusi/core';
import { encodeSignaturePng } from '@bolusi/device/media/signature-png';
import type { ProofKind } from '@bolusi/device/models/approval-pin/model';
import type { DeviceControls } from '@bolusi/device/bootstrap/devices';
import type { SyncStatusInput } from '@bolusi/device/models/sync-status/model';
import { deviceList } from '@bolusi/device/models/devices/model';
import type { StaffControls } from '@bolusi/device/bootstrap/staff';
import { createDemoStaff } from '@bolusi/device/models/staff/demo';
import {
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
  demoRepairRuntime,
  type DemoRepairRole,
} from '@bolusi/modules/repair/demo';
import type { RepairRuntime } from '@bolusi/modules/repair/desktop';

import type { CapturedMedia } from '@bolusi/modules/screen-kit';
import { StoreKindSchema, type StoreKind } from '@bolusi/schemas';
import { SIGNATURE_PX, type DrawnSignature } from '@bolusi/ui-web';

import type { ApprovalPinPort, ConfirmingOwner } from './approval-pin.js';
import { base64Of, compressPhoto, type PcCapture } from './capture.js';
import { desktopPrinting } from './print.js';
import { offeredOnVisit } from '@bolusi/modules';

export const DEMO_STORE_NAME = 'Toko Sorong Kota';

/**
 * The demo's store: a shop, or a Gudang when the page is opened with `?store=warehouse` or
 * `?store=warehouse_only`, to see what a Gudang offers.
 */
export const DEMO_STORE: { readonly name: string; readonly kind: StoreKind } = (() => {
  const asked = StoreKindSchema.safeParse(
    typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('store'),
  );
  const kind = asked.success ? asked.data : 'store';
  return { name: kind === 'store' ? DEMO_STORE_NAME : 'Gudang Jakarta', kind };
})();

/** Opened with `?ai=off`: Tanya AI is off for everyone, so Beranda shows only its cards. */
export const DEMO_AI_OFF =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('ai') === 'off';

export interface DemoPerson {
  readonly role: DemoRepairRole;
  readonly userId: string;
  readonly name: string;
  /** The role catalog key (`role.<key>.name`) the person holds. */
  readonly roleKey: string;
}

export const DEMO_PEOPLE: readonly DemoPerson[] = [
  { role: 'counter', userId: 'u-siti', name: 'Siti Rahayu', roleKey: 'cashier' },
  { role: 'owner', userId: 'u-andi', name: 'Andi Pratama', roleKey: 'main_owner' },
  { role: 'storeOwner', userId: 'u-yosua', name: 'Yosua Wonda', roleKey: 'store_owner' },
  { role: 'technician', userId: 'u-budi', name: 'Budi Santoso', roleKey: 'technician' },
  { role: 'manager', userId: 'u-maria', name: 'Maria Kogoya', roleKey: 'manager' },
  { role: 'accountant', userId: 'u-rut', name: 'Rut Mandacan', roleKey: 'accountant' },
];

// Captures live only in this window's memory: the demo has no media store. The real build hands
// them to the offline core instead.
const captured = new Map<string, string>();
/** Recorded clips, kept as blobs: each playing gets its own url, which the player lets go. */
const clips = new Map<string, Blob>();

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function demoRef<M extends string, T extends string>(
  bytes: Uint8Array<ArrayBuffer>,
  mime: M,
  type: T,
) {
  return {
    mediaId: crypto.randomUUID(),
    sha256: await sha256Hex(bytes),
    mime,
    type,
    sizeBytes: bytes.length,
    capturedAt: Date.now(),
    location: null,
    userId: 'u-siti',
    deviceId: 'd-demo',
  };
}

async function keepDemo(
  bytes: Uint8Array<ArrayBuffer>,
  mime: 'image/jpeg' | 'image/png',
  type: 'image' | 'signature',
): Promise<CapturedMedia> {
  const mediaRef = await demoRef(bytes, mime, type);
  // As the core gives a photo back.
  captured.set(mediaRef.mediaId, `data:${mime};base64,${base64Of(bytes)}`);
  return { mediaRef };
}

/** The strokes drawn on a white pad, as a PNG; the real build renders them with the phone's code. */
async function signaturePng({ strokes, pad }: DrawnSignature): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = document.createElement('canvas');
  canvas.width = SIGNATURE_PX.width;
  canvas.height = SIGNATURE_PX.height;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('no canvas');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.scale(canvas.width / pad.width, canvas.height / pad.height);
  context.lineWidth = 4;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  for (const stroke of strokes) {
    context.beginPath();
    for (const [index, { x, y }] of stroke.entries()) {
      if (index === 0) context.moveTo(x, y);
      context.lineTo(x, y);
    }
    context.stroke();
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (blob === null) throw new Error('signature did not render');
  return new Uint8Array(await blob.arrayBuffer());
}

/** The page setting that fills the demo's Perlu dicek (`busy=1`), set by the layout check. */
export const DEMO_BUSY_KEY = 'bolusi.demo.attention';

const syncedAt = Date.now();
/** What Status data shows once some of the made-up store's work was refused; else null (no sync here). */
export const demoRefusedSync: SyncStatusInput | null = demoRefused(
  window.localStorage.getItem(DEMO_BUSY_KEY) ?? '',
)
  ? {
      state: {
        cursor: 0,
        devicesDirectoryVersion: 0,
        lastSuccessfulSyncAt: syncedAt,
        lastPushAt: syncedAt,
        lastPullAt: syncedAt,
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
        lastServerTime: syncedAt,
        lastServerTimeReceivedAt: syncedAt,
      },
      loopState: 'idle',
      pendingOperationCount: 0,
      pendingMediaCount: 0,
      rejected: demoRefusedRows(syncedAt),
      colleagueRefusals: [],
      quarantined: [],
      media: [],
      isOffline: false,
      manualSyncBusy: false,
      manualSyncError: null,
      firstSync: null,
      now: syncedAt,
    }
  : null;
/** Set to `?newcomer=1`, everyone is new here and is offered Latihan. */
export const DEMO_NEW_KEY = 'bolusi.demo.new';

/** A fresh store's worth of servisan for this person; switching people starts over. */
/** `visiting`: another store open, read-only but for its decisions, as the core runs a visit. */
export function demoRuntimeFor(
  person: DemoPerson,
  capture: PcCapture,
  visiting = false,
): RepairRuntime {
  const runtime = demoRepairRuntime(person.role, {
    now: Date.now(),
    ...(visiting ? { offers: offeredOnVisit } : {}),
    volume: 'store',
    messaging: demoMessaging(window.localStorage.getItem(DEMO_BUSY_KEY) ?? ''),
    betweenStores: demoBetweenStores(window.localStorage.getItem(DEMO_BUSY_KEY) ?? ''),
    konterBon: demoKonterBon(window.localStorage.getItem(DEMO_BUSY_KEY) ?? ''),
    sharedBank: demoSharedBank(window.localStorage.getItem(DEMO_BUSY_KEY) ?? ''),
    manyBanks: demoManyBanks(window.localStorage.getItem(DEMO_BUSY_KEY) ?? ''),
    lateDevice: demoLateDevice(window.localStorage.getItem(DEMO_BUSY_KEY) ?? ''),
    newStore: demoNewStore(window.localStorage.getItem(DEMO_BUSY_KEY) ?? ''),
    newHere: demoNewHere(window.localStorage.getItem(DEMO_NEW_KEY) ?? window.location.search),
    // The layout check fills Perlu dicek, to see it at volume: the file page keeps no query, so it
    // asks through a page setting.
    ...(demoBusy(window.localStorage.getItem(DEMO_BUSY_KEY) ?? '')
      ? { busyAttention: true, flaggedCash: ['m-1', 'm-2', 'm-3', 'm-4', 'm-5', 'm-6', 'm-7'] }
      : {}),
  });
  return {
    ...runtime,
    capturePhoto: (request) =>
      capture.photo(request, async (photo) => {
        const jpeg = await compressPhoto(photo);
        return keepDemo(jpeg.bytes, jpeg.mime, 'image');
      }),
    keepPhoto: async (picture) => {
      const bytes = new Uint8Array(await picture.arrayBuffer());
      const jpeg = await compressPhoto({ bytes, mime: picture.type });
      return keepDemo(jpeg.bytes, jpeg.mime, 'image');
    },
    captureSignature: (request) =>
      capture.signature(request, async (signed) => {
        if (!('paper' in signed)) {
          const kept = await keepDemo(await signaturePng(signed), 'image/png', 'signature');
          return { ...kept, paper: null };
        }
        const paper = await keepDemo(signed.paper.bytes, signed.paper.mime, 'image');
        const png = new Uint8Array(encodeSignaturePng(signed.signature));
        const kept = await keepDemo(png, 'image/png', 'signature');
        return { ...kept, paper: paper.mediaRef };
      }),
    recordVideo: (request) =>
      capture.video(request, async (video) => {
        const videoRef = await demoRef(video.bytes, video.mime, 'video' as const);
        clips.set(videoRef.mediaId, new Blob([video.bytes], { type: video.mime }));
        return { videoRef, durationMs: video.durationMs };
      }),
    // A clip recorded here plays; the seeded ones have none to show.
    playVideo: (ref, request) =>
      capture.play(request, () => {
        const clip = clips.get(ref.mediaId);
        return Promise.resolve(
          clip === undefined
            ? { kind: 'unavailable' }
            : { kind: 'ready', url: URL.createObjectURL(clip) },
        );
      }),
    // A photo taken here shows itself; the seeded ones show the demo's placeholders.
    loadThumbnail: (ref) => {
      const url = captured.get(ref.mediaId);
      return url === undefined
        ? runtime.loadThumbnail(ref)
        : Promise.resolve({ kind: 'ready', uri: url });
    },
    printing:
      runtime.printing === undefined
        ? undefined
        : desktopPrinting(runtime.printing, DEMO_STORE_NAME),
  };
}

/** Staff controls for the demo's owners, over the demo's own people; made once per page. */
let demoStaff: StaffControls | undefined;

/** Staff controls for the demo's owners; others manage no one. Changes last until reload. */
export function demoStaffFor(person: DemoPerson): StaffControls | undefined {
  if (person.role !== 'owner' && person.role !== 'storeOwner') return undefined;
  demoStaff ??= createDemoStaff({
    people: DEMO_PEOPLE,
    home: { id: 's-demo', name: DEMO_STORE.name, kind: DEMO_STORE.kind },
    now: Date.now(),
    wait: () => new Promise((resolve) => setTimeout(resolve, 400)),
    // The counter PC itself has not reached the server since this morning.
    unsynced: [
      {
        id: 'd-pc',
        storeId: 's-demo',
        name: 'Komputer Kasir',
        lastContactAt: Date.now() - 3 * HOUR,
      },
    ],
  });
  if (person.role === 'owner') return { ...demoStaff, tenantAdmin: true };
  // The technician also works at a store this owner does not run.
  const { load } = demoStaff;
  return {
    ...demoStaff,
    tenantAdmin: false,
    load: async () => {
      const directory = await load();
      const elsewhere = { stores: ['Toko Manokwari'], managers: [] };
      return {
        ...directory,
        members: directory.members.map((one) =>
          one.id === 'u-budi' ? { ...one, elsewhere } : one,
        ),
      };
    },
  };
}

const HOUR = 3_600_000;

function demoDevice(
  id: string,
  name: string,
  rest: Partial<RegisteredDevice> = {},
): RegisteredDevice {
  return {
    id,
    name,
    storeId: 's-demo',
    storeName: null,
    personalUserName: null,
    mayMove: id === 'd-pc',
    blocked: false,
    blockedAt: null,
    personalUserId: null,
    lastSyncAt: Date.now() - 0.05 * HOUR,
    lastSeenAt: null,
    ...rest,
  };
}

/** "Perangkat" for the demo's owners: this PC, a few phones, one blocked. Blocks last until reload. */
export function demoDevicesFor(person: DemoPerson): DeviceControls | undefined {
  if (person.role !== 'owner' && person.role !== 'storeOwner') return undefined;
  let devices: RegisteredDevice[] = [
    demoDevice('d-pc', 'Komputer Kasir'),
    demoDevice('d-front', 'HP Kasir Depan', { lastSyncAt: Date.now() - 0.2 * HOUR }),
    demoDevice('d-budi', 'Redmi 13C', {
      personalUserId: 'u-budi',
      lastSyncAt: Date.now() - 3 * HOUR,
    }),
    demoDevice('d-back', 'HP Teknisi Belakang', { lastSyncAt: Date.now() - 50 * HOUR }),
    demoDevice('d-abe-pc', 'Komputer Kasir', {
      storeId: 's-abepura',
      storeName: 'Toko Abepura',
      lastSyncAt: Date.now() - HOUR,
    }),
    demoDevice('d-abe-rina', 'Oppo A58', {
      storeId: 's-abepura',
      storeName: 'Toko Abepura',
      personalUserId: 'u-maria',
      personalUserName: 'Maria Wanggai',
      lastSyncAt: Date.now() - 26 * HOUR,
    }),
    demoDevice('d-old', 'HP Kasir Lama', { blocked: true, blockedAt: Date.now() - 120 * HOUR }),
  ];
  let requests: DeviceRequest[] = [
    {
      id: 'r-rina',
      storeId: 's-demo',
      userId: 'u-rina',
      userName: 'Rina',
      deviceName: 'Chrome di Windows · Rina',
      requestedAt: Date.now() - 0.1 * HOUR,
    },
  ];
  const names = new Map(DEMO_PEOPLE.map((p) => [p.userId, p.name]));
  const server = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 400));
  return {
    load: async () => {
      await server();
      return deviceList(
        devices,
        {
          storeId: 's-demo',
          thisDeviceId: 'd-pc',
          names,
          now: Date.now(),
        },
        requests,
      );
    },
    block: async (deviceId) => {
      await server();
      if (deviceId === 'd-pc') throw new StaffAdminError('denied');
      devices = devices.map((d) =>
        d.id === deviceId ? { ...d, blocked: true, blockedAt: Date.now() } : d,
      );
    },
    // As a PC that still holds work the server has not had.
    move: async () => {
      await server();
      return { unsent: 2, refused: 0 };
    },
    decide: async (requestId) => {
      await server();
      requests = requests.filter((request) => request.id !== requestId);
    },
  };
}

/**
 * The decisions the demo PC asks the approval PIN for, as the real core does for every one, with
 * what its refusal names for the prompt.
 */
const DEMO_DECISIONS: ReadonlyMap<string, { opType: string }> = new Map([
  ['cancelTicket', { opType: 'repair.ticket_cancelled' }],
]);

/**
 * The demo's approval PIN: any PIN but 000000 is the right one, and it proves the person's
 * decisions for ten minutes, as a decision session does. Owners and managers only.
 */
export function demoApprovalPinFor(person: DemoPerson): DemoApproval | undefined {
  if (person.role !== 'owner' && person.role !== 'storeOwner' && person.role !== 'manager') {
    return undefined;
  }
  let until = 0;
  return {
    port: {
      open: (pin) => {
        if (pin === '000000') return Promise.resolve('wrong');
        until = Date.now() + 10 * 60 * 1000;
        return Promise.resolve('opened');
      },
      set: () => Promise.resolve(),
      isSet: () => Promise.resolve(true),
    },
    proofKinds: person.role === 'owner' ? ['current', 'password'] : ['current', 'owner'],
    owners: DEMO_PEOPLE.filter(
      (other) => other.userId !== person.userId && other.roleKey.endsWith('owner'),
    ).map((other) => ({ userId: other.userId, name: other.name })),
    guard: (name) => {
      const decision = DEMO_DECISIONS.get(name);
      if (decision !== undefined && Date.now() >= until) {
        throw new RuleRefusal('PERMISSION_DENIED', DECISION_NEEDS_PIN, decision);
      }
    },
  };
}

export interface DemoApproval {
  readonly port: ApprovalPinPort;
  readonly proofKinds: readonly ProofKind[];
  readonly owners: readonly ConfirmingOwner[];
  /** Refuses a decision while no approval PIN proves the person. */
  readonly guard: (command: string) => void;
}

/** "Batas biaya AI", the main owner's alone. */
export function demoAiLimitsFor(person: DemoPerson): AiLimitControls | undefined {
  return person.role === 'owner' ? createDemoAiLimitControls() : undefined;
}
