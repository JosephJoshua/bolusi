// The worker thread a ready copy is built in (builder.ts), so the server's own thread keeps serving
// while a store's history folds. It holds no database connection of the server's: every pull goes
// back to the server thread (service.ts), which runs the real pull query.
import { parentPort } from 'node:worker_threads';

import type { PullRequest, PullResponse } from '@bolusi/schemas';

import { buildCopy, type BuiltCopy, type CopyBuildJob } from './builder.js';

/** Server thread → worker. */
export type ToCopyWorker =
  | { readonly kind: 'build'; readonly job: CopyBuildJob }
  | { readonly kind: 'pulled'; readonly id: number; readonly response: PullResponse }
  | { readonly kind: 'pull-failed'; readonly id: number; readonly message: string };

/** Worker → server thread. */
export type FromCopyWorker =
  | { readonly kind: 'pull'; readonly id: number; readonly request: PullRequest }
  | { readonly kind: 'built'; readonly copy: BuiltCopy }
  | { readonly kind: 'failed'; readonly message: string };

const port = parentPort;
if (port === null) throw new Error('the copy worker runs only as a worker thread');

let nextPull = 0;
const waiting = new Map<
  number,
  { resolve: (r: PullResponse) => void; reject: (e: Error) => void }
>();

function send(message: FromCopyWorker): void {
  port?.postMessage(message);
}

port.on('message', (message: ToCopyWorker) => {
  if (message.kind === 'build') {
    buildCopy(message.job, {
      pull: (request) =>
        new Promise<PullResponse>((resolve, reject) => {
          const id = nextPull++;
          waiting.set(id, { resolve, reject });
          send({ kind: 'pull', id, request });
        }),
    }).then(
      (copy) => send({ kind: 'built', copy }),
      (error: unknown) =>
        send({ kind: 'failed', message: error instanceof Error ? error.message : String(error) }),
    );
    return;
  }
  const pending = waiting.get(message.id);
  if (pending === undefined) return;
  waiting.delete(message.id);
  if (message.kind === 'pulled') pending.resolve(message.response);
  else pending.reject(new Error(message.message));
});
