// The fetch `SyncTransportPort` — api/01-sync §3/§4's wire, in the thin adapter layer.
//
// @bolusi/core is platform-free (08 §3.3 rule 3): the sync loop owns the push/pull sequence and
// knows nothing of `fetch`, headers or status codes. This file is the whole translation layer, and
// it is deliberately the same shape as `src/media/transport.ts` (task 18) rather than a second
// invention (§2.8).
//
// WHY THE `error.code`, NOT THE STATUS — this is the one that would brick a device. api/01-sync §2's
// revoked-device signal is a `401`, but so are `AUTH_TOKEN_MISSING` and `AUTH_TOKEN_INVALID`
// (apps/server/src/errors.ts maps all three to 401). `syncDisabled` has NO automatic exit (03 §10) —
// clearing it means re-enrolling the device — so an adapter that reported the status would let a
// merely-expired token permanently disable sync on a working device. `SyncTransportPort`'s own
// contract says carry the code verbatim; this file is where "verbatim" is actually done.
import {
  CopyGoneError,
  SyncTransportError,
  type CopyTransportPort,
  type SyncTransportPort,
} from '@bolusi/core';
import {
  PERSON_SESSION_HEADER,
  zCopyOffer,
  zCopyPart,
  type CopyOffer,
  type CopyPart,
  type DecisionSessionRequest,
  type DecisionSessionResponse,
  type PersonSessionRequest,
  type PersonSessionResponse,
  type PullRequest,
  type PullResponse,
  type PushRequest,
  type PushResponse,
} from '@bolusi/schemas';

export interface SyncTransportConfig {
  /** Base URL of the server, no trailing slash (08 §6.1's `EXPO_PUBLIC_API_URL`). */
  readonly baseUrl: string;
  /** The `bdt_`-prefixed device token (api/02-auth §3/§8), read at call time — never cached here. */
  readonly deviceToken: () => Promise<string | null>;
  /** Injected for tests; defaults to the global. */
  readonly fetchImpl?: typeof fetch;
  /** How long one request may take before it counts as a network failure; defaults to a minute. */
  readonly timeoutMs?: number;
  /**
   * The person sessions a push carries (person-access.ts `proofs`): the server takes an owner's or
   * manager's decision from a shared device only with its author's.
   */
  readonly personSessions?: (authors: readonly string[]) => readonly string[];
}

/**
 * A server that accepts the connection and never answers (a hung process, a captive portal) would
 * otherwise hold the loop's one in-flight sync forever: no backoff, no retry, and a status line that
 * never learns anything went wrong. A batch is capped at 1 MiB, which bad 3G (about 50 KB/s) moves
 * in about 20 s; much longer leaves the counter watching "Sedang mengirim" for nothing.
 */
export const SYNC_REQUEST_TIMEOUT_MS = 30_000;

/** The device bundle (the store's settings and directory) is larger and fetched rarely. */
export const BUNDLE_REQUEST_TIMEOUT_MS = 60_000;

/**
 * Run one request, body included, against a deadline. Past it the request is aborted and fails as
 * a network-class error (`code: null`), so the loop backs off and tries again (03 §10). The race
 * also covers a fetch that ignores its abort signal.
 */
export async function withDeadline<T>(
  timeoutMs: number,
  request: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const abort = new AbortController();
  const work = request(abort.signal);
  // Once the deadline wins the race, the aborted request's own failure has nowhere to go.
  work.catch(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      abort.abort();
      reject(
        new SyncTransportError(`no answer within ${String(timeoutMs)} ms`, {
          code: null,
          status: null,
        }),
      );
    }, timeoutMs);
  });
  try {
    return await Promise.race([work, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

/** Statuses that carry no body, which a `Response` may not be made with. */
const NO_BODY = [204, 205, 304];

/**
 * A request whose whole answer arrives within `timeoutMs`, its body included: a weak signal can
 * bring the headers and then nothing. Rejects when it does not, when no answer comes back, or once
 * `gone` says nobody waits for it.
 */
export function fetchWhole(
  doFetch: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  gone?: AbortSignal,
): Promise<Response> {
  const ended = new AbortController();
  const end = (): void => ended.abort();
  if (gone?.aborted === true) end();
  gone?.addEventListener('abort', end);
  return withDeadline(timeoutMs, async (deadline) => {
    deadline.addEventListener('abort', end);
    const response = await doFetch(url, { ...init, signal: ended.signal });
    const { status, headers } = response;
    if (NO_BODY.includes(status)) return response;
    // Words are kept as words: not every phone's `Response` can read them back out of bytes.
    const words = /json|text/.test(headers.get('Content-Type') ?? 'text');
    const body = words ? await response.text() : await response.arrayBuffer();
    return new Response(body, { status, headers });
  }).finally(() => gone?.removeEventListener('abort', end));
}

/**
 * Parse an api/00 §7 error envelope out of a failed response.
 *
 * Tolerant on purpose: a proxy, a load balancer or a shop's captive portal can answer a sync POST
 * with HTML or an empty body, and the loop must still get a usable failure rather than a JSON parse
 * exception escaping the adapter. An unparseable body yields `code: null`, which the loop treats as
 * a network-class failure → backoff (03 §10) — the correct reading of "something between us and the
 * server answered".
 */
export async function toTransportError(response: Response): Promise<SyncTransportError> {
  let code: string | null = null;
  let message = `HTTP ${String(response.status)}`;
  try {
    const body: unknown = await response.json();
    const error = (body as { error?: { code?: unknown; message?: unknown } } | null)?.error;
    if (typeof error?.code === 'string') code = error.code;
    if (typeof error?.message === 'string') message = error.message;
  } catch {
    // Not JSON. `code` stays null ⇒ a network-class failure, never mistaken for DEVICE_REVOKED.
  }
  return new SyncTransportError(message, { code, status: response.status });
}

/**
 * One request with the device bearer, under the deadline, failing closed without a token. Shared by
 * the device's sync legs and a signed-in person's (`createFetchPersonTransport`).
 */
function deviceRequester(config: SyncTransportConfig) {
  const doFetch = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? SYNC_REQUEST_TIMEOUT_MS;
  return async function send<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body: unknown,
    headers: Readonly<Record<string, string>> = {},
    deadlineMs = timeoutMs,
  ): Promise<T> {
    const token = await config.deviceToken();
    if (token === null) {
      // Fail closed rather than send an unauthenticated request. api/01-sync requires the device
      // token on both endpoints, and an anonymous POST earns a 401 — whose `error.code` would be
      // `AUTH_TOKEN_MISSING`, not `DEVICE_REVOKED`, so the loop backs off rather than disabling.
      // Raising it here with that same code keeps the two paths indistinguishable to the loop,
      // which is correct: both mean "we have no token", and neither is a revocation.
      throw new SyncTransportError('no device token available', {
        code: 'AUTH_TOKEN_MISSING',
        status: null,
      });
    }
    return withDeadline(deadlineMs, async (signal) => {
      const response = await doFetch(`${config.baseUrl}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal,
      });
      if (!response.ok) throw await toTransportError(response);
      return (response.status === 204 ? undefined : await response.json()) as T;
    });
  };
}

export function createFetchSyncTransport(
  config: SyncTransportConfig,
): SyncTransportPort & CopyTransportPort {
  const send = deviceRequester(config);
  const post = <T>(path: string, body: unknown): Promise<T> => send<T>('POST', path, body);

  return {
    // NOTE — api/01-sync §1 wants gzipped request bodies on bad 3G, and these are sent PLAIN.
    // That is a stated gap, not an oversight: React Native's fetch has no request-body compression,
    // and hand-gzipping needs a native/pure-JS deflate that 08 §2.2 does not pin — adding one is a
    // spec-table change (CLAUDE.md §6). It costs bandwidth, never correctness: the §3 batch caps
    // (≤ 500 ops, ≤ 1 MiB gzipped) are enforced server-side against what actually arrives, and
    // `readPushBatch`'s batching is what keeps a request small. Filed rather than faked — a
    // `Content-Encoding: gzip` header on an uncompressed body would be the working-looking lie.
    async push(request: PushRequest): Promise<PushResponse> {
      const personSessions =
        config.personSessions?.([...new Set(request.ops.map((op) => op.userId))]) ?? [];
      return post<PushResponse>(
        '/v1/sync/push',
        personSessions.length === 0 ? request : { ...request, personSessions },
      );
    },

    async pull(request: PullRequest): Promise<PullResponse> {
      return post<PullResponse>('/v1/sync/pull', request);
    },

    // A new device's ready copy (core sync/copy.ts). Parts come gzipped; fetch inflates them.
    async copyOffer(): Promise<CopyOffer> {
      try {
        return zCopyOffer.parse(await post<unknown>('/v1/sync/copy', {}));
      } catch (error) {
        // A server without ready copies: the device replays, as it always did.
        if (error instanceof SyncTransportError && error.status === 404) {
          return { status: 'unavailable' };
        }
        throw error;
      }
    },

    async copyPart(id: string, part: number): Promise<CopyPart> {
      try {
        const body = await send<unknown>(
          'GET',
          `/v1/sync/copy/${encodeURIComponent(id)}/${part}`,
          undefined,
          {},
          BUNDLE_REQUEST_TIMEOUT_MS,
        );
        return zCopyPart.parse(body);
      } catch (error) {
        if (error instanceof SyncTransportError && error.status === 404) {
          throw new CopyGoneError(id);
        }
        throw error;
      }
    },
  };
}

/**
 * A signed-in person's legs (least-privilege sync): prove them to the server with their PIN, pull
 * what they may read beyond the device with the session that comes back, and end it.
 */
export interface PersonTransportPort {
  open(request: PersonSessionRequest): Promise<PersonSessionResponse>;
  /** A decision session, on the approval PIN only the server checks (server auth/approval-pins.ts). */
  openDecision(request: DecisionSessionRequest): Promise<DecisionSessionResponse>;
  pull(token: string, request: PullRequest): Promise<PullResponse>;
  end(token: string): Promise<void>;
  /** Send this device's PIN changes still waiting for the server (they precede a PIN check). */
  sendPendingPins(): Promise<void>;
}

export function createFetchPersonTransport(
  config: SyncTransportConfig,
): Omit<PersonTransportPort, 'sendPendingPins'> {
  const send = deviceRequester(config);
  return {
    open: (request) => send<PersonSessionResponse>('POST', '/v1/sync/person-session', request),
    openDecision: (request) =>
      send<DecisionSessionResponse>('POST', '/v1/sync/decision-session', request),
    pull: (token, request) =>
      send<PullResponse>('POST', '/v1/sync/pull', request, { [PERSON_SESSION_HEADER]: token }),
    end: (token) =>
      send<void>('DELETE', '/v1/sync/person-session', undefined, {
        [PERSON_SESSION_HEADER]: token,
      }),
  };
}
