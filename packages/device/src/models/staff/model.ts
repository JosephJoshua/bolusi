/**
 * "Karyawan": the owner's staff list and the steps behind it (owner decision 2026-10-27). The rules of
 * who may change whom live in core (`staff.ts`) so the counter PC offers the same; this is only the
 * phone's step machine and its copy keys.
 */
import {
  ACCOUNT_PASSWORD_MIN,
  canManageMember,
  grantableRoles,
  staffDraftProblem,
  type StaffActor,
  type StaffAdminFailure,
  type StaffDirectory,
  type StaffDraft,
  type StaffDraftProblem,
  type StaffMember,
  type StaffRole,
  type StaffRoleKey,
  type UnsyncedDevice,
  WEB_LOGIN_NAME_MIN,
  type WebLoginFailure,
} from '@bolusi/core';
import { formatDayTimeInText, t } from '@bolusi/i18n';

/** Where the owner is in the flow. */
export type StaffStep =
  | { readonly kind: 'list' }
  | { readonly kind: 'add' }
  /** An active person's page: change name or roles, make a PIN, deactivate. */
  | { readonly kind: 'edit'; readonly id: string }
  /** A deactivated person's page: reactivate. */
  | { readonly kind: 'inactive'; readonly id: string }
  /** An active person's "Akses web": give, change or take away their web sign-in. */
  | { readonly kind: 'web'; readonly id: string }
  /** Just added: hand the phone over for their PIN, or later. */
  | { readonly kind: 'added'; readonly id: string; readonly name: string };

/** The person a step is about, which its toasts stay with; null on the list and when adding. */
export function staffStepPerson(step: StaffStep): string | null {
  return step.kind === 'list' || step.kind === 'add' ? null : step.id;
}

/** The page a tap on a person opens, or null when this owner may not change them. */
export function stepForMember(member: StaffMember, actor: StaffActor): StaffStep | null {
  if (!canManageMember(member, actor)) return null;
  return member.active ? { kind: 'edit', id: member.id } : { kind: 'inactive', id: member.id };
}

/** One row of the list: a person, or the heading over the deactivated ones. */
export type StaffListItem =
  | {
      readonly kind: 'member';
      readonly member: StaffMember;
      readonly self: boolean;
      /** Null: shown, but not this owner's to change (themselves, or another owner). */
      readonly open: StaffStep | null;
    }
  | { readonly kind: 'inactiveHeading' };

/** Active people, then a heading and the deactivated ones (only when there are any). */
export function staffListItems(
  directory: StaffDirectory,
  actor: StaffActor,
): readonly StaffListItem[] {
  const row = (member: StaffMember): StaffListItem => ({
    kind: 'member',
    member,
    self: member.id === actor.userId,
    open: stepForMember(member, actor),
  });
  const active = directory.members.filter((m) => m.active).map(row);
  const inactive = directory.members.filter((m) => !m.active).map(row);
  return inactive.length === 0 ? active : [...active, { kind: 'inactiveHeading' }, ...inactive];
}

/** Nobody but the owner themselves: the list shows its empty state and the add action. */
export function hasOtherStaff(directory: StaffDirectory, actor: StaffActor): boolean {
  return directory.members.some((member) => member.id !== actor.userId);
}

/** The roles offered on the form. A role the person already holds stays visible, even if not
 *  grantable, so editing a name never silently drops a role the owner could not have given. */
export function formRoles(
  directory: StaffDirectory,
  actor: StaffActor,
  heldRoleIds: readonly string[],
): readonly StaffRole[] {
  const grantable = grantableRoles(directory.roles, actor);
  return directory.roles.filter(
    (role) => grantable.includes(role) || heldRoleIds.includes(role.id),
  );
}

export function toggleRole(roleIds: readonly string[], roleId: string): readonly string[] {
  return roleIds.includes(roleId) ? roleIds.filter((id) => id !== roleId) : [...roleIds, roleId];
}

/** What changed against the saved person, as the update call's body; null when nothing did. */
export function staffChange(
  member: StaffMember,
  draft: StaffDraft,
): { readonly name?: string; readonly roleIds?: readonly string[] } | null {
  const name = draft.name.trim();
  const nameChanged = name !== member.name;
  const rolesChanged =
    draft.roleIds.length !== member.roleIds.length ||
    draft.roleIds.some((id) => !member.roleIds.includes(id));
  if (!nameChanged && !rolesChanged) return null;
  return {
    ...(nameChanged ? { name } : {}),
    ...(rolesChanged ? { roleIds: draft.roleIds } : {}),
  };
}

/** The draft check, re-exported so the screen reads one module. */
export { staffDraftProblem };

export const PROBLEM_KEY = {
  nameMissing: 'auth.staff.problem.nameMissing',
  nameTooLong: 'auth.staff.problem.nameTooLong',
  nameTaken: 'auth.staff.problem.nameTaken',
  roleMissing: 'auth.staff.problem.roleMissing',
} as const satisfies Record<StaffDraftProblem, string>;

export const FAILURE_KEY = {
  offline: 'auth.staff.failure.offline',
  denied: 'auth.staff.failure.denied',
  lastOwner: 'auth.staff.failure.lastOwner',
  rateLimited: 'auth.staff.failure.rateLimited',
  needsApprovalPin: 'auth.staff.failure.needsApprovalPin',
  unexpected: 'auth.staff.failure.unexpected',
} as const satisfies Record<StaffAdminFailure, string>;

export const ROLE_HINT_KEY = {
  cashier: 'auth.staff.roleHint.cashier',
  technician: 'auth.staff.roleHint.technician',
  manager: 'auth.staff.roleHint.manager',
  staff: 'auth.staff.roleHint.staff',
  store_owner: 'auth.staff.roleHint.storeOwner',
} as const satisfies Record<StaffRoleKey, string>;

/**
 * What deactivating `name` asks: the consequence, led by the store devices that may still hold
 * their changes not yet synced (no live connection now), since the oldest of them last synced.
 * Such changes reach Perlu dicek once those devices sync (owner decision 2026-12-09).
 */
export function deactivateMessage(name: string, devices: readonly UnsyncedDevice[]): string {
  const body = t('auth.staff.deactivateBody');
  if (devices.length === 0) return body;
  const names = devices.map((device) => device.name ?? t('auth.devices.unnamed'));
  const list =
    names.length === 1
      ? names[0]!
      : t('auth.staff.deviceList', { first: names.slice(0, -1).join(', '), last: names.at(-1)! });
  const synced = devices.flatMap((device) =>
    device.lastContactAt === null ? [] : [device.lastContactAt],
  );
  const warning =
    synced.length === 0
      ? t('auth.staff.deactivateUnsyncedNever', { devices: list, name })
      : t('auth.staff.deactivateUnsynced', {
          devices: list,
          name,
          time: formatDayTimeInText(Math.min(...synced)),
        });
  return `${warning} ${body}`;
}

// ── Akses web ────────────────────────────────────────────────────────────────────────────────────

/** A first web account name from the person's name: lower case, words joined by a dot. */
export function suggestedWebLogin(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter((part) => part !== '')
    .join('.');
}

/** What is wrong with a web account name and password, as the words under each field. */
export function webLoginProblems(
  login: string,
  password: string,
): { readonly login?: string; readonly password?: string } {
  return {
    ...(login.trim().length < WEB_LOGIN_NAME_MIN ? { login: t('auth.staff.webLoginShort') } : {}),
    ...(password.length < ACCOUNT_PASSWORD_MIN
      ? { password: t('auth.staff.webPasswordShort', { count: ACCOUNT_PASSWORD_MIN }) }
      : {}),
  };
}

/** Why giving or taking web access did not go through. */
export function webLoginFailureText(failure: WebLoginFailure): string {
  return failure === 'loginTaken' ? t('auth.staff.webLoginTaken') : t(FAILURE_KEY[failure]);
}

/** The person's web account name as read from the server: none yet, or not reachable. */
export type WebLoginRead =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly login: string | null };

/** The person page's line under "Akses web". */
export function webLoginStatus(read: WebLoginRead): string {
  if (read.kind === 'loading') return t('auth.staff.webLoading');
  if (read.kind === 'failed') return t('auth.staff.webUnknown');
  return read.login === null
    ? t('auth.staff.webNone')
    : t('auth.staff.webActive', { login: read.login });
}
