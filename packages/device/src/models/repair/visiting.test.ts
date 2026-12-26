// "Belum ada teknisi" while another store is open for a visit: who repairs there is not known here,
// so a servisan somebody holds is never listed as nobody's.
import { expect, test } from 'vitest';

import { createRepairRuntime, type RepairRuntimeDeps } from './runtime-adapter.js';

const ASK = { filter: { unassigned: true }, sort: 'board', limit: 1 } as const;

test('a visited store is asked for what nobody took, never by who works here', async () => {
  const asked: unknown[] = [];
  const deps = {
    // Reading the staff of this device would throw.
    db: undefined,
    identity: { userId: 'u', storeId: 's', tenantId: 't', deviceId: 'd' },
    invalidation: { subscribeTables: () => () => undefined },
    media: {},
    visiting: true,
    runtime: {
      commands: {
        offers: () => true,
        createContext: () => ({}),
        execute: () => Promise.reject(new Error('no command')),
      },
      queries: {
        execute: (_query: unknown, input: unknown) => {
          asked.push(input);
          return Promise.resolve({ rows: [], nextCursor: null });
        },
      },
    },
  } as unknown as RepairRuntimeDeps;
  await createRepairRuntime(deps).query('listTickets', ASK as never);
  expect(asked).toEqual([ASK]);
  await expect(
    createRepairRuntime({ ...deps, visiting: false }).query('listTickets', ASK as never),
  ).rejects.toThrow();
});
