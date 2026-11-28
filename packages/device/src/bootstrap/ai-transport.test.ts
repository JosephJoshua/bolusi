// The nota reader's wire: asked as the signed-in person on the device bearer, and every answer the
// server can give turned into the outcome the receive form explains. `fetch` is injected.
import { describe, expect, test, vi } from 'vitest';

import { createFetchNotaReader } from './ai-transport.js';

const MEDIA = '01920000-0000-7000-8000-0000000000f1';
const RESULT = {
  reading: {
    supplier: 'Sinar Jaya Part',
    number: 'SJ-0192',
    date: '2026-11-27',
    lines: [{ text: 'lcd ip 11 inc hitam', qty: 2, unitRp: 450_000, lineRp: 900_000, sure: true }],
    totalRp: 900_000,
  },
  lineChecks: [true],
  totalCheck: true,
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function reader(fetchImpl: typeof fetch, token: string | null = 'bdt_secret') {
  return createFetchNotaReader({
    baseUrl: 'https://api.example.com',
    deviceToken: () => Promise.resolve(token),
    personSession: () => Promise.resolve('bps_proof'),
    fetchImpl,
  })('u-manager');
}

describe('reading a nota photo', () => {
  test('asks as the person signed in, on the device bearer, and hands back the reading', async () => {
    const doFetch = vi.fn(async () => jsonResponse(200, RESULT));
    expect(await reader(doFetch as unknown as typeof fetch)(MEDIA)).toEqual({
      kind: 'read',
      result: RESULT,
    });
    const [url, init] = doFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/ai/read/nota');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer bdt_secret',
      'X-Acting-User': 'u-manager',
    });
    expect(JSON.parse(init.body as string)).toEqual({ mediaId: MEDIA });
  });

  test.each([
    [404, { error: { code: 'NOT_FOUND' } }, 'notYet'],
    [502, null, 'notYet'],
    [409, { error: { code: 'AI_BUDGET_USED' } }, 'budget'],
    [403, { error: { code: 'PERMISSION_DENIED' } }, 'denied'],
    [503, { error: { code: 'AI_UNAVAILABLE' } }, 'unavailable'],
    [200, { reading: 'not a reading' }, 'unavailable'],
  ])('a %i answer is %s', async (status, body, kind) => {
    const doFetch = vi.fn(async () => jsonResponse(status, body));
    expect(await reader(doFetch as unknown as typeof fetch)(MEDIA)).toEqual({ kind });
  });

  test('no connection is not yet, and a device with no token is denied without a call', async () => {
    const offline = vi.fn(async () => Promise.reject(new TypeError('Network request failed')));
    expect(await reader(offline as unknown as typeof fetch)(MEDIA)).toEqual({ kind: 'notYet' });
    const unused = vi.fn();
    expect(await reader(unused as unknown as typeof fetch, null)(MEDIA)).toEqual({
      kind: 'denied',
    });
    expect(unused).not.toHaveBeenCalled();
  });
});
