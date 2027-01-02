// What the window and the offline core say to each other: the state the core pushes, and the
// event names. Types only, so both sides share them without either bundling the other.
import type { ActiveSession, AllowanceLimit, PinAttemptRow, RecordUse } from '@bolusi/core';
import type { DeviceInfo } from '@bolusi/device/models/settings/model';
import type { AskStep } from '@bolusi/schemas';
import type { SwitcherUser } from '@bolusi/device/models/switcher/model';
import type { SyncStatusInput } from '@bolusi/device/models/sync-status/model';
import type { DeviceStatus } from '@bolusi/device/navigation/zone';
import type { LockReason } from '@bolusi/device/session/shell-session';
import type { UserWorkspace } from '@bolusi/device/state/user-workspaces';
import type { DevicePlatform, Locale, MediaRef, VideoMime, VideoRef } from '@bolusi/schemas';
import type { VisitStore } from '@bolusi/modules/screen-kit';

/** The PIN session as the window renders it. */
export interface SessionView {
  readonly active: ActiveSession | null;
  readonly users: readonly SwitcherUser[] | null;
  readonly usersError: string | null;
  /** Everyone's name by id, the colleagues this browser never signs in included. */
  readonly names: Readonly<Record<string, string>>;
  /** Each listed person's attempt row on this PC, for the pad's lockout view. */
  readonly pinRows: Readonly<Record<string, PinAttemptRow | null>>;
  readonly locked: boolean;
  readonly lockReason: LockReason | null;
  /** Whose account the `removed` lock is about. */
  readonly removedName: string | null;
  readonly workspace: UserWorkspace | null;
  /** Drafts that belong to this PC (an intake anyone here may carry on), null while locked. */
  readonly deviceDrafts: Readonly<Record<string, unknown>> | null;
  readonly canUnlock: boolean;
  readonly canReset: boolean;
  readonly canManageStaff: boolean;
  /** May set limited roles' amounts at this store (`auth.limit_manage`). */
  readonly canSetLimits: boolean;
  /** May ask "Tanya AI" (`platform.ai_ask`): the server counts only what they may read. */
  readonly canAskAi: boolean;
  /** May open Beranda's cards (`platform.view_overview`), with or without Tanya AI. */
  readonly canSeeOverview: boolean;
  /** May rename this PC (`auth.device_enroll` at its store). */
  readonly canRenameDevice: boolean;
  /** May block a lost device of this store (`auth.device_revoke`): Settings › Perangkat. */
  readonly canBlockDevices: boolean;
  readonly tenantAdmin: boolean;
  /** Someone's own browser, where a main owner may replace a forgotten PIN. */
  readonly personal: boolean;
  /** Makes owner's or manager's decisions here, so has an approval PIN to set (Settings › Akun). */
  readonly makesDecisions: boolean;
  /**
   * The store switch (a store visit, owner decision 2026-12-09): this PC's store, another one open
   * now, and the others this person may open. Null until known, or with nobody signed in.
   */
  readonly stores: {
    readonly home: VisitStore;
    readonly visiting: VisitStore | null;
    readonly others: readonly VisitStore[];
  } | null;
  /**
   * Whether what the signed-in person may do has been read. It comes a moment after they sign in;
   * until then the permissions and limits below are empty.
   */
  readonly rightsRead: boolean;
  /**
   * Every module's permissions the signed-in person holds (repair's, money's, ...), for showing
   * actions; the core enforces.
   */
  readonly permissions: readonly string[];
  /** The same for each colleague, for pickers. */
  readonly colleaguePermissions: Readonly<Record<string, readonly string[]>>;
  /**
   * How far the person may use each permission they hold (null: no limit), one a store visit does
   * not offer too: an approval there counts against it. Left out, they do not hold it.
   */
  readonly limits: Readonly<Record<string, AllowanceLimit | null>>;
  /** What they already used of a daily limit today, for `ModulePort.roomOf`. */
  readonly usedToday: readonly RecordUse[];
}

export interface CoreState {
  /** `failed`: the database could not be opened; `bootError` says why (for support, not people). */
  readonly phase: 'booting' | 'ready' | 'failed';
  readonly bootError: string | null;
  readonly device: DeviceStatus;
  readonly deviceInfo: DeviceInfo | null;
  /** The owner this PC's first-run setup waits for; null once done, or on a PC set up before it. */
  readonly setupFor: string | null;
  /** Null before the PC is enrolled. */
  readonly session: SessionView | null;
  /** Null until the core has booted. */
  readonly sync: SyncStatusInput | null;
  /** The server this PC syncs with, which serves customers' status pages. */
  readonly statusSite: string;
  /** The language this PC shows, from its settings; the window follows it. */
  readonly locale: Locale;
  /** `windows` for the counter PC, `web` for the back office in a browser. */
  readonly platform: DevicePlatform;
  /** This browser asked an owner for approval and waits for it; null otherwise. */
  readonly request: DeviceRequestView | null;
}

/** A browser asked for (the web app): the store it asked at, and the owner's answer so far. */
export interface DeviceRequestView {
  readonly storeName: string;
  readonly status: 'pending' | 'refused';
}

/** The `repairChanged` payload: the record another device just changed, or null. */
export interface RepairChange {
  /** What a colleague just changed on another device: the record and the ones it concerns. */
  readonly freshIds: readonly string[];
}

/** What "Keluar" on a personal device came to. */
export type SignOutOutcome = 'signedOut' | 'offline' | 'failed';

export type { CoreMethod } from './host.js';
export type { WebPushSubscription } from '../main/bridge.js';

/**
 * The server's key a browser subscribes to its notifications with: null where the server sends
 * none; `offline` or `failed` when it could not be asked.
 */
export type WebPushKeyOutcome =
  | { readonly kind: 'key'; readonly publicKey: string | null }
  | { readonly kind: 'offline' | 'failed' };

/** Whether the server keeps this browser's subscription now. */
export type WebPushSaveOutcome = 'saved' | 'offline' | 'failed';

/** Events the core pushes to the window. */
export const CORE_EVENTS = {
  state: 'state',
  repairChanged: 'repair.changed',
  handoff: 'handoff',
  askProgress: 'assistant.progress',
} as const;

/** A Tanya AI question being answered (`assistant.ask` with an id): what it does now, or its text. */
export type AskProgress =
  | { readonly askId: string; readonly step: AskStep }
  | { readonly askId: string; readonly text: string };

/** What a photo or signature handed to the core became. */
export type CoreCaptureOutcome =
  | { readonly kind: 'captured'; readonly mediaRef: MediaRef }
  | { readonly kind: 'refused_low_storage' }
  | { readonly kind: 'refused_empty' };

/** A recorded clip as the core kept it, or why it did not. */
export type CoreVideoOutcome =
  | { readonly kind: 'captured'; readonly videoRef: VideoRef }
  | { readonly kind: 'refused_low_storage' | 'refused_too_large' };

/** A stored clip for the window's player. */
export type CoreVideoLoad =
  | { readonly kind: 'ready'; readonly bytes: Uint8Array; readonly mime: VideoMime }
  | { readonly kind: 'unavailable' | 'failed' };

/** The phone handoff (core/handoff.ts): a new pairing's id and the page the phone opens. */
export type HandoffOpened =
  | { readonly ok: true; readonly id: string; readonly urls: readonly string[] }
  /** The PC cannot reach the server, or the server would not pair. */
  | { readonly ok: false; readonly problem: 'offline' | 'failed' };

/** What the core passes on from the paired phone, by the pairing's id. */
export type HandoffEvent =
  /**
   * The phone opened the page; the pairing ended (expired, or replaced elsewhere); this PC lost its
   * line to the server (`cut`), or has it `back`.
   */
  | { readonly id: string; readonly type: 'paired' | 'expired' | 'cut' | 'back' }
  | {
      readonly id: string;
      readonly type: 'photo';
      readonly seq: number;
      /** Which one, of a step that asked for several. */
      readonly shot?: string;
      readonly bytes: Uint8Array;
    }
  | {
      readonly id: string;
      readonly type: 'signature';
      readonly seq: number;
      readonly strokes: readonly (readonly { readonly x: number; readonly y: number }[])[];
      readonly pad: { readonly width: number; readonly height: number };
    }
  | {
      readonly id: string;
      readonly type: 'video';
      readonly seq: number;
      readonly bytes: Uint8Array;
      readonly mime: VideoMime;
    };
