// Client push-token registration (api/04-push §2). Acquires the Expo push token via
// `getExpoPushTokenAsync({ projectId })` and POSTs it to `POST /v1/push/tokens` on two triggers:
//   (a) EVERY APP START — when what it says DIFFERS from the last-registered (a rotated token, another
//       chat tone), or was last registered over a day ago; else ZERO requests.
//   (b) IMMEDIATELY AFTER ENROLLMENT — always, so the server stamps `user_id` for the just-enrolled
//       device (api/04-push §2/§4).
// The server deletes a token Expo refuses (`DeviceNotRegistered`, server §8) and has no way to tell
// the phone, so the daily one is what registers it again.
//
// The bearer + `deviceId` + optional `X-Acting-User` are the CALLER's to supply (they live in the
// authenticated transport, wired at the composition root) — `postToken` is the injected seam, which
// is also what keeps this unit-testable with `expo-notifications` mocked and NO real network.
import * as Notifications from 'expo-notifications';

import { CHAT_TONES, type ChatTone } from '@bolusi/schemas';

export type RegistrationOutcome = 'sent' | 'unchanged' | 'skipped';

export interface PushRegistrationPorts {
  /** EAS project id for `getExpoPushTokenAsync` (api/04-push §7). */
  readonly projectId: string;
  /** What `writeLastRegistered` last kept (plain local storage). Null if never. */
  readLastRegistered(): Promise<string | null>;
  /** Persist the token just registered and when (so app-start (a) can diff against it). */
  writeLastRegistered(registered: string): Promise<void>;
  now(): number;
  /** What the phone says of itself with the token. */
  phone(): Promise<PhoneFacts>;
  /** The server took it: it sends to this tone's channel from now on. */
  onRegistered?(): void;
  /** POST the token to the server over the authenticated transport (bearer + deviceId + acting user). */
  postToken(expoPushToken: string, phone: PhoneFacts): Promise<void>;
  /** Diagnostics sink for a token-acquisition or POST failure — NEVER thrown (offline is normal). */
  onError?(error: unknown): void;
}

export interface PhoneFacts {
  readonly platform: 'android' | 'ios';
  readonly chatTone: ChatTone;
  /**
   * Whose own phone it is, null on a shared one. The server shows a message's words only to a
   * registration made as that person, so a change of person registers again.
   */
  readonly personalUserId: string | null;
}

/** How long an unchanged token goes unsent. The server takes 30 registrations a day per device (§2). */
export const REGISTERED_FOR_MS = 24 * 60 * 60 * 1000;

/** `<token> <tone> <person or -> <when>`; an app from before the tones kept only token and time. */
const registeredAs = (token: string, phone: PhoneFacts, at: number): string =>
  [token, phone.chatTone, phone.personalUserId ?? '-', String(at)].join(' ');

/** The tone the server last heard from this phone, or null when it was never told one. */
export function registeredTone(last: string | null): ChatTone | null {
  const parts = last?.split(' ') ?? [];
  return parts.length === 4 ? (CHAT_TONES.find((tone) => tone === parts[1]) ?? null) : null;
}

/** Whether exactly this was registered within the day; a clock set back counts as not. */
function registeredLately(
  last: string | null,
  token: string,
  phone: PhoneFacts,
  now: number,
): boolean {
  const at = Number(last?.split(' ')[3]);
  if (last === null || last !== registeredAs(token, phone, at)) return false;
  const since = now - at;
  return since >= 0 && since < REGISTERED_FOR_MS;
}

/** One at a time: the last one says what holds last, also when an earlier request was slow. */
let running: Promise<unknown> = Promise.resolve();
/** A request the phone never answers for does not stop the next longer than this. */
const TURN_MS = 60_000;

function register(ports: PushRegistrationPorts, always: boolean): Promise<RegistrationOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const longEnough = new Promise((resolve) => (timer = setTimeout(resolve, TURN_MS)));
  const mine = Promise.race([running, longEnough]).then(() => {
    clearTimeout(timer);
    return registerNow(ports, always);
  });
  running = mine;
  return mine;
}

async function registerNow(
  ports: PushRegistrationPorts,
  always: boolean,
): Promise<RegistrationOutcome> {
  try {
    const token = await acquireExpoPushToken(ports.projectId);
    const phone = await ports.phone();
    if (!always) {
      const last = await ports.readLastRegistered();
      if (registeredLately(last, token, phone, ports.now())) return 'unchanged';
    }
    await ports.postToken(token, phone);
    await ports.writeLastRegistered(registeredAs(token, phone, ports.now()));
    ports.onRegistered?.();
    return 'sent';
  } catch (error) {
    ports.onError?.(error);
    return 'skipped';
  }
}

/** Acquire the Expo push token string (api/04-push §7). May reject when offline — callers handle it. */
export async function acquireExpoPushToken(projectId: string): Promise<string> {
  const token = await Notifications.getExpoPushTokenAsync({ projectId });
  return token.data;
}

/**
 * App-start trigger (api/04-push §2 (a)). Registers ONLY when something differs from what was last
 * registered (the token, the chat tone, whose own phone it is) or that is a day old. A failure
 * (offline, no token) is swallowed to `skipped`: push is best-effort and never blocks startup.
 *
 * On a shared device a switch of person registers nothing: the server addresses whoever is signed
 * in there by its own records, and thirty registrations a day would soon be spent.
 */
export function registerPushTokenOnAppStart(
  ports: PushRegistrationPorts,
): Promise<RegistrationOutcome> {
  return register(ports, false);
}

/**
 * Enrollment-completion trigger (api/04-push §2 (b)). ALWAYS registers: the device is new to the
 * server even where the token is not.
 */
export function registerPushTokenOnEnrollment(
  ports: PushRegistrationPorts,
): Promise<RegistrationOutcome> {
  return register(ports, true);
}
