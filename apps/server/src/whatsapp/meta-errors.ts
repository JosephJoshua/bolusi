// Meta's numeric error codes in Bolusi's words. The same codes come as the answer to a send and,
// later, inside a delivery event for a message that did not arrive.
import type { WhatsAppFailure } from './port.js';

const FAILURE_OF: Readonly<Record<number, WhatsAppFailure>> = {
  // The customer's number: no usable WhatsApp, or they blocked the store.
  131026: 'unreachable',
  130403: 'unreachable',
  // Our message does not fit its template, or a value of it was refused.
  100: 'template',
  131008: 'template',
  131009: 'template',
  // The store's number or its account: access withdrawn, restricted, or no longer registered.
  0: 'connection',
  3: 'connection',
  10: 'connection',
  190: 'connection',
  368: 'connection',
  131005: 'connection',
  131031: 'connection',
  131045: 'connection',
  133010: 'connection',
  131042: 'payment',
  131044: 'payment',
  // Too much at once, or the account is being serviced.
  4: 'tryLater',
  80007: 'tryLater',
  130429: 'tryLater',
  131056: 'tryLater',
  131057: 'tryLater',
};

/** Meta's own faults: as the answer to a send they do not say whether the message went out. */
const META_FAULTS: ReadonlySet<number> = new Set([1, 2, 131000, 131016]);

/** "Object with this ID does not exist": the number is no longer ours to send from. */
const MISSING_OBJECT = 33;

/** Why a message failed, or `unknown` when Meta itself stumbled and nobody can say. */
export function failureOfMetaCode(code: number, subcode?: number): WhatsAppFailure | 'unknown' {
  if (META_FAULTS.has(code)) return 'unknown';
  if (code === 100 && subcode === MISSING_OBJECT) return 'connection';
  if (code >= 200 && code <= 299) return 'connection';
  if (code >= 132_000 && code <= 132_999) return 'template';
  return FAILURE_OF[code] ?? 'other';
}
