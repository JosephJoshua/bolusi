// S3-compatible object storage (AWS S3, Cloudflare R2, Backblaze B2, MinIO, IDCloudHost, Biznet
// Gio): one bucket reached path-style (`<endpoint>/<bucket>/<key>`) with SigV4-signed requests.
// Used for media blobs (S3BlobStore) and the off-site database backups (cli/backup-store.ts).
import { createHash } from 'node:crypto';

import { AwsClient } from 'aws4fetch';

import { UnsafeBlobKeyError, type BlobStore } from './blob-store.js';

/** Where a bucket is and the key pair that may use it. */
export interface S3Location {
  readonly endpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
}

const FIELDS = {
  endpoint: 'ENDPOINT',
  region: 'REGION',
  bucket: 'BUCKET',
  accessKeyId: 'ACCESS_KEY_ID',
  secretAccessKey: 'SECRET_ACCESS_KEY',
} as const satisfies Record<keyof S3Location, string>;

/**
 * Reads `<prefix>_ENDPOINT`, `_REGION`, `_BUCKET`, `_ACCESS_KEY_ID` and `_SECRET_ACCESS_KEY`.
 * None set = undefined; some but not all set is a configuration mistake and throws, naming the
 * missing ones (never the values).
 */
export function s3LocationFromEnv(
  env: NodeJS.ProcessEnv,
  prefix: 'MEDIA_S3' | 'BACKUP_S3',
): S3Location | undefined {
  const entries = Object.entries(FIELDS).map(([field, suffix]) => {
    const value = env[`${prefix}_${suffix}`];
    return [field, value === undefined || value === '' ? undefined : value] as const;
  });
  const missing = entries.filter(([, value]) => value === undefined);
  if (missing.length === entries.length) return undefined;
  if (missing.length > 0) {
    const names = missing.map(([field]) => `${prefix}_${FIELDS[field as keyof S3Location]}`);
    throw new Error(`Incomplete ${prefix} configuration: set ${names.join(', ')}`);
  }
  const location = Object.fromEntries(entries) as unknown as S3Location;
  const endpoint = new URL(location.endpoint);
  if (endpoint.protocol !== 'https:' && endpoint.hostname !== '127.0.0.1') {
    throw new Error(`${prefix}_ENDPOINT must be https (plain http only for 127.0.0.1)`);
  }
  return { ...location, endpoint: endpoint.origin };
}

/** Each segment non-empty and free of `.`/`..`, backslashes and NUL: the same keys the disk store
 *  accepts, so a key means one object on either backend. */
function assertSafeKey(key: string): void {
  if (key === '' || key.includes('\0') || key.includes('\\')) throw new UnsafeBlobKeyError(key);
  for (const segment of key.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') throw new UnsafeBlobKeyError(key);
  }
}

function decodeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** A clip is at most 48 MiB; a slow uplink still finishes well inside this. */
const REQUEST_TIMEOUT_MS = 5 * 60_000;

/** One bucket: put, get, head, delete and list. */
export class S3Bucket {
  readonly #client: AwsClient;
  readonly #base: string;

  constructor(location: S3Location) {
    this.#client = new AwsClient({
      accessKeyId: location.accessKeyId,
      secretAccessKey: location.secretAccessKey,
      region: location.region,
      service: 's3',
      retries: 2,
    });
    this.#base = `${location.endpoint}/${encodeURIComponent(location.bucket)}`;
  }

  #url(key: string): string {
    assertSafeKey(key);
    return `${this.#base}/${key.split('/').map(encodeURIComponent).join('/')}`;
  }

  async #send(url: string, init: RequestInit & { method: string }): Promise<Response> {
    return this.#client.fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  }

  async put(key: string, data: Uint8Array): Promise<void> {
    const res = await this.#send(this.#url(key), {
      method: 'PUT',
      body: data,
      // The signed body hash makes the store refuse bytes that changed on the way.
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Amz-Content-Sha256': createHash('sha256').update(data).digest('hex'),
      },
    });
    await expectOk(res, 'PUT', key);
  }

  /** The object's body, or undefined when there is no such key. */
  async get(key: string): Promise<ReadableStream<Uint8Array> | undefined> {
    const res = await this.#send(this.#url(key), { method: 'GET' });
    if (res.status === 404) {
      await res.body?.cancel();
      return undefined;
    }
    await expectOk(res, 'GET', key);
    if (res.body === null) throw new Error(`S3 GET ${key}: empty body`);
    return res.body;
  }

  async exists(key: string): Promise<boolean> {
    const res = await this.#send(this.#url(key), { method: 'HEAD' });
    if (res.status === 404) return false;
    await expectOk(res, 'HEAD', key);
    return true;
  }

  /** Deleting an absent key succeeds, as S3 itself answers 204 for it. */
  async delete(key: string): Promise<void> {
    const res = await this.#send(this.#url(key), { method: 'DELETE' });
    if (res.status === 404) return;
    await expectOk(res, 'DELETE', key);
  }

  /** Every key under `prefix`, in the bucket's (lexicographic) order. */
  async list(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let token: string | undefined;
    do {
      const query = new URLSearchParams({ 'list-type': '2', prefix });
      if (token !== undefined) query.set('continuation-token', token);
      const res = await this.#send(`${this.#base}?${query.toString()}`, { method: 'GET' });
      await expectOk(res, 'LIST', prefix);
      const xml = await res.text();
      for (const match of xml.matchAll(/<Key>([^<]*)<\/Key>/g)) keys.push(decodeXml(match[1]!));
      const next = /<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml)?.[1];
      token =
        /<IsTruncated>true<\/IsTruncated>/.test(xml) && next !== undefined
          ? decodeXml(next)
          : undefined;
    } while (token !== undefined);
    return keys;
  }
}

async function expectOk(res: Response, method: string, key: string): Promise<void> {
  if (res.ok) return;
  const body = await res.text().catch(() => '');
  const code = /<Code>([^<]*)<\/Code>/.exec(body)?.[1] ?? '';
  throw new Error(`S3 ${method} ${key}: HTTP ${res.status}${code === '' ? '' : ` ${code}`}`);
}

/** Media blobs in a bucket. A PUT is atomic in S3, so a reader never sees a partial object. */
export class S3BlobStore implements BlobStore {
  readonly #bucket: S3Bucket;

  constructor(bucket: S3Bucket) {
    this.#bucket = bucket;
  }

  put(key: string, data: Uint8Array): Promise<void> {
    return this.#bucket.put(key, data);
  }

  async getStream(key: string): Promise<ReadableStream<Uint8Array>> {
    const body = await this.#bucket.get(key);
    if (body === undefined) throw new Error(`blob missing: ${key}`);
    return body;
  }

  exists(key: string): Promise<boolean> {
    return this.#bucket.exists(key);
  }

  delete(key: string): Promise<void> {
    return this.#bucket.delete(key);
  }
}
