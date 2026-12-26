// Wire schema for `POST /v1/push/tokens` (api/04-push §2). Kept LOCAL to @bolusi/server rather than
// in the CONTENDED @bolusi/schemas package — the same precedent media set (apps/server/src/media/
// schemas.ts): task 02 shipped no push DTOs, and touching the shared package needs serialization
// (CLAUDE.md §4). Shared PRIMITIVES (`zUuid`) are imported, never re-defined (§2.8); only the
// endpoint's own request shape lives here. Lifting this into @bolusi/schemas for client + RPC reuse
// is a follow-up, exactly as the media header notes for its DTOs.
import { z } from 'zod';

import { CHAT_TONES, zUuid } from '@bolusi/schemas';

/**
 * The Expo push token shape (api/04-push §2): `ExponentPushToken[…]`. A token that does not match
 * (an FCM raw token, an empty bracket, junk) fails here → `422 VALIDATION_FAILED` (acceptance).
 * `getExpoPushTokenAsync` yields exactly this form (verified via Context7).
 */
export const EXPO_PUSH_TOKEN_RE = /^ExponentPushToken\[[^\]]+\]$/;

/** `POST /v1/push/tokens` body (api/04-push §2). Strict: an unknown key rejects — the upsert
 *  comparison must be total, and there is no `Idempotency-Key` semantics here (§2). */
export const zPushTokenRegisterBody = z.strictObject({
  expoPushToken: z.string().regex(EXPO_PUSH_TOKEN_RE),
  deviceId: zUuid,
  /** Which phone it is and its chat tone. An app that does not say is told of chats without a word. */
  phone: z
    .strictObject({ platform: z.enum(['android', 'ios']), chatTone: z.enum(CHAT_TONES) })
    .optional(),
});

/** `200` response (api/04-push §2): the device id and the server-stamped `updated_at` (ms epoch). */
export interface PushTokenRegisterResponse {
  readonly deviceId: string;
  readonly updatedAt: number;
}

/**
 * Registration rate limit (api/04-push §2: "30 token registrations per day per device"). A daily
 * budget is a FIXED WINDOW, not a per-minute token bucket — expressed against the same
 * `WindowLimitStore` the identity §9 limits use (identity/rate-limits.ts), reusing that mechanism
 * rather than the transport token-bucket, which by construction cannot express a daily window (its
 * burst capacity and refill rate are one parameter). Numbers owned by api/04-push, per the api/00
 * §11 delegation.
 */
export const PUSH_REGISTER_PER_DAY = { limit: 30, windowMs: 24 * 60 * 60 * 1000 } as const;

/** `PUT /v1/push/web-subscription` body: a browser's subscription, as `PushSubscription.toJSON()`
 *  gives its endpoint and keys (base64url). The endpoint must be a browser push service's. */
export const zWebPushSubscriptionBody = z.strictObject({
  endpoint: z.url({ protocol: /^https$/ }).max(2048),
  p256dh: z.string().regex(/^[A-Za-z0-9_-]{86,88}$/),
  auth: z.string().regex(/^[A-Za-z0-9_-]{22,24}$/),
});

/** `GET /v1/push/web-key`: the server's VAPID public key, or null with Web Push off. */
export interface WebPushKeyResponse {
  readonly publicKey: string | null;
}
