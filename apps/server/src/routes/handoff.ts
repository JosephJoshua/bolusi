// The phone handoff (handoff/relay.ts): the counter PC's side under /v1 with its device token, and
// the store phone's page outside it, reached only by the pairing's secret key.
//
//   POST   /v1/handoff                 a new pairing (and QR) for this PC → { id, path }
//   POST   /v1/handoff/:id/ask         put a photo, signature or video step in front of the phone → { seq }
//   POST   /v1/handoff/:id/withdraw    the PC backed out of that step
//   GET    /v1/handoff/:id/events      what the phone did since `after`, held open a while
//   GET    /v1/handoff/:id/clip/:seq   the clip the phone sent for that step, as its bytes
//   DELETE /v1/handoff/:id             end the pairing
//
//   GET    /h/:key                     the phone page
//   GET    /h/:key/next?v=             the phone's current step, held open until it changes
//   POST   /h/:key/send?seq=&id=&shot= a JPEG, signature strokes or a clip for that step; `id` names
//                                      this send, so one tried again is taken once, and `shot` says
//                                      which photo it is for a step that asked for several
//
// The phone routes answer with bare statuses the page reads (410 the pairing is over, 409 the step
// was withdrawn or replaced, 413/415/400 a send it cannot take, 503 try again in a moment). A wrong key gets the same 410 as
// an ended one, so keys cannot be probed. The page itself, which a person looks at, says with its 410
// to scan a new code.
//
// The key alone works once. The first browser whose page script asks /next gets a phone secret in
// an HttpOnly cookie scoped to /h/<key>; /next, /send and any reopen need it after that, so someone
// who photographed the QR gets 410 once the store phone opened it. The same phone reloading still
// works. Serving the page binds nothing: a HEAD or a link preview must not take the pairing. SameSite is
// Lax, not Strict: a phone that opened the page from a QR scanner app and reloads it is a
// cross-site navigation, and Strict would drop the cookie there.
import { randomBytes } from 'node:crypto';

import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';

import {
  HANDOFF_LIMITS,
  HANDOFF_PAD,
  zHandoffAskBody,
  zHandoffPairBody,
  zHandoffWithdrawBody,
  type HandoffAskResponse,
  type HandoffEventsResponse,
  type HandoffPairResponse,
} from '@bolusi/schemas';

import type { ServerDeps } from '../deps.js';
import type { AppEnv, DevicePrincipal } from '../env.js';
import { ApiError } from '../errors.js';
import { handoffGonePage, handoffPage } from '../handoff/page.js';
import { HANDOFF_SEND_ID_MAX, sendLimit, type HandoffSession } from '../handoff/relay.js';
import { zJson, zQuery } from '../middleware/validator-hook.js';
import { serverWords } from '../words.js';

const KEY = /^[A-Za-z0-9_-]{32}$/;

/** A counter PC's device token; owner control sessions have no camera to stand in for. */
function deviceOf(c: Context<AppEnv>): DevicePrincipal {
  const device = c.get('device');
  if (device === undefined) throw new ApiError('AUTH_TOKEN_INVALID');
  return device;
}

export function createHandoffRouter(deps: ServerDeps) {
  const relay = deps.handoffRelay;
  const own = (c: Context<AppEnv>): HandoffSession => {
    const session = relay.forDevice(deviceOf(c), c.req.param('id') ?? '');
    if (session === null) throw new ApiError('NOT_FOUND');
    return session;
  };

  return new Hono<AppEnv>()
    .post('/', zJson(zHandoffPairBody), (c) => {
      const session = relay.pair(deviceOf(c), c.req.valid('json').labels);
      const body: HandoffPairResponse = { id: session.id, path: `/h/${session.key}` };
      return c.json(body);
    })
    .post('/:id/ask', zJson(zHandoffAskBody), (c) => {
      const body: HandoffAskResponse = { seq: relay.ask(own(c), c.req.valid('json')) };
      return c.json(body);
    })
    .post('/:id/withdraw', zJson(zHandoffWithdrawBody), (c) => {
      relay.withdraw(own(c), c.req.valid('json').seq);
      return c.body(null, 204);
    })
    .get('/:id/events', zQuery(z.object({ after: z.coerce.number().int().min(0) })), async (c) => {
      // Ended, expired, replaced or not this PC's: 404, and the PC shows a new code when it next
      // needs the phone.
      const session = own(c);
      const events = await relay.collect(session, c.req.valid('query').after, c.req.raw.signal);
      const body: HandoffEventsResponse = { events, ended: session.ended };
      return c.json(body);
    })
    .get('/:id/clip/:seq', (c) => {
      const clip = relay.clip(own(c), Number(c.req.param('seq')));
      if (clip === null) throw new ApiError('NOT_FOUND');
      c.header('Content-Type', clip.mime);
      c.header('Cache-Control', 'no-store');
      return c.body(clip.bytes as Uint8Array<ArrayBuffer>);
    })
    .delete('/:id', (c) => {
      relay.end(own(c));
      return c.body(null, 204);
    });
}

const PHONE_HEADERS = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
} as const;

/** The id the page gave this send; one too long to be the page's is not remembered. */
function sendIdOf(c: Context<AppEnv>): string | undefined {
  const id = c.req.query('id');
  return id !== undefined && id.length <= HANDOFF_SEND_ID_MAX ? id : undefined;
}

function bare(c: Context<AppEnv>, status: 204 | 400 | 409 | 410 | 413 | 415 | 503): Response {
  for (const [name, value] of Object.entries(PHONE_HEADERS)) c.header(name, value);
  return c.body(null, status);
}

function gonePage(c: Context<AppEnv>): Response | Promise<Response> {
  const nonce = randomBytes(16).toString('base64');
  for (const [name, value] of Object.entries(PHONE_HEADERS)) c.header(name, value);
  c.header(
    'Content-Security-Policy',
    `default-src 'none'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'`,
  );
  return c.html(handoffGonePage(serverWords().t('core.handoff.page.expired'), nonce), 410);
}

/** The cookie holding the paired phone's secret; its path keeps it to that one pairing. */
const PHONE_COOKIE = 'handoff_phone';

export function createHandoffPageRouter(deps: ServerDeps) {
  const relay = deps.handoffRelay;
  const sessionOf = (c: Context<AppEnv>): HandoffSession | null => {
    const key = c.req.param('key') ?? '';
    return KEY.test(key) ? relay.forKey(key) : null;
  };
  /** The pairing, only when this request comes from the phone that opened it. */
  const phoneSessionOf = (c: Context<AppEnv>): HandoffSession | null => {
    const session = sessionOf(c);
    return session !== null && relay.isPhone(session, getCookie(c, PHONE_COOKIE)) ? session : null;
  };

  return new Hono<AppEnv>()
    .get('/:key', (c) => {
      // Serving the page binds nothing, so a HEAD, a link preview or a QR scanner's prefetch cannot
      // take the pairing from the browser the person opens it in. Once bound, only that phone.
      const session = sessionOf(c);
      if (session === null) return gonePage(c);
      if (session.phoneSecret !== null && !relay.isPhone(session, getCookie(c, PHONE_COOKIE))) {
        return gonePage(c);
      }
      const nonce = randomBytes(16).toString('base64');
      for (const [name, value] of Object.entries(PHONE_HEADERS)) c.header(name, value);
      c.header(
        'Content-Security-Policy',
        `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src blob:; media-src blob:; connect-src 'self'; base-uri 'none'; form-action 'none'`,
      );
      return c.html(handoffPage(session.labels, nonce, HANDOFF_PAD, HANDOFF_LIMITS));
    })
    .get('/:key/next', async (c) => {
      // The page's script asks for its step first, so the first browser that runs it is the phone.
      let session = phoneSessionOf(c);
      if (session === null) {
        const unbound = sessionOf(c);
        if (unbound === null || unbound.phoneSecret !== null) return bare(c, 410);
        const secret = relay.opened(unbound, undefined);
        if (secret === null) return bare(c, 410);
        setCookie(c, PHONE_COOKIE, secret, {
          path: `/h/${unbound.key}`,
          httpOnly: true,
          sameSite: 'Lax',
          // From config: behind the TLS-terminating proxy the request URL is always http.
          secure: deps.secureCookies,
        });
        session = unbound;
      }
      const seen = Number(c.req.query('v') ?? '-1');
      await relay.waitForStep(session, seen, c.req.raw.signal);
      if (session.ended) return bare(c, 410);
      for (const [name, value] of Object.entries(PHONE_HEADERS)) c.header(name, value);
      return c.json({ v: session.version, ask: session.asks[0] ?? null });
    })
    .post(
      '/:key/send',
      // Refused before a byte is read: a send for a step that is gone, or while another is still
      // coming in. What a send may carry depends on the step: a clip is far bigger than a photo.
      async (c, next) => {
        const session = phoneSessionOf(c);
        if (session === null) return bare(c, 410);
        const seq = Number(c.req.query('seq') ?? '0');
        // Taken already, but the answer was lost: say so again.
        if (relay.wasTaken(session, sendIdOf(c))) return bare(c, 204);
        const ask = relay.asked(session, seq);
        if (ask === undefined) return bare(c, 409);
        if (session.receiving !== null) return bare(c, 503);
        const read = relay.reading(session, ask);
        try {
          return await bodyLimit({
            maxSize: sendLimit(ask),
            onError: (c) => bare(c, 413),
          })(c, next);
        } finally {
          read();
        }
      },
      async (c) => {
        const session = phoneSessionOf(c);
        if (session === null) return bare(c, 410);
        const body = new Uint8Array(await c.req.arrayBuffer());
        if (session.ended) return bare(c, 410);
        const refused = relay.receive(session, Number(c.req.query('seq') ?? '0'), body, {
          shot: c.req.query('shot'),
          sendId: sendIdOf(c),
        });
        return bare(c, refused ?? 204);
      },
    );
}
