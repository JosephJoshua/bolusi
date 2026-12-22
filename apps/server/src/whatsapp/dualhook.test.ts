// The Dualhook client against a recorded fetch: what it sends, and which answers mean the message
// certainly did not go out. The rest must stay plain errors, or a customer could be messaged twice.
import { describe, expect, test } from 'vitest';

import { createDualhookClient, dualhookHealth, type DualhookAccount } from './dualhook.js';
import { failureOfMetaCode } from './meta-errors.js';
import { WhatsAppRefusal, type WhatsAppFailure } from './port.js';

const CONNECTION = { tenantId: 'tenant-1', id: 'connection-1' };
const ACCOUNT: DualhookAccount = { phoneNumberId: '1055', apiKey: 'dh_live_test' };
const MESSAGE = {
  reference: 'send-1',
  to: '6281234567890',
  template: 'servisan_siap_diambil',
  language: 'id',
  values: ['Yakobus', 'Samsung A15'],
};

function client(
  answer: () => Promise<Response>,
  accountOf: () => Promise<DualhookAccount | null> = () => Promise.resolve(ACCOUNT),
) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = ((url: string, init: RequestInit) => {
    calls.push({ url, init });
    return answer();
  }) as unknown as typeof fetch;
  const port = createDualhookClient({ baseUrl: 'https://d.test/v25.0', fetchImpl, accountOf });
  return { calls, send: () => port.sendTemplate(CONNECTION, MESSAGE) };
}

const answering = (status: number, body: unknown) =>
  client(() => Promise.resolve(new Response(JSON.stringify(body), { status })));

const thrownBy = (send: () => Promise<string>) =>
  send().then(
    () => null,
    (error: unknown) => error,
  );

describe('sending a template through Dualhook', () => {
  test('posts Meta’s body with the connection’s own key and returns WhatsApp’s id', async () => {
    const { calls, send } = answering(200, {
      messaging_product: 'whatsapp',
      contacts: [{ input: '+6281234567890', wa_id: '6281234567890' }],
      messages: [{ id: 'wamid.1' }],
    });
    expect(await send()).toBe('wamid.1');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://d.test/v25.0/1055/messages');
    expect(calls[0]?.init).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: 'Bearer dh_live_test', 'Content-Type': 'application/json' },
    });
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '+6281234567890',
      type: 'template',
      template: {
        name: 'servisan_siap_diambil',
        language: { code: 'id' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'Yakobus' },
              { type: 'text', text: 'Samsung A15' },
            ],
          },
        ],
      },
    });
  });

  test.each<[string, number, Record<string, unknown>, WhatsAppFailure]>([
    ['a revoked key', 401, { message: 'Invalid credential' }, 'connection'],
    ['another connection’s key', 403, { message: 'Not valid for this number' }, 'connection'],
    [
      'an unpaid Dualhook bill',
      403,
      { code: 'connection_not_routable', reason: 'billing_unpaid' },
      'payment',
    ],
    [
      'a number taken off Meta',
      403,
      { code: 'connection_not_routable', reason: 'meta_offboarded' },
      'connection',
    ],
    ['a pause by Meta', 403, { code: 'business_initiated_restricted' }, 'other'],
    ['too many at once', 429, { message: 'Rate limit exceeded' }, 'tryLater'],
    ['Dualhook being down', 503, { code: 'temporarily_unavailable' }, 'tryLater'],
    ['a body it does not take', 400, { message: 'Unsupported fields value' }, 'other'],
    ['no WhatsApp on the number', 400, { code: 131026 }, 'unreachable'],
    ['a template not approved', 404, { code: 132001 }, 'template'],
    ['a number Meta no longer knows', 400, { code: 100, error_subcode: 33 }, 'connection'],
  ])('%s is a refusal', async (_what, status, error, failure) => {
    expect(await thrownBy(answering(status, { error }).send)).toEqual(new WhatsAppRefusal(failure));
  });

  test.each<[string, number, unknown]>([
    ['a fault at Meta', 500, { error: { code: 131000 } }],
    ['a bad answer from Meta', 502, { error: { message: 'Bad upstream response' } }],
    ['a 503 that does not say nothing was sent', 503, { error: { message: 'Unavailable' } }],
    ['an error from something in between', 403, '<html>'],
    ['a yes without an id', 200, { messages: [] }],
  ])('%s leaves the message’s fate unknown', async (_what, status, body) => {
    const thrown = await thrownBy(answering(status, body).send);
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).not.toBeInstanceOf(WhatsAppRefusal);
  });

  test('a line that breaks is unknown; one that never opened sent nothing', async () => {
    const failing = (code: string) =>
      client(() => Promise.reject(new TypeError('fetch failed', { cause: { code } })));
    expect(await thrownBy(failing('ECONNRESET').send)).not.toBeInstanceOf(WhatsAppRefusal);
    expect(await thrownBy(failing('ENOTFOUND').send)).toEqual(new WhatsAppRefusal('tryLater'));
  });

  test('without an account nothing is asked, and an error never carries the key', async () => {
    const ok = () => Promise.resolve(new Response('{}'));
    const none = client(ok, () => Promise.resolve(null));
    expect(await thrownBy(none.send)).toEqual(new WhatsAppRefusal('connection'));
    const broken = client(ok, () => Promise.reject(new Error('cannot open the key')));
    expect(await thrownBy(broken.send)).toEqual(new WhatsAppRefusal('tryLater'));
    expect([...none.calls, ...broken.calls]).toEqual([]);
    const leaky = client(() => Promise.reject(new Error(`sent ${ACCOUNT.apiKey}`)));
    expect(String(await thrownBy(leaky.send))).not.toContain(ACCOUNT.apiKey);
  });
});

test.each<[number, WhatsAppFailure | 'unknown']>([
  [2, 'unknown'],
  [190, 'connection'],
  [200, 'connection'],
  [131042, 'payment'],
  [130429, 'tryLater'],
  [132015, 'template'],
  [131049, 'other'],
])('Meta’s %i is %s', (code, failure) => {
  expect(failureOfMetaCode(code)).toBe(failure);
});

describe('asking after a number', () => {
  const says = async (status: number, body: unknown) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = ((url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    }) as unknown as typeof fetch;
    const health = await dualhookHealth(ACCOUNT, { baseUrl: 'https://d.test/v25.0', fetchImpl });
    expect(calls[0]?.url).toBe('https://d.test/v25.0/1055?fields=id,status,health_status');
    expect(calls[0]?.init.headers).toEqual({ Authorization: 'Bearer dh_live_test' });
    return health;
  };
  const number = (more: object) => ({ id: '1055', status: 'CONNECTED', ...more });

  test.each([
    [
      'one that can send',
      200,
      number({ health_status: { can_send_message: 'AVAILABLE' } }),
      'works',
    ],
    ['one Meta says little about', 200, number({}), 'works'],
    ['one Meta blocks', 200, number({ health_status: { can_send_message: 'BLOCKED' } }), 'blocked'],
    ['one with a low quality mark', 200, number({ status: 'FLAGGED' }), 'works'],
    ['one that is offline', 200, number({ status: 'DISCONNECTED' }), 'blocked'],
    ['a stopped connection', 403, { error: { code: 'connection_not_routable' } }, 'blocked'],
    ['an unpaid bill', 403, { error: { reason: 'billing_unpaid' } }, 'blocked'],
    ['another number’s key', 403, { error: { code: 'asset_not_owned' } }, 'refused'],
    ['a wrong key', 401, { error: {} }, 'refused'],
    ['too many questions', 429, {}, 'unknown'],
    ['a page that is not Dualhook’s', 200, { ok: true }, 'unknown'],
  ])('%s', async (_name, status, body, health) => {
    expect(await says(status, body)).toBe(health);
  });

  test('no answer is unknown', async () => {
    const fetchImpl = () => Promise.reject(new TypeError('fetch failed'));
    expect(await dualhookHealth(ACCOUNT, { fetchImpl })).toBe('unknown');
  });
});
