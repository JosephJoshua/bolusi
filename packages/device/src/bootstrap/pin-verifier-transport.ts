// The fetch adapter for `POST /v1/users/:userId/pin-verifier` (api/02-auth §5.4) — the
// `PinVerifierUploadPort` the pending-verifier queue (`@bolusi/core` pin-flows.ts) drains on next
// online contact, so a PIN change computed offline reaches the server and, from there, every other
// device via bundle refresh (§5.2).
//
// SAME shape as `push/transport.ts` / `enroll-transport.ts` (§2.8): a device bearer read PER CALL
// (never cached, so a revoked device stops authenticating at once — api/02-auth §7.3), a thin
// translation to the endpoint's `{ verifierRef, verifier }` body, and the failure contract the queue
// expects. The queue treats a RETURNED result as terminal (drops the item) and a THROWN error as a
// transport failure (keeps it queued for the next contact); so a 200 (`applied` true OR false — the
// §5.3 greatest-`asOf` answer) returns, and any non-2xx / network fault throws to retry later.
import { PERSON_SESSION_HEADER } from '@bolusi/schemas';
import type { PinVerifier, PinVerifierUploadPort, PinVerifierUploadResult } from '@bolusi/core';

import { toTransportError } from './transport.js';

export interface PinVerifierTransportConfig {
  /** Base URL of the server, no trailing slash (08 §6.1's `EXPO_PUBLIC_API_URL`). */
  readonly baseUrl: string;
  /** The `bdt_`-prefixed device token (api/02-auth §3/§8), read at call time — never cached here. */
  readonly deviceToken: () => Promise<string | null>;
  /**
   * The signed-in person's session, which the server opened after checking their PIN (device
   * person-access.ts `pinProof`): a shared device must send it to act as them. Null when there is
   * none; the server then takes nobody it cannot prove (it still takes a personal phone's person).
   */
  readonly pinProof?: (actingUserId: string) => Promise<string | null>;
  /** Injected for tests; defaults to the global. */
  readonly fetchImpl?: typeof fetch;
}

export function createFetchPinVerifierUpload(
  config: PinVerifierTransportConfig,
): PinVerifierUploadPort {
  const doFetch = config.fetchImpl ?? fetch;

  return {
    async upload(
      userId: string,
      verifierRef: string,
      verifier: PinVerifier,
      actingUserId: string,
    ): Promise<PinVerifierUploadResult> {
      const token = await config.deviceToken();
      const proof = (await config.pinProof?.(actingUserId)) ?? null;
      if (token === null) {
        // Fail closed: §5.4 requires the device bearer, and an anonymous POST earns a 401. Throwing
        // keeps the item queued (the token appears on next enroll/refresh) rather than dropping it.
        throw new Error('no device token available — cannot POST pin-verifier (api/02-auth §5.4)');
      }
      const response = await doFetch(`${config.baseUrl}/v1/users/${userId}/pin-verifier`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          // The user the POST ACTS AS (§6.6). For a self-change `actingUserId === userId` — the target
          // is the acting user, so the server needs no permission. For an owner RESET the queue carries
          // the RESETTING OWNER as `actorUserId` (core `PendingVerifier`), and it arrives here as
          // `actingUserId`: the server checks THAT user for `auth.user_reset_pin` before applying a
          // verifier to another user. Sending the target here on a reset would bypass that check (186b-2).
          'X-Acting-User': actingUserId,
          ...(proof === null ? {} : { [PERSON_SESSION_HEADER]: proof }),
        },
        // The exact §5.4 body — strict on the server (an unknown key rejects), so send ONLY these two.
        body: JSON.stringify({ verifierRef, verifier }),
      });
      if (!response.ok) {
        // Nothing here proves who made the change: nobody has signed in since (an owner reset a PIN
        // offline and left), or the server has ended the session sent (they changed their own PIN on
        // another device). It goes once they sign in here again.
        if (response.status === 403) {
          const { code } = await toTransportError(response);
          if (proof === null || code === 'ACTING_USER_INVALID') {
            throw new Error('pin-verifier upload waits for the person who made it to sign in');
          }
        }
        // 403 (acting user not permitted), 404 (target not in the server's directory) and 422 (the
        // server refuses the verifier itself, e.g. an `asOf` it will never accept) are PERMANENT for
        // this POST — retrying the identical request can never succeed, so DROP it
        // (return a terminal result) rather than re-queue it forever. `applied: false` is how the queue
        // reads "the server did not apply it": the drain drops a RETURNED result and only re-queues a
        // THROWN one. Everything else — 429 (users-quota, retryable), 5xx, a 401 stale device token — is
        // transient/recoverable, so throw to keep it queued for the next online contact (task 186b-2).
        // A 403 is marked `refused`: that PIN was not its maker's to give, so this device drops it.
        if (response.status === 403 || response.status === 404 || response.status === 422) {
          return {
            userId,
            applied: false,
            ...(response.status === 403 ? { refused: true as const } : {}),
          };
        }
        throw new Error(`pin-verifier upload failed: HTTP ${String(response.status)}`);
      }
      const json = (await response.json()) as { readonly applied?: unknown };
      // `userId` echoes the target we POSTed to (the server returns it); `applied` is the §5.3 answer.
      return { userId, applied: json.applied === true };
    },
  };
}
