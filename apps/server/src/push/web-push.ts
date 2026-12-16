// Web Push for the back office in a browser (owner decision 2026-12-16): a browser subscribes with
// this server's VAPID public key, and each push goes straight to the push service named in its
// subscription (Chrome's, Firefox's, Edge's, Safari's), encrypted to the browser's keys.
// Built on node:crypto alone: the message encryption is RFC 8291 (aes128gcm, RFC 8188) and the
// server's identification RFC 8292 (VAPID, an ES256 JWT). A browser must show every push it gets,
// so only visible categories reach one (fanout.ts); the payload is the same title, body and ids a
// phone gets, never business data.
import {
  createCipheriv,
  createECDH,
  createHmac,
  createPrivateKey,
  randomBytes,
  sign,
  type KeyObject,
} from 'node:crypto';

import type { OutgoingPush } from './payload.js';
import type { PushPort, PushReceipt, PushTicket } from './port.js';
import { DEVICE_NOT_REGISTERED } from './receipts.js';

/** Where a browser takes its pushes, and the keys they are encrypted to (base64url). */
export interface WebPushTarget {
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
}

/**
 * The push services browsers subscribe through. A subscription naming any other host is refused at
 * registration, so the server never posts to an address a device made up.
 */
const PUSH_SERVICE_HOSTS: readonly RegExp[] = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
  /^web\.push\.apple\.com$/,
];

/** Whether `endpoint` is an https address of a browser push service. */
export function isPushServiceEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  return (
    url.protocol === 'https:' &&
    url.port === '' &&
    url.username === '' &&
    url.password === '' &&
    PUSH_SERVICE_HOSTS.some((host) => host.test(url.hostname))
  );
}

/** How long a push service keeps a push for a browser that is off: a day. */
const TTL_SECONDS = 24 * 60 * 60;
/** A VAPID token's life; the services accept up to a day. */
const VAPID_TTL_SECONDS = 12 * 60 * 60;
/** The record size the payload is encrypted in; one record holds every payload here. */
const RECORD_SIZE = 4096;

const b64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url');
const fromB64url = (text: string): Buffer => Buffer.from(text, 'base64url');

function hmac(key: Uint8Array, data: Uint8Array): Buffer {
  return createHmac('sha256', key).update(data).digest();
}

/** Ephemeral key and salt, chosen per message; injected only by the RFC 8291 test vector. */
export interface EncryptionSeed {
  readonly privateKey: Buffer;
  readonly salt: Buffer;
}

/**
 * `payload` encrypted to a browser's keys (RFC 8291 §3, in RFC 8188's aes128gcm): the body to post,
 * its header carrying the salt, the record size and the sender's one-time public key.
 */
export function encryptForBrowser(
  payload: Uint8Array,
  target: Pick<WebPushTarget, 'p256dh' | 'auth'>,
  seed?: EncryptionSeed,
): Buffer {
  const browserKey = fromB64url(target.p256dh);
  const authSecret = fromB64url(target.auth);
  if (browserKey.length !== 65 || authSecret.length !== 16) {
    throw new Error('web push: the subscription keys are malformed');
  }
  const ecdh = createECDH('prime256v1');
  if (seed === undefined) ecdh.generateKeys();
  else ecdh.setPrivateKey(seed.privateKey);
  const serverKey = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(browserKey);
  const salt = seed?.salt ?? randomBytes(16);

  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info\0'),
    browserKey,
    serverKey,
    Buffer.from([1]),
  ]);
  const ikm = hmac(hmac(authSecret, shared), keyInfo);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);

  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  // One record, the last: the payload and the 0x02 delimiter, no padding.
  const sealed = Buffer.concat([
    cipher.update(Buffer.concat([payload, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const header = Buffer.alloc(16 + 4 + 1);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(serverKey.length, 20);
  return Buffer.concat([header, serverKey, sealed]);
}

/** This server's VAPID key pair, from base64url: the 65-byte public point and the 32-byte private. */
export interface VapidKeys {
  readonly publicKey: string;
  readonly privateKey: string;
  /** Who runs the server, for a push service to contact: `mailto:` or an https URL. */
  readonly subject: string;
}

/** The private key as a signing key; throws when the pair does not belong together. */
export function vapidSigningKey(keys: VapidKeys): KeyObject {
  const point = fromB64url(keys.publicKey);
  if (point.length !== 65 || point[0] !== 4) {
    throw new Error('WEB_PUSH_PUBLIC_KEY must be an uncompressed P-256 point in base64url');
  }
  // The public key the private one makes must be the one browsers subscribe with.
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(fromB64url(keys.privateKey));
  if (!ecdh.getPublicKey().equals(point)) {
    throw new Error('WEB_PUSH_PUBLIC_KEY does not belong to WEB_PUSH_PRIVATE_KEY');
  }
  const key = createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: keys.privateKey,
      x: b64url(point.subarray(1, 33)),
      y: b64url(point.subarray(33, 65)),
    },
    format: 'jwk',
  });
  return key;
}

/** `Authorization: vapid t=…, k=…` for a push service's origin (RFC 8292 §2-3). */
export function vapidAuthorization(
  endpoint: string,
  keys: VapidKeys,
  signingKey: KeyObject,
  nowMs: number,
): string {
  const header = b64url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64url(
    Buffer.from(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(nowMs / 1000) + VAPID_TTL_SECONDS,
        sub: keys.subject,
      }),
    ),
  );
  const signature = sign('sha256', Buffer.from(`${header}.${claims}`), {
    key: signingKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `vapid t=${header}.${claims}.${b64url(signature)}, k=${keys.publicKey}`;
}

/** What a browser's service worker gets: the visible push as the phone gets it. */
export function webPushPayload(push: OutgoingPush['push']): string {
  return 'title' in push
    ? JSON.stringify({ title: push.title, body: push.body, data: push.data })
    : JSON.stringify({ data: push.data });
}

/** A post to a push service: its status, or a throw when it could not be reached. */
export type WebPushTransport = (
  url: string,
  init: { readonly headers: Record<string, string>; readonly body: Buffer },
) => Promise<{ readonly status: number }>;

const fetchTransport: WebPushTransport = async (url, init) => {
  const response = await fetch(url, {
    method: 'POST',
    headers: init.headers,
    body: init.body,
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  await response.body?.cancel();
  return { status: response.status };
};

/** Sends the pushes addressed to browsers (`OutgoingPush.web`), one post each. */
export class WebPushSender {
  readonly #keys: VapidKeys;
  readonly #signingKey: KeyObject;
  readonly #transport: WebPushTransport;
  readonly #now: () => number;

  constructor(keys: VapidKeys, options: { transport?: WebPushTransport; now?: () => number } = {}) {
    this.#keys = keys;
    this.#signingKey = vapidSigningKey(keys);
    this.#transport = options.transport ?? fetchTransport;
    this.#now = options.now ?? Date.now;
  }

  async send(messages: readonly OutgoingPush[]): Promise<readonly PushTicket[]> {
    return Promise.all(messages.map((message) => this.#sendOne(message)));
  }

  async #sendOne(message: OutgoingPush): Promise<PushTicket> {
    const base = { deviceId: message.deviceId, token: message.to };
    const target = message.web;
    if (target === undefined || !isPushServiceEndpoint(target.endpoint)) {
      return { ...base, status: 'error', error: 'NotWebPush' };
    }
    try {
      const body = encryptForBrowser(Buffer.from(webPushPayload(message.push)), target);
      const { status } = await this.#transport(target.endpoint, {
        headers: {
          Authorization: vapidAuthorization(
            target.endpoint,
            this.#keys,
            this.#signingKey,
            this.#now(),
          ),
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          TTL: String(TTL_SECONDS),
          Urgency: 'high',
        },
        body,
      });
      if (status >= 200 && status < 300) return { ...base, status: 'ok' };
      // Gone: the browser unsubscribed or its subscription ran out. The row is deleted (receipts.ts).
      if (status === 404 || status === 410) {
        return { ...base, status: 'error', error: DEVICE_NOT_REGISTERED };
      }
      return { ...base, status: 'error', error: `HTTP ${String(status)}` };
    } catch (error) {
      return {
        ...base,
        status: 'error',
        error: 'Unreachable',
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }
}

/**
 * The push port with browsers added: a message carrying `web` goes to the browser's push service,
 * every other one to `phones` (Expo). Without `browsers` (no VAPID keys set) a browser's message is
 * dropped as an error ticket, its row kept.
 */
export function withWebPush(phones: PushPort, browsers: WebPushSender | null): PushPort {
  return {
    async send(messages) {
      const toBrowsers = messages.filter((m) => m.web !== undefined);
      const toPhones = messages.filter((m) => m.web === undefined);
      const [phoneTickets, browserTickets] = await Promise.all([
        toPhones.length === 0 ? [] : phones.send(toPhones),
        browsers === null
          ? toBrowsers.map((m): PushTicket => ({
              deviceId: m.deviceId,
              token: m.to,
              status: 'error',
              error: 'WebPushOff',
            }))
          : browsers.send(toBrowsers),
      ]);
      return [...phoneTickets, ...browserTickets];
    },
    getReceipts(receiptIds): Promise<ReadonlyMap<string, PushReceipt>> {
      return phones.getReceipts(receiptIds);
    },
  };
}
