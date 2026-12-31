// Composes "Karyawan" (owner decision 2026-10-27): the server calls of `StaffAdminPort`, made as the
// signed-in owner for this device's store, each followed by a directory refresh so the screen reads
// the server's answer, not a guess. NODE-SAFE: core types and injected functions only.
import {
  StaffAdminError,
  type BusinessStores,
  type LimitAmounts,
  type StaffAdminPort,
  type StaffDirectory,
  type StaffDraft,
  type LeavingCheck,
  type Workplaces,
} from '@bolusi/core';
import type { MissedRepairControls } from '@bolusi/modules/repair';
import type {
  CloseStoreRes,
  StoreClosingRes,
  AuditPage,
  AuditQuery,
  HeldWorkDecided,
  HeldWorkGroup,
  StoreKind,
} from '@bolusi/schemas';

/** What "Karyawan" needs from the composition root: reads and server-backed changes. */
export interface StaffControls {
  /** The signed-in user is a main owner (may make and manage owners). */
  readonly tenantAdmin: boolean;
  readonly load: () => Promise<StaffDirectory>;
  /** Each resolves once the server applied the change and this phone's directory caught up;
   *  each REJECTS with a `StaffAdminError`. */
  readonly onCreate: (draft: StaffDraft) => Promise<{ readonly userId: string }>;
  readonly onUpdate: (userId: string, change: StaffChange) => Promise<void>;
  /** Where people work, for moving them; null in a business with one store. */
  readonly workplaces: () => Promise<StaffWorkplaces | null>;
  readonly onSetActive: (userId: string, active: boolean) => Promise<void>;
  /** The signed-in user may set limited roles' amounts at this store (`auth.limit_manage`). */
  readonly canSetLimits: boolean;
  /** Sets the amounts named; the others stay as the server has them. */
  readonly onSetLimits: (roleId: string, limits: Partial<LimitAmounts>) => Promise<void>;
  /** The role editor, for the main owner ({@link tenantAdmin}) only. */
  readonly onCreateRole: (
    name: string,
    copyFromRoleId: string,
  ) => Promise<{ readonly roleId: string }>;
  readonly onUpdateRole: (roleId: string, change: RoleChange) => Promise<void>;
  readonly onDeleteRole: (roleId: string) => Promise<void>;
  /** "Toko & Gudang", for the main owner ({@link tenantAdmin}) only: the business's stores. */
  readonly loadStores: () => Promise<BusinessStores>;
  readonly onAddStore: (name: string, kind: StoreKind) => Promise<{ readonly storeId: string }>;
  readonly onRenameStore: (storeId: string, name: string) => Promise<void>;
  /** "Tutup toko", for the main owner ({@link tenantAdmin}) only. */
  readonly storeClosing: StoreClosingControls;
  /** "Kunci layar otomatis", for the main owner ({@link tenantAdmin}) only. */
  readonly idleLock: IdleLockControls;
  /** "Servisan tanpa nota", for the main owner ({@link tenantAdmin}) only. */
  readonly missedRepairs: MissedRepairControls;
  /** Before someone leaves a store: devices that may hold their unsent work, and what they hold. */
  readonly beforeLeaving: (userId: string) => Promise<LeavingCheck>;
  /** Work of people who have since left, waiting in Perlu dicek, and the owner's answer to it. */
  readonly heldWork: HeldWorkControls;
  /** Someone's sign-in for the web app: read it, give one, or take it away. */
  readonly webLogin: WebLoginControls;
  /** "Riwayat perubahan": one page of who changed what and when, read live from the server. */
  readonly auditLog: (query: AuditQuery) => Promise<AuditPage>;
}

/** Closing a store: each REJECTS with a `StaffAdminError`. */
export interface StoreClosingControls {
  /** What is still there, counted by the server now. */
  readonly read: (storeId: string) => Promise<StoreClosingRes>;
  /** Closes it, or with `remove` takes away one never used; not `done` says what is left. */
  readonly close: (storeId: string, remove: boolean) => Promise<CloseStoreRes>;
  readonly reopen: (storeId: string) => Promise<void>;
}

/** How long every store's devices wait unused before they ask for a PIN again. */
export interface IdleLockControls {
  /** In seconds, as this device last heard it. */
  readonly read: () => Promise<number>;
  /** REJECTS with a `StaffAdminError`. */
  readonly set: (seconds: number) => Promise<void>;
}

/** "Akses web" (owner decision 2026-12-13): a Manajer's or bookkeeper's sign-in for the web app. */
export interface WebLoginControls {
  /** Their account name, or null when they have no web sign-in. */
  readonly read: (userId: string) => Promise<string | null>;
  /** Give one (or a new password). REJECTS with a `WebLoginError`. */
  readonly set: (userId: string, loginIdentifier: string, password: string) => Promise<void>;
  /** Take it away; the browsers it opened are blocked. */
  readonly clear: (userId: string) => Promise<void>;
}

/** Perlu dicek's "Catatan tertahan": the server's list, and taking in or turning down. */
export interface HeldWorkControls {
  readonly list: () => Promise<readonly HeldWorkGroup[]>;
  readonly decide: (
    group: Pick<HeldWorkGroup, 'deviceId' | 'userId' | 'storeId'>,
    decision: 'accept' | 'decline',
  ) => Promise<HeldWorkDecided>;
}

/** What changed about a person; anything left out stays. */
export interface StaffChange {
  readonly name?: string;
  readonly roleIds?: readonly string[];
  /** Every store they work at from now on. */
  readonly storeIds?: readonly string[];
}

/** Where people work, read live, and which store this device is at. */
export interface StaffWorkplaces extends Workplaces {
  readonly homeStoreId: string;
}

/** What the role editor changes about a role; anything left out stays. */
export interface RoleChange {
  readonly name?: string;
  /** The switches flipped (@bolusi/modules role-abilities ids), merged by the server. */
  readonly switchOn?: readonly string[];
  readonly switchOff?: readonly string[];
  readonly limited?: boolean;
}

export interface StaffControlsDeps {
  readonly port: StaffAdminPort;
  readonly tenantAdmin: boolean;
  readonly canSetLimits: boolean;
  readonly load: () => Promise<StaffDirectory>;
  readonly loadStores: () => Promise<BusinessStores>;
  readonly loadIdleLock: () => Promise<number>;
  /** The signed-in owner and this device's store; null with no session. */
  readonly context: () => { readonly actingUserId: string; readonly storeId: string } | null;
  /**
   * Pull the server's directory into this device (the sync client's `refreshDirectory`). Never rejects in a way that undoes the change: the server already has it.
   */
  readonly refreshDirectory: () => Promise<void>;
}

export function createStaffControls(deps: StaffControlsDeps): StaffControls {
  const context = (): { readonly actingUserId: string; readonly storeId: string } => {
    const current = deps.context();
    // Unreachable from the screen (it is behind a session), so never sent anonymously.
    if (current === null) throw new StaffAdminError('denied');
    return current;
  };
  const thenRefresh = async <T>(change: Promise<T>): Promise<T> => {
    const result = await change;
    await deps.refreshDirectory().catch(() => undefined);
    return result;
  };

  return {
    tenantAdmin: deps.tenantAdmin,
    load: deps.load,
    onCreate: async (draft) => {
      const { actingUserId, storeId } = context();
      return thenRefresh(
        deps.port.create({ actingUserId, storeId, name: draft.name, roleIds: draft.roleIds }),
      );
    },
    onUpdate: async (userId, change) =>
      thenRefresh(deps.port.update({ actingUserId: context().actingUserId, userId, ...change })),
    workplaces: async () => {
      const { actingUserId, storeId } = context();
      if ((await deps.loadStores()).stores.length < 2) return null;
      return { ...(await deps.port.workplaces({ actingUserId })), homeStoreId: storeId };
    },
    onSetActive: async (userId, active) =>
      thenRefresh(deps.port.setActive({ actingUserId: context().actingUserId, userId, active })),
    canSetLimits: deps.canSetLimits,
    onSetLimits: async (roleId, limits) => {
      const { actingUserId, storeId } = context();
      return thenRefresh(deps.port.setLimits({ actingUserId, storeId, roleId, limits }));
    },
    onCreateRole: async (name, copyFromRoleId) =>
      thenRefresh(
        deps.port.createRole({ actingUserId: context().actingUserId, name, copyFromRoleId }),
      ),
    onUpdateRole: async (roleId, change) =>
      thenRefresh(
        deps.port.updateRole({ actingUserId: context().actingUserId, roleId, ...change }),
      ),
    onDeleteRole: async (roleId) =>
      thenRefresh(deps.port.deleteRole({ actingUserId: context().actingUserId, roleId })),
    loadStores: deps.loadStores,
    onAddStore: async (name, kind) =>
      thenRefresh(deps.port.addStore({ actingUserId: context().actingUserId, name, kind })),
    onRenameStore: async (storeId, name) =>
      thenRefresh(deps.port.renameStore({ actingUserId: context().actingUserId, storeId, name })),
    storeClosing: {
      read: async (storeId) =>
        deps.port.storeClosing({ actingUserId: context().actingUserId, storeId }),
      close: async (storeId, remove) =>
        thenRefresh(
          deps.port.closeStore({ actingUserId: context().actingUserId, storeId, remove }),
        ),
      reopen: async (storeId) =>
        thenRefresh(deps.port.reopenStore({ actingUserId: context().actingUserId, storeId })),
    },
    idleLock: {
      read: deps.loadIdleLock,
      set: async (seconds) =>
        thenRefresh(deps.port.setIdleLock({ actingUserId: context().actingUserId, seconds })),
    },
    missedRepairs: {
      read: async () => deps.port.missedRepairs({ actingUserId: context().actingUserId }),
      photo: async (itemId) =>
        deps.port.missedRepairPhoto({ actingUserId: context().actingUserId, itemId }),
      decide: async (itemId, verdict) =>
        deps.port.decideMissedRepair({ actingUserId: context().actingUserId, itemId, verdict }),
      link: async (storeId, replace) =>
        deps.port.reportLink({ actingUserId: context().actingUserId, storeId, replace }),
    },
    beforeLeaving: async (userId) =>
      deps.port.beforeLeaving({ actingUserId: context().actingUserId, userId }),
    webLogin: {
      read: async (userId) =>
        (await deps.port.webLogin({ actingUserId: context().actingUserId, userId }))
          .loginIdentifier,
      set: async (userId, loginIdentifier, password) =>
        deps.port.setWebLogin({
          actingUserId: context().actingUserId,
          userId,
          loginIdentifier,
          password,
        }),
      clear: async (userId) =>
        deps.port.clearWebLogin({ actingUserId: context().actingUserId, userId }),
    },
    auditLog: async (query) => deps.port.auditLog({ actingUserId: context().actingUserId, query }),
    heldWork: {
      list: async () => deps.port.heldWork({ actingUserId: context().actingUserId }),
      // Taken-in changes arrive by sync like any other; the server pokes the store's devices.
      decide: async (group, decision) =>
        deps.port.decideHeldWork({
          actingUserId: context().actingUserId,
          deviceId: group.deviceId,
          userId: group.userId,
          storeId: group.storeId,
          decision,
        }),
    },
  };
}
