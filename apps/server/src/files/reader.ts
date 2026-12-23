// Reads a file someone sent, each in a thread of its own with a clock and a memory limit, one after
// another: a file that never ends costs its sender the answer and nobody else anything.
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

import { FileReadError, type FileContent } from './content.js';
import type { FromFileWorker } from './worker.js';

export type FileReader = (bytes: Uint8Array) => Promise<FileContent>;

/** Too many files are waiting to be read: the sender can try again. */
export class FilesWaitingError extends Error {}

const READ_MS = 25_000;
const HEAP_MB = 384;
/** Files waiting their turn; past this a sender is told to try again. */
const WAITING_MAX = 8;

/** The worker file beside this one, also when this runs from source under a test runner. */
function workerFile(): URL {
  const here = import.meta.url;
  return here.endsWith('.ts')
    ? new URL(here.replace('/src/', '/dist/').replace(/reader\.ts$/, 'worker.js'))
    : new URL('./worker.js', here);
}

function readOne(bytes: Uint8Array, readMs: number): Promise<FileContent> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(fileURLToPath(workerFile()), {
      workerData: bytes,
      resourceLimits: { maxOldGenerationSizeMb: HEAP_MB },
      // Nothing of the server's own (its keys) is in reach of what reads a stranger's file.
      env: {},
    });
    const done = (settle: () => void): void => {
      clearTimeout(clock);
      worker.removeAllListeners();
      // Ending it may still raise what it was in the middle of.
      worker.on('error', () => undefined);
      void worker.terminate();
      settle();
    };
    const clock = setTimeout(() => done(() => reject(new FileReadError('tooLarge'))), readMs);
    worker.on('message', (message: FromFileWorker) =>
      done(() =>
        message.kind === 'read'
          ? resolve(message.content)
          : reject(new FileReadError(message.trouble)),
      ),
    );
    worker.on('error', (error: NodeJS.ErrnoException) =>
      done(() => {
        if (error.code === 'ERR_WORKER_OUT_OF_MEMORY') reject(new FileReadError('tooLarge'));
        else reject(error);
      }),
    );
    worker.on('exit', () => done(() => reject(new FileReadError('unreadable'))));
  });
}

export function createFileReader(readMs: number = READ_MS): FileReader {
  let turn: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  return (bytes) => {
    if (waiting >= WAITING_MAX) return Promise.reject(new FilesWaitingError());
    waiting += 1;
    const read = turn.then(() => readOne(bytes, readMs));
    turn = read
      .catch(() => undefined)
      .finally(() => {
        waiting -= 1;
      });
    return read;
  };
}
