/**
 * "Tugas karyawan": the main owner's role editor (product-scope.md, "Managers, limits, approvals and roles").
 * Shared by the phone and the counter PC: which roles are offered, how each reads, and the draft a
 * role's page edits. The switches and what they stand for are `@bolusi/modules` role-abilities, which
 * the server checks again.
 */
import type { StaffDirectory, StaffRole } from '@bolusi/core';
import { t, translateRoleKey } from '@bolusi/i18n';
import {
  abilitiesOf,
  LIMITED_ABILITIES,
  OFFERED_ABILITY_GROUPS,
  permissionsFor,
  PRESET_LIMITED_ROLES,
  PRESET_ROLE_ABILITIES,
  RISKY_ABILITIES,
  toggleAbility,
  type RoleAbilityId,
  type RoleGroupId,
} from '@bolusi/modules/roles';
import { ROLE_NAME_MAX } from '@bolusi/schemas';

import type { RoleChange } from '../../bootstrap/staff.js';

import { ROLE_HINT_KEY } from './model.js';

/** A role's display name: a preset's copy, or the name the main owner gave it. */
export function roleName(role: Pick<StaffRole, 'key'>): string {
  return translateRoleKey(role.key);
}

/**
 * What a role is for, in a line: a preset's own hint, or a made role's areas ("Servisan · Uang").
 */
export function roleHint(role: Pick<StaffRole, 'key' | 'custom' | 'permissionIds'>): string {
  if (!role.custom && role.key in ROLE_HINT_KEY) {
    return t(ROLE_HINT_KEY[role.key as keyof typeof ROLE_HINT_KEY]);
  }
  const on = abilitiesOf(role.permissionIds);
  const areas = OFFERED_ABILITY_GROUPS.filter((group) =>
    group.abilities.some((ability) => on.has(ability.id)),
  ).map((group) => groupTitle(group.id));
  return areas.length === 0 ? t('auth.roles.nothing') : areas.join(' · ');
}

export function groupTitle(groupId: RoleGroupId): string {
  return t(`auth.roles.group.${groupId}`);
}

export function abilityLabel(abilityId: RoleAbilityId): string {
  return t(`auth.roles.ability.${abilityId}`);
}

export function abilityHint(abilityId: RoleAbilityId): string {
  return t(`auth.roles.ability.${abilityId}Hint`);
}

/** The warning chip beside a switch that hands out a risky power ("Berisiko"), else none. */
export function abilityWarning(abilityId: string): string | undefined {
  return RISKY_ABILITIES.has(abilityId) ? t('auth.roles.risky') : undefined;
}

/** The roles the editor offers: every store role but the owners'. */
export function editableRoles(directory: StaffDirectory): readonly StaffRole[] {
  return directory.roles.filter((role) => !role.ownerRole);
}

/** How many active people hold this role, shown beside it. */
export function roleHolders(directory: StaffDirectory, roleId: string): number {
  return directory.members.filter((member) => member.active && member.roleIds.includes(roleId))
    .length;
}

/** Whether anyone here holds this role, so it cannot be deleted yet. */
export function roleInUse(directory: StaffDirectory, roleId: string): boolean {
  return directory.members.some((member) => member.roleIds.includes(roleId));
}

export type RoleNameProblem = 'missing' | 'tooLong' | 'taken';

/**
 * What is wrong with a role name, or null. Compared without case against every role's shown name,
 * so a made "Kasir" cannot sit beside the preset Kasir.
 */
export function roleNameProblem(
  name: string,
  roles: readonly StaffRole[],
  editingId: string | null,
): RoleNameProblem | null {
  const trimmed = name.trim();
  if (trimmed === '') return 'missing';
  if (trimmed.length > ROLE_NAME_MAX) return 'tooLong';
  const folded = trimmed.toLocaleLowerCase('id');
  const taken = roles.some(
    (role) =>
      role.id !== editingId &&
      (roleName(role).toLocaleLowerCase('id') === folded ||
        role.key.toLocaleLowerCase('id') === folded),
  );
  return taken ? 'taken' : null;
}

/** What a role's page edits: its name (made roles), its switches, and whether it is limited. */
export interface RoleDraft {
  readonly name: string;
  readonly on: ReadonlySet<string>;
  readonly limited: boolean;
}

export function roleDraftOf(role: StaffRole): RoleDraft {
  return {
    name: role.custom ? role.key : roleName(role),
    on: abilitiesOf(role.permissionIds),
    limited: role.limits !== null,
  };
}

/**
 * The draft that gives a preset role back what a new business starts with, or null when the draft
 * already has that or the role was made here.
 */
export function presetDraftOf(role: StaffRole, draft: RoleDraft): RoleDraft | null {
  if (role.custom || !(role.key in PRESET_ROLE_ABILITIES)) return null;
  const abilities = PRESET_ROLE_ABILITIES[role.key as keyof typeof PRESET_ROLE_ABILITIES];
  const on = abilitiesOf(permissionsFor(new Set(abilities)));
  const limited = PRESET_LIMITED_ROLES.includes(role.key);
  const same =
    draft.limited === limited &&
    draft.on.size === on.size &&
    [...on].every((id) => draft.on.has(id));
  return same ? null : { ...draft, on, limited };
}

/**
 * The change a draft makes to its role, or null when it makes none: only what was changed, so what
 * another owner saved meanwhile stays.
 */
export function roleChangeOf(role: StaffRole, draft: RoleDraft): RoleChange | null {
  const change: {
    name?: string;
    switchOn?: readonly string[];
    switchOff?: readonly string[];
    limited?: boolean;
  } = {};
  const name = draft.name.trim();
  if (role.custom && name !== role.key) change.name = name;
  const held = abilitiesOf(role.permissionIds);
  const switchOn = [...draft.on].filter((id) => !held.has(id));
  const switchOff = [...held].filter((id) => !draft.on.has(id));
  if (switchOn.length > 0) change.switchOn = switchOn;
  if (switchOff.length > 0) change.switchOff = switchOff;
  if (draft.limited !== (role.limits !== null)) change.limited = draft.limited;
  return Object.keys(change).length === 0 ? null : change;
}

/** Whether a role holds a decision an owner's limit covers (discount, cancel, refund, credit…). */
export function hasLimitableAbility(on: ReadonlySet<string>): boolean {
  return LIMITED_ABILITIES.some((id) => on.has(id));
}

/**
 * A draft with one switch flipped (with what it needs, or without what needs it). A role that gets
 * its first decision a limit covers becomes limited, so it starts at Rp 0 until the owner sets its
 * limits rather than unlimited; the main owner can still switch that off.
 */
export function switchAbility(draft: RoleDraft, abilityId: string, value: boolean): RoleDraft {
  const on = toggleAbility(draft.on, abilityId, value);
  const firstLimitable = !hasLimitableAbility(draft.on) && hasLimitableAbility(on);
  return { ...draft, on, limited: draft.limited || firstLimitable };
}
