// Client push-token registration (api/04-push §2). Acquires the Expo push token via
// `getExpoPushTokenAsync({ projectId })` and POSTs it to `POST /v1/push/tokens` on two triggers:
//   (a) EVERY APP START — when the token DIFFERS from the last-registered value (token rotation,
//       security-guide §9.1), or was last registered over a day ago; else ZERO requests.
//   (b) IMMEDIATELY AFTER ENROLLMENT — always, so the server stamps `user_id` for the just-enrolled
//       device (api/04-push §2/§4).
// The server deletes a token Expo refuses (`DeviceNotRegistered`, server §8) and has no way to tell
// the phone, so the daily one is what registers it again.
//
// The bearer + `deviceId` + optional `X-Acting-User` are the CALLER's to supply (they live in the
// authenticated transport, wired at the composition root) — `postToken` is the injected seam, which
// is also what keeps this unit-testable with `expo-notifications` mocked and NO real network.
import * as Notifications from 'expo-notifications';

export type RegistrationOutcome = 'sent' | 'unchanged' | 'skipped';

export interface PushRegistrationPorts {
  /** EAS project id for `getExpoPushTokenAsync` (api/04-push §7). */
  readonly projectId: string;
  /** What `writeLastRegistered` last kept (plain local storage). Null if never. */
  readLastRegistered(): Promise<string | null>;
  /** Persist the token just registered and when (so app-start (a) can diff against it). */
  writeLastRegistered(registered: string): Promise<void>;
  now(): number;
  /** POST the token to the server over the authenticated transport (bearer + deviceId + acting user). */
  postToken(expoPushToken: string): Promise<void>;
  /** Diagnostics sink for a token-acquisition or POST failure — NEVER thrown (offline is normal). */
  onError?(error: unknown): void;
}

/** How long an unchanged token goes unsent. The server takes 30 registrations a day per device (§2). */
export const REGISTERED_FOR_MS = 24 * 60 * 60 * 1000;

const registeredAs = (token: string, at: number): string => `${token} ${String(at)}`;

/** Whether this very token was registered within the day; a clock set back counts as not. */
function registeredLately(last: string | null, token: string, now: number): boolean {
  if (last === null || !last.startsWith(`${token} `)) return false;
  const since = now - Number(last.slice(token.length + 1));
  return since >= 0 && since < REGISTERED_FOR_MS;
}

/** Acquire the Expo push token string (api/04-push §7). May reject when offline — callers handle it. */
export async function acquireExpoPushToken(projectId: string): Promise<string> {
  const token = await Notifications.getExpoPushTokenAsync({ projectId });
  return token.data;
}

/**
 * App-start trigger (api/04-push §2 (a)). Registers ONLY when the freshly-acquired token differs
 * from the last-registered value or that one is a day old — else it issues no request. A failure (offline, no
 * token) is swallowed to `skipped`: push is best-effort and must never block startup (api/04-push §1).
 *
 * V0 DELTA — the diff-gate leaves `push_tokens.user_id` STALE on a PIN switch (task 156): user B
 * switching in on a shared terminal with an UNCHANGED token issues no POST, so `user_id` keeps user
 * A's id. Accepted — but NOT for the justification commonly stated. "§4 falls back to `id-ID`" is
 * FALSE here: §4's `id-ID` fallback is for a NULL `user_id`; a stale one is a DIFFERENT REAL user's
 * id, so a conflict push renders in the PREVIOUS user's locale, not `id-ID`. The reasons that hold:
 * v0 addresses DEVICES, not users (api/04-push §1/§9 — per-user targeting is the v1 bucket, FR-1149);
 * push is best-effort with a generic content ceiling, so the blast radius is one wrong-locale
 * notification; and the diff-gate is DESIRABLE — re-POSTing on every PIN switch on a shared counter
 * terminal would burn §2's 30-registrations/day/device budget. If per-user locale ever enters v0, the
 * fix is to re-stamp `user_id` on session change, accounting for that budget.
 */
export async function registerPushTokenOnAppStart(
  ports: PushRegistrationPorts,
): Promise<RegistrationOutcome> {
  try {
    const token = await acquireExpoPushToken(ports.projectId);
    const last = await ports.readLastRegistered();
    if (registeredLately(last, token, ports.now())) return 'unchanged';
    await ports.postToken(token);
    await ports.writeLastRegistered(registeredAs(token, ports.now()));
    return 'sent';
  } catch (error) {
    ports.onError?.(error);
    return 'skipped';
  }
}

/**
 * Enrollment-completion trigger (api/04-push §2 (b)). ALWAYS registers — the newly-enrolled device
 * needs its `user_id` stamped even if the device token itself has not changed since a pre-login
 * registration. Same best-effort failure handling as app start.
 */
export async function registerPushTokenOnEnrollment(
  ports: PushRegistrationPorts,
): Promise<RegistrationOutcome> {
  try {
    const token = await acquireExpoPushToken(ports.projectId);
    await ports.postToken(token);
    await ports.writeLastRegistered(registeredAs(token, ports.now()));
    return 'sent';
  } catch (error) {
    ports.onError?.(error);
    return 'skipped';
  }
}
