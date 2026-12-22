// The fetch adapter for a store's automatic WhatsApp messages (apps/server/src/routes/whatsapp.ts):
// the store's number and this month's cost, read live as the person signed in.
import type { AutomaticStatusOutcome } from '@bolusi/modules/repair';
import { AutomaticMessagesRes, PERSON_SESSION_HEADER } from '@bolusi/schemas';

import type { AiTransportConfig } from './ai-transport.js';

const TIMEOUT_MS = 15_000;

/** Asks for one person about one store; a switch of either binds a new one. */
export function createFetchAutomaticStatus(
  config: AiTransportConfig,
): (actingUserId: string, storeId: string) => () => Promise<AutomaticStatusOutcome> {
  return (actingUserId, storeId) => async () => {
    const token = await config.deviceToken();
    if (token === null) return { kind: 'denied' };
    const proof = (await config.personSession?.(actingUserId)) ?? null;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
    let response: Response;
    try {
      response = await (config.fetchImpl ?? fetch)(
        `${config.baseUrl}/v1/whatsapp/automatic?storeId=${encodeURIComponent(storeId)}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            'X-Acting-User': actingUserId,
            ...(proof === null ? {} : { [PERSON_SESSION_HEADER]: proof }),
          },
          signal: abort.signal,
        },
      );
    } catch {
      return { kind: 'offline' };
    } finally {
      clearTimeout(timer);
    }
    if (response.status === 401 || response.status === 403) return { kind: 'denied' };
    if (!response.ok) return { kind: 'unavailable' };
    const parsed = AutomaticMessagesRes.safeParse(await response.json().catch(() => null));
    return parsed.success ? { kind: 'read', res: parsed.data } : { kind: 'unavailable' };
  };
}
