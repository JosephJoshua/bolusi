// The sign-in and registration wire: a line that takes the request and never answers reads as no
// internet, so the wizard frees its buttons and says so.
import { describe, expect, test, vi } from 'vitest';

import { classifyFailure } from '../models/enrollment/model.js';
import {
  createDeviceRequestTransport,
  createEnrollTransport,
  createLoginTransport,
  withdrawDeviceRequest,
} from './enroll-transport.js';

const BASE = 'https://api.example.com';
const body = {
  deviceId: 'd-1',
  devicePublicKeyB64: 'key',
  storeId: 's-1',
  deviceName: 'PC',
  platform: 'web' as const,
  appVersion: '1',
};
const failure = (work: Promise<unknown>) => work.then(() => null, classifyFailure);

describe('a line that never answers', () => {
  const hanging = {
    baseUrl: BASE,
    fetchImpl: (() => new Promise(() => undefined)) as typeof fetch,
    timeoutMs: 20,
  };

  test.each([
    [
      'signing in',
      () => createLoginTransport(hanging).login({ loginIdentifier: 'a', password: 'b' }),
    ],
    ['registering', () => createEnrollTransport(hanging).enroll('bcs_1', 'key-1', body)],
    [
      'asking for a browser',
      () =>
        createDeviceRequestTransport({ ...hanging, tenantId: 't-1' }).enroll('bcs_1', 'k', body),
    ],
  ])('%s says the server did not answer', async (_what, call) => {
    expect(await failure(call())).toEqual({ kind: 'unreached' });
  });

  test('an answer whose body stalls counts too', async () => {
    const stalled = new Response(new ReadableStream({ pull: () => new Promise(() => undefined) }));
    const login = createLoginTransport({
      ...hanging,
      fetchImpl: (() => Promise.resolve(stalled)) as typeof fetch,
    });
    expect(await failure(login.login({ loginIdentifier: 'a', password: 'b' }))).toEqual({
      kind: 'unreached',
    });
  });
});

test('taking a request back sends only what the browser asked with', async () => {
  const doFetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() =>
    Promise.resolve(new Response('{}')),
  );
  await withdrawDeviceRequest(
    { baseUrl: BASE, fetchImpl: doFetch as unknown as typeof fetch },
    { tenantId: 't-1', deviceId: 'd-1', key: 'secret-of-the-browser' },
  );
  const [url, init] = doFetch.mock.calls[0]!;
  expect(url).toBe(`${BASE}/v1/auth/claim/withdraw`);
  expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
  expect(JSON.parse(init.body as string)).toEqual({
    tenantId: 't-1',
    deviceId: 'd-1',
    key: 'secret-of-the-browser',
  });
});
