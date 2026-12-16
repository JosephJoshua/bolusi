// Wrong guesses outlive a restart (migration 0135): the server keeps its guess counters in
// Postgres, so a server that starts again does not hand out fresh password or PIN guesses.
import { guessWindowStoreOn } from '@bolusi/db-server';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { createApp } from '../../src/app.js';
import { PostgresWindowLimitStore } from '../../src/identity/rate-limits.js';
import { makeIdentityHarness, provision, type IdentityHarness } from '../helpers/identity-app.js';

let h: IdentityHarness;
beforeEach(async () => {
  h = await makeIdentityHarness();
});
afterEach(async () => {
  await h.close();
});

/** The app as a fresh server process builds it: nothing in memory, the same database. */
function startServer() {
  return createApp({
    now: () => h.clock.now(),
    forTenant: h.idb.forTenant,
    authDirectory: h.idb.authDirectory,
    passwordKdf: h.kdf,
    identityRateStore: new PostgresWindowLimitStore(
      guessWindowStoreOn(h.idb.db as unknown as Kysely<unknown>),
    ),
  });
}

const tryLogin = (app: ReturnType<typeof createApp>, password: string) =>
  app.request('http://srv.test/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ loginIdentifier: 'owner-restart', password }),
  });

test('wrong passwords before a restart still count after it', async () => {
  await provision(h, {
    tenantName: 'T',
    storeNames: ['S'],
    ownerName: 'Olivia',
    ownerLogin: 'owner-restart',
  });
  const before = startServer();
  for (let i = 0; i < 5; i += 1)
    expect((await tryLogin(before, `wrong-password-${i}`)).status).toBe(401);

  const after = startServer();
  const locked = await tryLogin(after, 'Owner1PasswordBase58xyz9');
  expect(locked.status).toBe(429);
  expect(locked.headers.get('Retry-After')).not.toBeNull();

  // Once the window ends, the right password works again.
  h.clock.advance(15 * 60_000);
  expect((await tryLogin(startServer(), 'Owner1PasswordBase58xyz9')).status).toBe(200);
});
