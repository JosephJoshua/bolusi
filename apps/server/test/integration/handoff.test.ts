// The phone handoff over the real middleware chain: a counter PC pairs, asks for steps and collects
// what the phone sends; the phone gets its page, waits for steps and sends. Time is virtual, so the
// long waits and the idle expiry are driven, never slept on.
import type { HandoffEventsResponse, HandoffPageLabels } from '@bolusi/schemas';
import { describe, expect, test } from 'vitest';

import {
  HandoffRelay,
  HANDOFF_STALL_MS,
  HANDOFF_IDLE_MS,
  HANDOFF_POLL_MS,
} from '../../src/handoff/relay.js';
import type { HubScheduler } from '../../src/realtime/hub.js';
import { enrollDevice, makeTestApp } from '../helpers/app.js';
import { readError } from '../helpers/http.js';

const ORIGIN = 'http://srv.test';
/** Lets a request reach the point where it waits. */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
const API = `${ORIGIN}/v1/handoff`;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const LABELS: HandoffPageLabels = {
  photoHint: 'Ambil foto, lalu kirim ke komputer.',
  signatureHint: 'Minta pelanggan tanda tangan <b>',
  take: 'Ambil foto',
  retake: 'Ulangi',
  clear: 'Hapus',
  send: 'Kirim ke komputer',
  sending: 'Mengirim…',
  sent: 'Terkirim.',
  waiting: 'Menunggu.',
  rotate: 'Putar HP.',
  rotateNow: 'Putar layar',
  failed: 'Belum terkirim.',
  withdrawn: 'Dibatalkan.',
  expired: 'Kedaluwarsa </script><script>alert(1)</script>',
  unreadable: 'Tidak bisa dibaca.',
  videoStart: 'Mulai rekam',
  videoStop: 'Berhenti',
  videoRetake: 'Rekam ulang',
  videoDenied: 'Izinkan kamera.',
  videoFailed: 'Kamera belum bisa menyala.',
  retry: 'Coba lagi',
  videoUnsupported: 'Browser ini tidak bisa merekam.',
  videoTooLarge: 'Videonya terlalu besar.',
};

/** Virtual time: `advance` fires the timers that fall due, in order. */
class FakeTime {
  ms = 0;
  #timers: { at: number; fn: () => void; live: boolean }[] = [];
  scheduler: HubScheduler = {
    setTimer: (delayMs, fn) => {
      const timer = { at: this.ms + delayMs, fn, live: true };
      this.#timers.push(timer);
      return { cancel: () => void (timer.live = false) };
    },
  };
  advance(byMs: number): void {
    const target = this.ms + byMs;
    for (;;) {
      const due = this.#timers
        .filter((t) => t.live && t.at <= target)
        .sort((a, b) => a.at - b.at)[0];
      if (due === undefined) break;
      this.ms = due.at;
      due.live = false;
      due.fn();
    }
    this.ms = target;
  }
}

const PC = {
  deviceId: '0190f000-0000-7000-8000-000000000001',
  tenantId: '0190f000-0000-7000-8000-0000000000aa',
  storeId: '0190f000-0000-7000-8000-0000000000bb',
  token: 'bdt_handoff0001',
};
const OTHER_PC = {
  ...PC,
  deviceId: '0190f000-0000-7000-8000-000000000002',
  token: 'bdt_handoff0002',
};

function harness(secureCookies = false) {
  const time = new FakeTime();
  const h = makeTestApp({ handoffRelay: new HandoffRelay(time.scheduler), secureCookies });
  const auth = enrollDevice(h, PC);
  const call = (path: string, init: RequestInit = {}, as = auth) =>
    h.app.request(`${API}${path}`, {
      ...init,
      headers: { Authorization: as, 'Content-Type': 'application/json', ...init.headers },
    });
  const pair = async (as = auth): Promise<{ id: string; page: string }> => {
    const res = await call('', { method: 'POST', body: JSON.stringify({ labels: LABELS }) }, as);
    expect(res.status).toBe(200);
    const { id, path } = (await res.json()) as { id: string; path: string };
    expect(path).toMatch(/^\/h\/[A-Za-z0-9_-]{32}$/);
    return { id, page: `${ORIGIN}${path}` };
  };
  const ask = async (
    id: string,
    kind: string,
    title: string,
    more: Record<string, unknown> = {},
  ): Promise<number> => {
    const res = await call(`/${id}/ask`, {
      method: 'POST',
      body: JSON.stringify({ kind, title, ...more }),
    });
    expect(res.status).toBe(200);
    return ((await res.json()) as { seq: number }).seq;
  };
  const events = async (id: string, after: number, as = auth): Promise<HandoffEventsResponse> => {
    const res = await call(`/${id}/events?after=${String(after)}`, {}, as);
    expect(res.status).toBe(200);
    return (await res.json()) as HandoffEventsResponse;
  };
  /** The pairing is not (or no longer) this PC's: the same 404 whichever it is. */
  const gone = async (id: string, as = auth): Promise<boolean> => {
    const res = await call(`/${id}/events?after=0`, {}, as);
    return res.status === 404 && (await readError(res)).error.code === 'NOT_FOUND';
  };
  /** The store phone's browser: it keeps the cookie each page sets and sends it back on that path. */
  const jar = new Map<string, string>();
  const phone = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const { pathname } = new URL(url);
    const cookie = [...jar].filter(([path]) => pathname.startsWith(path)).map(([, c]) => c);
    const res = await h.app.request(url, {
      ...init,
      headers: cookie.length === 0 ? {} : { Cookie: cookie.join('; ') },
    });
    const set = res.headers.get('set-cookie');
    if (set !== null) jar.set(/Path=([^;]+)/.exec(set)![1]!, set.split(';')[0]!);
    return res;
  };
  /** Opens the page as a browser does: the page, then its script's first ask for the step. */
  const open = async (page: string): Promise<Response> => {
    const res = await phone(page);
    if (res.status === 200) await phone(`${page}/next?v=-1`);
    return res;
  };
  const next = async (
    page: string,
    v: number,
  ): Promise<{ status: number; body: { v: number; ask: { seq: number } | null } }> => {
    const res = await phone(`${page}/next?v=${String(v)}`);
    return {
      status: res.status,
      body: res.status === 200 ? ((await res.json()) as never) : { v: -1, ask: null },
    };
  };
  const send = (
    page: string,
    seq: number,
    body: Uint8Array<ArrayBuffer> | string,
    { shot, id }: { shot?: string; id?: string } = {},
  ) => {
    const query = new URLSearchParams({
      seq: String(seq),
      ...(shot === undefined ? {} : { shot }),
      ...(id === undefined ? {} : { id }),
    });
    return phone(`${page}/send?${query.toString()}`, { method: 'POST', body });
  };
  return { h, time, auth, call, pair, ask, events, gone, phone, open, next, send };
}

describe('the phone page', () => {
  test('is served by its key, with its copy escaped and scripts locked down; the PC hears it opened', async () => {
    const { time, pair, open, events } = harness();
    const { id, page } = await pair();
    const res = await open(page);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-security-policy')).toMatch(/default-src 'none'/);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const html = await res.text();
    expect(html).toContain('Minta pelanggan tanda tangan &#60;b&#62;');
    expect(html).not.toContain('</script><script>alert(1)');
    expect(html).toContain('capture="environment"');
    expect(html).not.toMatch(/ style="/);
    // A clip is recorded in the page, and its take plays back from a blob.
    expect(html).toContain('getUserMedia');
    expect(res.headers.get('content-security-policy')).toMatch(/media-src blob:/);
    expect(await events(id, 0)).toEqual({ events: [{ n: 1, type: 'paired' }], ended: false });
    // A reload does not pair twice: there is no news for the PC.
    await open(page);
    const later = events(id, 1);
    await settle();
    time.advance(HANDOFF_POLL_MS);
    expect(await later).toEqual({ events: [], ended: false });
  });

  test('a wrong or ended key gets 410, and the key never reaches the access log', async () => {
    const { h, pair, call, open } = harness();
    const { id, page } = await pair();
    expect((await h.app.request(page.replace(/[^/]+$/, 'A'.repeat(32)))).status).toBe(410);
    expect((await h.app.request(`${ORIGIN}/h/short`)).status).toBe(410);
    await open(page);
    expect((await call(`/${id}`, { method: 'DELETE' })).status).toBe(204);
    const over = await open(page);
    expect(over.status).toBe(410);
    // The person sees what to do, and a wrong key reads the same as an ended one.
    const words = await over.text();
    expect(words).toContain('Pindai kode baru dari komputer.');
    expect(words).not.toContain('<script');
    const wrong = await h.app.request(page.replace(/[^/]+$/, 'A'.repeat(32)));
    const unnonced = (html: string) => html.replace(/nonce="[^"]+"/, '');
    expect(unnonced(await wrong.text())).toBe(unnonced(words));
    const key = page.split('/h/')[1]!;
    expect(h.accessLogs.some((log) => log.path.includes(key))).toBe(false);
    expect(h.accessLogs.some((log) => log.path === '/h/:key')).toBe(true);
  });
});

describe('only the phone that opened the page', () => {
  test('can use the pairing; someone else holding the QR key gets 410 and cannot send', async () => {
    const { h, pair, ask, events, phone, open, next, send } = harness();
    const { id, page } = await pair();
    expect((await phone(page)).status).toBe(200);
    const bound = await phone(`${page}/next?v=-1`);
    expect(bound.status).toBe(200);
    const cookie = bound.headers.get('set-cookie')!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toContain(`Path=${new URL(page).pathname}`);
    const sign = await ask(id, 'signature', 'Tanda tangan pelanggan');

    // A stranger who photographed the QR before the store phone scanned it.
    const strokes = JSON.stringify({
      strokes: [
        [
          { x: 1, y: 1 },
          { x: 500, y: 300 },
        ],
      ],
    });
    expect((await h.app.request(page)).status).toBe(410);
    expect((await h.app.request(`${page}/next?v=-1`)).status).toBe(410);
    const forged = await h.app.request(`${page}/send?seq=${String(sign)}`, {
      method: 'POST',
      body: strokes,
    });
    expect(forged.status).toBe(410);
    const wrongCookie = await h.app.request(`${page}/send?seq=${String(sign)}`, {
      method: 'POST',
      body: strokes,
      headers: { Cookie: 'handoff_phone=' + 'A'.repeat(32) },
    });
    expect(wrongCookie.status).toBe(410);

    // None of that reached the PC or spent the step: the store phone still has its step, can reload the page, and its signature arrives.
    expect((await next(page, 0)).body.ask?.seq).toBe(sign);
    expect((await open(page)).status).toBe(200);
    expect((await send(page, sign, strokes)).status).toBe(204);
    expect((await events(id, 1)).events.map((event) => event.type)).toEqual(['signature']);
  });
});

describe('the phone cookie', () => {
  test('is Secure from config, though the proxy hands the server a plain-http request', async () => {
    const { pair, phone } = harness(true);
    const { page } = await pair();
    expect(page.startsWith('http:')).toBe(true);
    await phone(page);
    expect((await phone(`${page}/next?v=-1`)).headers.get('set-cookie')).toMatch(/; Secure/);
    const plain = harness(false);
    const other = await plain.pair();
    await plain.phone(other.page);
    const cookie = (await plain.phone(`${other.page}/next?v=-1`)).headers.get('set-cookie');
    expect(cookie).not.toMatch(/Secure/);
  });
});

describe('serving the page binds nothing', () => {
  test('a HEAD or a link preview leaves the pairing to the browser that runs the page', async () => {
    const { h, pair, events, phone, open, next } = harness();
    const { id, page } = await pair();
    const head = await h.app.request(page, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('set-cookie')).toBeNull();
    const preview = await h.app.request(page);
    expect(preview.status).toBe(200);
    expect(preview.headers.get('set-cookie')).toBeNull();

    // The person's browser runs the page and becomes the phone; it reloads fine.
    expect((await open(page)).status).toBe(200);
    // Its first event: nothing paired before it ran the page.
    expect((await events(id, 0)).events).toEqual([{ n: 1, type: 'paired' }]);
    expect((await phone(page)).status).toBe(200);
    expect((await next(page, -1)).status).toBe(200);

    // The previewer coming back now gets 410, as anyone else holding the key does.
    expect((await h.app.request(page)).status).toBe(410);
    expect((await h.app.request(page, { method: 'HEAD' })).status).toBe(410);
  });
});

describe('one pairing for every step', () => {
  test('each step reaches the phone and what it sends reaches the PC, without a new code', async () => {
    const { pair, ask, events, open, next, send } = harness();
    const { id, page } = await pair();
    await open(page);
    expect(await next(page, -1)).toEqual({ status: 200, body: { v: 0, ask: null } });

    // The phone waits; the PC asks for a photo and the wait ends with it.
    const waiting = next(page, 0);
    const front = await ask(id, 'photo', 'Depan');
    expect(await waiting).toEqual({
      status: 200,
      body: { v: 1, ask: { seq: front, kind: 'photo', title: 'Depan' } },
    });
    // The PC is waiting too; the phone's photo ends that wait.
    const collecting = events(id, 1);
    expect((await send(page, front, JPEG)).status).toBe(204);
    expect(await collecting).toEqual({
      events: [{ n: 2, type: 'photo', seq: front, jpeg: Buffer.from(JPEG).toString('base64') }],
      ended: false,
    });
    expect((await next(page, 1)).body).toEqual({ v: 2, ask: null });

    const sign = await ask(id, 'signature', 'Tanda tangan');
    expect((await next(page, 2)).body.ask).toEqual({
      seq: sign,
      kind: 'signature',
      title: 'Tanda tangan',
    });
    const strokes = [
      [
        { x: 10, y: 20 },
        { x: 900, y: -5 },
      ],
    ];
    expect((await send(page, sign, JSON.stringify({ strokes }))).status).toBe(204);
    expect((await events(id, 2)).events).toEqual([
      {
        n: 3,
        type: 'signature',
        seq: sign,
        strokes: [
          [
            { x: 10, y: 20 },
            { x: 800, y: 0 },
          ],
        ],
      },
    ]);
  });

  const SIDES = ['depan', 'belakang', 'kiri'].map((id) => ({ id, title: `Sisi ${id}` }));
  /** A photo of `size` bytes, told apart by its last one. */
  const photo = (size: number, mark = 0): Uint8Array<ArrayBuffer> => {
    const bytes = new Uint8Array(size);
    bytes.set(JPEG);
    bytes[size - 1] = mark;
    return bytes;
  };

  test('takes several photos for one step in any order, and ends it with the last', async () => {
    const { pair, ask, open, next, send, events } = harness();
    const { id, page } = await pair();
    await open(page);
    const seq = await ask(id, 'photo', 'Foto HP', { shots: SIDES });
    expect((await next(page, -1)).body.ask).toMatchObject({ seq, shots: SIDES });
    expect((await send(page, seq, JPEG, { shot: 'kiri' })).status).toBe(204);
    expect((await send(page, seq, JPEG, { shot: 'depan' })).status).toBe(204);
    // A reloaded page is told which ones came.
    expect((await next(page, -1)).body.ask).toMatchObject({ seq, done: ['kiri', 'depan'] });
    // Not one of the step's, or not saying which.
    expect((await send(page, seq, JPEG, { shot: 'atas' })).status).toBe(409);
    expect((await send(page, seq, JPEG)).status).toBe(409);
    expect((await send(page, seq, JPEG, { shot: 'belakang' })).status).toBe(204);
    expect((await next(page, -1)).body.ask).toBeNull();
    expect((await events(id, 1)).events).toMatchObject(
      ['kiri', 'depan', 'belakang'].map((shot) => ({ type: 'photo', seq, shot })),
    );
  });

  test('a send tried again after its answer was lost is taken once', async () => {
    const { pair, ask, open, send, events } = harness();
    const { id, page } = await pair();
    await open(page);
    const many = await ask(id, 'photo', 'Foto HP', { shots: SIDES });
    for (let tries = 0; tries < 2; tries += 1)
      expect((await send(page, many, JPEG, { shot: 'depan', id: 'a1' })).status).toBe(204);
    const one = await ask(id, 'photo', 'Nota');
    // The step is over after the first, and the second still hears that it arrived.
    for (let tries = 0; tries < 2; tries += 1)
      expect((await send(page, one, JPEG, { id: 'b1' })).status).toBe(204);
    expect((await events(id, 1)).events.map((event) => 'seq' in event && event.seq)).toEqual([
      many,
      one,
    ]);
  });

  test('a step asked during a series comes first, and the series goes on after it', async () => {
    const { pair, ask, call, open, next, send } = harness();
    const { id, page } = await pair();
    await open(page);
    const many = await ask(id, 'photo', 'Foto HP', { shots: SIDES });
    const sign = await ask(id, 'signature', 'Tanda tangan');
    expect((await next(page, -1)).body.ask?.seq).toBe(sign);
    // Photos still on their way go through meanwhile.
    expect((await send(page, many, JPEG, { shot: 'depan' })).status).toBe(204);
    const strokes = JSON.stringify({ strokes: [[{ x: 1, y: 2 }]] });
    expect((await send(page, sign, strokes)).status).toBe(204);
    expect((await next(page, -1)).body.ask).toMatchObject({ seq: many, done: ['depan'] });
    await call(`/${id}/withdraw`, { method: 'POST', body: JSON.stringify({ seq: many }) });
    expect((await next(page, -1)).body.ask).toBeNull();
    expect((await send(page, many, JPEG, { shot: 'kiri' })).status).toBe(409);
  });

  test('a PC that is slow to collect gets every photo, a few at a time', async () => {
    const { pair, ask, open, send, events } = harness();
    const { id, page } = await pair();
    await open(page);
    const shots = Array.from({ length: 12 }, (_, at) => ({ id: String(at), title: `Foto ${at}` }));
    const seq = await ask(id, 'photo', 'Foto HP', { shots });
    for (const shot of shots)
      expect((await send(page, seq, photo(300_000), { shot: shot.id })).status).toBe(204);
    const got: (string | undefined)[] = [];
    for (let after = 1, rounds = 0; got.length < 12 && rounds < 12; rounds += 1) {
      const answer = (await events(id, after)).events;
      expect(JSON.stringify(answer).length).toBeLessThan(1_300_000);
      for (const event of answer) {
        if (event.type === 'photo') got.push(event.shot);
        after = event.n;
      }
    }
    expect(got).toEqual(shots.map((shot) => shot.id));
  });

  test('tells the phone to keep its photos when the PC has collected none for long', async () => {
    const { pair, ask, open, send, events } = harness();
    const { id, page } = await pair();
    await open(page);
    const shots = Array.from({ length: 8 }, (_, at) => ({ id: String(at), title: `Foto ${at}` }));
    const seq = await ask(id, 'photo', 'Foto HP', { shots });
    const statuses: number[] = [];
    for (const shot of shots)
      statuses.push((await send(page, seq, photo(4_000_000), { shot: shot.id })).status);
    expect(statuses).toEqual([204, 204, 204, 204, 503, 503, 503, 503]);
    const first = (await events(id, 1)).events[0]!;
    await events(id, first.n);
    expect((await send(page, seq, photo(4_000_000), { shot: '4' })).status).toBe(204);
  });

  test('refuses a step with shots that are not photos, or named alike', async () => {
    const { pair, call } = harness();
    const { id } = await pair();
    const shots = [SIDES[0], SIDES[0]];
    for (const body of [
      { kind: 'photo', title: 'Foto', shots },
      { kind: 'signature', title: 'Foto', shots: SIDES },
      { kind: 'photo', title: 'Foto', shots: [] },
    ])
      expect(
        (await call(`/${id}/ask`, { method: 'POST', body: JSON.stringify(body) })).status,
      ).toBe(422);
  });

  test('refuses a send for a step the PC backed out of or replaced', async () => {
    const { pair, ask, call, open, next, send, events } = harness();
    const { id, page } = await pair();
    await open(page);
    const first = await ask(id, 'photo', 'Depan');
    await call(`/${id}/withdraw`, { method: 'POST', body: JSON.stringify({ seq: first }) });
    expect((await next(page, 1)).body.ask).toBeNull();
    expect((await send(page, first, JPEG)).status).toBe(409);
    const second = await ask(id, 'photo', 'Belakang');
    const third = await ask(id, 'photo', 'Atas');
    expect((await send(page, second, JPEG)).status).toBe(409);
    expect((await send(page, third, JPEG)).status).toBe(204);
    expect((await events(id, 1)).events.map((event) => event.type)).toEqual(['photo']);
  });

  test('refuses what is not a photo, a bad signature, and one past the size limit', async () => {
    const { pair, ask, open, next, send } = harness();
    const { id, page } = await pair();
    await open(page);
    const photo = await ask(id, 'photo', 'Depan');
    expect((await send(page, photo, new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).status).toBe(415);
    expect((await send(page, photo, new Uint8Array(5 * 1024 * 1024).fill(0xff))).status).toBe(413);
    const sign = await ask(id, 'signature', 'Tanda tangan');
    for (const body of ['nope', '{"strokes":[]}', '{"strokes":[[{"x":"1","y":2}]]}']) {
      expect((await send(page, sign, body)).status, body).toBe(400);
    }
    // None of that spent the step.
    expect((await next(page, 0)).body.ask?.seq).toBe(sign);
  });
});

describe('a video step', () => {
  // An MP4's first box ("ftyp" after its size), bigger than a photo may be.
  const mp4 = (size: number): Uint8Array<ArrayBuffer> => {
    const bytes = new Uint8Array(size).fill(7);
    bytes.set([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70]);
    return bytes;
  };

  test('reaches the phone with its hint and limit, and the PC fetches the clip it sent', async () => {
    const { pair, ask, events, next, send, call } = harness();
    const { id, page } = await pair();
    const seq = await ask(id, 'video', 'Video kepemilikan', {
      hint: 'Minta pelanggan bilang HP ini miliknya.',
      maxMs: 60_000,
    });
    expect((await next(page, 0)).body.ask).toEqual({
      seq,
      kind: 'video',
      title: 'Video kepemilikan',
      hint: 'Minta pelanggan bilang HP ini miliknya.',
      maxMs: 60_000,
    });
    const clip = mp4(6 * 1024 * 1024);
    expect((await send(page, seq, clip)).status).toBe(204);
    expect((await events(id, 1)).events).toEqual([
      { n: 2, type: 'video', seq, mime: 'video/mp4', sizeBytes: clip.length },
    ]);
    const res = await call(`/${id}/clip/${String(seq)}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('video/mp4');
    // Compared as buffers: a deep equal over 6 MB takes far too long.
    expect(Buffer.from(await res.arrayBuffer()).equals(Buffer.from(clip))).toBe(true);
    // A fetch cut short can be tried again, until the next step lets the clip go.
    expect((await call(`/${id}/clip/${String(seq)}`)).status).toBe(200);
    await ask(id, 'photo', 'Depan');
    expect((await call(`/${id}/clip/${String(seq)}`)).status).toBe(404);
  });

  test('takes WebM too, and refuses what is not a clip or is past the cap', async () => {
    const { pair, ask, open, send, events, next } = harness();
    const { id, page } = await pair();
    await open(page);
    const seq = await ask(id, 'video', 'Video', { maxMs: 60_000 });
    expect((await send(page, seq, JPEG)).status).toBe(415);
    expect((await send(page, seq, mp4(49 * 1024 * 1024))).status).toBe(413);
    // None of that spent the step.
    expect((await next(page, 0)).body.ask?.seq).toBe(seq);
    const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]);
    expect((await send(page, seq, webm)).status).toBe(204);
    expect((await events(id, 1)).events[0]).toMatchObject({ type: 'video', mime: 'video/webm' });
  });

  test('lets the clip go once the PC has collected past it, or backed out', async () => {
    const { time, pair, ask, open, send, events, call } = harness();
    const { id, page } = await pair();
    await open(page);
    const first = await ask(id, 'video', 'Video', { maxMs: 60_000 });
    expect((await send(page, first, mp4(64))).status).toBe(204);
    expect((await call(`/${id}/clip/${String(first)}`)).status).toBe(200);
    const past = events(id, 2);
    await settle();
    time.advance(HANDOFF_POLL_MS);
    await past;
    expect((await call(`/${id}/clip/${String(first)}`)).status).toBe(404);

    const second = await ask(id, 'video', 'Video', { maxMs: 60_000 });
    expect((await send(page, second, mp4(64))).status).toBe(204);
    await call(`/${id}/withdraw`, { method: 'POST', body: JSON.stringify({ seq: second }) });
    expect((await call(`/${id}/clip/${String(second)}`)).status).toBe(404);
  });

  test('takes one send at a time, and refuses a stale one before reading it', async () => {
    const { pair, ask, open, phone, send } = harness();
    const { id, page } = await pair();
    await open(page);
    const seq = await ask(id, 'video', 'Video', { maxMs: 60_000 });
    expect((await send(page, seq + 1, mp4(64))).status).toBe(409);
    // A slow upload is still coming in when the phone sends again.
    let finish!: () => void;
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(mp4(64));
        await new Promise<void>((resolve) => (finish = resolve));
        controller.close();
      },
    });
    const slow = phone(`${page}/send?seq=${String(seq)}`, {
      method: 'POST',
      body,
      duplex: 'half',
    } as RequestInit);
    await settle();
    // Try again in a moment: nothing says the phone's own copy may go.
    expect((await send(page, seq, mp4(64))).status).toBe(503);
    finish();
    expect((await slow).status).toBe(204);
  });

  test('a photo whose line was lost halfway holds the next one off for a moment only', async () => {
    const { time, pair, ask, open, phone, send } = harness();
    const { id, page } = await pair();
    await open(page);
    const seq = await ask(id, 'photo', 'Foto HP', {
      shots: [{ id: 'depan', title: 'Sisi depan' }],
    });
    void phone(`${page}/send?seq=${String(seq)}&shot=depan`, {
      method: 'POST',
      body: new ReadableStream<Uint8Array>({ start: (body) => body.enqueue(JPEG) }),
      duplex: 'half',
    } as RequestInit);
    await settle();
    expect((await send(page, seq, JPEG, { shot: 'depan' })).status).toBe(503);
    time.advance(HANDOFF_STALL_MS);
    expect((await send(page, seq, JPEG, { shot: 'depan' })).status).toBe(204);
  });

  test("another PC cannot fetch this PC's clip", async () => {
    const { h, pair, ask, open, send, call } = harness();
    const other = enrollDevice(h, OTHER_PC);
    const { id, page } = await pair();
    await open(page);
    const seq = await ask(id, 'video', 'Video', { maxMs: 60_000 });
    expect((await send(page, seq, mp4(64))).status).toBe(204);
    expect((await call(`/${id}/clip/${String(seq)}`, {}, other)).status).toBe(404);
  });
});

describe('the pairing', () => {
  test('belongs to the PC that made it', async () => {
    const { h, pair, ask, call, gone } = harness();
    const other = enrollDevice(h, OTHER_PC);
    const { id } = await pair();
    const res = await call(
      `/${id}/ask`,
      {
        method: 'POST',
        body: JSON.stringify({ kind: 'photo', title: 'Depan' }),
      },
      other,
    );
    expect(res.status).toBe(404);
    expect((await readError(res)).error.code).toBe('NOT_FOUND');
    expect(await gone(id, other)).toBe(true);
    expect((await call(`/${id}`, { method: 'DELETE' }, other)).status).toBe(404);
    await ask(id, 'photo', 'Depan'); // still the first PC's
  });

  test('a new code ends the old one, and a waiting phone and PC hear it', async () => {
    const { pair, events, open, next } = harness();
    const first = await pair();
    await open(first.page);
    const phone = next(first.page, 0);
    const pc = events(first.id, 1);
    const second = await pair();
    expect((await phone).status).toBe(410);
    expect(await pc).toEqual({ events: [], ended: true });
    expect((await open(first.page)).status).toBe(410);
    expect((await open(second.page)).status).toBe(200);
  });

  test('ends after half an hour with no step, and a wait with no news is answered empty', async () => {
    const { time, pair, ask, events, gone, open, next } = harness();
    const { id, page } = await pair();
    await open(page);
    const quiet = events(id, 1);
    await settle();
    time.advance(HANDOFF_POLL_MS);
    expect(await quiet).toEqual({ events: [], ended: false });
    await ask(id, 'photo', 'Depan');
    time.advance(HANDOFF_IDLE_MS - 1);
    expect((await next(page, 0)).status).toBe(200);
    time.advance(1);
    expect((await next(page, 0)).status).toBe(410);
    expect(await gone(id)).toBe(true);
  });

  test('takes only well-formed asks', async () => {
    const { pair, call } = harness();
    const { id } = await pair();
    for (const body of [
      // A clip needs its time limit, and one no longer than the cap.
      { kind: 'video', title: 'x' },
      { kind: 'video', title: 'x', maxMs: 10 * 60 * 1000 },
      { kind: 'photo', title: 'x'.repeat(301) },
      {},
    ]) {
      const res = await call(`/${id}/ask`, { method: 'POST', body: JSON.stringify(body) });
      expect(res.status).toBe(422);
    }
    const res = await call('', { method: 'POST', body: JSON.stringify({ labels: { take: 'x' } }) });
    expect(res.status).toBe(422);
  });

  test('needs an enrolled device', async () => {
    const { h } = harness();
    const res = await h.app.request(API, {
      method: 'POST',
      body: JSON.stringify({ labels: LABELS }),
      headers: { 'Content-Type': 'application/json' },
    });
    expect(res.status).toBe(401);
  });
});
