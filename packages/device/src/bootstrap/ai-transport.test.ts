// The nota reader's wire: asked as the signed-in person on the device bearer, and every answer the
// server can give turned into the outcome the receive form explains. `fetch` is injected.
import { describe, expect, test, vi } from 'vitest';

import {
  createFetchAiLimits,
  createFetchAssistant,
  createFetchConversations,
  createFetchCountSheetReader,
  createFetchNotaReader,
  createFetchReceiptReader,
} from './ai-transport.js';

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

describe('reading a count sheet photo', () => {
  test('asks its own route the same way, and a nota reply is no sheet', async () => {
    const sheet = {
      reading: {
        reference: 'OP-W4M-0003',
        lines: [{ row: 1, name: 'LCD iPhone 11', count: 4, damaged: null, sure: true, top: 210 }],
      },
      repeatedRows: [],
    };
    const doFetch = vi.fn(async () => jsonResponse(200, sheet));
    const read = createFetchCountSheetReader({
      baseUrl: 'https://api.example.com',
      deviceToken: () => Promise.resolve('bdt_secret'),
      fetchImpl: doFetch as unknown as typeof fetch,
    })('u-manager');
    expect(await read(MEDIA)).toEqual({ kind: 'read', result: sheet });
    const [url] = doFetch.mock.calls[0] as unknown as [string];
    expect(url).toBe('https://api.example.com/v1/ai/read/count-sheet');
    doFetch.mockImplementation(async () => jsonResponse(200, RESULT));
    expect(await read(MEDIA)).toEqual({ kind: 'unavailable' });
  });

  test('a receipt is read with the categories the form offers', async () => {
    const receipt = {
      reading: {
        shop: 'SPBU',
        date: '2026-11-30',
        what: 'Bensin motor',
        totalRp: 50_000,
        sure: true,
        categoryId: 'transport',
      },
    };
    const doFetch = vi.fn(async () => jsonResponse(200, receipt));
    const read = createFetchReceiptReader({
      baseUrl: 'https://api.example.com',
      deviceToken: () => Promise.resolve('bdt_secret'),
      fetchImpl: doFetch as unknown as typeof fetch,
    })('u-manager');
    const categories = [{ id: 'transport', name: 'Transportasi' }];
    expect(await read(MEDIA, categories)).toEqual({ kind: 'read', result: receipt });
    const [url, init] = doFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/ai/read/receipt');
    expect(JSON.parse(init.body as string)).toStrictEqual({ categories, mediaId: MEDIA });
  });
});

describe('AI limits', () => {
  const USAGE = {
    month: '2026-12',
    business: { limitRp: 500_000, spentRp: 2 },
    stores: [
      {
        storeId: '01920000-0000-7000-8000-0000000000a1',
        name: 'Toko Sentani',
        limitRp: null,
        spentRp: 2,
      },
    ],
  };
  const limits = (fetchImpl: typeof fetch) =>
    createFetchAiLimits({
      baseUrl: 'https://api.example.com',
      deviceToken: () => Promise.resolve('bdt_secret'),
      personSession: () => Promise.resolve('bps_proof'),
      fetchImpl,
    });

  test('reads the month as the person signed in, and sets a limit with PUT', async () => {
    const doFetch = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'PUT' ? jsonResponse(200, {}) : jsonResponse(200, USAGE),
    );
    const port = limits(doFetch as unknown as typeof fetch);
    expect(await port.usage({ actingUserId: 'u-owner' })).toEqual(USAGE);
    await port.setLimit({
      actingUserId: 'u-owner',
      change: { scope: 'business', monthlyRp: 300_000 },
    });
    const [url, init] = doFetch.mock.calls[1]!;
    expect(url).toBe('https://api.example.com/v1/ai/limits');
    expect(init?.method).toBe('PUT');
    expect(JSON.parse(String(init?.body))).toEqual({ scope: 'business', monthlyRp: 300_000 });
    expect((init?.headers as Record<string, string>)['X-Acting-User']).toBe('u-owner');
  });

  test('no connection, a refusal and an answer it cannot read each say why', async () => {
    const offline = limits((async () => {
      throw new TypeError('network');
    }) as unknown as typeof fetch);
    await expect(offline.usage({ actingUserId: 'u' })).rejects.toMatchObject({
      reason: 'offline',
    });
    const refused = limits((async () =>
      jsonResponse(403, { error: { code: 'PERMISSION_DENIED' } })) as unknown as typeof fetch);
    await expect(refused.usage({ actingUserId: 'u' })).rejects.toMatchObject({ reason: 'denied' });
    const garbled = limits((async () =>
      jsonResponse(200, { month: 1 })) as unknown as typeof fetch);
    await expect(garbled.usage({ actingUserId: 'u' })).rejects.toMatchObject({
      reason: 'unexpected',
    });
  });
});

describe('Tanya AI', () => {
  const ask = (fetchImpl: typeof fetch) =>
    createFetchAssistant({
      baseUrl: 'https://api.example.com',
      deviceToken: () => Promise.resolve('bdt_secret'),
      personSession: () => Promise.resolve('bps_proof'),
      fetchImpl,
    });
  const RES = { answer: 'Tidak ada servisan.', results: [] };

  test('asks as the person signed in and returns the answer with its figures', async () => {
    const doFetch = vi.fn(async () => jsonResponse(200, RES));
    const outcome = await ask(doFetch as unknown as typeof fetch)({
      actingUserId: 'u-owner',
      question: 'Berapa servisan hari ini?',
    });
    expect(outcome).toEqual({ kind: 'answered', res: RES });
    const [url, init] = (doFetch.mock.calls[0] as unknown as [string, RequestInit])!;
    expect(url).toBe('https://api.example.com/v1/ai/ask');
    expect(JSON.parse(String(init.body))).toEqual({ question: 'Berapa servisan hari ini?' });
    expect((init.headers as Record<string, string>)['X-Acting-User']).toBe('u-owner');
  });

  test('no connection, a refusal, a spent budget and a broken answer each say why', async () => {
    const run = (fetchImpl: () => Promise<Response>) =>
      ask(fetchImpl as unknown as typeof fetch)({ actingUserId: 'u', question: 'q' });
    expect(
      await run(async () => {
        throw new TypeError('network');
      }),
    ).toEqual({ kind: 'offline' });
    expect(
      await run(async () => jsonResponse(403, { error: { code: 'PERMISSION_DENIED' } })),
    ).toEqual({ kind: 'denied' });
    expect(await run(async () => jsonResponse(429, { error: { code: 'AI_BUDGET_USED' } }))).toEqual(
      {
        kind: 'budget',
      },
    );
    expect(await run(async () => jsonResponse(200, { answer: 1 }))).toEqual({
      kind: 'unavailable',
    });
    expect(await run(async () => jsonResponse(504, {}))).toEqual({ kind: 'offline' });
  });
});

describe('a question asked out loud', () => {
  const transcriber = (fetchImpl: typeof fetch) =>
    createFetchConversations({
      baseUrl: 'https://api.example.com',
      deviceToken: () => Promise.resolve('bdt_secret'),
      personSession: () => Promise.resolve('bps_proof'),
      fetchImpl,
    }).transcribe;
  const clip = { actingUserId: 'u-owner', mimeType: 'audio/mp4' as const, base64: 'AAAA' };

  test('is sent as the person and comes back as words, or as nothing heard', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(jsonResponse(200, { text: ' Stok LCD? ' })));
    expect(await transcriber(fetchImpl)(clip)).toStrictEqual({
      kind: 'written',
      text: 'Stok LCD?',
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/ai/transcribe');
    expect(JSON.parse(String(init.body))).toStrictEqual({ mimeType: 'audio/mp4', audio: 'AAAA' });
    expect((init.headers as Record<string, string>)['X-Acting-User']).toBe('u-owner');
    const silent = vi.fn(() => Promise.resolve(jsonResponse(200, { text: '  ' })));
    expect(await transcriber(silent)(clip)).toStrictEqual({ kind: 'unheard' });
  });

  test('a failure is one the screen explains', async () => {
    const answer = (status: number, body: unknown = {}) =>
      transcriber(() => Promise.resolve(jsonResponse(status, body)))(clip);
    expect(await answer(403)).toStrictEqual({ kind: 'denied' });
    expect(await answer(402, { error: { code: 'AI_BUDGET_USED' } })).toStrictEqual({
      kind: 'budget',
    });
    expect(await answer(504)).toStrictEqual({ kind: 'offline' });
    expect(await answer(500)).toStrictEqual({ kind: 'unavailable' });
    expect(await transcriber(() => Promise.reject(new Error('down')))(clip)).toStrictEqual({
      kind: 'offline',
    });
  });
});
