// The off-site backup bucket (docs/production.md "Backups"), used by deploy/backup.sh and
// deploy/restore-drill.sh. Reads BACKUP_S3_* from the environment.
//
//   backup-store put <file> <key>     upload a file
//   backup-store get <key> <file>     download one
//   backup-store latest <prefix>      print the newest key under prefix (keys sort by time)
//   backup-store prune <prefix>       delete what the retention below no longer keeps
import { readFile, writeFile } from 'node:fs/promises';

import { streamToBytes } from '../media/blob-store.js';
import { S3Bucket, s3LocationFromEnv } from '../media/s3.js';

/** Every daily backup for this many days, then the first one of each month for a year. */
export const KEEP_DAILY_DAYS = 14;
export const KEEP_MONTHLY_DAYS = 366;
const DAY_MS = 86_400_000;

/** `db/2026-12-13T030000Z.dump.gpg` → its time; undefined for a key not named that way. */
export function backupTime(key: string): number | undefined {
  const match = /(\d{4})-(\d{2})-(\d{2})T(\d{2})(\d{2})(\d{2})Z/.exec(key);
  if (match === null) return undefined;
  const [, y, mo, d, h, mi, s] = match.map(Number) as [number, ...number[]];
  return Date.UTC(y!, mo! - 1, d!, h!, mi!, s!);
}

/** The keys retention drops. Keys without a time in their name are never touched, and the newest
 *  backup is always kept however old it is, so a stalled timer never empties the bucket. */
export function keysToPrune(keys: readonly string[], now: number): string[] {
  const dated = keys
    .map((key) => ({ key, at: backupTime(key) }))
    .filter((entry): entry is { key: string; at: number } => entry.at !== undefined)
    .sort((a, b) => a.at - b.at);
  const newest = dated.at(-1)?.key;
  const firstOfMonth = new Set<string>();
  const seenMonths = new Set<string>();
  for (const { key, at } of dated) {
    const month = new Date(at).toISOString().slice(0, 7);
    if (!seenMonths.has(month)) {
      seenMonths.add(month);
      firstOfMonth.add(key);
    }
  }
  return dated
    .filter(({ key, at }) => {
      if (key === newest) return false;
      const age = now - at;
      if (age <= KEEP_DAILY_DAYS * DAY_MS) return false;
      return !(firstOfMonth.has(key) && age <= KEEP_MONTHLY_DAYS * DAY_MS);
    })
    .map(({ key }) => key);
}

async function main(argv: readonly string[]): Promise<void> {
  const location = s3LocationFromEnv(process.env, 'BACKUP_S3');
  if (location === undefined) throw new Error('BACKUP_S3_* is not set');
  const bucket = new S3Bucket(location);
  const [command, a, b] = argv;
  if (command === 'put' && a !== undefined && b !== undefined) {
    await bucket.put(b, await readFile(a));
  } else if (command === 'get' && a !== undefined && b !== undefined) {
    const body = await bucket.get(a);
    if (body === undefined) throw new Error(`no backup at ${a}`);
    await writeFile(b, await streamToBytes(body), { mode: 0o600 });
  } else if (command === 'latest' && a !== undefined) {
    const latest = (await bucket.list(a))
      .filter((key) => backupTime(key) !== undefined)
      .sort()
      .at(-1);
    if (latest === undefined) throw new Error(`no backups under ${a}`);
    process.stdout.write(`${latest}\n`);
  } else if (command === 'prune' && a !== undefined) {
    for (const key of keysToPrune(await bucket.list(a), Date.now())) {
      await bucket.delete(key);
      process.stdout.write(`deleted ${key}\n`);
    }
  } else {
    throw new Error(
      'usage: backup-store put <file> <key> | get <key> <file> | latest <prefix> | prune <prefix>',
    );
  }
}

if (/backup-store\.[jt]s$/.test(process.argv[1] ?? '')) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    // A fetch that never got an answer says only "fetch failed"; why (the address, the certificate)
    // is in its cause.
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : null;
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}${cause === null ? '' : `: ${cause.message}`}\n`);
    process.exit(1);
  });
}
