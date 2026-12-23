// The fetch adapters for a store's WhatsApp (apps/server/src/routes/whatsapp.ts), as the person
// signed in: the automatic messages' number and cost this month, what a servisan's customer wrote
// back, and linking the number.
import type {
  AutomaticStatusOutcome,
  CustomerRepliesReader,
  NumberFailure,
  NumberOutcome,
  WhatsAppNumberPort,
} from '@bolusi/modules/repair';
import {
  AutomaticMessagesRes,
  CustomerRepliesRes,
  PERSON_SESSION_HEADER,
  zWhatsAppNumber,
  zWhatsAppNumberRes,
} from '@bolusi/schemas';

import type { AiTransportConfig } from './ai-transport.js';
import { decisionRefusal } from './decision-refusal.js';

const TIMEOUT_MS = 15_000;

type Answer<T> =
  | { readonly kind: 'read'; readonly res: T }
  | { readonly kind: 'offline' | 'denied' | 'unavailable' };

/** A schema of what the server answers. */
interface AnswerSchema<T> {
  safeParse(body: unknown): { success: true; data: T } | { success: false };
}

async function ask<T>(
  config: AiTransportConfig,
  actingUserId: string,
  path: string,
  schema: AnswerSchema<T>,
): Promise<Answer<T>> {
  const token = await config.deviceToken();
  if (token === null) return { kind: 'denied' };
  const proof = (await config.personSession?.(actingUserId)) ?? null;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  let response: Response;
  try {
    response = await (config.fetchImpl ?? fetch)(`${config.baseUrl}/v1/whatsapp/${path}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Acting-User': actingUserId,
        ...(proof === null ? {} : { [PERSON_SESSION_HEADER]: proof }),
      },
      signal: abort.signal,
    });
  } catch {
    return { kind: 'offline' };
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 401 || response.status === 403) return { kind: 'denied' };
  if (!response.ok) return { kind: 'unavailable' };
  const parsed = schema.safeParse(await response.json().catch(() => null));
  return parsed.success ? { kind: 'read', res: parsed.data } : { kind: 'unavailable' };
}

/** Asks for one person about one store; a switch of either binds a new one. */
export function createFetchAutomaticStatus(
  config: AiTransportConfig,
): (actingUserId: string, storeId: string) => () => Promise<AutomaticStatusOutcome> {
  return (actingUserId, storeId) => () =>
    ask(
      config,
      actingUserId,
      `automatic?storeId=${encodeURIComponent(storeId)}`,
      AutomaticMessagesRes,
    );
}

/** Asks for one person about any servisan they may take in customers for. */
export function createFetchCustomerReplies(
  config: AiTransportConfig,
): (actingUserId: string) => CustomerRepliesReader {
  return (actingUserId) => async (ticketId) => {
    const answer = await ask(
      config,
      actingUserId,
      `replies?ticketId=${encodeURIComponent(ticketId)}`,
      CustomerRepliesRes,
    );
    return answer.kind === 'read' ? answer.res.replies : null;
  };
}

const NUMBER_TIMEOUT_MS = 20_000;

const FAILURE_OF: Readonly<Record<string, NumberFailure>> = {
  PERMISSION_DENIED: 'denied',
  VALIDATION_FAILED: 'badNumber',
  WHATSAPP_ALREADY_LINKED: 'taken',
  WHATSAPP_NUMBER_IN_USE: 'inUse',
  WHATSAPP_NOT_HEARD: 'notHeard',
  WHATSAPP_KEY_REFUSED: 'keyRefused',
  WHATSAPP_NOT_SET_UP: 'notReady',
  WHATSAPP_UNAVAILABLE: 'unavailable',
  NOT_FOUND: 'changed',
};

/** Linking a store's WhatsApp number (apps/server/src/whatsapp/linking.ts), as one person. */
export function createFetchWhatsAppNumber(
  config: AiTransportConfig,
): (actingUserId: string, storeId: string) => WhatsAppNumberPort {
  return (actingUserId, storeId) => {
    const call = async (
      method: 'GET' | 'POST' | 'PUT' | 'DELETE',
      path: string,
      read: (json: unknown) => Omit<Extract<NumberOutcome, { kind: 'done' }>, 'kind'>,
      body?: unknown,
    ): Promise<NumberOutcome> => {
      const token = await config.deviceToken();
      if (token === null) return { kind: 'failed', reason: 'denied' };
      const proof = (await config.personSession?.(actingUserId)) ?? null;
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), NUMBER_TIMEOUT_MS);
      let response: Response;
      try {
        response = await (config.fetchImpl ?? fetch)(
          `${config.baseUrl}/v1/whatsapp/number${path}`,
          {
            method,
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
              'X-Acting-User': actingUserId,
              ...(proof === null ? {} : { [PERSON_SESSION_HEADER]: proof }),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            signal: abort.signal,
          },
        );
      } catch {
        return { kind: 'failed', reason: abort.signal.aborted ? 'slow' : 'offline' };
      } finally {
        clearTimeout(timer);
      }
      if (response.ok) {
        try {
          const json: unknown = response.status === 204 ? null : await response.json();
          return { kind: 'done', ...read(json) };
        } catch {
          return { kind: 'failed', reason: 'unexpected' };
        }
      }
      const refusal = await decisionRefusal(response);
      if (refusal !== null) throw refusal;
      const json = (await response.json().catch(() => null)) as {
        readonly error?: { readonly code?: unknown };
      } | null;
      const reason = FAILURE_OF[String(json?.error?.code)];
      return { kind: 'failed', reason: reason ?? 'unexpected' };
    };
    const one = (json: unknown) => ({ number: zWhatsAppNumber.parse(json), own: null });
    const here = `?storeId=${encodeURIComponent(storeId)}`;
    return {
      read: () => call('GET', here, (json) => zWhatsAppNumberRes.parse(json)),
      begin: (phoneNumber, personal) => call('POST', '', one, { storeId, phoneNumber, personal }),
      saveKey: (id, apiKey) => call('PUT', `/${encodeURIComponent(id)}/key`, one, { apiKey }),
      unlink: (id) =>
        call('DELETE', `/${encodeURIComponent(id)}${here}`, () => ({ number: null, own: null })),
    };
  };
}
