// The thread one file is read in (reader.ts): it answers once and is then ended.
import { parentPort, workerData } from 'node:worker_threads';

import { FileReadError, type FileContent, type FileTrouble } from './content.js';
import { readFileContent } from './read.js';

/** Worker → server thread. */
export type FromFileWorker =
  | { readonly kind: 'read'; readonly content: FileContent }
  | { readonly kind: 'failed'; readonly trouble: FileTrouble };

const port = parentPort;
if (port === null) throw new Error('the file worker runs only as a worker thread');

readFileContent(workerData as Uint8Array).then(
  (content) => port.postMessage({ kind: 'read', content } satisfies FromFileWorker),
  (error: unknown) =>
    port.postMessage({
      kind: 'failed',
      trouble: error instanceof FileReadError ? error.trouble : 'unreadable',
    } satisfies FromFileWorker),
);
