// "Gaji saya" over the wire: asked for as the person signed in, on the device bearer with their
// person session, and anything but their own statement is not shown. `fetch` is injected.
import { monthOf } from '@bolusi/modules/pay';
import { describe, expect, test, vi } from 'vitest';

import { createFetchElsewhereDays, createFetchOwnPay } from './pay-transport.js';

const AT = Date.UTC(2026, 10, 20, 3);
const STATEMENT = {
  userId: 'u-budi',
  terms: { salary: 3_000_000, commissionPercent: null },
  percent: 40,
  storePercent: 40,
  commission: { earned: 180_000, owed: 180_000, paid: 0, pending: 0, adjusted: 0 },
  servisan: [],
  adjustments: [],
  payouts: [
    {
      id: 'p-1',
      month: monthOf(AT),
      salary: 3_000_000,
      commission: 0,
      deduction: 0,
      paid: 3_000_000,
      account: 'cash',
      note: null,
      createdBy: 'u-owner',
      createdAt: AT,
      voidedAt: null,
      voidReason: null,
    },
  ],
  // The server's own month, which can be another one late in a UTC day.
  month: '1999-01',
  paidThisMonth: false,
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function ownPay(fetchImpl: typeof fetch, session: string | null = 'bps_session') {
  return createFetchOwnPay({
    baseUrl: 'https://api.example.com',
    deviceToken: () => Promise.resolve('bdt_secret'),
    personSession: () => Promise.resolve(session),
    fetchImpl,
  })('u-budi');
}

describe('Gaji saya over the wire', () => {
  test('asked for as the person, with their session, at the moment the screen shows', async () => {
    const doFetch = vi.fn(async () => jsonResponse(200, { statement: STATEMENT }));
    const result = await ownPay(doFetch as unknown as typeof fetch)(AT);
    const [url, init] = doFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://api.example.com/v1/pay/own?at=${AT}`);
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer bdt_secret',
      'X-Acting-User': 'u-budi',
      'X-Person-Session': 'bps_session',
    });
    // The month is the store's, as this device tells time.
    expect(result).toMatchObject({
      ok: true,
      statement: { userId: 'u-budi', month: monthOf(AT), paidThisMonth: true },
    });
  });

  test('no connection says so; a refusal or someone else’s statement is a failure', async () => {
    const offline = vi.fn(async () => {
      throw new TypeError('Network request failed');
    });
    expect(await ownPay(offline as unknown as typeof fetch)(AT)).toEqual({
      ok: false,
      reason: 'offline',
    });
    const refused = vi.fn(async () => jsonResponse(403, { code: 'ACTING_USER_INVALID' }));
    expect(await ownPay(refused as unknown as typeof fetch)(AT)).toEqual({
      ok: false,
      reason: 'failed',
    });
    const other = vi.fn(async () =>
      jsonResponse(200, { statement: { ...STATEMENT, userId: 'u-ani' } }),
    );
    expect(await ownPay(other as unknown as typeof fetch)(AT)).toEqual({
      ok: false,
      reason: 'failed',
    });
  });

  test('a phone of its own person sends no session', async () => {
    const doFetch = vi.fn(async () => jsonResponse(200, { statement: STATEMENT }));
    await ownPay(doFetch as unknown as typeof fetch, null)(AT);
    const [, init] = doFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(Object.keys(init.headers as object)).not.toContain('X-Person-Session');
  });
});

describe('the days at another store over the wire', () => {
  const ask = (response: () => Promise<Response>) => {
    const doFetch = vi.fn(response);
    const read = createFetchElsewhereDays({
      baseUrl: 'https://api.example.com',
      deviceToken: () => Promise.resolve('bdt_secret'),
      personSession: () => Promise.resolve('bps_session'),
      fetchImpl: doFetch as unknown as typeof fetch,
    })(
      'u-owner',
      's-1',
    )('2026-12');
    return { doFetch, read };
  };

  test('asked for one store and month, as the person', async () => {
    const body = {
      userIds: ['u-budi'],
      days: [{ userId: 'u-budi', day: '2026-12-10', store: 'B', inAt: 1, leave: null }],
    };
    const { doFetch, read } = ask(async () => jsonResponse(200, body));
    expect(await read).toEqual(body);
    const [url, init] = doFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/pay/elsewhere-days?storeId=s-1&month=2026-12');
    expect(init.headers).toMatchObject({ 'X-Acting-User': 'u-owner' });
  });

  test('offline, refused or unreadable, nothing is known', async () => {
    expect(await ask(() => Promise.reject(new TypeError('offline'))).read).toBeNull();
    expect(await ask(async () => jsonResponse(403, {})).read).toBeNull();
    expect(await ask(async () => jsonResponse(200, { userIds: [], days: [{}] })).read).toBeNull();
  });
});
