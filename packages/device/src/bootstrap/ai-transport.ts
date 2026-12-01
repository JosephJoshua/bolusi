// The fetch adapter for AI reading paper (apps/server/src/routes/ai.ts): asking the server to read a
// supplier's nota photo kept on an order, a photo of a filled opname count sheet, or a store cost's
// receipt, made as the person signed in (`X-Acting-User`) on this device's bearer, the same shape as `qris-transport.ts`. The server holds the photo, the budget and
// the reading; this only turns its answers into the closed outcomes the screens explain.
//
// No queue: the photo itself uploads through the media queue when the device is online. Until the
// server has it, or while there is no connection, the answer is `notYet` and the screen asks again.
import type { NotaReadOutcome } from '@bolusi/modules/purchasing';
import type { CountSheetReadOutcome } from '@bolusi/modules/inventory';
import type { ReceiptReadOutcome } from '@bolusi/modules/money';
import type { AssistantFailure } from '../models/assistant/model.js';
import { StaffAdminError } from '@bolusi/core';
import {
  AiUsageRes,
  AskRes,
  PERSON_SESSION_HEADER,
  ReadCountSheetRes,
  ReadNotaRes,
  ReadReceiptRes,
  type PutAiLimitReq,
  type ReceiptCategoryChoice,
} from '@bolusi/schemas';
import { decisionRefusal } from './decision-refusal.js';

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

/** What asking the server to read a photo of paper came to, for either kind of paper. */
type PaperReadOutcome<R> =
  | { readonly kind: 'read'; readonly result: R }
  | Exclude<NotaReadOutcome, { readonly kind: 'read' }>;

/** The nota reader for one signed-in person; a switch of user binds a new one. */
export function createFetchNotaReader(
  config: AiTransportConfig,
): (actingUserId: string) => (mediaId: string) => Promise<NotaReadOutcome> {
  return paperReader(config, '/v1/ai/read/nota', ReadNotaRes);
}

/** The count-sheet reader for one signed-in person, the same as the nota's. */
export function createFetchCountSheetReader(
  config: AiTransportConfig,
): (actingUserId: string) => (mediaId: string) => Promise<CountSheetReadOutcome> {
  return paperReader(config, '/v1/ai/read/count-sheet', ReadCountSheetRes);
}

/** The receipt reader for one signed-in person, sent the categories it may suggest. */
export function createFetchReceiptReader(
  config: AiTransportConfig,
): (
  actingUserId: string,
) => (
  mediaId: string,
  categories: readonly ReceiptCategoryChoice[],
) => Promise<ReceiptReadOutcome> {
  const read = paperReader(config, '/v1/ai/read/receipt', ReadReceiptRes);
  return (actingUserId) => (mediaId, categories) => read(actingUserId)(mediaId, { categories });
}

function paperReader<R>(
  config: AiTransportConfig,
  path: string,
  schema: { safeParse(value: unknown): { success: true; data: R } | { success: false } },
): (
  actingUserId: string,
) => (mediaId: string, extra?: Readonly<Record<string, unknown>>) => Promise<PaperReadOutcome<R>> {
  const doFetch = config.fetchImpl ?? fetch;
  return (actingUserId) =>
    async (mediaId, extra = {}) => {
      const token = await config.deviceToken();
      if (token === null) return { kind: 'denied' };
      const proof = (await config.personSession?.(actingUserId)) ?? null;
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), AI_READ_TIMEOUT_MS);
      let response: Response;
      try {
        response = await doFetch(`${config.baseUrl}${path}`, {
          method: 'POST',
          signal: abort.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-Acting-User': actingUserId,
            ...(proof === null ? {} : { [PERSON_SESSION_HEADER]: proof }),
          },
          body: JSON.stringify({ ...extra, mediaId }),
        });
      } catch {
        // No answer came back: no connection, a dropped socket, or no answer in time.
        return { kind: 'notYet' };
      } finally {
        clearTimeout(timer);
      }
      if (response.ok) {
        const parsed = schema.safeParse(await response.json().catch(() => null));
        return parsed.success ? { kind: 'read', result: parsed.data } : { kind: 'unavailable' };
      }
      return outcomeOf(response);
    };
}

async function outcomeOf(
  response: Response,
): Promise<Exclude<NotaReadOutcome, { readonly kind: 'read' }>> {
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

/** "Batas biaya AI": this month's spending and the limits, read and set as the signed-in owner. */
export interface AiLimitsPort {
  /** REJECTS with a `StaffAdminError`. */
  usage(input: { readonly actingUserId: string }): Promise<AiUsageRes>;
  /** Resolves once the server took it; REJECTS with a `StaffAdminError`. */
  setLimit(input: { readonly actingUserId: string; readonly change: PutAiLimitReq }): Promise<void>;
}

export function createFetchAiLimits(config: AiTransportConfig): AiLimitsPort {
  const doFetch = config.fetchImpl ?? fetch;
  const call = async (actingUserId: string, init: RequestInit, path: string): Promise<unknown> => {
    const token = await config.deviceToken();
    if (token === null) throw new StaffAdminError('denied');
    const proof = (await config.personSession?.(actingUserId)) ?? null;
    let response: Response;
    try {
      response = await doFetch(`${config.baseUrl}${path}`, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Acting-User': actingUserId,
          ...(proof === null ? {} : { [PERSON_SESSION_HEADER]: proof }),
        },
      });
    } catch {
      throw new StaffAdminError('offline');
    }
    if (response.ok) return response.json().catch(() => null);
    const decision = await decisionRefusal(response);
    if (decision !== null) throw decision;
    if (response.status === 401 || response.status === 403) throw new StaffAdminError('denied');
    if (response.status === 429) throw new StaffAdminError('rateLimited');
    if (response.status === 502 || response.status === 503 || response.status === 504) {
      throw new StaffAdminError('offline');
    }
    throw new StaffAdminError('unexpected');
  };
  return {
    usage: async ({ actingUserId }) => {
      const parsed = AiUsageRes.safeParse(
        await call(actingUserId, { method: 'GET' }, '/v1/ai/usage'),
      );
      if (!parsed.success) throw new StaffAdminError('unexpected');
      return parsed.data;
    },
    setLimit: async ({ actingUserId, change }) => {
      await call(actingUserId, { method: 'PUT', body: JSON.stringify(change) }, '/v1/ai/limits');
    },
  };
}

/** An answer is two model calls and a count; one that has not come by then is not waited for. */
export const AI_ASK_TIMEOUT_MS = 90_000;

/** What asking "Tanya AI" a question came to. */
export type AskOutcome =
  { readonly kind: 'answered'; readonly res: AskRes } | { readonly kind: AssistantFailure };

/** "Tanya AI": a question answered from the business's figures, asked as the signed-in person. */
export type AssistantPort = (input: {
  readonly actingUserId: string;
  readonly question: string;
}) => Promise<AskOutcome>;

export function createFetchAssistant(config: AiTransportConfig): AssistantPort {
  const doFetch = config.fetchImpl ?? fetch;
  return async ({ actingUserId, question }) => {
    const token = await config.deviceToken();
    if (token === null) return { kind: 'denied' };
    const proof = (await config.personSession?.(actingUserId)) ?? null;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), AI_ASK_TIMEOUT_MS);
    let response: Response;
    try {
      response = await doFetch(`${config.baseUrl}/v1/ai/ask`, {
        method: 'POST',
        signal: abort.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Acting-User': actingUserId,
          ...(proof === null ? {} : { [PERSON_SESSION_HEADER]: proof }),
        },
        body: JSON.stringify({ question }),
      });
    } catch {
      return { kind: 'offline' };
    } finally {
      clearTimeout(timer);
    }
    if (response.ok) {
      const parsed = AskRes.safeParse(await response.json().catch(() => null));
      return parsed.success ? { kind: 'answered', res: parsed.data } : { kind: 'unavailable' };
    }
    const outcome = await outcomeOf(response);
    return outcome.kind === 'notYet' ? { kind: 'offline' } : outcome;
  };
}
