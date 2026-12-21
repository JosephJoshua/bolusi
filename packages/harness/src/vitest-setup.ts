// Vitest global setup for the suites that boot harness servers: the server's database is migrated
// once a run, from the migrations as they are now, and the test files copy it.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { saveServerTemplate } from './server-pglite.js';

export default async function setup(): Promise<() => Promise<void>> {
  const dir = await mkdtemp(join(tmpdir(), 'bolusi-server-'));
  await saveServerTemplate(join(dir, 'migrated.tar'));
  return () => rm(dir, { recursive: true, force: true });
}
