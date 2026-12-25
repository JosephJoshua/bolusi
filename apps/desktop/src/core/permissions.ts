// The permissions the window shows or hides actions by: every module's (repair's, money's for Kas
// and payments, ...), so no module's screens are left without theirs. Enforcement stays in the core.
import { ALL_MODULES } from '@bolusi/modules';

const MODULE_PERMISSIONS: readonly string[] = ALL_MODULES.flatMap((module) =>
  Object.keys(module.permissions ?? {}),
);

/** The module permissions `has` grants. */
export function heldPermissions(has: (permission: string) => boolean): string[] {
  return MODULE_PERMISSIONS.filter((permission) => has(permission));
}

/**
 * What each person on the store's roster holds. Everyone the roster names, not those who sign in
 * here: a personal device signs in only its own person, and still asks who may take a job, a kasbon
 * or a kiriman.
 */
export function colleaguePermissions(
  names: Readonly<Record<string, string>>,
  has: (userId: string, permission: string) => boolean,
): Readonly<Record<string, readonly string[]>> {
  return Object.fromEntries(
    Object.keys(names).map((id) => [id, heldPermissions((permission) => has(id, permission))]),
  );
}
