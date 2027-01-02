/**
 * "Karyawan": the owner's staff list and the steps behind it (owner decision 2026-10-27). The rules of
 * who may change whom live in core (`staff.ts`) so the counter PC offers the same; this is only the
 * phone's step machine and its copy keys.
 */
import {
  ACCOUNT_PASSWORD_MIN,
  canManageMember,
  grantableRoles,
  heldByOtherStores,
  staffDraftProblem,
  type StaffActor,
  type StaffAdminFailure,
  type StaffDirectory,
  type StaffDraft,
  type StaffDraftProblem,
  type StaffMember,
  type StaffRole,
  type StaffRoleKey,
  type StoreName,
  type LeavingCheck,
  type UnsyncedDevice,
  WEB_LOGIN_NAME_MIN,
  type WebLoginFailure,
} from '@bolusi/core';
import { formatDayTimeInText, t } from '@bolusi/i18n';

import { leaverLines, type LeaverHolds } from '@bolusi/modules/repair';

import type { StaffChange, StaffWorkplaces } from '../../bootstrap/staff.js';
import { listed } from './listed.js';

/** Where the owner is in the flow. */
export type StaffStep =
  | { readonly kind: 'list' }
  | { readonly kind: 'add' }
  /** An active person's page: change name or roles, make a PIN, deactivate. */
  | { readonly kind: 'edit'; readonly id: string }
  /** The owner's own page: their name. Their roles and PIN are not changed here. */
  | { readonly kind: 'own'; readonly id: string }
  /** A deactivated person's page: reactivate. */
  | { readonly kind: 'inactive'; readonly id: string }
  /** Someone who works at other stores too, whom this owner may only look at: who can change them. */
  | { readonly kind: 'readOnly'; readonly id: string }
  /** An active person's "Akses web": give, change or take away their web sign-in. */
  | { readonly kind: 'web'; readonly id: string }
  /** People of the owner's other stores, to have one of them work here. */
  | { readonly kind: 'elsewhere' }
  /** One of them, their page with this store picked. */
  | { readonly kind: 'bring'; readonly id: string }
  /** Just added: hand the phone over for their PIN, or later. */
  | { readonly kind: 'added'; readonly id: string; readonly name: string };

/** The person a step is about, which its toasts stay with; null on the list and when adding. */
export function staffStepPerson(step: StaffStep): string | null {
  return 'id' in step ? step.id : null;
}

/** The page a tap on a person opens, or null when this owner may not change them. */
export function stepForMember(member: StaffMember, actor: StaffActor): StaffStep | null {
  if (member.id === actor.userId) return { kind: 'own', id: member.id };
  if (!canManageMember(member, actor)) {
    const opens = !member.owner && heldByOtherStores(member, actor);
    return opens ? { kind: 'readOnly', id: member.id } : null;
  }
  return member.active ? { kind: 'edit', id: member.id } : { kind: 'inactive', id: member.id };
}

/** What is wrong with the name an owner gives themselves, or null. */
export function ownNameProblem(
  name: string,
  own: StaffMember,
  directory: StaffDirectory,
): StaffDraftProblem | null {
  return staffDraftProblem({ name, roleIds: own.roleIds }, directory.members, own.id);
}

/** Why someone's page is only looked at, and who can change them. */
export function readOnlyText(member: StaffMember): string {
  return t('auth.staff.alsoAt', {
    name: member.name,
    stores: listed(member.elsewhere?.stores ?? []),
  });
}

/** One row of the list: a person, or the heading over the deactivated ones. */
export type StaffListItem =
  | {
      readonly kind: 'member';
      readonly member: StaffMember;
      readonly self: boolean;
      /** Null: shown, but not this owner's to change (another owner). */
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

const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id) => b.includes(id));

/** What changed against the saved person, as the update call's body; null when nothing did. */
export function staffChange(
  member: StaffMember,
  draft: StaffDraft,
  /** Where they work and what was picked; absent when their stores could not be read. */
  places?: { readonly from: readonly string[]; readonly to: readonly string[] },
): StaffChange | null {
  const name = draft.name.trim();
  const nameChanged = name !== member.name;
  const rolesChanged = !sameSet(draft.roleIds, member.roleIds);
  const placesChanged = places !== undefined && !sameSet(places.from, places.to);
  if (!nameChanged && !rolesChanged && !placesChanged) return null;
  return {
    ...(nameChanged ? { name } : {}),
    ...(rolesChanged ? { roleIds: draft.roleIds } : {}),
    ...(placesChanged ? { storeIds: places.to } : {}),
  };
}

// ── Tempat kerja ─────────────────────────────────────────────────────────────────────────────────

/** Where people work, as Karyawan read it from the server; `value` null with one store only. */
export type WorkplacesRead =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly value: StaffWorkplaces | null };

/** The stores to pick from for one person, and the ones they work at now. */
export interface PlaceChoice {
  readonly stores: readonly StoreName[];
  readonly current: readonly string[];
  readonly homeStoreId: string;
}

/** What "Tempat kerja" offers for `personId`; null when there is nothing this owner may pick. */
export function placeChoice(read: WorkplacesRead, personId: string): PlaceChoice | null {
  if (read.kind !== 'ready' || read.value === null) return null;
  const person = read.value.people.find((candidate) => candidate.id === personId);
  if (person === undefined) return null;
  const { homeStoreId } = read.value;
  // Nobody joins a store that has closed; who still belongs to one can leave it.
  const stores = read.value.stores.filter(
    (store) => store.closed !== true || person.storeIds.includes(store.id),
  );
  if (stores.length < 2) return null;
  return { stores, current: person.storeIds, homeStoreId };
}

/** Someone of another store, as this store's page shows a person. */
export interface ElsewherePerson {
  readonly member: StaffMember;
  /** The stores they work at, by name. */
  readonly at: string;
}

/** The people of the owner's other stores who do not work here yet. */
export function peopleElsewhere(
  read: WorkplacesRead,
  directory: StaffDirectory,
): readonly ElsewherePerson[] {
  if (read.kind !== 'ready' || read.value === null) return [];
  const { stores, people, homeStoreId } = read.value;
  if (!stores.some((store) => store.id === homeStoreId)) return [];
  return people
    .filter((person) => !person.storeIds.includes(homeStoreId))
    .map((person) => {
      const roles = directory.roles.filter((role) => person.roleIds.includes(role.id));
      return {
        member: {
          id: person.id,
          name: person.name,
          active: true,
          roleKeys: roles.map((role) => role.key),
          roleIds: person.roleIds,
          owner: roles.some((role) => role.ownerRole),
          hasPin: true,
        },
        at: storeNames(stores, person.storeIds),
      };
    });
}

/** `ids` by name, as one says them: "Toko A, Toko B dan Gudang". */
export function storeNames(stores: readonly StoreName[], ids: readonly string[]): string {
  return listed(stores.filter((store) => ids.includes(store.id)).map((store) => store.name));
}

/** The store of this device, or null while Tempat kerja has not been read or there is only one. */
export function homeStoreOf(read: WorkplacesRead): string | null {
  return read.kind === 'ready' ? (read.value?.homeStoreId ?? null) : null;
}

/** What a tick changes at a store, said on its row; undefined where it stays as it was. */
export function placeNote(
  choice: PlaceChoice,
  picked: readonly string[],
  storeId: string,
): { readonly text: string; readonly leaves: boolean } | undefined {
  const now = choice.current.includes(storeId);
  if (now === picked.includes(storeId)) {
    return choice.stores.some((store) => store.id === storeId && store.closed === true)
      ? { text: t('auth.stores.closed'), leaves: false }
      : undefined;
  }
  return { text: t(now ? 'auth.staff.placeLeaves' : 'auth.staff.placeAdds'), leaves: now };
}

/** Those whose name or store has every word of `text`. */
export function searchElsewhere(
  people: readonly ElsewherePerson[],
  text: string,
): readonly ElsewherePerson[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return people.filter(({ member, at }) => {
    const said = `${member.name} ${at}`.toLowerCase();
    return words.every((word) => said.includes(word));
  });
}

/** The stores someone stops working at, which is asked first. */
export function placesLeft(choice: PlaceChoice, picked: readonly string[]): readonly string[] {
  return choice.current.filter((id) => !picked.includes(id));
}

/** What the confirm of someone leaving says beside the consequence, each once it is known. */
export interface Leaving {
  /** What they hold in this store, as this device has it. */
  readonly here: LeaverHolds | null;
  /** What the server says of their other stores, and of devices not synced; null while offline. */
  readonly check: LeavingCheck | null;
}
export const NOTHING_KNOWN: Leaving = { here: null, check: null };

/** What they still hold at the stores left, this one first; another store's line names it. */
function heldLines(
  { here, check }: Leaving,
  left: (storeId: string) => boolean,
  homeStoreId: string | null,
): readonly string[] {
  return [
    ...(here === null ? [] : leaverLines(here)),
    // With this store unknown, its figures could be said twice.
    ...(homeStoreId === null ? [] : (check?.holds ?? []))
      .filter(({ storeId }) => storeId !== homeStoreId && left(storeId))
      .flatMap((hold) => {
        const lines = leaverLines(hold);
        return lines.length === 0
          ? []
          : [t('auth.staff.heldAt', { store: hold.storeName, held: lines.join(' ') })];
      }),
  ];
}

/** The question before `name` leaves the stores `left`: a move when they start at another instead. */
export function moveAsk(
  name: string,
  choice: PlaceChoice,
  picked: readonly string[],
): { readonly title: string; readonly confirm: string } {
  const added = picked.filter((id) => !choice.current.includes(id));
  return added.length === 0
    ? {
        title: t('auth.staff.moveTitle', {
          name,
          stores: storeNames(choice.stores, placesLeft(choice, picked)),
        }),
        confirm: t('auth.staff.moveConfirm'),
      }
    : {
        title: t('auth.staff.moveToTitle', { name, stores: storeNames(choice.stores, added) }),
        confirm: t('auth.staff.moveToConfirm'),
      };
}

/** What taking `name` off the stores `left` asks, a line for each thing it changes. */
export function moveMessage(
  name: string,
  choice: PlaceChoice,
  left: readonly string[],
  leaving: Leaving,
): readonly string[] {
  return [
    t('auth.staff.moveBody', { stores: storeNames(choice.stores, left) }),
    ...heldLines(leaving, (storeId) => left.includes(storeId), choice.homeStoreId),
    t('auth.staff.movePhone'),
    ...unsyncedWarning(
      name,
      (leaving.check?.devices ?? []).filter((device) => left.includes(device.storeId)),
    ),
  ];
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
  sales: 'auth.staff.roleHint.sales',
  technician: 'auth.staff.roleHint.technician',
  manager: 'auth.staff.roleHint.manager',
  accountant: 'auth.staff.roleHint.accountant',
  staff: 'auth.staff.roleHint.staff',
  store_owner: 'auth.staff.roleHint.storeOwner',
} as const satisfies Record<StaffRoleKey, string>;

/**
 * What deactivating `name` asks, a line for each thing it changes. Last, the store devices that may
 * still hold their changes not yet synced (no live connection now), since the oldest of them last
 * synced: such changes reach Perlu dicek once those devices sync (owner decision 2026-12-09).
 */
export function deactivateMessage(
  name: string,
  leaving: Leaving,
  /** The store of this device, whose own figures are newer than the server's. */
  homeStoreId: string | null,
): readonly string[] {
  return [
    t('auth.staff.deactivateBody'),
    ...heldLines(leaving, () => true, homeStoreId),
    ...unsyncedWarning(name, leaving.check?.devices ?? []),
  ];
}

function unsyncedWarning(name: string, devices: readonly UnsyncedDevice[]): readonly string[] {
  if (devices.length === 0) return [];
  const list = listed(devices.map((device) => device.name ?? t('auth.devices.unnamed')));
  const synced = devices.flatMap((device) =>
    device.lastContactAt === null ? [] : [device.lastContactAt],
  );
  return [
    synced.length === 0
      ? t('auth.staff.deactivateUnsyncedNever', { devices: list, name })
      : t('auth.staff.deactivateUnsynced', {
          devices: list,
          name,
          time: formatDayTimeInText(Math.min(...synced)),
        }),
  ];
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
