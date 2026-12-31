/**
 * Staff management (owner decision 2026-10-27): an owner adds the people of their store, renames
 * them, changes their roles, and deactivates or reactivates them.
 *
 * ONLINE ONLY. The server owns who works here (it checks the owner's rights, keeps the last main
 * owner, and tells every device), so each change is a call through {@link StaffAdminPort}, and this
 * device sees the result when its next bundle refresh rewrites the directory mirrors. Nothing here
 * writes the mirrors itself.
 *
 * Platform-free so the phone and the counter PC offer the same choices. The server enforces the same
 * rules again (apps/server routes/users.ts): these only decide what to offer.
 */
import type {
  CloseStoreRes,
  StoreClosingRes,
  AuditPage,
  AuditQuery,
  HeldWorkDecided,
  HeldWorkDecision,
  HeldWorkGroup,
  MissedRepairVerdict,
  MissedRepairs,
  StoreKind,
} from '@bolusi/schemas';
import { sql, type Kysely } from 'kysely';

import { parseLimitAmounts, type LimitAmounts } from '../authz/limits.js';
import { STORE_ID_META_KEY } from '../authz/directory.js';
import { needsApprovalPin } from '../module/op-rules.js';
import { AUTH_PERMISSION } from './operations.js';
import type { CanonicalRef, PinVerifierMaterial } from './verifier.js';
import {
  holdsMainOwnerRole,
  PIN_HOLDERS_META_KEY,
  readMeta,
  readOtherStores,
  readStores,
  type StoreName,
} from './repo.js';

/**
 * The preset roles an owner picks from, in the order they are offered. Made roles follow. "Karyawan"
 * starts with notes only: a base the main owner fills in the role editor.
 */
export const STAFF_ROLE_KEYS = [
  'cashier',
  'technician',
  'manager',
  'accountant',
  'staff',
  'store_owner',
] as const;
export type StaffRoleKey = (typeof STAFF_ROLE_KEYS)[number];

export interface StaffRole {
  readonly id: string;
  /** `roles_directory.name`: a preset's key, or a made role's own name (`translateRoleKey`). */
  readonly key: string;
  /** Made in the role editor (not a preset): it can be renamed, and deleted while nobody holds it. */
  readonly custom: boolean;
  /** What the role may do, as permission ids. */
  readonly permissionIds: readonly string[];
  /** An owner role (power over other accounts): only a main owner may hand it out. */
  readonly ownerRole: boolean;
  /** A limited role's amounts at this store (unreadable amounts read as Rp 0); null when free of
   *  limits. */
  readonly limits: LimitAmounts | null;
}

export interface StaffMember {
  readonly id: string;
  readonly name: string;
  readonly active: boolean;
  /** Every role the person holds here, by `roles_directory.name` (`role.<key>.name` copy). */
  readonly roleKeys: readonly string[];
  /** The ids of those roles, for the edit form's starting choice. */
  readonly roleIds: readonly string[];
  /** Holds an owner role (see {@link OWNER_POWER_PERMISSIONS}). */
  readonly owner: boolean;
  /** Has a PIN on this device; a new person has none until "PIN karyawan" makes one. */
  readonly hasPin: boolean;
  /** They work at other stores too; absent for someone of this store only. */
  readonly elsewhere?:
    | {
        /** Those stores, by name. */
        readonly stores: readonly string[];
        /** Who may change people at every one of them; a main owner always may. */
        readonly managers: readonly string[];
      }
    | undefined;
}

export interface StaffDirectory {
  /** The pickable roles this tenant has: the presets in {@link STAFF_ROLE_KEYS} order, then the
   *  made ones by name. */
  readonly roles: readonly StaffRole[];
  /** Everyone in this store's directory, active first, then by name. */
  readonly members: readonly StaffMember[];
}

interface RoleRow {
  readonly id: string;
  readonly name: string;
  readonly scopeType: string;
  readonly isSystemDefault: number | boolean;
  readonly permissionIds: string | readonly unknown[];
  readonly limits: string | null;
}

function permissionIdsOf(role: Pick<RoleRow, 'permissionIds'>): readonly string[] {
  const parsed: unknown =
    typeof role.permissionIds === 'string' ? JSON.parse(role.permissionIds) : role.permissionIds;
  return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
}

/**
 * The permissions that give power over other people's accounts. A role holding any of them, or any
 * tenant-wide role, is an OWNER role: only a main owner may grant it or manage its holders. The
 * server applies the same list (routes/users.ts), so a custom role cannot slip a store owner's
 * peer past the rule by leaving out `user_create`.
 */
export const OWNER_POWER_PERMISSIONS: readonly string[] = [
  AUTH_PERMISSION.userCreate,
  AUTH_PERMISSION.userEdit,
  AUTH_PERMISSION.userDeactivate,
  AUTH_PERMISSION.userResetPin,
  AUTH_PERMISSION.roleManage,
];

/** Whether a role is an owner role: tenant-wide, or holding power over other people's accounts. */
export function isOwnerRoleOf(scopeType: string, permissionIds: readonly string[]): boolean {
  if (scopeType === 'tenant') return true;
  return permissionIds.some((id) => OWNER_POWER_PERMISSIONS.includes(id));
}

function isOwnerRole(role: Pick<RoleRow, 'scopeType' | 'permissionIds'>): boolean {
  return isOwnerRoleOf(role.scopeType, permissionIdsOf(role));
}

function staffRoleOf(row: RoleRow): StaffRole {
  return {
    id: row.id,
    key: row.name,
    custom: !row.isSystemDefault,
    permissionIds: permissionIdsOf(row),
    ownerRole: isOwnerRole(row),
    limits: limitsOf(row.limits),
  };
}

/**
 * Whether this person holds an owner role in this device's directory: tenant-wide, at this store,
 * or at another store (the bundle carries owner-role grants at every store, since the server counts
 * them all).
 */
export async function holdsOwnerRole<DB>(db: Kysely<DB>, userId: string): Promise<boolean> {
  const held = await sql<Pick<RoleRow, 'scopeType' | 'permissionIds'>>`
    SELECT rd.scope_type AS "scopeType", rd.permission_ids AS "permissionIds"
    FROM user_roles_directory urd JOIN roles_directory rd ON rd.id = urd.role_id
    WHERE urd.user_id = ${userId}
  `.execute(db);
  return held.rows.some(isOwnerRole);
}

/**
 * Which stores this person owns, as this device's directory says (it carries owner grants at every
 * store): a test for one store, true for all of them for an owner of the whole business.
 */
export async function readOwnedStores<DB>(
  db: Kysely<DB>,
  userId: string,
): Promise<(storeId: string | null) => boolean> {
  const held = await sql<Pick<RoleRow, 'scopeType' | 'permissionIds'> & { storeId: string | null }>`
    SELECT rd.scope_type AS "scopeType", rd.permission_ids AS "permissionIds",
      urd.store_id AS "storeId"
    FROM user_roles_directory urd JOIN roles_directory rd ON rd.id = urd.role_id
    WHERE urd.user_id = ${userId}
  `.execute(db);
  const owned = held.rows.filter(isOwnerRole);
  const everywhere = owned.some((grant) => grant.storeId === null);
  const at = new Set(owned.map((grant) => grant.storeId));
  return (storeId) => everywhere || (storeId !== null && at.has(storeId));
}

/**
 * The other stores this person may visit from this device (a store visit, owner decision
 * 2026-12-09): every store of the business for a tenant-wide owner, else each store where they hold
 * an owner role. Owners only: the device's directory carries a person's owner grants at every store
 * (and only those), so their decisions there are judged here as the server judges them. In the
 * business's order, closed ones last; never the device's own store.
 */
export async function readVisitableStores<DB>(
  db: Kysely<DB>,
  userId: string,
): Promise<readonly StoreName[]> {
  const owns = await readOwnedStores(db, userId);
  const [home, stores] = await Promise.all([readMeta(db, STORE_ID_META_KEY), readStores(db)]);
  const others = stores.filter((store) => store.id !== home && owns(store.id));
  return [
    ...others.filter((store) => store.closed !== true),
    ...others.filter((store) => store.closed === true),
  ];
}

/** Every store of the business, as this device last heard from the server, and which one it is at. */
export interface BusinessStores {
  readonly homeStoreId: string | null;
  readonly stores: readonly StoreName[];
}

export async function readBusinessStores<DB>(db: Kysely<DB>): Promise<BusinessStores> {
  const [home, stores] = await Promise.all([readMeta(db, STORE_ID_META_KEY), readStores(db)]);
  return { homeStoreId: home, stores };
}

/**
 * May this actor reset or unlock this person's PIN as far as owner powers go? An owner's PIN is the
 * main owner's to manage: handing it over hands over the account, so a store owner manages the
 * PINs of cashiers, technicians and managers, never a peer owner's or the main owner's. The PIN
 * commands check it before they run, the screens use it to decide what to offer, and the server
 * applies the same rule (apps/server auth/permissions.ts `mayManageOwnerPin`).
 */
export async function mayManageOwnerPin<DB>(
  db: Kysely<DB>,
  actorUserId: string,
  targetUserId: string,
): Promise<boolean> {
  return !(await holdsOwnerRole(db, targetUserId)) || holdsMainOwnerRole(db, actorUserId);
}

/**
 * Whether this actor holds `permissionId` at every other store this person works at, as the server
 * asks for changing them or their PIN. Someone of this store only: nothing more to hold. The owner
 * rights at every store that answer it come with the bundle.
 */
export async function reachesEveryStoreOf<DB>(
  db: Kysely<DB>,
  who: { readonly actorUserId: string; readonly targetUserId: string },
  permissionId: string,
): Promise<boolean> {
  const stores = (await readOtherStores(db)).get(who.targetUserId) ?? [];
  if (stores.length === 0) return true;
  return holdsAtEvery(await readGrantsOf(db, who.actorUserId), stores, permissionId);
}

interface HeldGrant extends Pick<RoleRow, 'permissionIds'> {
  readonly storeId: string | null;
}

async function readGrantsOf<DB>(db: Kysely<DB>, userId: string): Promise<readonly HeldGrant[]> {
  const held = await sql<HeldGrant>`
    SELECT rd.permission_ids AS "permissionIds", urd.store_id AS "storeId"
    FROM user_roles_directory urd JOIN roles_directory rd ON rd.id = urd.role_id
    WHERE urd.user_id = ${userId}
  `.execute(db);
  return held.rows;
}

function holdsAtEvery(
  grants: readonly HeldGrant[],
  storeIds: readonly string[],
  permissionId: string,
): boolean {
  const at = grants
    .filter((grant) => permissionIdsOf(grant).includes(permissionId))
    .map((grant) => grant.storeId);
  return at.includes(null) || storeIds.every((storeId) => at.includes(storeId));
}

function isStaffRoleKey(name: string): name is StaffRoleKey {
  return (STAFF_ROLE_KEYS as readonly string[]).includes(name);
}

/** Read the staff list and the pickable roles from the bundle's directory mirrors. */
export async function readStaffDirectory<DB>(db: Kysely<DB>): Promise<StaffDirectory> {
  const [roleRows, userRows, grantRows, pinHolders, otherStores, stores] = await Promise.all([
    sql<RoleRow>`
      SELECT id, name, scope_type AS "scopeType", is_system_default AS "isSystemDefault",
        permission_ids AS "permissionIds", limits
      FROM roles_directory
    `.execute(db),
    sql<{ id: string; name: string; status: string; hasPin: number }>`
      SELECT u.id, u.name, u.status, (v.user_id IS NOT NULL) AS "hasPin"
      FROM users_directory u LEFT JOIN user_pin_verifiers v ON v.user_id = u.id
    `.execute(db),
    // `here`: a grant at this store or tenant-wide. The bundle also carries owner-role grants at
    // other stores, which make the person an owner but are not a role they hold here.
    sql<{ userId: string; roleId: string; here: number; at: string }>`
      SELECT user_id AS "userId", role_id AS "roleId", json_group_array(store_id) AS "at",
        MAX(store_id IS NULL
          OR store_id = COALESCE((SELECT value FROM meta_kv WHERE key = ${STORE_ID_META_KEY}), store_id)) AS "here"
      FROM user_roles_directory GROUP BY user_id, role_id
    `.execute(db),
    readPinHolders(db),
    readOtherStores(db),
    readStores(db),
  ]);
  const roleById = new Map(roleRows.rows.map((role) => [role.id, role]));

  const presets = STAFF_ROLE_KEYS.flatMap((key) => {
    const row = roleRows.rows.find((role) => role.isSystemDefault && role.name === key);
    return row === undefined ? [] : [staffRoleOf(row)];
  });
  const made = roleRows.rows
    .filter((role) => !role.isSystemDefault && role.scopeType === 'store')
    .map(staffRoleOf)
    .sort((a, b) => a.key.localeCompare(b.key, 'id'));
  const roles = [...presets, ...made];

  const grantsById = new Map<string, HeldGrant[]>();
  for (const { userId, roleId, at } of grantRows.rows) {
    const role = roleById.get(roleId);
    if (role === undefined) continue;
    const held = (JSON.parse(at) as (string | null)[]).map((storeId) => ({
      permissionIds: role.permissionIds,
      storeId,
    }));
    grantsById.set(userId, [...(grantsById.get(userId) ?? []), ...held]);
  }
  const elsewhereOf = (userId: string): StaffMember['elsewhere'] => {
    const ids = otherStores.get(userId);
    if (ids === undefined) return undefined;
    return {
      stores: stores.filter((store) => ids.includes(store.id)).map((store) => store.name),
      managers: [...grantsById]
        .filter(([, held]) => holdsAtEvery(held, ids, AUTH_PERMISSION.userEdit))
        .map(([id]) => id),
    };
  };

  const members = userRows.rows.flatMap((user): readonly StaffMember[] => {
    const roleOf = (grant: { roleId: string }) => roleById.get(grant.roleId);
    const grants = grantRows.rows.filter((grant) => grant.userId === user.id);
    // Moved to another store: named on the records they made here, but not this store's to
    // reactivate. Someone deactivated keeps their roles.
    if (user.status !== 'active' && grants.length === 0) return [];
    const held = grants
      .filter((grant) => Boolean(grant.here))
      .map(roleOf)
      .filter((role): role is RoleRow => role !== undefined)
      .sort((a, b) => roleRank(a.name) - roleRank(b.name));
    const member = {
      id: user.id,
      name: user.name,
      active: user.status === 'active',
      roleKeys: held.map((role) => role.name),
      roleIds: held.map((role) => role.id),
      // An owner at any store is an owner here too, as the server judges it.
      owner: grants.some((grant) => {
        const role = roleOf(grant);
        return role !== undefined && isOwnerRole(role);
      }),
      // A personal device holds only its person's PIN; the bundle says who else has one.
      hasPin: Boolean(user.hasPin) || pinHolders.has(user.id),
      elsewhere: elsewhereOf(user.id),
    };
    return [member];
  });
  members.sort((a, b) =>
    a.active !== b.active ? (a.active ? -1 : 1) : a.name.localeCompare(b.name),
  );
  return { roles, members };
}

/** On a personal device, the people of this store who have a PIN; empty on a shared one. */
/**
 * Who has a PIN, as the bundle of a personal device says (it carries only its own person's
 * verifier). Empty on a shared device, where the verifiers themselves say it.
 */
export async function readPinHolders<DB>(db: Kysely<DB>): Promise<ReadonlySet<string>> {
  const json = await readMeta(db, PIN_HOLDERS_META_KEY);
  if (json === null) return new Set();
  try {
    const ids: unknown = JSON.parse(json);
    return new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

/** The mirror's JSON, read the way the authorizer reads it: a corrupt row stays limited, at Rp 0. */
function limitsOf(json: string | null): LimitAmounts | null {
  if (json === null) return null;
  try {
    return parseLimitAmounts(JSON.parse(json));
  } catch {
    return parseLimitAmounts(null);
  }
}

/** Owners first, then the staff roles in offer order, then anything custom. */
function roleRank(name: string): number {
  if (name === 'main_owner') return -2;
  if (name === 'store_owner') return -1;
  return isStaffRoleKey(name) ? STAFF_ROLE_KEYS.indexOf(name) : STAFF_ROLE_KEYS.length;
}

/** Who is managing staff, as far as what to offer goes. */
export interface StaffActor {
  readonly userId: string;
  /** A tenant admin (the main owner): may make and manage owners. */
  readonly tenantAdmin: boolean;
}

/** The roles this actor may hand out: owner roles only for a main owner. */
export function grantableRoles(
  roles: readonly StaffRole[],
  actor: StaffActor,
): readonly StaffRole[] {
  return roles.filter((role) => actor.tenantAdmin || !role.ownerRole);
}

/**
 * May this actor change this person? Not themselves (their own PIN is under "Ganti PIN", and an owner
 * who removes their own role or account locks themselves out), an owner only for a main owner, and
 * someone who works at more stores only for who may change people at all of them.
 */
export function canManageMember(member: StaffMember, actor: StaffActor): boolean {
  return (
    member.id !== actor.userId &&
    (actor.tenantAdmin || (!member.owner && !heldByOtherStores(member, actor)))
  );
}

/** Whether this person is not this actor's to change because they also work at other stores. */
export function heldByOtherStores(member: StaffMember, actor: StaffActor): boolean {
  if (member.elsewhere === undefined || actor.tenantAdmin) return false;
  return !member.elsewhere.managers.includes(actor.userId);
}

/**
 * The limited roles whose amounts this actor may set here: never one they hold themselves (nobody
 * raises their own limit; the server refuses it too).
 */
export function settableLimitRoles(
  directory: StaffDirectory,
  actor: StaffActor,
): readonly StaffRole[] {
  const held = directory.members.find((member) => member.id === actor.userId)?.roleIds ?? [];
  return directory.roles.filter((role) => role.limits !== null && !held.includes(role.id));
}

/** The longest name the server takes (`CreateUserReq.name`). */
export const STAFF_NAME_MAX = 64;

export interface StaffDraft {
  readonly name: string;
  readonly roleIds: readonly string[];
}

/** The stores an owner may place people in, and the active people they may move between them. */
export interface Workplaces {
  readonly stores: readonly StoreName[];
  readonly people: readonly WorkplacePerson[];
}

export interface WorkplacePerson {
  readonly id: string;
  readonly name: string;
  readonly roleIds: readonly string[];
  readonly storeIds: readonly string[];
}

export type StaffDraftProblem = 'nameMissing' | 'nameTooLong' | 'nameTaken' | 'roleMissing';

/**
 * What is wrong with a draft before it is sent, or null. Names are compared trimmed and without
 * case among everyone else here, active or not: two "Rina"s on the switcher cannot be told apart.
 */
export function staffDraftProblem(
  draft: StaffDraft,
  members: readonly StaffMember[],
  editingId: string | null,
): StaffDraftProblem | null {
  const name = draft.name.trim();
  if (name === '') return 'nameMissing';
  if (name.length > STAFF_NAME_MAX) return 'nameTooLong';
  const folded = name.toLocaleLowerCase('id');
  if (
    members.some(
      (member) => member.id !== editingId && member.name.trim().toLocaleLowerCase('id') === folded,
    )
  ) {
    return 'nameTaken';
  }
  if (draft.roleIds.length === 0) return 'roleMissing';
  return null;
}

/** Why a staff change did not happen, as the screens explain it. */
export type StaffAdminFailure =
  /** No connection to the server: nothing changed, try again online. */
  | 'offline'
  /** The server refused this owner (their rights changed, or the person is an owner). */
  | 'denied'
  /** It would leave the business with no main owner. */
  | 'lastOwner'
  /** Too many staff changes today. */
  | 'rateLimited'
  /** An owner's decision from a shared device: the approval PIN was not given. */
  | 'needsApprovalPin'
  | 'unexpected';

export class StaffAdminError extends Error {
  constructor(readonly reason: StaffAdminFailure) {
    super(`staff change failed: ${reason}`);
    this.name = 'StaffAdminError';
  }
}

/** The failure reason of anything a staff call threw. */
export function staffAdminFailure(error: unknown): StaffAdminFailure {
  if (needsApprovalPin(error)) return 'needsApprovalPin';
  return error instanceof StaffAdminError ? error.reason : 'unexpected';
}

/** Why setting or clearing an approval PIN failed: a staff call's reasons, and the PIN's own. */
export type ApprovalPinFailure =
  | StaffAdminFailure
  /** The PIN or password given as proof was not the right one. */
  | 'wrongProof'
  /** The new approval PIN is easy to guess, or the same as the sign-in PIN. */
  | 'weakPin';

export class ApprovalPinError extends Error {
  constructor(readonly reason: ApprovalPinFailure) {
    super(`approval PIN change failed: ${reason}`);
    this.name = 'ApprovalPinError';
  }
}

/** The failure reason of anything an approval PIN call threw. */
export function approvalPinFailure(error: unknown): ApprovalPinFailure {
  if (error instanceof ApprovalPinError) return error.reason;
  return staffAdminFailure(error);
}

/** Why the account password did not change: a staff call's reasons, and a wrong current password. */
export type PasswordChangeFailure = StaffAdminFailure | 'wrongPassword';

export class PasswordChangeError extends Error {
  constructor(readonly reason: PasswordChangeFailure) {
    super(`password change failed: ${reason}`);
    this.name = 'PasswordChangeError';
  }
}

/** The failure reason of anything a password change threw. */
export function passwordChangeFailure(error: unknown): PasswordChangeFailure {
  if (error instanceof PasswordChangeError) return error.reason;
  return staffAdminFailure(error);
}

/** Why a web sign-in was not given: a staff call's reasons, and an account name already in use. */
export type WebLoginFailure = StaffAdminFailure | 'loginTaken';

export class WebLoginError extends Error {
  constructor(readonly reason: WebLoginFailure) {
    super(`web sign-in failed: ${reason}`);
    this.name = 'WebLoginError';
  }
}

/** The failure reason of anything a web sign-in call threw. */
export function webLoginFailure(error: unknown): WebLoginFailure {
  if (error instanceof WebLoginError) return error.reason;
  return staffAdminFailure(error);
}

/** The shortest web account name the server takes (`PutWebLoginReq.loginIdentifier`). */
export const WEB_LOGIN_NAME_MIN = 3;

/** The shortest account password the server takes (`PasswordChangeReq.newPassword`). */
export const ACCOUNT_PASSWORD_MIN = 10;
/** The longest account password the server takes. */
export const ACCOUNT_PASSWORD_MAX = 128;

/** A phone or PC registered to the business, as the server lists it for an owner. */
export interface RegisteredDevice {
  readonly id: string;
  /** The name its owner gave it; null for a device registered before names existed. */
  readonly name: string | null;
  readonly storeId: string | null;
  readonly storeName: string | null;
  readonly blocked: boolean;
  readonly blockedAt: number | null;
  /** The person it was set up for (their own phone), or null for a device the store shares. */
  readonly personalUserId: string | null;
  readonly personalUserName: string | null;
  /** The device in hand, which whoever asks may take to another store. */
  readonly mayMove: boolean;
  readonly lastSyncAt: number | null;
  readonly lastSeenAt: number | null;
}

/** A browser someone asked for (the web app), waiting for an owner to approve or refuse it. */
export interface DeviceRequest {
  readonly id: string;
  readonly storeId: string;
  readonly userId: string;
  readonly userName: string;
  readonly deviceName: string;
  readonly requestedAt: number;
}

/**
 * The server calls, made as `actingUserId` from this device (api/02-auth §5.4). Each resolves once
 * the server applied the change and REJECTS with a {@link StaffAdminError}.
 */
export interface StaffAdminPort {
  /** The devices registered at the stores the person may see devices of (`auth.device_read`). */
  listDevices(input: { readonly actingUserId: string }): Promise<readonly RegisteredDevice[]>;
  /** Block a device for good: it can no longer sync, and erases itself when it next connects. */
  blockDevice(input: { readonly actingUserId: string; readonly deviceId: string }): Promise<void>;
  /** End the registration of the device this runs on, to register it at another store. */
  leaveStore(input: { readonly actingUserId: string }): Promise<void>;
  /** Someone's web sign-in (the web app): their account name, or null when they have none. */
  webLogin(input: {
    readonly actingUserId: string;
    readonly userId: string;
  }): Promise<{ readonly loginIdentifier: string | null }>;
  /** Give someone a web sign-in, or a new password. REJECTS with a `WebLoginError`. */
  setWebLogin(input: {
    readonly actingUserId: string;
    readonly userId: string;
    readonly loginIdentifier: string;
    readonly password: string;
  }): Promise<void>;
  /** Take a web sign-in away: the browsers it opened are blocked. */
  clearWebLogin(input: { readonly actingUserId: string; readonly userId: string }): Promise<void>;
  /** Browsers waiting at the stores where the person may register devices. */
  listDeviceRequests(input: { readonly actingUserId: string }): Promise<readonly DeviceRequest[]>;
  /** Approve (it becomes the asker's own) or refuse a waiting browser: an owner's decision. */
  decideDeviceRequest(input: {
    readonly actingUserId: string;
    readonly requestId: string;
    readonly approve: boolean;
  }): Promise<void>;
  create(input: {
    readonly actingUserId: string;
    readonly storeId: string;
    readonly name: string;
    readonly roleIds: readonly string[];
  }): Promise<{ readonly userId: string }>;
  update(input: {
    readonly actingUserId: string;
    readonly userId: string;
    readonly name?: string | undefined;
    readonly roleIds?: readonly string[] | undefined;
    /** Every store they work at from now on. */
    readonly storeIds?: readonly string[] | undefined;
  }): Promise<void>;
  /** Where the people this owner may move work now. */
  workplaces(input: { readonly actingUserId: string }): Promise<Workplaces>;
  setActive(input: {
    readonly actingUserId: string;
    readonly userId: string;
    readonly active: boolean;
  }): Promise<void>;
  /** Set how far a limited role may go at this store, per servisan: the amounts named, only. */
  setLimits(input: {
    readonly actingUserId: string;
    readonly storeId: string;
    readonly roleId: string;
    readonly limits: Partial<LimitAmounts>;
  }): Promise<void>;
  /** Rename the device this runs on (an owner who may register devices here). */
  renameDevice(input: { readonly actingUserId: string; readonly name: string }): Promise<void>;
  /** Make a role (the main owner), starting as a copy of another. */
  createRole(input: {
    readonly actingUserId: string;
    readonly name: string;
    readonly copyFromRoleId: string;
  }): Promise<{ readonly roleId: string }>;
  /** Change a role's name (made roles only), the switches named, or whether it is limited. */
  updateRole(input: {
    readonly actingUserId: string;
    readonly roleId: string;
    readonly name?: string | undefined;
    readonly switchOn?: readonly string[] | undefined;
    readonly switchOff?: readonly string[] | undefined;
    readonly limited?: boolean | undefined;
  }): Promise<void>;
  /** Add a store (the main owner): a shop, a Gudang that also sells, or a Gudang that only keeps stock. */
  addStore(input: {
    readonly actingUserId: string;
    readonly name: string;
    readonly kind: StoreKind;
  }): Promise<{ readonly storeId: string }>;
  /** Rename a store (the main owner). Its kind never changes. */
  renameStore(input: {
    readonly actingUserId: string;
    readonly storeId: string;
    readonly name: string;
  }): Promise<void>;
  /** What is still at a store, before it closes (the main owner). */
  storeClosing(input: {
    readonly actingUserId: string;
    readonly storeId: string;
  }): Promise<StoreClosingRes>;
  /** Close a store, or with `remove` take away one never used: refused while something is left. */
  closeStore(input: {
    readonly actingUserId: string;
    readonly storeId: string;
    readonly remove: boolean;
  }): Promise<CloseStoreRes>;
  /** Open a closed store again. */
  reopenStore(input: { readonly actingUserId: string; readonly storeId: string }): Promise<void>;
  /** Set how long a store's devices wait unused before they ask for a PIN again (the main owner). */
  setIdleLock(input: { readonly actingUserId: string; readonly seconds: number }): Promise<void>;
  /** What points at servisan done without a record, across the business (the main owner). */
  missedRepairs(input: { readonly actingUserId: string }): Promise<MissedRepairs>;
  /** A photo sent with a report or taken of a phone without a slip, as base64 JPEG. */
  missedRepairPhoto(input: {
    readonly actingUserId: string;
    readonly itemId: string;
  }): Promise<string>;
  /** What the main owner found out about one; null takes it back. */
  decideMissedRepair(input: {
    readonly actingUserId: string;
    readonly itemId: string;
    readonly verdict: MissedRepairVerdict | null;
  }): Promise<void>;
  /** The code on a store's counter sign: made the first time, or anew, which ends the old one. */
  reportLink(input: {
    readonly actingUserId: string;
    readonly storeId: string;
    readonly replace: boolean;
  }): Promise<string>;
  /** Delete a made role nobody holds. */
  deleteRole(input: { readonly actingUserId: string; readonly roleId: string }): Promise<void>;
  /**
   * Set the person's own approval PIN, which only the server checks (server auth/approval-pins.ts).
   * Off their own phone it needs `proof`: their current approval PIN, their account password, or an
   * owner confirming with the owner's own approval PIN. REJECTS with an {@link ApprovalPinError}.
   */
  setApprovalPin(input: {
    readonly actingUserId: string;
    readonly pin: string;
    readonly proof?: ApprovalPinProof | undefined;
  }): Promise<void>;
  /**
   * Whether the person's own approval PIN is set, so "the current one" is offered only then, and
   * whether this is a phone they set up as their own, where setting it needs no proof.
   */
  approvalPinSet(input: {
    readonly actingUserId: string;
  }): Promise<{ readonly set: boolean; readonly ownPhone: boolean }>;
  /**
   * Hand the server a main owner's new PIN, made on their own phone or browser without the old one
   * and proven by their account password (pin-flows.ts `replaceForgottenPin`). Resolves to when the
   * server placed it. REJECTS with an {@link ApprovalPinError}.
   */
  forgottenPin(input: {
    readonly userId: string;
    readonly password: string;
    readonly verifier: PinVerifierMaterial;
  }): Promise<CanonicalRef>;
  /** Clear someone's forgotten approval PIN, confirmed with the acting owner's own (same errors). */
  clearApprovalPin(input: {
    readonly actingUserId: string;
    readonly targetUserId: string;
    readonly pin: string;
  }): Promise<void>;
  /**
   * Change the person's own account password, the one that registers devices: the main owner has
   * one. The server checks the current one. REJECTS with a {@link PasswordChangeError}.
   */
  changePassword(input: {
    readonly actingUserId: string;
    readonly currentPassword: string;
    readonly newPassword: string;
  }): Promise<void>;
  /**
   * Asked before deactivating someone: the store devices that may still hold their work not yet
   * sent (no live connection now), with when each last reached the server, and what they still hold
   * at each store.
   */
  beforeLeaving(input: {
    readonly actingUserId: string;
    readonly userId: string;
  }): Promise<LeavingCheck>;
  /** Work of people who have since left, held for this owner (Perlu dicek). */
  heldWork(input: { readonly actingUserId: string }): Promise<readonly HeldWorkGroup[]>;
  /** Take in or turn down one person's held changes from one device at one store, all together. */
  decideHeldWork(
    input: { readonly actingUserId: string } & HeldWorkDecision,
  ): Promise<HeldWorkDecided>;
  /** One page of "Riwayat perubahan": who changed what and when, read live from the server. */
  auditLog(input: {
    readonly actingUserId: string;
    readonly query: AuditQuery;
  }): Promise<AuditPage>;
}

/** What the server knows of someone about to stop working at a store. */
export interface LeavingCheck {
  readonly devices: readonly UnsyncedDevice[];
  readonly holds: readonly {
    readonly storeId: string;
    readonly storeName: string;
    /** Servisan in their hands. */
    readonly servisan: number;
    /** Kasbon they still owe. */
    readonly kasbon: number;
    /** Cash they took out of a drawer for the owner that no owner says they got. */
    readonly handedCash: number;
  }[];
}

/** A store device that may still hold someone's unsent work (`beforeLeaving`). */
export interface UnsyncedDevice {
  readonly id: string;
  readonly storeId: string;
  readonly name: string | null;
  /** When it last reached the server; null when it never has. */
  readonly lastContactAt: number | null;
}

/** What proves a person may set their approval PIN off their own phone (`setApprovalPin`). */
export type ApprovalPinProof =
  | { readonly kind: 'current'; readonly pin: string }
  | { readonly kind: 'password'; readonly password: string }
  | { readonly kind: 'owner'; readonly userId: string; readonly pin: string };
