// The `POST /v1/users/:userId/pin-verifier` fetch adapter (api/02-auth §5.4; task 186a-2). `fetch` is
// injected; no socket is opened (T-6/T-7). Asserts the wire the server's `PutPinVerifierReq` expects
// and the failure contract the pending-verifier queue relies on.
import type { PinVerifier } from '@bolusi/core';
import { describe, expect, test, vi } from 'vitest';

import { createFetchPinVerifierUpload } from './pin-verifier-transport.js';

const VERIFIER: PinVerifier = {
  algorithm: 'argon2id',
  saltB64: 'c2FsdHNhbHRzYWx0c2E=',
  mKiB: 19456,
  t: 2,
  p: 1,
  hashB64: 'aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaA==',
  asOf: { timestamp: 1_726_000_000_000, deviceId: 'device-1', seq: 7 },
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function port(
  fetchImpl: typeof fetch,
  token: string | null = 'bdt_secret',
  pinProof: () => Promise<string | null> = () => Promise.resolve(null),
) {
  return createFetchPinVerifierUpload({
    baseUrl: 'https://api.example.com',
    deviceToken: () => Promise.resolve(token),
    pinProof,
    fetchImpl,
  });
}

describe('the pin-verifier wire (api/02-auth §5.4)', () => {
  test('POSTs { verifierRef, verifier } to /v1/users/:id/pin-verifier with the device bearer + X-Acting-User = the acting user', async () => {
    const doFetch = vi.fn(async () => jsonResponse(200, { userId: 'user-a', applied: true }));
    // Self-change: the acting user IS the target.
    const result = await port(doFetch as unknown as typeof fetch).upload(
      'user-a',
      'ref-1',
      VERIFIER,
      'user-a',
    );

    expect(doFetch).toHaveBeenCalledTimes(1);
    const [url, init] = doFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/users/user-a/pin-verifier');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers['Authorization']).toBe('Bearer bdt_secret');
    // Self-change: the acting user IS the target (§6.6), so no permission is needed server-side.
    expect(headers['X-Acting-User']).toBe('user-a');
    expect(JSON.parse(init.body as string)).toStrictEqual({
      verifierRef: 'ref-1',
      verifier: VERIFIER,
    });
    expect(result).toStrictEqual({ userId: 'user-a', applied: true });
  });

  test('an owner RESET carries the ACTING OWNER in X-Acting-User, POSTing to the TARGET path (§6.6, 186b-2)', async () => {
    // The security property: a reset acts on user-b but the server must check the OWNER for
    // `auth.user_reset_pin`. So the path is the target (user-b) and X-Acting-User is the owner (owner-a).
    // Sending the target as the acting user here would bypass the server's reset-permission check.
    const doFetch = vi.fn(async () => jsonResponse(200, { userId: 'user-b', applied: true }));
    const result = await port(doFetch as unknown as typeof fetch).upload(
      'user-b',
      'ref-9',
      VERIFIER,
      'owner-a',
    );
    const [url, init] = doFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/users/user-b/pin-verifier');
    const headers = init.headers as Record<string, string>;
    expect(headers['X-Acting-User']).toBe('owner-a'); // the RESETTING OWNER, not the target
    expect(result).toStrictEqual({ userId: 'user-b', applied: true });
  });

  test('a 200 with applied:false is returned (the §5.3 stale-POST answer — terminal, not an error)', async () => {
    const doFetch = vi.fn(async () => jsonResponse(200, { userId: 'user-a', applied: false }));
    const result = await port(doFetch as unknown as typeof fetch).upload(
      'user-a',
      'ref-1',
      VERIFIER,
      'user-a',
    );
    // Returned (not thrown) so the queue treats it as terminal and drops the item.
    expect(result.applied).toBe(false);
  });

  test('a non-2xx (5xx) THROWS so the queue keeps the item for the next online contact', async () => {
    const doFetch = vi.fn(async () => jsonResponse(503, { error: { code: 'UNAVAILABLE' } }));
    await expect(
      port(doFetch as unknown as typeof fetch).upload('user-a', 'ref-1', VERIFIER, 'user-a'),
    ).rejects.toThrow(/HTTP 503/);
  });

  test('a 429 (users-quota, retryable) THROWS so the reset is retried on the next contact, not dropped', async () => {
    const doFetch = vi.fn(async () => jsonResponse(429, { error: { code: 'RATE_LIMITED' } }));
    await expect(
      port(doFetch as unknown as typeof fetch).upload('user-b', 'ref-9', VERIFIER, 'owner-a'),
    ).rejects.toThrow(/HTTP 429/);
  });

  test('a 403 (owner not permitted) is TERMINAL — returned, not thrown, so a non-self reset is not re-queued forever (186b-2)', async () => {
    // A permanent permission denial can never succeed on retry; the queue drops a RETURNED result, so
    // this must return (applied:false), not throw. Throwing would re-queue the same doomed POST forever.
    const doFetch = vi.fn(async () => jsonResponse(403, { error: { code: 'PERMISSION_DENIED' } }));
    const result = await port(doFetch as unknown as typeof fetch, undefined, () =>
      Promise.resolve('bps_1'),
    ).upload('user-b', 'ref-9', VERIFIER, 'owner-a');
    expect(result).toStrictEqual({ userId: 'user-b', applied: false, refused: true });
  });

  test('a 403 while nothing proves who made the change keeps it for their next sign-in here', async () => {
    const doFetch = vi.fn(async () => jsonResponse(403, { error: { code: 'PERMISSION_DENIED' } }));
    await expect(
      port(doFetch as unknown as typeof fetch).upload('user-b', 'ref-9', VERIFIER, 'owner-a'),
    ).rejects.toThrow(/sign in/);
  });

  test('a session the server has ended keeps the change for their next sign-in here', async () => {
    // An owner still signed in here changed their own PIN on their phone, which ends this session.
    const doFetch = vi.fn(async () =>
      jsonResponse(403, { error: { code: 'ACTING_USER_INVALID' } }),
    );
    await expect(
      port(doFetch as unknown as typeof fetch, undefined, () =>
        Promise.resolve('bps_ended'),
      ).upload('user-b', 'ref-9', VERIFIER, 'owner-a'),
    ).rejects.toThrow(/sign in/);
  });

  test('a 404 (target not in the server directory) is TERMINAL — returned, not thrown (186b-2)', async () => {
    const doFetch = vi.fn(async () => jsonResponse(404, { error: { code: 'ENTITY_NOT_FOUND' } }));
    const result = await port(doFetch as unknown as typeof fetch).upload(
      'user-b',
      'ref-9',
      VERIFIER,
      'owner-a',
    );
    expect(result.applied).toBe(false);
  });

  test('a 422 (the server refuses the verifier itself) is TERMINAL — returned, not thrown', async () => {
    const doFetch = vi.fn(async () => jsonResponse(422, { error: { code: 'VALIDATION_FAILED' } }));
    const result = await port(doFetch as unknown as typeof fetch).upload(
      'user-b',
      'ref-9',
      VERIFIER,
      'owner-a',
    );
    expect(result).toStrictEqual({ userId: 'user-b', applied: false });
  });

  test('a missing device token fails closed (throws) rather than POSTing anonymously', async () => {
    const doFetch = vi.fn(async () => jsonResponse(200, { userId: 'user-a', applied: true }));
    await expect(
      port(doFetch as unknown as typeof fetch, null).upload('user-a', 'ref-1', VERIFIER, 'user-a'),
    ).rejects.toThrow(/device token/);
    expect(doFetch).not.toHaveBeenCalled();
  });
});

describe('proving the acting person', () => {
  test('the person session for the acting user goes with the POST, and none when there is none', async () => {
    const doFetch = vi.fn(async () => jsonResponse(200, { userId: 'user-b', applied: true }));
    const asked: string[] = [];
    const upload = createFetchPinVerifierUpload({
      baseUrl: 'https://api.example.com',
      deviceToken: () => Promise.resolve('bdt_secret'),
      pinProof: (userId) => {
        asked.push(userId);
        return Promise.resolve(userId === 'owner-a' ? 'bps_owner' : null);
      },
      fetchImpl: doFetch as unknown as typeof fetch,
    });
    await upload.upload('user-b', 'ref-1', VERIFIER, 'owner-a');
    await upload.upload('user-b', 'ref-2', VERIFIER, 'user-b');

    // Asked for the ACTOR (the resetting owner), never the target.
    expect(asked).toEqual(['owner-a', 'user-b']);
    const headers = doFetch.mock.calls.map(
      (call) => (call as unknown as [string, RequestInit])[1].headers as Record<string, string>,
    );
    expect(headers[0]?.['X-Person-Session']).toBe('bps_owner');
    expect(headers[1]).not.toHaveProperty('X-Person-Session');
  });
});
