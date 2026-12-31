// The staff demos of the visual harnesses (PC demo, phone web gallery) and of Latihan: "Karyawan" and
// "Jabatan" over a directory in memory; "Catatan menunggu
// diterima", a former cashier's changes from a store device and a sale made on the counter before
// the owner moved its cashier to the bench, held in memory until the owner answers; and "Toko & Gudang", the business's stores, added and
// renamed in memory. NODE-SAFE.
import {
  StaffAdminError,
  type StaffDirectory,
  type StoreName,
  type LeavingCheck,
  type UnsyncedDevice,
  type WorkplacePerson,
} from '@bolusi/core';
import { flipSwitches, PRESET_ROLE_ABILITIES, permissionsFor } from '@bolusi/modules/roles';
import {
  IDLE_LOCK_DEFAULT,
  type HeldWorkDecided,
  type HeldWorkGroup,
  type StoreClosingRes,
} from '@bolusi/schemas';

import type { HeldWorkControls, StaffControls, StaffWorkplaces } from '../../bootstrap/staff.js';

import { createDemoAuditLog } from './audit-demo.js';
import { createDemoMissedRepairs } from './missed-demo.js';

const MINUTE = 60 * 1000;

/** The demo's held work, read relative to `now`; answering clears it until the page reloads. */
export function createDemoHeldWork(
  now: number,
  wait: () => Promise<void> = () => Promise.resolve(),
): HeldWorkControls {
  const leftAt = now - 26 * 60 * MINUTE;
  const rolesChangedAt = now - 50 * MINUTE;
  let groups: readonly HeldWorkGroup[] = [
    {
      deviceId: '00000000-0000-4000-8000-0000000000d1',
      deviceName: 'HP Kasir Depan',
      userId: '00000000-0000-4000-8000-0000000000a1',
      userName: 'Selfina Ayomi',
      storeId: '00000000-0000-4000-8000-0000000000c1',
      leftAt,
      changes: [
        change(1, 'repair.ticket_opened', 'repair_ticket', leftAt - 190 * MINUTE, {
          subject: 'K7Q-0031',
        }),
        change(2, 'inventory.item_taken', 'inventory_item', leftAt - 150 * MINUTE, {
          subject: 'K7Q-0031',
          part: { name: 'LCD Samsung A14', qty: 1 },
        }),
        change(3, 'repair.work_started', 'repair_ticket', leftAt - 140 * MINUTE, {
          subject: 'K7Q-0031',
        }),
        change(4, 'money.payment_received', 'money_payment', leftAt - 35 * MINUTE, {
          subject: 'K7Q-0031',
          amount: 150_000,
        }),
        change(5, 'money.cash_moved', 'money_move', leftAt - 20 * MINUTE, {
          kind: 'expense',
          amount: 25_000,
        }),
      ],
    },
    {
      deviceId: '00000000-0000-4000-8000-0000000000d2',
      deviceName: 'Komputer Kasir',
      userId: '00000000-0000-4000-8000-0000000000a2',
      userName: 'Maria Kambu',
      storeId: '00000000-0000-4000-8000-0000000000c1',
      leftAt: rolesChangedAt,
      rolesChanged: true,
      changes: [
        change(6, 'sales.sale_recorded', 'sales_sale', rolesChangedAt - 12 * MINUTE, {
          amount: 85_000,
        }),
        change(7, 'money.payment_received', 'money_payment', rolesChangedAt - 12 * MINUTE, {
          amount: 85_000,
        }),
      ],
    },
  ];
  return {
    list: () => Promise.resolve(groups),
    decide: async (group, decision): Promise<HeldWorkDecided> => {
      await wait();
      const answered = groups.find(
        (g) =>
          g.deviceId === group.deviceId && g.userId === group.userId && g.storeId === group.storeId,
      );
      groups = groups.filter((g) => g !== answered);
      const count = answered?.changes.length ?? 0;
      return decision === 'accept'
        ? { accepted: count, declined: 0, refused: [] }
        : { accepted: 0, declined: count, refused: [] };
    },
  };
}

function change(
  n: number,
  type: string,
  entityType: string,
  at: number,
  details: Pick<HeldWorkGroup['changes'][number], 'subject' | 'part' | 'amount' | 'kind'> = {},
): HeldWorkGroup['changes'][number] {
  const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  return { id, type, entityType, entityId: id, at, ...details };
}

/** Manokwari is empty and ready to close, a store added here was never used, the rest are at work. */
function demoLeft(storeId: string): StoreClosingRes {
  const ready = storeId === 'st-demo-manokwari';
  const fresh = /^st-demo-\d+$/.test(storeId);
  const busy = !ready && !fresh;
  return {
    lastOpen: false,
    neverUsed: fresh,
    devices: busy ? 2 : 0,
    servisan: busy ? 14 : 0,
    bookings: busy ? 1 : 0,
    items: busy ? 126 : 0,
    transfers: busy ? 1 : 0,
    cash: busy ? 1_350_000 : 0,
    deposits: busy ? 250_000 : 0,
    refunds: 0,
    opnames: 0,
    approvals: busy ? 2 : 0,
    held: 0,
    orders: busy ? 1 : 0,
    returns: 0,
  };
}

/** The demo business's stores around `home`; changes last until the page reloads. */
export function createDemoStores(
  home: StoreName,
  wait: () => Promise<void> = () => Promise.resolve(),
): Pick<StaffControls, 'loadStores' | 'onAddStore' | 'onRenameStore' | 'storeClosing'> {
  let stores: readonly StoreName[] = [
    home,
    ...[
      { id: 'st-demo-jayapura', name: 'Toko Jayapura Abepura', kind: 'store' as const },
      { id: 'st-demo-manokwari', name: 'Toko Manokwari', kind: 'store' as const },
      { id: 'st-demo-gudang', name: 'Gudang Jakarta', kind: 'warehouse' as const },
      { id: 'st-demo-sorong', name: 'Toko Sorong Kota', kind: 'store' as const },
    ].filter((store) => store.name !== home.name),
  ];
  return {
    loadStores: () => Promise.resolve({ homeStoreId: home.id, stores }),
    onAddStore: async (name, kind) => {
      await wait();
      const storeId = `st-demo-${String(stores.length)}`;
      stores = [...stores, { id: storeId, name, kind }];
      return { storeId };
    },
    onRenameStore: async (storeId, name) => {
      await wait();
      if (!stores.some((store) => store.id === storeId)) throw new StaffAdminError('denied');
      stores = stores.map((store) => (store.id === storeId ? { ...store, name } : store));
    },
    storeClosing: {
      read: async (storeId) => {
        await wait();
        return demoLeft(storeId);
      },
      close: async (storeId, remove) => {
        await wait();
        stores = remove
          ? stores.filter((store) => store.id !== storeId)
          : stores.map((store) => (store.id === storeId ? { ...store, closed: true } : store));
        return { done: true, left: demoLeft(storeId) };
      },
      reopen: async (storeId) => {
        await wait();
        stores = stores.map((store) =>
          store.id === storeId ? { ...store, closed: false } : store,
        );
      },
    },
  };
}

/** The demo business's lock time: the usual one until changed. */
export function createDemoIdleLock(wait: () => Promise<void>): StaffControls['idleLock'] {
  let current = IDLE_LOCK_DEFAULT;
  return {
    read: () => Promise.resolve(current),
    set: async (seconds) => {
      await wait();
      current = seconds;
    },
  };
}

/** What someone of the demo's other stores still holds there, asked as they leave it. */
export function demoHeldElsewhere(userId: string): LeavingCheck['holds'] {
  return userId === 'u-demo-away-1'
    ? [
        {
          storeId: 'st-demo-jayapura',
          storeName: 'Toko Jayapura Abepura',
          servisan: 2,
          kasbon: 350_000,
          handedCash: 500_000,
        },
      ]
    : [];
}

/** Two people of the business's other stores, and who of `members` works where, kept in memory. */
export function createDemoWorkplaces(
  loadStores: StaffControls['loadStores'],
  members: () => StaffDirectory['members'],
  technicianRole = 'r-technician',
): {
  readonly read: () => Promise<StaffWorkplaces>;
  /** Apply a change of stores; the members here after it, or null when nobody came or went. */
  readonly move: (
    userId: string,
    storeIds: readonly string[] | undefined,
    keysOf: (roleIds: readonly string[]) => readonly string[],
  ) => StaffDirectory['members'] | null;
} {
  const at = new Map<string, readonly string[]>();
  let homeId = '';
  let away: readonly WorkplacePerson[] = [
    { id: 'u-demo-away-1', name: 'Melki Wonda', roleIds: [technicianRole], storeIds: [] },
    { id: 'u-demo-away-2', name: 'Novita Karubaba', roleIds: [technicianRole], storeIds: [] },
  ];
  const read = async (): Promise<StaffWorkplaces> => {
    const { homeStoreId, stores } = await loadStores();
    homeId = homeStoreId ?? '';
    const other = stores.find((store) => store.id !== homeId)?.id ?? homeId;
    const here = members()
      .filter((member) => member.active)
      .map(({ id, name, roleIds }) => ({ id, name, roleIds, storeIds: at.get(id) ?? [homeId] }));
    const elsewhere = away.map((one) => ({ ...one, storeIds: at.get(one.id) ?? [other] }));
    return { homeStoreId: homeId, stores, people: [...here, ...elsewhere] };
  };
  return {
    read,
    move: (userId, storeIds, keysOf) => {
      if (storeIds === undefined) return null;
      at.set(userId, storeIds);
      const here = members().find((member) => member.id === userId);
      const comes = away.find((one) => one.id === userId);
      if (here !== undefined && !storeIds.includes(homeId)) {
        away = [...away, { id: here.id, name: here.name, roleIds: here.roleIds, storeIds }];
        return members().filter((member) => member.id !== userId);
      }
      if (comes === undefined || !storeIds.includes(homeId)) return null;
      away = away.filter((one) => one.id !== userId);
      const { id, name, roleIds } = comes;
      const roleKeys = keysOf(roleIds);
      return [
        ...members(),
        { id, name, active: true, roleIds, roleKeys, owner: false, hasPin: true },
      ];
    },
  };
}

const NO_LIMITS = { priceDrop: 0, refund: 0, credit: 0, stockLoss: 0, advance: 0 };

const DEMO_ROLES: StaffDirectory['roles'] = [
  ...(['cashier', 'technician', 'manager', 'accountant'] as const).map((key) => ({
    id: `r-${key}`,
    key,
    custom: false,
    permissionIds: permissionsFor(new Set(PRESET_ROLE_ABILITIES[key])),
    ownerRole: false,
    limits:
      key === 'manager'
        ? { priceDrop: 50_000, refund: 30_000, credit: 100_000, stockLoss: 0, advance: 1_000_000 }
        : null,
  })),
  {
    id: 'r-store_owner',
    key: 'store_owner',
    custom: false,
    permissionIds: [],
    ownerRole: true,
    limits: null,
  },
];

/** The staff controls of a main owner over a directory in memory, kept as long as they are held. */
export function createDemoStaff({
  people,
  home,
  now,
  wait = () => Promise.resolve(),
  unsynced = [],
}: {
  readonly people: readonly {
    readonly userId: string;
    readonly name: string;
    /** The role catalog key they hold. */
    readonly roleKey: string;
  }[];
  readonly home: StoreName;
  readonly now: number;
  /** How long the server takes. */
  readonly wait?: (() => Promise<void>) | undefined;
  /** Store devices that may still hold the work of whoever is deactivated. */
  readonly unsynced?: readonly UnsyncedDevice[] | undefined;
}): StaffControls {
  let roles = DEMO_ROLES;
  let members: StaffDirectory['members'] = people.map(({ userId, name, roleKey }) => ({
    id: userId,
    name,
    active: true,
    roleKeys: [roleKey],
    roleIds: [`r-${roleKey}`],
    owner: roleKey.endsWith('owner'),
    hasPin: true,
  }));
  const stores = createDemoStores(home, wait);
  const places = createDemoWorkplaces(stores.loadStores, () => members);
  const webLogins = new Map<string, string>();
  const keysOf = (roleIds: readonly string[]): string[] =>
    roleIds.flatMap((id) => roles.find((role) => role.id === id)?.key ?? []);
  const changeMember = (
    userId: string,
    change: Partial<StaffDirectory['members'][number]>,
  ): void => {
    members = members.map((member) => (member.id === userId ? { ...member, ...change } : member));
  };
  return {
    tenantAdmin: true,
    load: () => Promise.resolve({ roles, members }),
    onCreate: async ({ name, roleIds }) => {
      await wait();
      const userId = `u-demo-${String(members.length)}`;
      members = [
        ...members,
        {
          id: userId,
          name,
          active: true,
          roleKeys: keysOf(roleIds),
          roleIds,
          owner: false,
          hasPin: false,
        },
      ];
      return { userId };
    },
    workplaces: places.read,
    onUpdate: async (userId, { name, roleIds, storeIds }) => {
      await wait();
      members = places.move(userId, storeIds, keysOf) ?? members;
      changeMember(userId, {
        ...(name === undefined ? {} : { name }),
        ...(roleIds === undefined ? {} : { roleIds, roleKeys: keysOf(roleIds) }),
      });
    },
    onSetActive: async (userId, active) => {
      await wait();
      changeMember(userId, { active });
    },
    idleLock: createDemoIdleLock(wait),
    missedRepairs: createDemoMissedRepairs(now, wait),
    beforeLeaving: (userId) =>
      Promise.resolve({ devices: unsynced, holds: demoHeldElsewhere(userId) }),
    heldWork: createDemoHeldWork(now, wait),
    auditLog: createDemoAuditLog(now, wait),
    webLogin: {
      read: async (userId) => {
        await wait();
        return webLogins.get(userId) ?? null;
      },
      set: async (userId, login) => {
        await wait();
        webLogins.set(userId, login);
      },
      clear: async (userId) => {
        await wait();
        webLogins.delete(userId);
      },
    },
    ...stores,
    canSetLimits: true,
    onSetLimits: async (roleId, limits) => {
      await wait();
      roles = roles.map((role) =>
        role.id === roleId
          ? { ...role, limits: { ...(role.limits ?? NO_LIMITS), ...limits } }
          : role,
      );
    },
    onCreateRole: async (name, copyFromRoleId) => {
      await wait();
      const source = roles.find((role) => role.id === copyFromRoleId);
      if (source === undefined) throw new StaffAdminError('denied');
      const roleId = `r-made-${String(roles.length)}`;
      const limits = source.limits === null ? null : NO_LIMITS;
      roles = [...roles, { ...source, id: roleId, key: name, custom: true, limits }];
      return { roleId };
    },
    onUpdateRole: async (roleId, { name, switchOn = [], switchOff = [], limited }) => {
      await wait();
      roles = roles.map((role) =>
        role.id !== roleId
          ? role
          : {
              ...role,
              ...(name === undefined ? {} : { key: name }),
              permissionIds:
                flipSwitches(role.permissionIds, { on: switchOn, off: switchOff }) ??
                role.permissionIds,
              ...(limited === undefined
                ? {}
                : { limits: limited ? (role.limits ?? NO_LIMITS) : null }),
            },
      );
      // A renamed role shows its new name on everyone holding it.
      members = members.map((member) => ({ ...member, roleKeys: keysOf(member.roleIds) }));
    },
    onDeleteRole: async (roleId) => {
      await wait();
      roles = roles.filter((role) => role.id !== roleId);
    },
  };
}
