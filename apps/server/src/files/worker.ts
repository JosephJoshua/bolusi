// The process one file is read in (reader.ts): the file comes in on its input, one answer goes out,
// and it ends.
import { writeFileSync } from 'node:fs';
import { buffer } from 'node:stream/consumers';

import { FileReadError, type FileContent, type FileTrouble } from './content.js';
import { readFileContent } from './read.js';

/** Reader's process → server. */
export type FromFileWorker =
  | { readonly kind: 'read'; readonly content: FileContent }
  | { readonly kind: 'failed'; readonly trouble: FileTrouble };

try {
  // Should the machine run out of memory, this goes first, never the server or its database.
  writeFileSync('/proc/self/oom_score_adj', '1000');
} catch {
  // Only Linux has it.
}

const answer = (said: FromFileWorker): void => {
  process.stdout.write(JSON.stringify(said), () => process.exit(0));
};

readFileContent(new Uint8Array(await buffer(process.stdin))).then(
  (content) => answer({ kind: 'read', content }),
  (error: unknown) =>
    answer({
      kind: 'failed',
      trouble:
        error instanceof FileReadError
          ? error.trouble
          : // Memory it asked for and was refused.
            error instanceof RangeError
            ? 'tooLarge'
            : 'unreadable',
    }),
);
