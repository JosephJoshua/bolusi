/**
 * "Karyawan" in the visual harness: the real `StaffScreen` over an in-memory stand-in for the server,
 * so the browser can click through adding someone, the PIN hand-over that follows (the real
 * `StaffPinScreen`), editing, deactivating and reactivating. `offline` makes every change fail the
 * way it does with no connection.
 */
import {
  StaffAdminError,
  type StaffDirectory,
  type StaffMember,
  type StaffRole,
} from '@bolusi/core';
import type { StaffControls } from '@bolusi/device/bootstrap/staff';
import { createDemoAuditLog } from '@bolusi/device/models/staff/audit-demo';
import {
  createDemoHeldWork,
  createDemoIdleLock,
  createDemoStores,
  demoHeldElsewhere,
  createDemoWorkplaces,
} from '@bolusi/device/models/staff/demo';
import { useRef, useState } from 'react';

import { StaffPinScreen } from '../screens/pin/StaffPinScreen.js';
import { LimitsScreen } from '../screens/staff/LimitsScreen.js';
import { RolesScreen } from '../screens/staff/RolesScreen.js';
import { StaffScreen } from '../screens/staff/StaffScreen.js';
import { StoresScreen } from '../screens/staff/StoresScreen.js';
import { createDemoMissedRepairs } from '@bolusi/device/models/staff/missed-demo';
import { IdleLockScreen } from '../screens/settings/IdleLockScreen.js';
import { demoRepairRuntime } from '@bolusi/modules/repair/demo';
import {
  moneyRuntimeOf,
  PracticeProgress,
  RepairRuntimeProvider,
} from '@bolusi/modules/repair/screens';
import { flipSwitches, PRESET_ROLE_ABILITIES, permissionsFor } from '@bolusi/modules/roles';

const ROLES: readonly StaffRole[] = [
  {
    id: 'r-cashier',
    key: 'cashier',
    custom: false,
    permissionIds: permissionsFor(new Set(PRESET_ROLE_ABILITIES.cashier)),
    ownerRole: false,
    limits: null,
  },
  {
    id: 'r-tech',
    key: 'technician',
    custom: false,
    permissionIds: permissionsFor(new Set(PRESET_ROLE_ABILITIES.technician)),
    ownerRole: false,
    limits: null,
  },
  {
    id: 'r-manager',
    key: 'manager',
    custom: false,
    permissionIds: permissionsFor(new Set(PRESET_ROLE_ABILITIES.manager)),
    ownerRole: false,
    limits: { priceDrop: 50_000, refund: 0, credit: 100_000, stockLoss: 0, advance: 1_000_000 },
  },
  {
    id: 'r-store',
    key: 'store_owner',
    custom: false,
    permissionIds: [],
    ownerRole: true,
    limits: null,
  },
];

const KEY_BY_ID: Record<string, string> = {
  'r-cashier': 'cashier',
  'r-tech': 'technician',
  'r-manager': 'manager',
  'r-store': 'store_owner',
  'r-main': 'main_owner',
};

function member(
  id: string,
  name: string,
  roleIds: readonly string[],
  over: Partial<StaffMember> = {},
): StaffMember {
  return {
    id,
    name,
    active: true,
    roleIds,
    roleKeys: roleIds.map((roleId) => KEY_BY_ID[roleId] ?? roleId),
    owner: roleIds.includes('r-store') || roleIds.includes('r-main'),
    hasPin: true,
    ...over,
  };
}

export const STAFF_ACTOR = 'u-andi';

/** A small store: the owner, a cashier who also repairs, a technician, someone without a PIN yet,
 *  the main owner, and one person who left. */
export const STAFF_DEMO: readonly StaffMember[] = [
  member(STAFF_ACTOR, 'Andi Pratama', ['r-store']),
  member('u-ocep', 'Ocep Wanggai', ['r-main']),
  member('u-yohanis', 'Yohanis Mandowen', ['r-cashier', 'r-tech']),
  member('u-maria', 'Maria Kogoya', ['r-tech']),
  member('u-daniel', 'Daniel Rumaropen', ['r-manager']),
  member('u-petrus', 'Petrus Yikwa', ['r-cashier'], { hasPin: false }),
  member('u-selfina', 'Selfina Ayomi', ['r-cashier'], { active: false, hasPin: false }),
];

/**
 * An owner's staff controls in the app harness (`?held=1`): the small store, changes that only
 * wait, and a former cashier's changes waiting in Perlu dicek.
 */
export function heldWorkStaff(now: number): StaffControls {
  const wait = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 400));
  const stores = createDemoStores({ id: 's-demo', name: 'Toko Sorong Kota', kind: 'store' }, wait);
  return {
    tenantAdmin: false,
    workplaces: createDemoWorkplaces(stores.loadStores, () => STAFF_DEMO, 'r-tech').read,
    load: () => Promise.resolve({ roles: ROLES, members: STAFF_DEMO }),
    onCreate: () => wait().then(() => ({ userId: 'u-new' })),
    onUpdate: wait,
    onSetActive: wait,
    canSetLimits: false,
    onSetLimits: wait,
    onCreateRole: () => wait().then(() => ({ roleId: 'r-new' })),
    onUpdateRole: wait,
    onDeleteRole: wait,
    beforeLeaving: () => Promise.resolve({ devices: [], holds: [] }),
    idleLock: createDemoIdleLock(wait),
    missedRepairs: createDemoMissedRepairs(now, wait),
    heldWork: createDemoHeldWork(now, wait),
    auditLog: createDemoAuditLog(now, wait),
    webLogin: {
      read: () => Promise.resolve(null),
      set: () => Promise.resolve(),
      clear: () => Promise.resolve(),
    },
    ...stores,
  };
}

/** An owner's staff controls before a store's first day (`?new=1`): its Manajer still at Rp 0. */
export function newStoreStaff(now: number): StaffControls {
  const roles = ROLES.map((role) =>
    role.limits === null
      ? role
      : { ...role, limits: { priceDrop: 0, refund: 0, credit: 0, stockLoss: 0, advance: 0 } },
  );
  const staff = heldWorkStaff(now);
  return {
    ...staff,
    load: () => Promise.resolve({ roles, members: STAFF_DEMO }),
    canSetLimits: true,
    heldWork: { ...staff.heldWork, list: () => Promise.resolve([]) },
  };
}

/** The demo's web sign-ins, kept while the page is open. */
const webLogins = new Map<string, string>();

/** A busy store with long names, for the list at realistic volume. */
export const STAFF_MANY: readonly StaffMember[] = [
  ...STAFF_DEMO,
  ...[
    'Ester Mandowen',
    'Agustinus Wenda',
    'Fransiska Rumbiak',
    'Kristian Tabuni',
    'Natalia Wamafma Rumbekwan',
    'Lukas Enembe',
    'Fransiskus Xaverius Kambuaya',
    'Debora Sawaki',
  ].map((name, index) =>
    member(`u-many-${String(index)}`, name, index % 3 === 0 ? ['r-tech'] : ['r-cashier'], {
      hasPin: index !== 4,
    }),
  ),
];

function sortMembers(members: readonly StaffMember[]): readonly StaffMember[] {
  return [...members].sort((a, b) =>
    a.active !== b.active ? (a.active ? -1 : 1) : a.name.localeCompare(b.name),
  );
}

/** The counter computer that has not synced since this morning (`unsynced`). */
const UNSYNCED_PC = [
  {
    id: 'd-pc',
    storeId: 's-demo',
    name: 'Komputer kasir',
    lastContactAt: new Date(2026, 11, 9, 8, 12).getTime(),
  },
];

export function StaffDemo({
  members,
  tenantAdmin = false,
  offline = false,
  unsynced = false,
  unreachable = false,
}: {
  readonly members: readonly StaffMember[];
  readonly tenantAdmin?: boolean;
  readonly offline?: boolean;
  /** No connection as the screen opens: its first read fails, as a real phone's would. */
  readonly unreachable?: boolean;
  /** A store device holds work not yet synced, so deactivating someone warns about it. */
  readonly unsynced?: boolean;
}): React.JSX.Element {
  const [directory, setDirectory] = useState<StaffDirectory>({
    roles: ROLES,
    members: sortMembers(members),
  });
  const [pinFor, setPinFor] = useState<string | null>(null);
  // The latest directory for the screen's re-read after a change, ahead of React's next render.
  const [practised] = useState(() => demoRepairRuntime('owner'));
  const latest = useRef(directory);
  const change = (next: (members: readonly StaffMember[]) => readonly StaffMember[]): void => {
    latest.current = { ...latest.current, members: sortMembers(next(latest.current.members)) };
    setDirectory(latest.current);
  };
  const [places] = useState(() =>
    createDemoWorkplaces(
      createDemoStores({ id: 's-demo', name: 'Toko Sorong Kota', kind: 'store' }).loadStores,
      () => latest.current.members,
      'r-tech',
    ),
  );
  const server = async (): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    if (offline) throw new StaffAdminError('offline');
  };

  if (pinFor !== null) {
    return (
      <StaffPinScreen
        canUnlock
        canReset
        loading={false}
        error={null}
        users={directory.members
          .filter((m) => m.active)
          .map((m) => ({
            id: m.id,
            name: m.name,
            roleKeys: m.roleKeys,
            lockedOut: false,
            needsFirstPin: !m.hasPin,
          }))}
        actorUserId={STAFF_ACTOR}
        onClearLockout={() => Promise.resolve()}
        onResetPin={(userId) => {
          change((all) => all.map((m) => (m.id === userId ? { ...m, hasPin: true } : m)));
          return Promise.resolve();
        }}
        onReload={() => undefined}
        startWith={pinFor}
        onClose={() => setPinFor(null)}
      />
    );
  }

  return (
    <StaffScreen
      actor={{ userId: STAFF_ACTOR, tenantAdmin }}
      load={
        unreachable
          ? () => Promise.reject(new StaffAdminError('offline'))
          : () => Promise.resolve(latest.current)
      }
      onCreate={async (draft) => {
        await server();
        const id = `u-new-${String(latest.current.members.length)}`;
        change((all) => [...all, member(id, draft.name, draft.roleIds, { hasPin: false })]);
        return { userId: id };
      }}
      onUpdate={async (userId, edit) => {
        await server();
        change((all) =>
          (
            places.move(userId, edit.storeIds, (ids) => ids.map((id) => KEY_BY_ID[id] ?? id)) ?? all
          ).map((m) =>
            m.id === userId
              ? member(m.id, edit.name ?? m.name, edit.roleIds ?? m.roleIds, {
                  hasPin: m.hasPin,
                })
              : m,
          ),
        );
      }}
      onSetActive={async (userId, active) => {
        await server();
        change((all) => all.map((m) => (m.id === userId ? { ...m, active } : m)));
      }}
      workplaces={
        offline || unreachable ? () => Promise.reject(new StaffAdminError('offline')) : places.read
      }
      onMakePin={setPinFor}
      practiceOf={(userId, name, ask) => (
        <RepairRuntimeProvider runtime={practised}>
          <PracticeProgress userId={userId} name={name} ask={ask} />
        </RepairRuntimeProvider>
      )}
      webLogin={{
        read: (userId) => Promise.resolve(webLogins.get(userId) ?? null),
        set: async (userId, login) => {
          await server();
          webLogins.set(userId, login);
        },
        clear: async (userId) => {
          await server();
          webLogins.delete(userId);
        },
      }}
      beforeLeaving={(userId) =>
        Promise.resolve({
          devices: unsynced ? UNSYNCED_PC : [],
          holds: demoHeldElsewhere(userId),
        })
      }
      holds={() =>
        Promise.resolve(
          unsynced
            ? { servisan: 3, kasbon: 350_000, handedCash: 320_000 }
            : { servisan: 0, kasbon: 0, handedCash: 0 },
        )
      }
      onClose={() => undefined}
    />
  );
}

/**
 * "Batas wewenang" in the visual harness: the real `LimitsScreen` over the same in-memory server.
 * `extraRole` adds a second limited role, for the list a business with custom roles sees.
 */
export function LimitsDemo({
  offline = false,
  extraRole = false,
  unreachable = false,
}: {
  readonly offline?: boolean;
  readonly extraRole?: boolean;
  /** No connection as the screen opens: its first read fails, as a real phone's would. */
  readonly unreachable?: boolean;
}): React.JSX.Element {
  const [money] = useState(() => moneyRuntimeOf(demoRepairRuntime('owner'), () => null));
  const latest = useRef<StaffDirectory>({
    roles: extraRole
      ? [
          ...ROLES,
          {
            id: 'r-senior',
            key: 'Kasir senior',
            custom: true,
            permissionIds: permissionsFor(
              new Set([...PRESET_ROLE_ABILITIES.cashier, 'repairDiscount']),
            ),
            ownerRole: false,
            limits: { priceDrop: 25_000, refund: 0, credit: 0, stockLoss: 0, advance: 0 },
          },
        ]
      : ROLES,
    members: sortMembers(STAFF_DEMO),
  });
  return (
    <LimitsScreen
      actor={{ userId: STAFF_ACTOR, tenantAdmin: false }}
      money={money}
      load={
        unreachable
          ? () => Promise.reject(new StaffAdminError('offline'))
          : () => Promise.resolve(latest.current)
      }
      onSave={async (roleId, limits) => {
        await new Promise((resolve) => setTimeout(resolve, 600));
        if (offline) throw new StaffAdminError('offline');
        latest.current = {
          ...latest.current,
          roles: latest.current.roles.map((role) =>
            role.id === roleId && role.limits !== null
              ? { ...role, limits: { ...role.limits, ...limits } }
              : role,
          ),
        };
      }}
      onClose={() => undefined}
    />
  );
}

/**
 * "Tugas karyawan" in the visual harness: the real `RolesScreen` over an in-memory stand-in for the
 * server, with one made role ("Kasir senior") held by nobody, so it can be deleted.
 */
export function RolesDemo({
  offline = false,
  unreachable = false,
}: {
  readonly offline?: boolean;
  /** No connection as the screen opens: its first read fails, as a real phone's would. */
  readonly unreachable?: boolean;
}): React.JSX.Element {
  const latest = useRef<StaffDirectory>({
    roles: [
      ...ROLES.slice(0, 3),
      {
        id: 'r-senior',
        key: 'Kasir senior',
        custom: true,
        permissionIds: permissionsFor(
          new Set([...PRESET_ROLE_ABILITIES.cashier, 'repairDiscount']),
        ),
        ownerRole: false,
        limits: { priceDrop: 0, refund: 0, credit: 0, stockLoss: 0, advance: 0 },
      },
      ...ROLES.slice(3),
    ],
    members: sortMembers(STAFF_DEMO),
  });
  const server = async (): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    if (offline) throw new StaffAdminError('offline');
  };
  return (
    <RolesScreen
      load={
        unreachable
          ? () => Promise.reject(new StaffAdminError('offline'))
          : () => Promise.resolve(latest.current)
      }
      onCreate={async (name, copyFromRoleId) => {
        await server();
        const source = latest.current.roles.find((role) => role.id === copyFromRoleId)!;
        const roleId = `r-made-${String(latest.current.roles.length)}`;
        latest.current = {
          ...latest.current,
          roles: [...latest.current.roles, { ...source, id: roleId, key: name, custom: true }],
        };
        return { roleId };
      }}
      onUpdate={async (roleId, change) => {
        await server();
        latest.current = {
          ...latest.current,
          roles: latest.current.roles.map((role) =>
            role.id !== roleId
              ? role
              : {
                  ...role,
                  ...(change.name === undefined ? {} : { key: change.name }),
                  permissionIds:
                    flipSwitches(role.permissionIds, {
                      on: change.switchOn ?? [],
                      off: change.switchOff ?? [],
                    }) ?? role.permissionIds,
                  ...(change.limited === undefined
                    ? {}
                    : {
                        limits: change.limited
                          ? { priceDrop: 0, refund: 0, credit: 0, stockLoss: 0, advance: 0 }
                          : null,
                      }),
                },
          ),
        };
      }}
      onDelete={async (roleId) => {
        await server();
        latest.current = {
          ...latest.current,
          roles: latest.current.roles.filter((role) => role.id !== roleId),
        };
      }}
      onClose={() => undefined}
    />
  );
}

/** "Kunci layar otomatis" for the main owner; offline refuses the change. */
export function IdleLockDemo({
  offline = false,
}: {
  readonly offline?: boolean;
}): React.JSX.Element {
  const [controls] = useState(() =>
    createDemoIdleLock(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      if (offline) throw new StaffAdminError('offline');
    }),
  );
  return <IdleLockScreen controls={controls} onClose={() => undefined} />;
}

/** "Toko & Gudang" for the main owner: the business's stores; offline refuses saving. */
export function StoresDemo({
  offline = false,
  unreachable = false,
}: {
  readonly offline?: boolean;
  /** No connection as the screen opens: its first read fails, as a real phone's would. */
  readonly unreachable?: boolean;
}): React.JSX.Element {
  const [stores] = useState(() =>
    createDemoStores({ id: 's-demo', name: 'Toko Sorong Kota', kind: 'store' }, async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      if (offline) throw new StaffAdminError('offline');
    }),
  );
  return (
    <StoresScreen
      load={unreachable ? () => Promise.reject(new StaffAdminError('offline')) : stores.loadStores}
      onAdd={stores.onAddStore}
      onRename={stores.onRenameStore}
      closing={stores.storeClosing}
      onClose={() => undefined}
    />
  );
}
