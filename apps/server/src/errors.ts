// Error-envelope mapping (api/00 §6–§7). Every transport-level failure becomes exactly
// `{ error: { code, message, details? } }` with the §7 registry code for its HTTP status.
// `message` is developer-facing English (§6) — never shown raw to users; clients map `code`
// through the label catalog (07-i18n).
//
// HTTP errors ≠ op rejections (§6): per-op rejection codes travel INSIDE a 200 push body
// (05-operation-log §8) — they never reach this file.
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

import { type HttpErrorCode } from '@bolusi/schemas';

import type { AppEnv } from './env.js';

/** The single source of truth for code → HTTP status (api/00 §7). Constructing an ApiError
 *  looks the status up here, so a code can never be paired with the wrong status. */
const CODE_STATUS: Record<HttpErrorCode, ContentfulStatusCode> = {
  MALFORMED_REQUEST: 400,
  AUTH_TOKEN_MISSING: 401,
  AUTH_TOKEN_INVALID: 401,
  DEVICE_REVOKED: 401,
  PERMISSION_DENIED: 403,
  NOT_FOUND: 404,
  IDEMPOTENCY_CONFLICT: 409,
  BODY_TOO_LARGE: 413,
  DECOMPRESSED_TOO_LARGE: 413,
  UNSUPPORTED_ENCODING: 415,
  VALIDATION_FAILED: 422,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  // api/02-auth §10 — identity surface (folded onto this one code→status map, task 33).
  AUTH_INVALID_CREDENTIALS: 401,
  ACTING_USER_INVALID: 403,
  ENROLL_DEVICE_ID_TAKEN: 409,
  ENROLL_KEY_REUSED: 409,
  LAST_ADMIN_PROTECTED: 409,
  LOGIN_IDENTIFIER_TAKEN: 409,
  // Integrated QRIS (routes/qris.ts).
  QRIS_UNAVAILABLE: 503,
  QRIS_NOT_CONNECTED: 409,
  QRIS_KEY_REFUSED: 422,
  QRIS_AMOUNT_REFUSED: 422,
  QRIS_CHARGE_OPEN: 409,
  // Linking a WhatsApp number (whatsapp/linking.ts).
  WHATSAPP_NOT_SET_UP: 503,
  WHATSAPP_UNAVAILABLE: 503,
  WHATSAPP_ALREADY_LINKED: 409,
  WHATSAPP_NUMBER_IN_USE: 409,
  WHATSAPP_NOT_HEARD: 409,
  WHATSAPP_KEY_REFUSED: 422,
  CHANGE_REFUSED: 409,
  PERSON_SESSION_INVALID: 401,
  PIN_NOT_SET: 409,
  APPROVAL_PIN_NOT_SET: 409,
  APPROVAL_PIN_LOCKED: 429,
  APPROVAL_PIN_WEAK: 422,
  DECISION_PIN_REQUIRED: 403,
  AI_UNAVAILABLE: 503,
  AI_BUDGET_USED: 409,
  // Switching on a reminder of Tanya AI (ai/reminders.ts).
  REMINDER_OVER: 409,
  REMINDERS_FULL: 409,
};

/** Static English developer messages (api/00 §6). Not localized, not user-facing. */
const CODE_MESSAGE: Record<HttpErrorCode, string> = {
  MALFORMED_REQUEST: 'Malformed request',
  AUTH_TOKEN_MISSING: 'Authentication required',
  AUTH_TOKEN_INVALID: 'Invalid or expired token',
  DEVICE_REVOKED: 'Device revoked',
  PERMISSION_DENIED: 'Permission denied',
  NOT_FOUND: 'Not found',
  IDEMPOTENCY_CONFLICT: 'Idempotency key conflict',
  BODY_TOO_LARGE: 'Request body too large',
  DECOMPRESSED_TOO_LARGE: 'Decompressed body too large',
  UNSUPPORTED_ENCODING: 'Unsupported content encoding',
  VALIDATION_FAILED: 'Validation failed',
  RATE_LIMITED: 'Too many requests',
  INTERNAL: 'Internal server error',
  // api/02-auth §10 — identity surface (task 33).
  AUTH_INVALID_CREDENTIALS: 'Invalid credentials',
  ACTING_USER_INVALID: 'Acting user missing, unknown, or not usable on this device',
  ENROLL_DEVICE_ID_TAKEN: 'Device id already registered',
  ENROLL_KEY_REUSED: 'Public key already registered',
  LAST_ADMIN_PROTECTED: 'Would leave the tenant with no active administrator',
  LOGIN_IDENTIFIER_TAKEN: 'Login identifier already in use',
  QRIS_UNAVAILABLE: 'QRIS payments are not available right now',
  QRIS_NOT_CONNECTED: 'This payment account is not connected to Xendit',
  QRIS_KEY_REFUSED: 'Xendit refused this key',
  QRIS_AMOUNT_REFUSED: 'Xendit refused this amount',
  QRIS_CHARGE_OPEN: 'This bill already has a QR that is not paid yet',
  WHATSAPP_NOT_SET_UP: 'This server is not set up to link WhatsApp numbers',
  WHATSAPP_UNAVAILABLE: 'Dualhook did not answer',
  WHATSAPP_ALREADY_LINKED: 'This store already has a WhatsApp number',
  WHATSAPP_NUMBER_IN_USE: 'This number is already linked for another store or person',
  WHATSAPP_NOT_HEARD: 'No event has arrived from this WhatsApp number yet',
  WHATSAPP_KEY_REFUSED: 'The partner refused this key for this number',
  CHANGE_REFUSED: 'The records do not allow this change',
  PERSON_SESSION_INVALID: 'Person session missing, ended, or not for this device',
  PIN_NOT_SET: 'This person has no sign-in PIN yet',
  APPROVAL_PIN_NOT_SET: 'This person has no approval PIN yet',
  APPROVAL_PIN_LOCKED: 'Too many wrong approval PINs',
  APPROVAL_PIN_WEAK: 'This approval PIN is easy to guess or is the sign-in PIN',
  DECISION_PIN_REQUIRED: 'This change is a decision: open a decision session with the approval PIN',
  AI_UNAVAILABLE: 'No AI model can answer right now',
  AI_BUDGET_USED: 'A monthly AI limit is used up',
  REMINDER_OVER: 'The time of this reminder is already past',
  REMINDERS_FULL: 'This person keeps as many reminders as they may',
};

export type ErrorDetails = Record<string, unknown>;

/**
 * A transport-level failure carrying its §7 registry code. Thrown by middleware/handlers and
 * mapped to the envelope by `onError` (app.ts). The status is derived from the code, never
 * passed separately — the two cannot drift.
 */
export class ApiError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: HttpErrorCode;
  readonly details: ErrorDetails | undefined;

  constructor(code: HttpErrorCode, details?: ErrorDetails) {
    super(CODE_MESSAGE[code]);
    this.name = 'ApiError';
    this.code = code;
    this.status = CODE_STATUS[code];
    this.details = details;
  }
}

/** Writes the §6 envelope onto the response. Also stamps `Retry-After` on every 429
 *  (§11: mandatory), reading the seconds from the details the caller supplied. */
export function respondError(
  c: Context<AppEnv>,
  code: HttpErrorCode,
  details?: ErrorDetails,
): Response {
  const status = CODE_STATUS[code];
  if (status === 429 && typeof details?.['retryAfterSeconds'] === 'number') {
    c.header('Retry-After', String(details['retryAfterSeconds']));
  }
  const error =
    details === undefined
      ? { code, message: CODE_MESSAGE[code] }
      : { code, message: CODE_MESSAGE[code], details };
  return c.json({ error }, status);
}
