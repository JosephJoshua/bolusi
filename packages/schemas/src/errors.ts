// HTTP error envelope + code registry (api/00-conventions §6–7.1).
// HTTP errors ≠ op rejections: per-op rejection codes travel inside 200 push
// responses (./rejection-codes.ts); this file is transport-level failure only.
import { z } from 'zod';

import { zUuidV7 } from './primitives.js';

/**
 * The full HTTP error-code registry — the single union of the api/00 §7 TRANSPORT codes and the
 * api/02-auth §10 identity-SURFACE codes. Additions are spec changes to the owning page first
 * (§7 for transport, api/02-auth §10 for the identity surface). `error.code` stays an OPEN string on
 * the wire (§4/§6), so this list is the KNOWN set, not a closed one — an older client still parses a
 * newer code. Before task 33 the identity-surface codes lived only in a per-handler wrapper
 * (`apps/server/src/identity/errors.ts`), off the registry; folding them here makes every emitted
 * code a registry member (CLAUDE.md §2.8).
 */
export const HTTP_ERROR_CODES = [
  // api/00 §7 — transport.
  'MALFORMED_REQUEST',
  'AUTH_TOKEN_MISSING',
  'AUTH_TOKEN_INVALID',
  'DEVICE_REVOKED',
  'PERMISSION_DENIED',
  'NOT_FOUND',
  'IDEMPOTENCY_CONFLICT',
  'BODY_TOO_LARGE',
  'DECOMPRESSED_TOO_LARGE',
  'UNSUPPORTED_ENCODING',
  'VALIDATION_FAILED',
  'RATE_LIMITED',
  'INTERNAL',
  // api/02-auth §10 — identity surface. (No `SESSION_EXPIRED`: an elapsed control session maps to
  // AUTH_TOKEN_INVALID — one vocabulary, and a distinct expired-vs-invalid code is an attacker oracle.)
  'AUTH_INVALID_CREDENTIALS',
  'ACTING_USER_INVALID',
  'ENROLL_DEVICE_ID_TAKEN',
  'ENROLL_KEY_REUSED',
  'LAST_ADMIN_PROTECTED',
  'LOGIN_IDENTIFIER_TAKEN',
  // Integrated QRIS (./qris.ts).
  'QRIS_UNAVAILABLE',
  'QRIS_NOT_CONNECTED',
  'QRIS_KEY_REFUSED',
  'QRIS_AMOUNT_REFUSED',
  'QRIS_CHARGE_OPEN',
  // Linking a store's WhatsApp number (./whatsapp.ts).
  'WHATSAPP_NOT_SET_UP',
  'WHATSAPP_UNAVAILABLE',
  'WHATSAPP_ALREADY_LINKED',
  'WHATSAPP_NUMBER_IN_USE',
  'WHATSAPP_NOT_HEARD',
  'WHATSAPP_KEY_REFUSED',
  'CHANGE_REFUSED',
  'PERSON_SESSION_INVALID',
  // A browser of one's own is asked for by someone with no sign-in PIN yet: it could never be opened.
  'PIN_NOT_SET',
  // Approval PINs (server auth/approval-pins.ts): the person has none yet, so set one first.
  'APPROVAL_PIN_NOT_SET',
  // An approval PIN easy to guess, or the same as the person's sign-in PIN.
  'APPROVAL_PIN_WEAK',
  // Too many wrong approval PINs for this person: wait out the window. A plain RATE_LIMITED is the
  // device's request budget, not the PIN.
  'APPROVAL_PIN_LOCKED',
  // An online change that is an owner's or manager's decision, asked on a shared device without a
  // decision session: the person enters their approval PIN, and the change is sent again.
  'DECISION_PIN_REQUIRED',
  // AI (server ai/): no model could answer now, or a monthly AI limit is used up (`details.scope`).
  'AI_UNAVAILABLE',
  'AI_BUDGET_USED',
  // A reminder of Tanya AI: its time is past, or the person keeps the most they may.
  'REMINDER_OVER',
  'REMINDERS_FULL',
] as const;

export const zHttpErrorCode = z.enum(HTTP_ERROR_CODES);
export type HttpErrorCode = z.infer<typeof zHttpErrorCode>;

/**
 * Error envelope (api/00 §6) — response-direction: tolerant. `error.code` is an
 * OPEN string: unknown codes must parse and are treated as non-retryable and
 * surfaced generically (api/00 §4). `message` is developer-facing English, never
 * shown raw to users — clients map `code` through the label catalog (07-i18n).
 */
export const zErrorEnvelope = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.looseObject({}).optional(),
  }),
});
export type ErrorEnvelope = z.infer<typeof zErrorEnvelope>;

/**
 * 422 VALIDATION_FAILED issue (api/00 §7.1): mapped from ZodError.issues as
 * path/code/message and NOTHING else — strict, so Zod internals (e.g. the
 * `input` echo; payloads may hold sensitive data) can never leak through.
 */
export const zValidationIssue = z.strictObject({
  path: z.array(z.union([z.string(), z.number().int()])),
  code: z.string(),
  message: z.string(),
});
export type ValidationIssue = z.infer<typeof zValidationIssue>;

export const zValidationFailedDetails = z.strictObject({
  issues: z.array(zValidationIssue),
});

/** 413 details (api/00 §5.3/§7): the exceeded cap in bytes. */
export const zLimitBytesDetails = z.strictObject({
  limitBytes: z.number().int().min(1),
});

export const zBodyTooLargeDetails = zLimitBytesDetails;
export const zDecompressedTooLargeDetails = zLimitBytesDetails;

/** 429 details (api/00 §7/§11): mirrors the mandatory Retry-After header. */
export const zRateLimitedDetails = z.strictObject({
  retryAfterSeconds: z.number().int().min(0),
});

/** 500 details (api/00 §7): the per-request UUIDv7 echoed from X-Request-Id. */
export const zInternalDetails = z.strictObject({
  requestId: zUuidV7,
});
