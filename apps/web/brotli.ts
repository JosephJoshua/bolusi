import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress } from 'node:zlib';

import type { Plugin } from 'vite';

const compress = promisify(brotliCompress);

/**
 * A `.br` beside each built file worth it, which the server sends to browsers that take it
 * (apps/server web.ts): about a fifth smaller than the gzip it makes on the way out.
 */
export function brotliAssets(): Plugin {
  return {
    name: 'bolusi-brotli',
    apply: 'build',
    async writeBundle({ dir }, bundle) {
      const names = Object.keys(bundle).filter((name) => /^assets\/.+\.(js|css|wasm)$/.test(name));
      await Promise.all(
        names.map(async (name) => {
          const file = join(dir!, name);
          await writeFile(`${file}.br`, await compress(await readFile(file)));
        }),
      );
    },
  };
}
