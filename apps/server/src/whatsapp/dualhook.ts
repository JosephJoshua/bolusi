// Sending through Dualhook (dualhook.com/docs/runtime-api-reference): Meta's own message body,
// posted with the key of the connection the number belongs to. Dualhook never sends a message a
// second time by itself, and neither does this.
//
// An answer is a refusal only when it says the message did not go out: an error of Dualhook's own
// comes before Meta is asked, and Meta's carries a numeric code. Everything else (no answer, an
// unreadable one, a fault at Meta) leaves the message's fate unknown (port.ts).
//
// The message's `reference` stays here. Dualhook's documentation does not name the field Meta takes
// it in, and a field it refuses would stop every message, so events are matched by WhatsApp's id.
import { failureOfMetaCode } from './meta-errors.js';
import {
  WhatsAppRefusal,
  type WhatsAppConnectionRef,
  type WhatsAppFailure,
  type WhatsAppPort,
} from './port.js';

export const DUALHOOK_API = 'https://api.dualhook.com/v25.0';

const ANSWER_WITHIN_MS = 30_000;
/** Someone waits for this one on a screen. */
const HEALTH_WITHIN_MS = 10_000;

/** What sending from one connected number takes. */
export interface DualhookAccount {
  /** Meta's id of the number, not the number itself. */
  readonly phoneNumberId: string;
  readonly apiKey: string;
}

/** Network errors from before a connection stood, so nothing was sent. */
const NEVER_CONNECTED: ReadonlySet<unknown> = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'UND_ERR_CONNECT_TIMEOUT',
]);

type Json = Readonly<Record<string, unknown>>;

function objectOf(value: unknown): Json | null {
  return typeof value === 'object' && value !== null ? (value as Json) : null;
}

/** Why Dualhook itself turned the message away; null when its answer does not say. */
function ownRefusal(status: number, error: Json): WhatsAppFailure | null {
  switch (status) {
    case 401:
      return 'connection';
    case 403:
      // Meta paused what a business may start, for a while: the connection itself still works.
      if (error['code'] === 'business_initiated_restricted') return 'other';
      return error['reason'] === 'billing_unpaid' ? 'payment' : 'connection';
    case 429:
      return 'tryLater';
    case 503:
      return error['code'] === 'temporarily_unavailable' ? 'tryLater' : null;
    default:
      return status >= 400 && status < 500 ? 'other' : null;
  }
}

function failureOf(status: number, body: Json | null): WhatsAppFailure | null {
  const error = objectOf(body?.['error']);
  if (error === null) return null;
  const { code, error_subcode: subcode } = error;
  if (typeof code !== 'number') return ownRefusal(status, error);
  const failure = failureOfMetaCode(code, typeof subcode === 'number' ? subcode : undefined);
  return failure === 'unknown' ? null : failure;
}

/** States of a number in which it sends nothing; a flagged or limited one still sends. */
const STOPPED: ReadonlySet<unknown> = new Set([
  'BANNED',
  'DELETED',
  'DISCONNECTED',
  'MIGRATED',
  'PENDING',
  'UNVERIFIED',
]);

/** What asking after a number came to; `unknown` when nobody could say. */
export type DualhookHealth = 'works' | 'blocked' | 'refused' | 'unknown';

/**
 * Whether a number can send now, as Meta sees it. `refused` when the key is not this number's;
 * `blocked` when it is, and the number, its account or the subscription is stopped.
 */
export async function dualhookHealth(
  account: DualhookAccount,
  options: { readonly baseUrl?: string; readonly fetchImpl?: typeof fetch } = {},
): Promise<DualhookHealth> {
  const { baseUrl = DUALHOOK_API, fetchImpl = fetch } = options;
  try {
    const response = await fetchImpl(
      `${baseUrl}/${encodeURIComponent(account.phoneNumberId)}?fields=id,status,health_status`,
      {
        headers: { Authorization: `Bearer ${account.apiKey}` },
        redirect: 'error',
        signal: AbortSignal.timeout(HEALTH_WITHIN_MS),
      },
    );
    const body = objectOf(await response.json().catch(() => null));
    if (response.ok) {
      if (body?.['id'] !== account.phoneNumberId) return 'unknown';
      // Meta says outright whether it can send; the state of the number is asked only without that.
      const sends = objectOf(body['health_status'])?.['can_send_message'];
      const stopped = typeof sends === 'string' ? sends === 'BLOCKED' : STOPPED.has(body['status']);
      return stopped ? 'blocked' : 'works';
    }
    if (response.status === 401) return 'refused';
    if (response.status !== 403) return 'unknown';
    const error = objectOf(body?.['error']);
    return error?.['code'] === 'connection_not_routable' || error?.['reason'] === 'billing_unpaid'
      ? 'blocked'
      : 'refused';
  } catch {
    return 'unknown';
  }
}

export function createDualhookClient(options: {
  /** The connection's account, or null when it has none to send with. */
  readonly accountOf: (connection: WhatsAppConnectionRef) => Promise<DualhookAccount | null>;
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof fetch;
}): WhatsAppPort {
  const baseUrl = options.baseUrl ?? DUALHOOK_API;
  const doFetch = options.fetchImpl ?? fetch;

  return {
    async sendTemplate(connection, { to, template, language, values }) {
      const account = await options.accountOf(connection).catch(() => {
        throw new WhatsAppRefusal('tryLater');
      });
      if (account === null) throw new WhatsAppRefusal('connection');

      let response: Response;
      try {
        response = await doFetch(
          `${baseUrl}/${encodeURIComponent(account.phoneNumberId)}/messages`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${account.apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              messaging_product: 'whatsapp',
              recipient_type: 'individual',
              to: `+${to}`,
              type: 'template',
              template: {
                name: template,
                language: { code: language },
                components:
                  values.length === 0
                    ? []
                    : [
                        {
                          type: 'body',
                          parameters: values.map((text) => ({ type: 'text', text })),
                        },
                      ],
              },
            }),
            // The key goes to Dualhook and nowhere it points to.
            redirect: 'error',
            signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
          },
        );
      } catch (error) {
        const cause = objectOf(error instanceof Error ? error.cause : null);
        if (NEVER_CONNECTED.has(cause?.['code'])) throw new WhatsAppRefusal('tryLater');
        throw new Error('Dualhook gave no answer');
      }
      const body = objectOf(await response.json().catch(() => null));
      if (response.ok) {
        const messages = body?.['messages'];
        const id = objectOf(Array.isArray(messages) ? messages[0] : null)?.['id'];
        if (typeof id === 'string' && id !== '') return id;
        throw new Error('Dualhook answered without a message id');
      }
      const failure = failureOf(response.status, body);
      if (failure !== null) throw new WhatsAppRefusal(failure);
      throw new Error(`Dualhook answered ${String(response.status)}`);
    },
  };
}
