// S3Bucket against a small in-process stand-in: request shapes (path-style keys, SigV4 headers),
// missing keys, list paging. The real signature check is in docs/production.md's drill, which runs
// against a real bucket.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { streamToBytes, UnsafeBlobKeyError } from './blob-store.js';
import { S3BlobStore, S3Bucket, s3LocationFromEnv } from './s3.js';

const objects = new Map<string, Buffer>();
const seen: { method: string; url: string; auth: string | undefined; sha: string | undefined }[] =
  [];
let server: Server;
let endpoint: string;

async function body(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

beforeAll(async () => {
  server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://x');
      seen.push({
        method: req.method ?? '',
        url: req.url ?? '',
        auth: req.headers.authorization,
        sha: req.headers['x-amz-content-sha256'] as string | undefined,
      });
      const [, bucket, ...rest] = url.pathname.split('/');
      if (bucket !== 'media') {
        res.writeHead(404).end('<Error><Code>NoSuchBucket</Code></Error>');
        return;
      }
      const key = rest.map(decodeURIComponent).join('/');
      if (req.method === 'GET' && key === '') {
        // ListObjectsV2, two keys a page.
        const prefix = url.searchParams.get('prefix') ?? '';
        const all = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
        const start = Number(url.searchParams.get('continuation-token') ?? '0');
        const page = all.slice(start, start + 2);
        const more = start + 2 < all.length;
        res.end(
          `<ListBucketResult>${page.map((k) => `<Contents><Key>${k.replace(/&/g, '&amp;')}</Key></Contents>`).join('')}` +
            `<IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${start + 2}</NextContinuationToken>` : ''}</ListBucketResult>`,
        );
        return;
      }
      if (req.method === 'PUT') {
        objects.set(key, await body(req));
        res.writeHead(200).end();
        return;
      }
      const found = objects.get(key);
      if (req.method === 'DELETE') {
        objects.delete(key);
        res.writeHead(204).end();
        return;
      }
      if (found === undefined) {
        res
          .writeHead(404)
          .end(req.method === 'HEAD' ? undefined : '<Error><Code>NoSuchKey</Code></Error>');
        return;
      }
      res.writeHead(200).end(req.method === 'HEAD' ? undefined : found);
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

function bucket(name = 'media'): S3Bucket {
  return new S3Bucket({
    endpoint,
    region: 'auto',
    bucket: name,
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'secret',
  });
}

describe('S3 media store', () => {
  test('puts, reads, checks and deletes a blob under its path-style key, signed', async () => {
    const store = new S3BlobStore(bucket());
    const key = 't/0193b0a0-0000-7000-8000-000000000001/m/0193b0a0-0000-7000-8000-000000000002';
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    await store.put(key, bytes);
    expect(await store.exists(key)).toBe(true);
    expect(await streamToBytes(await store.getStream(key))).toEqual(bytes);

    const put = seen.find((r) => r.method === 'PUT')!;
    expect(put.url).toBe(`/media/${key}`);
    expect(put.auth).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/auto\/s3\/aws4_request/,
    );
    expect(put.sha).toMatch(/^[0-9a-f]{64}$/);

    await store.delete(key);
    expect(await store.exists(key)).toBe(false);
    await expect(store.getStream(key)).rejects.toThrow(/blob missing/);
    await expect(store.delete(key)).resolves.toBeUndefined();
  });

  test('refuses traversing keys before any request', async () => {
    const store = new S3BlobStore(bucket());
    for (const key of ['', '../x', 't//m', 't/./m', 'a\\b', 'a\0b']) {
      await expect(store.put(key, new Uint8Array([1]))).rejects.toBeInstanceOf(UnsafeBlobKeyError);
    }
  });

  test('an error answer names the status and S3 code', async () => {
    await expect(bucket('nope').put('a', new Uint8Array([1]))).rejects.toThrow(
      'S3 PUT a: HTTP 404 NoSuchBucket',
    );
  });

  test('lists every key under a prefix across pages', async () => {
    const b = bucket();
    for (const name of ['db/1', 'db/2', 'db/3', 'db/4&5', 'other/1']) {
      await b.put(name, new Uint8Array([1]));
    }
    expect(await b.list('db/')).toEqual(['db/1', 'db/2', 'db/3', 'db/4&5']);
  });
});

describe('S3 configuration', () => {
  test('none set is off; the endpoint keeps only its origin', () => {
    expect(s3LocationFromEnv({}, 'BACKUP_S3')).toBeUndefined();
    expect(
      s3LocationFromEnv(
        {
          BACKUP_S3_ENDPOINT: 'https://acc.r2.cloudflarestorage.com/',
          BACKUP_S3_REGION: 'auto',
          BACKUP_S3_BUCKET: 'b',
          BACKUP_S3_ACCESS_KEY_ID: 'i',
          BACKUP_S3_SECRET_ACCESS_KEY: 's',
        },
        'BACKUP_S3',
      )?.endpoint,
    ).toBe('https://acc.r2.cloudflarestorage.com');
  });

  test('a partial set names what is missing, never the values', () => {
    expect(() =>
      s3LocationFromEnv(
        { BACKUP_S3_BUCKET: 'b', BACKUP_S3_SECRET_ACCESS_KEY: 'hunter2' },
        'BACKUP_S3',
      ),
    ).toThrow(
      'Incomplete BACKUP_S3 configuration: set BACKUP_S3_ENDPOINT, BACKUP_S3_REGION, BACKUP_S3_ACCESS_KEY_ID',
    );
  });
});
