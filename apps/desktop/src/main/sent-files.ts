// Files sent in the chat, handed to this PC: opened in the program that opens their kind, or saved
// where the person says. The window hands over a name and bytes it has already checked; only the
// kinds the chat sends are written here, so nothing that runs can reach the PC this way.
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';

import type { SentFileOutcome } from './bridge.js';

/** What the chat sends: the photos', the clips' and the documents' own extensions. */
const KINDS: ReadonlySet<string> = new Set(
  'jpg png mp4 webm pdf xlsx xls docx doc pptx csv txt'.split(' ').map((one) => `.${one}`),
);
/** The biggest thing the chat sends is a clip of 48 MB. */
const MOST_BYTES = 48 * 1024 * 1024;

/** Names Windows keeps for its devices, whatever comes after the dot. */
const DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)\s*(\.|$)/i;

/** A name to write under: no folder of its own, and one of the chat's kinds; null for any other. */
export function sentFileName(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  // Windows drops a dot or a space at the end, which would change what the file is.
  const bare = basename(name.replace(/\\/g, '/'))
    .replace(/[<>:"|?*]/g, '-')
    .trim();
  if (bare.length > 200 || !KINDS.has(extname(bare).toLowerCase())) return null;
  return DEVICE.test(bare) ? `_${bare}` : bare;
}

export interface SentFilesDeps {
  /** Where the opened copies are kept until the person locks or leaves. */
  readonly folder: string;
  /** This PC runs Windows, which reads on a file whether it came from someone else. */
  readonly windows: boolean;
  /** Deletes a folder and all in it; fails while a program holds a file there. */
  readonly remove?: (folder: string) => Promise<void>;
  /** Opens a file in its program; the empty text when it did (Electron `shell.openPath`). */
  readonly openPath: (path: string) => Promise<string>;
  /** Asks where to save it; null when the person backs out. */
  readonly askPath: (name: string) => Promise<string | null>;
}

export interface SentFiles {
  open(name: unknown, bytes: unknown): Promise<SentFileOutcome>;
  saveAs(name: unknown, bytes: unknown): Promise<SentFileOutcome>;
  /**
   * The person left: deletes the copies opened until now (one still open in its program goes once
   * it is closed), and what is still on its way is neither opened nor saved.
   */
  clear(): Promise<void>;
}

/** How long before a copy that its program still holds is tried again. */
const RETRY_MS = 30_000;

/**
 * Windows' own mark on a file from the internet: Office opens such a file for reading only, with
 * nothing in it running. A disk that is not NTFS (most USB sticks) cannot carry it, and fails here.
 */
const markFromOutside = (path: string): Promise<void> =>
  writeFile(`${path}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n');

export function createSentFiles({
  folder,
  windows,
  remove = (gone) => rm(gone, { recursive: true, force: true }),
  openPath,
  askPath,
}: SentFilesDeps): SentFiles {
  let leaves = 0;
  const drop = async (copies: readonly string[]): Promise<void> => {
    const held: string[] = [];
    for (const copy of copies) {
      await remove(copy).catch(() => held.push(copy));
    }
    if (held.length > 0) setTimeout(() => void drop(held), RETRY_MS).unref();
  };
  const taken = (name: unknown, bytes: unknown): { name: string; bytes: Uint8Array } | null => {
    const safe = sentFileName(name);
    return safe !== null && bytes instanceof Uint8Array && bytes.length <= MOST_BYTES
      ? { name: safe, bytes }
      : null;
  };
  return {
    async open(name, bytes) {
      const file = taken(name, bytes);
      if (file === null) return 'failed';
      const before = leaves;
      // A folder of its own, so the copy keeps the name its sender gave it.
      const own = join(folder, randomUUID());
      try {
        await mkdir(own, { recursive: true });
        const path = join(own, file.name);
        await writeFile(path, file.bytes);
        if (windows) {
          // Never opened without the mark: the program would trust it as a file of this PC.
          await markFromOutside(path).catch(async (error: unknown) => {
            await remove(own);
            throw error;
          });
        }
        if (leaves !== before) {
          await drop([own]);
          return 'cancelled';
        }
        return (await openPath(path)) === '' ? 'opened' : 'noApp';
      } catch {
        if (leaves === before) return 'failed';
        // Its folder went while it was written.
        await drop([own]);
        return 'cancelled';
      }
    },
    async saveAs(name, bytes) {
      const file = taken(name, bytes);
      if (file === null) return 'failed';
      const before = leaves;
      try {
        const path = await askPath(file.name);
        // Whoever answered after a lock may be somebody else.
        if (path === null || leaves !== before) return 'cancelled';
        // A name typed without its ending, or with another, is still this kind of file.
        const kind = extname(file.name);
        const whole = extname(path).toLowerCase() === kind.toLowerCase();
        // The person was asked about replacing the name they typed, not the one it becomes.
        const named = whole ? path : `${path}${kind}`;
        await writeFile(named, file.bytes, { flag: whole ? 'w' : 'wx' });
        // Kept where the person said even on a disk that cannot carry the mark.
        if (windows) await markFromOutside(named).catch(() => undefined);
        return 'saved';
      } catch {
        return 'failed';
      }
    },
    async clear() {
      leaves += 1;
      const copies = await readdir(folder).catch(() => []);
      await drop(copies.map((copy) => join(folder, copy)));
    },
  };
}
