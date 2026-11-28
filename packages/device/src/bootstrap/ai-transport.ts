// The fetch adapter for AI reading paper (apps/server/src/routes/ai.ts): asking the server to read a
// supplier's nota photo kept on an order, made as the person signed in (`X-Acting-User`) on this
// device's bearer, the same shape as `qris-transport.ts`. The server holds the photo, the budget and
// the reading; this only turns its answers into the closed outcomes the receive form explains.
//
// No queue: the photo itself rides its op and uploads when the device is online. Until the server
// has it, or while there is no connection, the answer is `notYet` and the form asks again.
import type { NotaReadOutcome } from '@bolusi/modules/purchasing';
import { PERSON_SESSION_HEADER, ReadNotaRes } from '@bolusi/schemas';

export interface AiTransportConfig {
  /** Base URL of the server, no trailing slash. */
  readonly baseUrl: string;
  /** The `bdt_` device token, read at call time, never cached. */
  readonly deviceToken: () => Promise<string | null>;
  /** The signed-in person's session, opened after the server checked their PIN; null when none. */
  readonly personSession?: (actingUserId: string) => Promise<string | null>;
  /** Injected for tests; defaults to the global. */
  readonly fetchImpl?: typeof fetch;
}

/**
 * Reading a photo is one model call; one that has not answered by then is asked again, and the
 * server returns the kept reading without paying twice.
 */
export const AI_READ_TIMEOUT_MS = 60_000;

/** The reader for one signed-in person; a switch of user binds a new one. */
export function createFetchNotaReader(
  config: AiTransportConfig,
): (actingUserId: string) => (mediaId: string) => Promise<NotaReadOutcome> {
  const doFetch = config.fetchImpl ?? fetch;
  return (actingUserId) => async (mediaId) => {
    const token = await config.deviceToken();
    if (token === null) return { kind: 'denied' };
    const proof = (await config.personSession?.(actingUserId)) ?? null;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), AI_READ_TIMEOUT_MS);
    let response: Response;
    try {
      response = await doFetch(`${config.baseUrl}/v1/ai/read/nota`, {
        method: 'POST',
        signal: abort.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Acting-User': actingUserId,
          ...(proof === null ? {} : { [PERSON_SESSION_HEADER]: proof }),
        },
        body: JSON.stringify({ mediaId }),
      });
    } catch {
      // No answer came back: no connection, a dropped socket, or no answer in time.
      return { kind: 'notYet' };
    } finally {
      clearTimeout(timer);
    }
    if (response.ok) {
      const parsed = ReadNotaRes.safeParse(await response.json().catch(() => null));
      return parsed.success ? { kind: 'read', result: parsed.data } : { kind: 'unavailable' };
    }
    return outcomeOf(response);
  };
}

async function outcomeOf(response: Response): Promise<NotaReadOutcome> {
  const json = (await response.json().catch(() => null)) as {
    readonly error?: { readonly code?: unknown };
  } | null;
  if (json?.error?.code === 'AI_BUDGET_USED') return { kind: 'budget' };
  if (response.status === 401 || response.status === 403) return { kind: 'denied' };
  // The server does not have the photo yet: its upload is still on the device.
  if (response.status === 404) return { kind: 'notYet' };
  // A gateway with no route to the server is the same as no connection.
  if (response.status === 502 || response.status === 504) return { kind: 'notYet' };
  return { kind: 'unavailable' };
}
