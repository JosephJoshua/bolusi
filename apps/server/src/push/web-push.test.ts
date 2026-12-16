// Web Push for browsers (web-push.ts): the encryption matches RFC 8291's worked example and a
// browser can open it, the VAPID header verifies with the public key, statuses map to tickets, and
// only browser push services are ever posted to. No network: the transport is injected.
import {
  createDecipheriv,
  createECDH,
  createHmac,
  createPublicKey,
  generateKeyPairSync,
  verify,
} from 'node:crypto';

import { describe, expect, test } from 'vitest';

import { composeApproval, composeSync, type OutgoingPush } from './payload.js';
import type { PushPort } from './port.js';
import {
  encryptForBrowser,
  isPushServiceEndpoint,
  vapidSigningKey,
  WebPushSender,
  withWebPush,
  type VapidKeys,
  type WebPushTransport,
} from './web-push.js';

const b64 = (text: string): Buffer => Buffer.from(text, 'base64url');

/** RFC 8291 Appendix A: published test values, not secrets. */
const RFC = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  uaPublic:
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  authSecret: 'BTBZMqHH6r4Tts7J_aSIgg', // gitleaks:allow (published RFC 8291 test vector)
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  body:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6Tlz' +
    'AC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

/** What a browser does with a push body: RFC 8291 from its side. */
function browserOpens(body: Buffer, uaPrivate: Buffer, authSecret: Buffer): string {
  const salt = body.subarray(0, 16);
  const idLength = body.readUInt8(20);
  const serverKey = body.subarray(21, 21 + idLength);
  const sealed = body.subarray(21 + idLength);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(uaPrivate);
  const uaPublic = ecdh.getPublicKey();
  const hmac = (key: Buffer, data: Buffer): Buffer =>
    createHmac('sha256', key).update(data).digest();
  const ikm = hmac(
    hmac(authSecret, ecdh.computeSecret(serverKey)),
    Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, serverKey, Buffer.from([1])]),
  );
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(sealed.subarray(sealed.length - 16));
  const plain = Buffer.concat([
    decipher.update(sealed.subarray(0, sealed.length - 16)),
    decipher.final(),
  ]);
  expect(plain[plain.length - 1]).toBe(2);
  return plain.subarray(0, plain.length - 1).toString();
}

function vapidKeys(): VapidKeys {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = privateKey.export({ format: 'jwk' });
  return {
    publicKey: Buffer.concat([Buffer.from([4]), b64(jwk.x!), b64(jwk.y!)]).toString('base64url'),
    privateKey: jwk.d!,
    subject: 'mailto:ops@example.com',
  };
}

const browser = (() => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    private: ecdh.getPrivateKey(),
    target: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: Buffer.alloc(16, 7).toString('base64url'),
    },
  };
})();

const DEVICE = '01920000-0000-7000-8000-0000000000d1';
const REQUEST = '01920000-0000-7000-8000-0000000000a1';
const STORE = '01920000-0000-7000-8000-0000000000b1';

function toBrowser(push = composeApproval(REQUEST, STORE, 'id')): OutgoingPush {
  return { to: browser.target.endpoint, deviceId: DEVICE, push, web: browser.target };
}

describe('the encryption', () => {
  test('matches RFC 8291’s worked example byte for byte', () => {
    const body = encryptForBrowser(
      Buffer.from(RFC.plaintext),
      { p256dh: RFC.uaPublic, auth: RFC.authSecret },
      { privateKey: b64(RFC.asPrivate), salt: b64(RFC.salt) },
    );
    expect(body.toString('base64url')).toBe(RFC.body);
  });

  test('a browser opens what is sent to it, and every message has its own salt and key', () => {
    const a = encryptForBrowser(Buffer.from('halo'), browser.target);
    const b = encryptForBrowser(Buffer.from('halo'), browser.target);
    expect(browserOpens(a, browser.private, b64(browser.target.auth))).toBe('halo');
    expect(a.subarray(0, 16).equals(b.subarray(0, 16))).toBe(false);
  });

  test('malformed subscription keys are refused', () => {
    expect(() =>
      encryptForBrowser(Buffer.from('x'), { p256dh: 'AAAA', auth: browser.target.auth }),
    ).toThrow(/malformed/);
  });
});

describe('VAPID', () => {
  test('the header is an ES256 token for the push service’s origin, signed by the server key', async () => {
    const keys = vapidKeys();
    const posts: { url: string; headers: Record<string, string>; body: Buffer }[] = [];
    const transport: WebPushTransport = (url, init) => {
      posts.push({ url, ...init });
      return Promise.resolve({ status: 201 });
    };
    const sender = new WebPushSender(keys, { transport, now: () => 1_800_000_000_000 });
    const [ticket] = await sender.send([toBrowser()]);
    expect(ticket).toMatchObject({ deviceId: DEVICE, status: 'ok' });
    const post = posts[0]!;
    expect(post.url).toBe(browser.target.endpoint);
    expect(post.headers).toMatchObject({
      'Content-Encoding': 'aes128gcm',
      TTL: '86400',
      Urgency: 'high',
    });
    const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(post.headers.Authorization!)!;
    expect(k).toBe(keys.publicKey);
    const [header, claims, signature] = token!.split('.');
    expect(JSON.parse(b64(claims!).toString())).toEqual({
      aud: 'https://fcm.googleapis.com',
      exp: 1_800_000_000 + 12 * 3600,
      sub: 'mailto:ops@example.com',
    });
    const publicKey = createPublicKey(vapidSigningKey(keys));
    expect(
      verify(
        'sha256',
        Buffer.from(`${header!}.${claims!}`),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        b64(signature!),
      ),
    ).toBe(true);
    // The browser reads the same title, body and ids a phone gets.
    const payload = JSON.parse(browserOpens(post.body, browser.private, b64(browser.target.auth)));
    expect(payload).toEqual({
      title: 'Permintaan persetujuan baru',
      body: expect.any(String),
      data: {
        category: 'approval',
        route: 'approvals',
        params: { requestId: REQUEST, storeId: STORE },
      },
    });
  });

  test('a private key that does not go with the public key stops the server starting', () => {
    const a = vapidKeys();
    const b = vapidKeys();
    expect(() => new WebPushSender({ ...a, privateKey: b.privateKey })).toThrow(/does not belong/);
  });
});

describe('the push service’s answer', () => {
  const keys = vapidKeys();
  const answering =
    (status: number | 'down'): WebPushTransport =>
    () =>
      status === 'down' ? Promise.reject(new Error('socket hang up')) : Promise.resolve({ status });

  test.each([
    [201, { status: 'ok' }],
    [410, { status: 'error', error: 'DeviceNotRegistered' }],
    [404, { status: 'error', error: 'DeviceNotRegistered' }],
    [429, { status: 'error', error: 'HTTP 429' }],
    ['down', { status: 'error', error: 'Unreachable' }],
  ] as const)('%s becomes %o', async (status, ticket) => {
    const sender = new WebPushSender(keys, { transport: answering(status) });
    expect((await sender.send([toBrowser()]))[0]).toMatchObject(ticket);
  });

  test('nothing is posted to an address that is not a browser push service', async () => {
    let posted = false;
    const sender = new WebPushSender(keys, {
      transport: () => {
        posted = true;
        return Promise.resolve({ status: 201 });
      },
    });
    const inside = { ...browser.target, endpoint: 'https://10.0.0.1/hook' };
    const [ticket] = await sender.send([{ ...toBrowser(), web: inside }]);
    expect(posted).toBe(false);
    expect(ticket).toMatchObject({ status: 'error', error: 'NotWebPush' });
  });
});

test('only browser push services count as endpoints', () => {
  for (const ok of [
    'https://fcm.googleapis.com/fcm/send/x',
    'https://updates.push.services.mozilla.com/wpush/v2/x',
    'https://wns2-sg2p.notify.windows.com/w/?token=x',
    'https://web.push.apple.com/x',
  ]) {
    expect(isPushServiceEndpoint(ok)).toBe(true);
  }
  for (const bad of [
    'http://fcm.googleapis.com/fcm/send/x',
    'https://fcm.googleapis.com:8443/x',
    'https://evil.example/fcm.googleapis.com',
    'https://fcm.googleapis.com.evil.example/x',
    'https://user@fcm.googleapis.com/x',
    'https://localhost/x',
    'not a url',
  ]) {
    expect(isPushServiceEndpoint(bad)).toBe(false);
  }
});

describe('withWebPush', () => {
  const phones = (): PushPort & { sent: OutgoingPush[] } => {
    const sent: OutgoingPush[] = [];
    return {
      sent,
      send: (messages) => {
        sent.push(...messages);
        return Promise.resolve(
          messages.map((m) => ({ deviceId: m.deviceId, token: m.to, status: 'ok' as const })),
        );
      },
      getReceipts: () => Promise.resolve(new Map()),
    };
  };
  const phone: OutgoingPush = {
    to: 'ExponentPushToken[x]',
    deviceId: '01920000-0000-7000-8000-0000000000d2',
    push: composeSync(),
  };

  test('a browser’s push goes to its push service, a phone’s to Expo', async () => {
    const expo = phones();
    const posts: string[] = [];
    const port = withWebPush(
      expo,
      new WebPushSender(vapidKeys(), {
        transport: (url) => {
          posts.push(url);
          return Promise.resolve({ status: 201 });
        },
      }),
    );
    const tickets = await port.send([phone, toBrowser()]);
    expect(expo.sent).toEqual([phone]);
    expect(posts).toEqual([browser.target.endpoint]);
    expect(tickets.map((t) => t.status)).toEqual(['ok', 'ok']);
  });

  test('with Web Push off, a browser’s push is dropped and its row kept', async () => {
    const expo = phones();
    const tickets = await withWebPush(expo, null).send([toBrowser()]);
    expect(expo.sent).toEqual([]);
    expect(tickets).toEqual([
      expect.objectContaining({ status: 'error', error: 'WebPushOff', deviceId: DEVICE }),
    ]);
  });
});
