// The nota reader's wire: asked as the signed-in person on the device bearer, and every answer the
// server can give turned into the outcome the receive form explains. `fetch` is injected.
import { needsApprovalPin } from '@bolusi/core';
import { describe, expect, test, vi } from 'vitest';

import {
  createFetchAiLimits,
  createFetchAssistant,
  createFetchCharts,
  createFetchConversations,
  createFetchCountSheetReader,
  createFetchKtpReader,
  createFetchNotaReader,
  createFetchReceiptReader,
} from './ai-transport.js';
import { conversationTurns, endedDrafts } from '../models/assistant/model.js';

const MEDIA = '01920000-0000-7000-8000-0000000000f1';
const ASK = '01920000-0000-7000-8000-0000000000a5';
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
    sendPhoto: () => Promise.resolve(),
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
      sendPhoto: () => Promise.resolve(),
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
      sendPhoto: () => Promise.resolve(),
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
  const RES = { answer: 'Tidak ada servisan.', sources: [] };

  test('asks as the person signed in and returns the answer with its figures', async () => {
    const doFetch = vi.fn(async () => jsonResponse(200, RES));
    const outcome = await ask(doFetch as unknown as typeof fetch)({
      actingUserId: 'u-owner',
      app: 'pc',
      question: 'Berapa servisan hari ini?',
    });
    expect(outcome).toEqual({ kind: 'answered', res: RES });
    const [url, init] = (doFetch.mock.calls[0] as unknown as [string, RequestInit])!;
    expect(url).toBe('https://api.example.com/v1/ai/ask');
    expect(JSON.parse(String(init.body))).toEqual({
      app: 'pc',
      question: 'Berapa servisan hari ini?',
    });
    expect((init.headers as Record<string, string>)['X-Acting-User']).toBe('u-owner');
  });

  test('no connection, a refusal, a spent budget and a broken answer each say why', async () => {
    const run = (fetchImpl: () => Promise<Response>) =>
      ask(fetchImpl as unknown as typeof fetch)({ actingUserId: 'u', app: 'pc', question: 'q' });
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

  const streamed = (events: readonly unknown[]) =>
    new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''), {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    });

  test('its files go along, and what is wrong with one is said', async () => {
    const files = [{ name: 'harga.pdf', data: 'JVBERg==' }];
    const asked = async (status: number, body: unknown) => {
      const doFetch = vi.fn(async () => jsonResponse(status, body));
      const outcome = await ask(doFetch as unknown as typeof fetch)(
        { actingUserId: 'u', app: 'pc', question: 'q' },
        { files },
      );
      const [, init] = doFetch.mock.calls[0] as unknown as [string, RequestInit];
      expect(JSON.parse(init.body as string)).toMatchObject({ files });
      return outcome.kind;
    };
    const refused = (details?: object) => ({ error: { code: 'VALIDATION_FAILED', details } });
    expect(await asked(422, refused({ file: 'locked' }))).toBe('file.locked');
    expect(await asked(422, refused({ file: 'virus' }))).toBe('unavailable');
    expect(await asked(422, refused())).toBe('unavailable');
    expect(await asked(413, { error: { code: 'BODY_TOO_LARGE' } })).toBe('file.tooLarge');
  });

  test('a streamed answer tells each step and the words as they come, then lands whole', async () => {
    const doFetch = vi.fn(async () =>
      streamed([
        { type: 'step', step: { kind: 'thinking' } },
        {
          type: 'step',
          step: { kind: 'looking', at: [{ kind: 'figure', measure: 'repair.received' }] },
        },
        { type: 'text', text: 'Tidak' },
        { type: 'text', text: 'Tidak ada servisan.' },
        { type: 'done', res: RES },
      ]),
    );
    const steps: unknown[] = [];
    const texts: string[] = [];
    const outcome = await ask(doFetch as unknown as typeof fetch)(
      { actingUserId: 'u-owner', app: 'pc', question: 'Berapa servisan hari ini?' },
      { onStep: (step) => steps.push(step), onText: (text) => texts.push(text) },
    );
    expect(outcome).toEqual({ kind: 'answered', res: RES });
    expect(steps).toEqual([
      { kind: 'thinking' },
      { kind: 'looking', at: [{ kind: 'figure', measure: 'repair.received' }] },
    ]);
    expect(texts).toEqual(['Tidak', 'Tidak ada servisan.']);
    const [, init] = (doFetch.mock.calls[0] as unknown as [string, RequestInit])!;
    expect((init.headers as Record<string, string>)['Accept']).toBe('text/event-stream');
  });

  test('an error after the stream began says why; stopping aborts the request', async () => {
    const failing = vi.fn(async () =>
      streamed([
        { type: 'step', step: { kind: 'thinking' } },
        { type: 'error', error: { code: 'AI_BUDGET_USED' } },
      ]),
    );
    expect(
      await ask(failing as unknown as typeof fetch)({
        actingUserId: 'u',
        app: 'pc',
        question: 'q',
      }),
    ).toEqual({ kind: 'budget' });
    // No AI on the server at all is not "try again shortly".
    const off = vi.fn(async () =>
      streamed([{ type: 'error', error: { code: 'AI_UNAVAILABLE', details: { off: true } } }]),
    );
    expect(
      await ask(off as unknown as typeof fetch)({ actingUserId: 'u', app: 'pc', question: 'q' }),
    ).toEqual({ kind: 'off' });

    const stop = new AbortController();
    let sentSignal: AbortSignal | undefined;
    const hanging = vi.fn((_url: string, init: RequestInit) => {
      sentSignal ??= init.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    });
    const asked = ask(hanging as unknown as typeof fetch)(
      { actingUserId: 'u', app: 'pc', question: 'q' },
      { signal: stop.signal },
    );
    await vi.waitFor(() => expect(hanging).toHaveBeenCalled());
    stop.abort();
    expect(await asked).toEqual({ kind: 'offline' });
    expect(sentSignal?.aborted).toBe(true);
  });
});

describe('a question whose connection is lost', () => {
  const cut = (events: readonly unknown[]) =>
    new Response(
      new ReadableStream({
        start(stream) {
          const text = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
          if (text !== '') stream.enqueue(new TextEncoder().encode(text));
          setTimeout(() => stream.error(new TypeError('network')), 0);
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
    );
  const RES = { answer: 'Rp 2 juta.', sources: [] };
  const run = async (
    replies: readonly (() => Response | Promise<Response>)[],
    signal?: AbortSignal,
  ) => {
    vi.useFakeTimers();
    try {
      const calls: string[] = [];
      const left = [...replies];
      const outcome = createFetchAssistant({
        baseUrl: '',
        deviceToken: () => Promise.resolve('bdt_secret'),
        fetchImpl: (async (url: string, init: RequestInit) => {
          calls.push(`${String(init.method)} ${url}`);
          const next = left.shift();
          if (next === undefined) throw new TypeError('network');
          return next();
        }) as unknown as typeof fetch,
      })(
        { actingUserId: 'u', app: 'phone', question: 'q' },
        { askId: ASK, ...(signal && { signal }) },
      );
      await vi.advanceTimersByTimeAsync(120_000);
      return { outcome: await outcome, calls };
    } finally {
      vi.useRealTimers();
    }
  };
  const lost = () => Promise.reject(new TypeError('network'));
  const AGAIN = `GET /v1/ai/ask/${ASK}`;

  test('is followed again by its id, still being answered or kept by then', async () => {
    const text = { type: 'text', text: 'Rp 2' };
    expect(
      await run([
        () => cut([text]),
        lost,
        () => jsonResponse(502, {}),
        () => jsonResponse(200, RES),
      ]),
    ).toEqual({
      outcome: { kind: 'answered', res: RES },
      calls: ['POST /v1/ai/ask', AGAIN, AGAIN, AGAIN],
    });
    const whole = () => cut([text, { type: 'done', res: RES }]);
    expect((await run([() => cut([]), whole])).outcome).toEqual({ kind: 'answered', res: RES });
  });

  test('is offline when it cannot be found again, or was never sent', async () => {
    const gone = await run([() => cut([])]);
    expect(gone.outcome).toEqual({ kind: 'offline' });
    expect(gone.calls).toHaveLength(7);
    // It may have arrived without the phone hearing so: looked for once, not for a minute.
    const never = await run([lost]);
    expect(never).toEqual({ outcome: { kind: 'offline' }, calls: ['POST /v1/ai/ask', AGAIN] });
    const arrived = await run([lost, () => jsonResponse(200, RES)]);
    expect(arrived.outcome).toEqual({ kind: 'answered', res: RES });
    const unknown = await run([() => cut([]), () => jsonResponse(404, {})]);
    expect(unknown.outcome).toEqual({ kind: 'offline' });
  });

  test('stopped, the server is told and it is not looked for again', async () => {
    const stop = new AbortController();
    const told = () => new Response(null, { status: 204 });
    const { calls } = await run([() => (stop.abort(), cut([])), lost, told], stop.signal);
    // Told until it has heard.
    const stopped = `DELETE /v1/ai/ask/${ASK}`;
    expect(calls).toEqual(['POST /v1/ai/ask', stopped, stopped]);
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

describe('Tutup bulan', () => {
  const charts = (fetchImpl: typeof fetch) =>
    createFetchCharts({
      baseUrl: 'https://api.example.com',
      deviceToken: () => Promise.resolve('bdt_secret'),
      personSession: () => Promise.resolve('bps_proof'),
      fetchImpl,
    });
  const req = { month: '2026-10', action: 'close' } as const;
  const run = (answer: () => Promise<Response>) =>
    charts(answer as unknown as typeof fetch).month({ actingUserId: 'u-owner', req });

  test('closing is posted as the person, and each answer says what came of it', async () => {
    const doFetch = vi.fn(async () => jsonResponse(200, { month: '2026-10', closed: true }));
    expect(await run(doFetch)).toBe('done');
    const [url, init] = doFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/ai/reports/month');
    expect(JSON.parse(init.body as string)).toStrictEqual(req);
    expect(await run(async () => jsonResponse(422, { error: { code: 'VALIDATION_FAILED' } }))).toBe(
      'refused',
    );
    expect(await run(async () => jsonResponse(403, { error: { code: 'PERMISSION_DENIED' } }))).toBe(
      'denied',
    );
    expect(await run(async () => jsonResponse(503, {}))).toBe('offline');
  });

  test('the server asking for the approval PIN rejects as the refusal the app prompts on', async () => {
    const failure = await run(async () =>
      jsonResponse(403, { error: { code: 'DECISION_PIN_REQUIRED' } }),
    ).catch((error: unknown) => error);
    expect(needsApprovalPin(failure)).toBe(true);
  });
});

describe('reading a KTP', () => {
  const picture = { mimeType: 'image/jpeg', image: 'AAAA' } as const;
  const ktp = (fetchImpl: () => Promise<Response>) =>
    createFetchKtpReader({
      baseUrl: 'https://api.example.com',
      deviceToken: () => Promise.resolve('bdt_secret'),
      personSession: () => Promise.resolve('bps_proof'),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })('u-kasir')(picture);

  test('sends the picture itself and hands back what was read', async () => {
    const doFetch = vi.fn(async () => jsonResponse(200, { nik: '9271011203900001', name: null }));
    expect(await ktp(doFetch)).toEqual({
      kind: 'read',
      result: { nik: '9271011203900001', name: null },
    });
    const [url, init] = doFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v1/ai/read/ktp');
    expect(JSON.parse(init.body as string)).toEqual(picture);
  });

  test('says when nothing was legible, there is no connection, or it is not offered', async () => {
    expect(await ktp(async () => jsonResponse(200, { nik: null, name: null }))).toEqual({
      kind: 'unread',
    });
    expect(await ktp(async () => Promise.reject(new TypeError('Network request failed')))).toEqual({
      kind: 'offline',
    });
    expect(await ktp(async () => jsonResponse(503, { error: { code: 'AI_UNAVAILABLE' } }))).toEqual(
      { kind: 'unavailable' },
    );
  });
});

describe('a server newer than this app', () => {
  const ID = '01920000-0000-7000-8000-0000000000a1';
  const figure = (measure: string) => ({
    measure,
    by: 'total',
    unit: 'count',
    from: '2026-12-01',
    to: '2026-12-17',
    stores: [{ id: ID, name: 'Toko Sorong Kota' }],
    rows: [{ key: '', label: '', value: 3 }],
    total: 3,
  });
  const source = (ref: string, measure = 'repair.received') => ({
    ref,
    kind: 'figure',
    figure: figure(measure),
  });
  const unknownRecords = { ref: 'S2', kind: 'warranties', rows: [], found: 4 };
  const summary = (measures: readonly string[]) => ({
    day: '2026-12-17',
    findings: measures.map((measure) => ({
      id: ID,
      storeId: null,
      text: 'Servisan masuk lebih banyak.',
      sources: [figure('repair.received'), figure(measure)],
      aboutStaff: false,
      verdict: null,
    })),
    stores: [
      {
        id: ID,
        name: 'Toko Sorong Kota',
        figures: [],
        checks: measures.map((measure) => ({
          measure: measure === 'repair.received' ? 'repair.late' : measure,
          value: 2,
        })),
      },
    ],
  });
  const turn = {
    id: ID,
    question: 'Berapa servisan?',
    answer: 'Ada **3 servisan**.\n[[S1]]\n[[S2]]',
    sources: [source('S1'), unknownRecords, source('S3', 'repair.fromTheFuture')],
    today: '2026-12-17',
    followUps: [],
    helpful: null,
    askedAt: 1,
    summary: summary(['repair.fromTheFuture', 'repair.received']),
  };
  const config = (body: unknown) => ({
    baseUrl: 'https://api.example.com',
    deviceToken: () => Promise.resolve('bdt'),
    personSession: () => Promise.resolve('bps_proof'),
    fetchImpl: (async () => jsonResponse(200, body)) as unknown as typeof fetch,
  });

  test('a conversation opens without the sources, findings and checks it cannot read', async () => {
    const opened = await createFetchConversations(
      config({ id: ID, title: 'Servisan', turns: [turn] }),
    ).openSummary({ actingUserId: 'u' });
    if (opened.kind !== 'opened') throw new Error(opened.kind);
    const [read] = opened.res.turns;
    expect(read!.answer).toBe(turn.answer);
    expect(read!.sources.map(({ ref }) => ref)).toEqual(['S1']);
    expect(read!.summary!.findings).toHaveLength(1);
    expect(read!.summary!.findings![0]!.sources).toHaveLength(2);
    expect(read!.summary!.stores[0]!.checks).toEqual([{ measure: 'repair.late', value: 2 }]);
  });

  test('a draft it cannot read still closes the one it corrects, and says to update', async () => {
    const cost = { kind: 'money.cost', amountRp: 1, reason: 'r', categoryId: null };
    const LATER = '01920000-0000-7000-8000-0000000000a2';
    const later = { kind: 'money.costs', rows: [], replaces: [turn.id] };
    const opened = await createFetchConversations(
      config({
        id: ID,
        title: 'Biaya',
        turns: [
          { ...turn, drafts: [cost] },
          { ...turn, id: LATER, drafts: [later] },
        ],
      }),
    ).openSummary({ actingUserId: 'u' });
    if (opened.kind !== 'opened') throw new Error(opened.kind);
    const turns = conversationTurns(opened.res);
    expect([...endedDrafts(turns)]).toEqual([[turn.id, 'corrected']]);
    const { outcome } = turns[1]!;
    if (outcome?.kind !== 'answered') throw new Error(outcome?.kind);
    expect(outcome.answer.drafts).toMatchObject([{ turnId: LATER, draft: { kind: 'newer' } }]);
  });

  test('an answer lands without the source it cannot read, and one with no words does not', async () => {
    const ask = (body: unknown) =>
      createFetchAssistant(config(body))({
        actingUserId: 'u',
        app: 'pc',
        question: 'q',
      });
    expect(await ask({ answer: 'Ada 3.', sources: [unknownRecords, source('S1')] })).toMatchObject({
      kind: 'answered',
      res: { answer: 'Ada 3.', sources: [{ ref: 'S1' }] },
    });
    expect(await ask({ sources: [source('S1')] })).toEqual({ kind: 'unavailable' });
  });
});
