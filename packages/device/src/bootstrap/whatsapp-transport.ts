// The fetch adapters for what the server says of a store's WhatsApp (apps/server/src/routes/whatsapp.ts),
// read live as the person signed in: the store's number and this month's cost, and what a servisan's
// customer wrote back.
import type { AutomaticStatusOutcome, CustomerRepliesReader } from '@bolusi/modules/repair';
import { AutomaticMessagesRes, CustomerRepliesRes, PERSON_SESSION_HEADER } from '@bolusi/schemas';

import type { AiTransportConfig } from './ai-transport.js';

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
