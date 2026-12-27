// The fetch adapter for internal chat (apps/server/src/routes/chat.ts): every call is made as the
// signed-in person (`X-Acting-User`, with their person session on a shared device) on this device's
// bearer, the same shape as `pay-transport.ts`. A network fault is `offline`: the controller keeps
// what waits and tries again.
import {
  CHAT_LEVEL,
  CHAT_LEVEL_HEADER,
  CHAT_PRESENCE_HOLD_MS,
  PERSON_SESSION_HEADER,
  zChatDayResponse,
  zChatHistoryResponse,
  zChatOverseeResponse,
  zChatOverseenHistoryResponse,
  zChatPeopleResponse,
  zChatPresence,
  zChatSyncResponse,
  zChatSearchResponse,
  zChatTold,
  zChatVersionsResponse,
  type ChatDayResponse,
  type ChatHistoryResponse,
  type ChatOverseeResponse,
  type ChatOverseeSearchAsk,
  type ChatOverseenHistoryResponse,
  type ChatPeopleResponse,
  type ChatPresence,
  type ChatPresenceRequest,
  type ChatSyncRequest,
  type ChatSyncResponse,
  type ChatSearchAsk,
  type ChatSearchResponse,
  type ChatTold,
  type ChatVersionsResponse,
} from '@bolusi/schemas';

import { fetchWhole } from './transport.js';

export interface ChatTransportConfig {
  /** Base URL of the server, no trailing slash. */
  readonly baseUrl: string;
  /** The `bdt_` device token, read at call time, never cached. */
  readonly deviceToken: () => Promise<string | null>;
  /** The signed-in person's session (device person-access.ts `sessionFor`), or null for none. */
  readonly personSession?: (actingUserId: string) => Promise<string | null>;
  /** Injected for tests; defaults to the global. */
  readonly fetchImpl?: typeof fetch;
}

/** Why a call brought nothing: no connection, the server will not take this person here, or other. */
export type ChatFailure = 'offline' | 'refused' | 'gone' | 'failed';
export type ChatAnswer<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: ChatFailure };

/** The server, for one signed-in person. */
export interface ChatTransport {
  sync(request: ChatSyncRequest): Promise<ChatAnswer<ChatSyncResponse>>;
  history(
    conversationId: string,
    before: number,
    limit: number,
  ): Promise<ChatAnswer<ChatHistoryResponse>>;
  versions(messageId: string): Promise<ChatAnswer<ChatVersionsResponse>>;
  /** Everything the person may read that fits, from the server's whole history. */
  search(request: ChatSearchAsk): Promise<ChatAnswer<ChatSearchResponse>>;
  /** Where the store day (`YYYY-MM-DD`) begins in a conversation. */
  day(conversationId: string, day: string): Promise<ChatAnswer<ChatDayResponse>>;
  people(): Promise<ChatAnswer<ChatPeopleResponse>>;
  /** Every conversation the person may look over as an owner; `refused` for anyone else. */
  oversee(): Promise<ChatAnswer<ChatOverseeResponse>>;
  /** A page of one of them, deleted messages with what they said. */
  overseeHistory(
    conversationId: string,
    before: number,
    limit: number,
  ): Promise<ChatAnswer<ChatOverseenHistoryResponse>>;
  /** What fits among all of them, deleted messages and earlier texts too. */
  overseeSearch(request: ChatOverseeSearchAsk): Promise<ChatAnswer<ChatOverseenHistoryResponse>>;
  /** The app is in front of the person now, or they just left it. */
  active(active: boolean): Promise<ChatAnswer<ChatTold>>;
  /** The person types in the conversation, or stopped. */
  typing(conversationId: string, typing: boolean): Promise<ChatAnswer<ChatTold>>;
  /**
   * Who is there in a conversation, or who types in any of them. Held by the server until something
   * differs from `known`; `gone` ends the question.
   */
  presence(request: ChatPresenceRequest, gone?: AbortSignal): Promise<ChatAnswer<ChatPresence>>;
}

/** On a weak signal a call can hang far longer than anyone waits at a screen. */
export const CHAT_TIMEOUT_MS = 20_000;
/** The server holds this one by itself, and then has as long to arrive as a weak signal needs. */
const PRESENCE_TIMEOUT_MS = CHAT_PRESENCE_HOLD_MS + 10_000;

interface Parser<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

/** The transport for one signed-in person; a switch of user binds a new one. */
export function createChatTransport(
  config: ChatTransportConfig,
): (actingUserId: string) => ChatTransport {
  const doFetch = config.fetchImpl ?? fetch;
  return (actingUserId) => {
    const call = async <T>(
      path: string,
      parser: Parser<T>,
      body?: unknown,
      { timeoutMs = CHAT_TIMEOUT_MS, gone }: { timeoutMs?: number; gone?: AbortSignal } = {},
    ): Promise<ChatAnswer<T>> => {
      const token = await config.deviceToken();
      if (token === null) return { ok: false, reason: 'failed' };
      let proof: string | null;
      try {
        proof = (await config.personSession?.(actingUserId)) ?? null;
      } catch {
        return { ok: false, reason: 'offline' };
      }
      let response: Response;
      try {
        response = await fetchWhole(
          doFetch,
          `${config.baseUrl}/v1/chat${path}`,
          {
            method: body === undefined ? 'GET' : 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'X-Acting-User': actingUserId,
              [CHAT_LEVEL_HEADER]: String(CHAT_LEVEL),
              ...(proof === null ? {} : { [PERSON_SESSION_HEADER]: proof }),
              ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          },
          timeoutMs,
          gone,
        );
      } catch {
        return { ok: false, reason: 'offline' };
      }
      if (response.status === 401 || response.status === 403)
        return { ok: false, reason: 'refused' };
      if (response.status === 404) return { ok: false, reason: 'gone' };
      if (!response.ok) return { ok: false, reason: 'failed' };
      const parsed = parser.safeParse(await response.json().catch(() => undefined));
      return parsed.success ? { ok: true, value: parsed.data } : { ok: false, reason: 'failed' };
    };
    return {
      sync: (request) => call('/sync', zChatSyncResponse, request),
      history: (conversationId, before, limit) =>
        call(
          `/conversations/${conversationId}/messages?before=${before}&limit=${limit}`,
          zChatHistoryResponse,
        ),
      versions: (messageId) => call(`/messages/${messageId}/versions`, zChatVersionsResponse),
      search: (request) => call('/search', zChatSearchResponse, request),
      day: (conversationId, day) =>
        call(`/conversations/${conversationId}/day?day=${day}`, zChatDayResponse),
      people: () => call('/people', zChatPeopleResponse),
      oversee: () => call('/all', zChatOverseeResponse),
      overseeHistory: (conversationId, before, limit) =>
        call(
          `/all/${conversationId}/messages?before=${before}&limit=${limit}`,
          zChatOverseenHistoryResponse,
        ),
      overseeSearch: (request) => call('/all/search', zChatOverseenHistoryResponse, request),
      active: (active) => call('/active', zChatTold, { active }),
      typing: (conversationId, typing) => call('/typing', zChatTold, { conversationId, typing }),
      presence: (request, gone) =>
        call('/presence', zChatPresence, request, {
          timeoutMs: PRESENCE_TIMEOUT_MS,
          ...(gone === undefined ? {} : { gone }),
        }),
    };
  };
}
