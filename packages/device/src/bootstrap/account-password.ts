// The account password of the main owner, the one that registers a new phone or PC: changed on the
// server, which checks the current one. Online only. NODE-SAFE.
import { StaffAdminError, type StaffAdminPort } from '@bolusi/core';

import type { AppSessionController } from './session.js';

/**
 * Change the signed-in person's own account password. Resolves once the server took it; REJECTS
 * with a `PasswordChangeError`.
 */
export function changeAccountPassword(
  deps: {
    readonly port: StaffAdminPort;
    readonly session: Pick<AppSessionController, 'staffContext'>;
  },
  input: { readonly currentPassword: string; readonly newPassword: string },
): Promise<void> {
  const current = deps.session.staffContext();
  // Behind a session on every screen, so never sent anonymously.
  if (current === null) return Promise.reject(new StaffAdminError('denied'));
  return deps.port.changePassword({ actingUserId: current.actingUserId, ...input });
}
