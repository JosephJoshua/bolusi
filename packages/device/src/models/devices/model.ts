// "Perangkat" (owner decision 2026-11-25): the store's phones and PCs, and blocking a lost one. Both
// apps render these rows; the wording and order live here once.
import type { DeviceRequest, RegisteredDevice, StaffAdminFailure } from '@bolusi/core';
import { formatDateTime, formatDayTimeInText, formatRelative, t } from '@bolusi/i18n';

/** One device as the list shows it. */
export interface DeviceRow {
  readonly id: string;
  /** Its name, or a stand-in for a device registered before names existed. */
  readonly name: string;
  /** "Perangkat ini", "HP pribadi Ani" or "Perangkat toko", and when it last synced or was blocked. */
  readonly detail: string;
  /** The two parts of `detail`, for a row that gives each its own line. */
  readonly whose: string;
  readonly when: string | null;
  /** The device this list is open on: it cannot block itself from here. */
  readonly isThis: boolean;
  /** This device, which the person may take to another store. */
  readonly mayMove: boolean;
  /** Its name, with its store where that is another one: two stores may both have an "HP Kasir". */
  readonly fullName: string;
  readonly blocked: boolean;
  readonly lastSyncAt: number | null;
}

export interface DeviceList {
  /** Browsers asked for at this store, waiting for an owner: latest first. */
  readonly waiting: readonly WaitingRow[];
  readonly active: readonly DeviceRow[];
  /** The other stores the person may see devices of, by name. */
  readonly elsewhere: readonly StoreDevices[];
  readonly blocked: readonly DeviceRow[];
}

/** Another store's devices in use, by name. */
export interface StoreDevices {
  readonly storeId: string;
  readonly storeName: string;
  readonly rows: readonly DeviceRow[];
}

/** A browser someone asked for, as the list shows it. */
export interface WaitingRow {
  readonly id: string;
  readonly name: string;
  /** "Browser pribadi Rina · diminta 5 menit lalu". */
  readonly detail: string;
  /** Whose it would become, for the approval's confirmation. */
  readonly userName: string;
}

export interface DeviceListContext {
  readonly storeId: string;
  readonly thisDeviceId: string;
  /** Names of the store's people, for the phones set up as someone's own. */
  readonly names: ReadonlyMap<string, string>;
  readonly now: number;
}

/**
 * The devices in use, this store's first (the one in hand, then by name) and then each other store's
 * the person may see, and the blocked ones of them all (latest first): a phone lost at one store is
 * blocked from any.
 */
export function deviceList(
  devices: readonly RegisteredDevice[],
  context: DeviceListContext,
  requests: readonly DeviceRequest[] = [],
): DeviceList {
  const byName = (a: DeviceRow, b: DeviceRow): number =>
    a.isThis !== b.isThis ? (a.isThis ? -1 : 1) : a.name.localeCompare(b.name);
  const rowsOf = (list: readonly RegisteredDevice[]): readonly DeviceRow[] =>
    list.map((device) => toRow(device, context)).sort(byName);
  const inUse = devices.filter((device) => !device.blocked);
  const others = new Map<string, { storeName: string; devices: RegisteredDevice[] }>();
  for (const device of inUse) {
    const { storeId, storeName } = device;
    if (storeId === null || storeId === context.storeId || storeName === null) continue;
    const store = others.get(storeId) ?? { storeName, devices: [] };
    store.devices.push(device);
    others.set(storeId, store);
  }
  return {
    waiting: requests
      .filter((request) => request.storeId === context.storeId)
      .sort((a, b) => b.requestedAt - a.requestedAt)
      .map((request) => ({
        id: request.id,
        name: request.deviceName,
        detail: t('auth.devices.requestDetail', {
          name: request.userName,
          time: formatRelative(context.now - request.requestedAt).replace(/ /g, '\u00A0'),
        }),
        userName: request.userName,
      })),
    active: rowsOf(inUse.filter((device) => device.storeId === context.storeId)),
    elsewhere: [...others]
      .map(([storeId, store]) => ({
        storeId,
        storeName: store.storeName,
        rows: rowsOf(store.devices),
      }))
      .sort((a, b) => a.storeName.localeCompare(b.storeName)),
    blocked: devices
      .filter((device) => device.blocked && device.storeId !== null)
      .sort((a, b) => (b.blockedAt ?? 0) - (a.blockedAt ?? 0))
      .map((device) => toRow(device, context)),
  };
}

function toRow(device: RegisteredDevice, context: DeviceListContext): DeviceRow {
  const owner =
    device.personalUserId === null
      ? null
      : (device.personalUserName ?? context.names.get(device.personalUserId) ?? null);
  // The device in hand says so first: the owner knows whose it is.
  const kind =
    device.id === context.thisDeviceId
      ? t('auth.devices.thisDevice')
      : device.personalUserId === null
        ? t('auth.devices.shared')
        : owner === null
          ? t('auth.devices.personalUnknown')
          : t('auth.devices.personal', { name: owner });
  const store = device.storeId === context.storeId ? null : device.storeName;
  // Among the blocked ones of every store, a row says which was its store.
  const whose = device.blocked && store !== null ? `${store} · ${kind}` : kind;
  const name =
    device.name === null || device.name.trim() === '' ? t('auth.devices.unnamed') : device.name;
  // `whole` keeps the time in one piece ("2 hari lalu") where the line wraps on its own.
  const lastSyncAt = lastContact(device);
  const whenOf = (whole: boolean): string | null => {
    const keep = (time: string) => (whole ? time.replace(/ /g, '\u00A0') : time);
    return device.blocked
      ? device.blockedAt === null
        ? null
        : t('auth.devices.blockedAt', { time: keep(formatDateTime(device.blockedAt)) })
      : lastSyncAt === null
        ? t('auth.devices.neverSynced')
        : t('auth.devices.lastSync', {
            time: keep(formatRelative(context.now - lastSyncAt)),
          });
  };
  const when = whenOf(false);
  const ownLine = whenOf(true);
  return {
    id: device.id,
    name,
    fullName: store === null ? name : `${name} (${store})`,
    mayMove: device.mayMove && device.id === context.thisDeviceId && store === null,
    detail: when === null ? whose : `${whose} · ${when}`,
    whose,
    // On a line of its own it starts the sentence.
    when: ownLine === null ? null : ownLine.charAt(0).toUpperCase() + ownLine.slice(1),
    isThis: device.id === context.thisDeviceId,
    blocked: device.blocked,
    lastSyncAt,
  };
}

/**
 * When it last synced. The server notes a push and any other contact apart, and a device with
 * nothing to send only makes the other: the later of the two.
 */
function lastContact(device: RegisteredDevice): number | null {
  const seen = [device.lastSyncAt, device.lastSeenAt].filter((at) => at !== null);
  return seen.length === 0 ? null : Math.max(...seen);
}

/** The confirmation's consequence line: when it last synced, and that the rest is erased. */
export function blockConsequence(row: DeviceRow): string {
  return row.lastSyncAt === null
    ? t('auth.devices.blockBodyNever')
    : t('auth.devices.blockBody', { time: formatDayTimeInText(row.lastSyncAt) });
}

const OFFLINE_KEY = {
  load: 'auth.devices.failure.offline',
  block: 'auth.devices.failure.offlineBlock',
  decide: 'auth.devices.failure.offlineDecide',
  move: 'auth.devices.failure.offlineMove',
} as const;

/** Why loading or blocking failed, in the owner's words. */
/** What only this device holds, so that it cannot leave yet; all zero once it left. */
export interface StillHere {
  /** Records, photos, new PINs and chat messages the server does not have. */
  readonly unsent: number;
  /** Refused records nobody has checked: what they said is kept only here. */
  readonly refused: number;
}

/** Why the device cannot leave its store yet, or null once it left. */
export function stillHereMessage({ unsent, refused }: StillHere): string | null {
  if (unsent > 0) return t('auth.devices.moveUnsent', { count: unsent });
  return refused > 0 ? t('auth.devices.moveRefused', { count: refused }) : null;
}

export function devicesFailureMessage(
  reason: StaffAdminFailure,
  /** Opening the list, blocking a device, deciding on a browser, or taking this device away. */
  action: 'load' | 'block' | 'decide' | 'move' = 'load',
): string {
  return t(
    reason === 'offline'
      ? // The answer to a change may be what was lost, so it may be done; asking again is safe.
        OFFLINE_KEY[action]
      : reason === 'denied'
        ? action === 'decide'
          ? 'auth.devices.failure.deniedDecide'
          : 'auth.devices.failure.denied'
        : reason === 'rateLimited'
          ? 'auth.devices.failure.rateLimited'
          : 'auth.devices.failure.unexpected',
  );
}
