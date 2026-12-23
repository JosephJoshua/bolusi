// Reads a file someone sent, each in a process of its own with a clock and a memory limit the system
// holds it to, one after another. A file that never ends, or that unpacks without end, costs its
// sender the answer and nobody else anything. (A thread would share the server's memory: only its
// JavaScript part can be limited, not what is unzipped or drawn.)
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { FileReadError, type FileContent } from './content.js';
import type { FromFileWorker } from './worker.js';

/** Whose file it is: each has their own share of the line. */
export interface FileSender {
  readonly tenantId: string;
  readonly userId: string;
}

export type FileReader = (
  bytes: Uint8Array,
  sender: FileSender,
  signal?: AbortSignal,
) => Promise<FileContent>;

/** Too many files are waiting to be read: the sender can try again. */
export class FilesWaitingError extends Error {}

const READ_MS = 20_000;
/** What the process may take in all, and the part of it for JavaScript. */
const MEMORY_KB = 1_000_000;
const HEAP_MB = 384;
/** The longest answer: every row and scanned page a file is read for fits in it. */
const ANSWER_BYTES = 40_000_000;
/** Files waiting their turn or being read: in all, of one business, and of one person. */
const WAITING_MAX = 12;
const WAITING_OF_TENANT = 3;
const WAITING_OF_PERSON = 1;

/** The built file beside this one, also when this runs from source under a test runner. */
function workerFile(): URL {
  const here = import.meta.url;
  return here.endsWith('.ts')
    ? new URL(here.replace('/src/', '/dist/').replace(/reader\.ts$/, 'worker.js'))
    : new URL('./worker.js', here);
}

/** Settles once the process is gone, so the next file never shares its memory with this one. */
function readOne(bytes: Uint8Array, readMs: number, signal?: AbortSignal): Promise<FileContent> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(new FilesWaitingError());
      return;
    }
    const child = spawn(
      '/bin/sh',
      [
        '-c',
        'ulimit -c 0; ulimit -d "$1"; shift; exec "$@"',
        'sh',
        String(MEMORY_KB),
        process.execPath,
        `--max-old-space-size=${String(HEAP_MB)}`,
        fileURLToPath(workerFile()),
      ],
      // Nothing of the server's own (its keys) is in reach of what reads a stranger's file.
      { env: {}, stdio: ['pipe', 'pipe', 'ignore'] },
    );
    const said: Buffer[] = [];
    let length = 0;
    let trouble: 'tooLarge' | null = null;
    const stop = (): void => {
      child.kill('SIGKILL');
    };
    const clock = setTimeout(() => {
      trouble = 'tooLarge';
      stop();
    }, readMs);
    signal?.addEventListener('abort', stop, { once: true });
    child.stdout.on('data', (piece: Buffer) => {
      length += piece.length;
      if (length > ANSWER_BYTES) {
        trouble = 'tooLarge';
        stop();
      } else said.push(piece);
    });
    const end = (settle: () => void): void => {
      clearTimeout(clock);
      signal?.removeEventListener('abort', stop);
      settle();
    };
    child.on('error', (error) => end(() => reject(error)));
    child.on('close', (code, killedBy) =>
      end(() => {
        if (signal?.aborted === true) reject(new FilesWaitingError());
        else if (trouble !== null) reject(new FileReadError(trouble));
        // Refused more memory, it is ended by the system or ends itself so.
        else if (killedBy !== null) reject(new FileReadError('tooLarge'));
        else if (code !== 0) reject(new Error(`file reader ended with ${String(code)}`));
        else {
          const answer = JSON.parse(Buffer.concat(said).toString('utf8')) as FromFileWorker;
          if (answer.kind === 'read') resolve(answer.content);
          else reject(new FileReadError(answer.trouble));
        }
      }),
    );
    // It may be gone before it has taken in the whole file.
    child.stdin.on('error', () => undefined);
    child.stdin.end(bytes);
  });
}

export function createFileReader(readMs: number = READ_MS): FileReader {
  let turn: Promise<unknown> = Promise.resolve();
  const waiting = new Set<FileSender>();
  return (bytes, sender, signal) => {
    const ofTenant = [...waiting].filter(({ tenantId }) => tenantId === sender.tenantId);
    const ofPerson = ofTenant.filter(({ userId }) => userId === sender.userId);
    if (
      waiting.size >= WAITING_MAX ||
      ofTenant.length >= WAITING_OF_TENANT ||
      ofPerson.length >= WAITING_OF_PERSON
    ) {
      return Promise.reject(new FilesWaitingError());
    }
    const place = { ...sender };
    waiting.add(place);
    // Its place is free before its answer is told: the sender's next file may follow at once.
    const read = turn
      .then(() => readOne(bytes, readMs, signal))
      .finally(() => waiting.delete(place));
    turn = read.catch(() => undefined);
    return read;
  };
}
