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
  readonly blocked: boolean;
  readonly lastSyncAt: number | null;
}

export interface DeviceList {
  /** Browsers asked for at this store, waiting for an owner: latest first. */
  readonly waiting: readonly WaitingRow[];
  readonly active: readonly DeviceRow[];
  readonly blocked: readonly DeviceRow[];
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
 * This store's devices: in use (this one first, then by name) and blocked (latest first). Other
 * stores' devices are left out, as "Karyawan" shows this store's people.
 */
export function deviceList(
  devices: readonly RegisteredDevice[],
  context: DeviceListContext,
  requests: readonly DeviceRequest[] = [],
): DeviceList {
  const here = devices.filter((device) => device.storeId === context.storeId);
  const rows = here.map((device) => toRow(device, context));
  const byName = (a: DeviceRow, b: DeviceRow): number =>
    a.isThis !== b.isThis ? (a.isThis ? -1 : 1) : a.name.localeCompare(b.name);
  const blockedAt = new Map(here.map((device) => [device.id, device.blockedAt ?? 0]));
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
    active: rows.filter((row) => !row.blocked).sort(byName),
    blocked: rows
      .filter((row) => row.blocked)
      .sort((a, b) => (blockedAt.get(b.id) ?? 0) - (blockedAt.get(a.id) ?? 0)),
  };
}

function toRow(device: RegisteredDevice, context: DeviceListContext): DeviceRow {
  const owner =
    device.personalUserId === null ? null : (context.names.get(device.personalUserId) ?? null);
  // The device in hand says so first: the owner knows whose it is.
  const whose =
    device.id === context.thisDeviceId
      ? t('auth.devices.thisDevice')
      : device.personalUserId === null
        ? t('auth.devices.shared')
        : owner === null
          ? t('auth.devices.personalUnknown')
          : t('auth.devices.personal', { name: owner });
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
    name:
      device.name === null || device.name.trim() === '' ? t('auth.devices.unnamed') : device.name,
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
} as const;

/** Why loading or blocking failed, in the owner's words. */
export function devicesFailureMessage(
  reason: StaffAdminFailure,
  /** Opening the list, blocking a device, or deciding on a browser someone asked for. */
  action: 'load' | 'block' | 'decide' = 'load',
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
