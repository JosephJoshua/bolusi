// The enrollment control-plane transports (api/02-auth §4.2 login, §4.3 enroll) — the fetch adapters
// the enrollment caller drives. Same thin-adapter shape as sync-client's `transport.ts`/`bundle.ts`
// (§2.8): @bolusi/core owns `runEnrollment`'s LOGIC and knows nothing of `fetch`; this file is the
// wire.
//
// ── WHY A DEDICATED ERROR (not `SyncTransportError`) ────────────────────────────────────────────
// The enrollment wizard sorts every failure into one of four human actions (model.ts's
// `classifyFailure`), and one of them — 429 — needs `retryAfterSeconds` for its countdown.
// `SyncTransportError` carries only `{code, status}` because the sync loop never renders a countdown;
// it just backs off. So enrollment gets its own `EnrollHttpError` carrying the extra field, and
// `classifyFailure` reads `status`/`code`/`retryAfterSeconds` straight off it. A raw `fetch` failure
// (no HTTP response) is left to propagate as its native `TypeError`: `classifyFailure` maps a
// status-less error to `offline`, which is the one sanctioned "you need internet" in the app.
import type { EnrollRequest, EnrollResponse, EnrollTransportPort } from '@bolusi/core';
import type { DeviceClaimReq, DeviceRequestRes } from '@bolusi/schemas';

import type { LoginResult } from '../models/enrollment/model.js';
import { BUNDLE_REQUEST_TIMEOUT_MS, SYNC_REQUEST_TIMEOUT_MS, withDeadline } from './transport.js';

/** A non-2xx control-plane response, carrying the api/00 §7 envelope fields the wizard buckets on. */
export class EnrollHttpError extends Error {
  override readonly name = 'EnrollHttpError';
  readonly status: number;
  readonly code: string | null;
  /** From `error.details.retryAfterSeconds` on a 429 (§9) — the wizard's countdown. */
  readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    options: { status: number; code: string | null; retryAfterSeconds?: number },
  ) {
    super(message);
    this.status = options.status;
    this.code = options.code;
    if (options.retryAfterSeconds !== undefined) this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export interface LoginRequestBody {
  readonly loginIdentifier: string;
  readonly password: string;
}

/** Produces the wizard's `LoginResult` (api/02-auth §4.2). */
export interface LoginTransportPort {
  login(body: LoginRequestBody): Promise<LoginResult>;
}

export interface EnrollTransportConfig {
  /** 08 §6.1's `EXPO_PUBLIC_API_URL`, no trailing slash. */
  readonly baseUrl: string;
  /** Injected for tests; defaults to the global `fetch`. */
  readonly fetchImpl?: typeof fetch;
  /** How long one call may take before it counts as offline; injected for tests. */
  readonly timeoutMs?: number;
}

/** The `200` body of `POST /v1/auth/login` (api/02-auth §4.2) — includes `tenantName` (this task). */
interface LoginResponseBody {
  readonly controlSession: string;
  readonly expiresAt: number;
  readonly tenantId: string;
  readonly tenantName: string;
  readonly user: { readonly id: string; readonly name: string };
  readonly stores: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly people?: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  }>;
  readonly requestStores?: ReadonlyArray<{ readonly id: string; readonly name: string }>;
}

/**
 * Parse an api/00 §7 error envelope out of a failed control-plane response into an `EnrollHttpError`.
 * Tolerant: a captive portal or proxy can answer with HTML or an empty body, in which case `code`
 * stays null and only the HTTP status is carried — enough for `classifyFailure` to bucket it.
 */
async function toEnrollError(response: Response): Promise<EnrollHttpError> {
  let code: string | null = null;
  let message = `HTTP ${String(response.status)}`;
  let retryAfterSeconds: number | undefined;
  try {
    const body: unknown = await response.json();
    const error = (
      body as { error?: { code?: unknown; message?: unknown; details?: unknown } } | null
    )?.error;
    if (typeof error?.code === 'string') code = error.code;
    if (typeof error?.message === 'string') message = error.message;
    const details = (error?.details as { retryAfterSeconds?: unknown } | undefined)
      ?.retryAfterSeconds;
    if (typeof details === 'number') retryAfterSeconds = details;
  } catch {
    // Not JSON — leave code null; the status alone still buckets to `unexpected`/`rateLimited`.
  }
  return new EnrollHttpError(message, {
    status: response.status,
    code,
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
  });
}

/**
 * One POST and its answer, under a deadline: a line that takes the request and never answers fails
 * like no internet. `read` takes the whole body, so a stalled answer counts too.
 */
function poster(config: EnrollTransportConfig) {
  const doFetch = config.fetchImpl ?? fetch;
  return <T>(
    path: string,
    headers: Readonly<Record<string, string>>,
    body: unknown,
    read: (response: Response) => Promise<T>,
    timeoutMs = SYNC_REQUEST_TIMEOUT_MS,
  ): Promise<T> =>
    withDeadline(config.timeoutMs ?? timeoutMs, async (signal) => {
      const response = await doFetch(`${config.baseUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal,
      });
      if (!response.ok) throw await toEnrollError(response);
      return read(response);
    });
}

/**
 * The `POST /v1/auth/login` transport (api/02-auth §4.2). No auth header — this is the one
 * bearer-exempt route (api/00 §1). Maps `LoginRes` onto the wizard's trimmed `LoginResult`,
 * carrying `tenantName` verbatim (the confirm step renders it; never fabricated — T-19).
 */
export function createLoginTransport(config: EnrollTransportConfig): LoginTransportPort {
  const post = poster(config);
  return {
    async login(body: LoginRequestBody): Promise<LoginResult> {
      const res = await post(
        '/v1/auth/login',
        {},
        { loginIdentifier: body.loginIdentifier, password: body.password },
        async (response) => (await response.json()) as LoginResponseBody,
      );
      return {
        controlSession: res.controlSession,
        tenantId: res.tenantId,
        tenantName: res.tenantName,
        user: { id: res.user.id, name: res.user.name },
        stores: res.stores.map((s) => ({
          id: s.id,
          name: s.name,
          // An older server sends none: it only sets up shared devices.
          people: (s.people ?? []).map((p) => ({ id: p.id, name: p.name })),
        })),
        requestStores: (res.requestStores ?? []).map((s) => ({ id: s.id, name: s.name })),
      };
    },
  };
}

/**
 * The `POST /v1/devices/enroll` transport (api/02-auth §4.3). `controlSession` is the bearer;
 * `Idempotency-Key` is REQUIRED and passed through verbatim so a crash-retry reuses the SAME key
 * (§4.3) — the server then returns the stored response, token included, and the device is never
 * double-registered. Accepts 200/201.
 */
export function createEnrollTransport(config: EnrollTransportConfig): EnrollTransportPort {
  const post = poster(config);
  return {
    enroll: (controlSession, idempotencyKey, body) =>
      post(
        '/v1/devices/enroll',
        { Authorization: `Bearer ${controlSession}`, 'Idempotency-Key': idempotencyKey },
        body,
        async (response) => (await response.json()) as EnrollResponse,
        // The answer carries the whole bundle.
        BUNDLE_REQUEST_TIMEOUT_MS,
      ),
  };
}

/**
 * A browser asked for and not (yet) approved: thrown by the request transport so enrolment stops
 * where it is. Its draft (device id, key and Idempotency-Key) stays, and asking again collects it.
 */
export class DeviceRequestWaiting extends Error {
  override readonly name = 'DeviceRequestWaiting';
  readonly status: 'pending' | 'refused';

  constructor(status: 'pending' | 'refused') {
    super(`the browser request is ${status}`);
    this.status = status;
  }
}

/**
 * Enrolment by asking (the web app, someone who may not register a browser): with a control
 * session it asks (`POST /v1/devices/requests`), then it collects the registration with the same
 * Idempotency-Key (`POST /v1/auth/claim`), which needs no session — an owner may approve hours
 * later. Until approved it throws {@link DeviceRequestWaiting}.
 */
export function createDeviceRequestTransport(
  config: EnrollTransportConfig & { readonly tenantId: string },
): EnrollTransportPort {
  const post = poster(config);
  return {
    async enroll(
      controlSession: string,
      idempotencyKey: string,
      body: EnrollRequest,
    ): Promise<EnrollResponse> {
      if (controlSession !== '') {
        await post(
          '/v1/devices/requests',
          { Authorization: `Bearer ${controlSession}`, 'Idempotency-Key': idempotencyKey },
          {
            deviceId: body.deviceId,
            devicePublicKeyB64: body.devicePublicKeyB64,
            storeId: body.storeId,
            deviceName: body.deviceName,
            platform: body.platform,
            appVersion: body.appVersion,
          },
          () => Promise.resolve(),
        );
      }
      const claimed = await post(
        '/v1/auth/claim',
        {},
        { tenantId: config.tenantId, deviceId: body.deviceId, key: idempotencyKey },
        async (response) =>
          response.status === 201
            ? { registration: (await response.json()) as EnrollResponse }
            : { waiting: (await response.json()) as DeviceRequestRes },
        BUNDLE_REQUEST_TIMEOUT_MS,
      );
      if (claimed.registration !== undefined) return claimed.registration;
      throw new DeviceRequestWaiting(claimed.waiting.status === 'refused' ? 'refused' : 'pending');
    },
    withdraw: (key, deviceId) =>
      withdrawDeviceRequest(config, { tenantId: config.tenantId, deviceId, key }),
  };
}

/**
 * Take back a browser request (`POST /v1/auth/claim/withdraw`) with the secret it was asked with,
 * so no owner is asked about a browser nobody waits for.
 */
export async function withdrawDeviceRequest(
  config: EnrollTransportConfig,
  request: DeviceClaimReq,
): Promise<void> {
  await poster(config)('/v1/auth/claim/withdraw', {}, request, () => Promise.resolve());
}
