// A store visit's runtime (owner decision 2026-12-09): it acts in the store visited, makes only the
// changes its op types declare for any store, and on a shared device takes them only with the author's proof,
// as the server does (apps/server oplog/steps/decision.ts).
import { describe, expect, test } from 'vitest';

import { DomainError, type CommandDefinition } from '../../src/index.js';
import { openModuleHarness, type ModuleHarness } from './_harness.js';

type Command = CommandDefinition<unknown, unknown>;

const VISITED = '01900000-0000-7000-8000-00000000b00b';

function createItem(harness: ModuleHarness): Command {
  return harness.module.commands!.createItem as unknown as Command;
}

async function refusal(promise: Promise<unknown>): Promise<DomainError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof DomainError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
}

const input = { label: 'visit', secretNote: 'n' };

describe('a store visit’s runtime', () => {
  test('refuses an op type a visit does not write, and writes nothing', async () => {
    const h = await openModuleHarness(4401, { visitStoreId: VISITED });
    try {
      const error = await refusal(
        h.commands.execute(createItem(h), input, h.commands.createContext(h.adminId)),
      );
      expect(error.code).toBe('HOME_STORE_ONLY');
      expect(h.appended).toHaveLength(0);
      expect(h.commands.visiting).toBe(true);
    } finally {
      await h.close();
    }
  });

  test('offers no action whose work a visit refuses, and every read', async () => {
    const visit = await openModuleHarness(4405, { visitStoreId: VISITED });
    const decides = await openModuleHarness(4406, { visitStoreId: VISITED, anyStore: true });
    const home = await openModuleHarness(4407);
    try {
      // fixture.create authors only fixture.item_created; fixture.read gates the list.
      expect(visit.commands.offers('fixture.create')).toBe(false);
      expect(visit.commands.offers('fixture.read')).toBe(true);
      expect(decides.commands.offers('fixture.create')).toBe(true);
      expect(home.commands.offers('fixture.create')).toBe(true);
    } finally {
      await visit.close();
      await decides.close();
      await home.close();
    }
  });

  test('what settles a closed store is written only once it has closed, a decision always', async () => {
    const cases = [
      { seed: 4411, anyStore: true, closed: true, written: 1 },
      { seed: 4412, anyStore: 'closed', closed: true, written: 1 },
      { seed: 4413, anyStore: 'closed', closed: false, written: 0 },
    ] as const;
    for (const { seed, anyStore, closed, written } of cases) {
      const h = await openModuleHarness(seed, {
        visitStoreId: VISITED,
        anyStore,
        visitClosed: closed,
      });
      try {
        const run = h.commands.execute(createItem(h), input, h.commands.createContext(h.adminId));
        if (written === 0) expect((await refusal(run)).code).toBe('HOME_STORE_ONLY');
        else await run;
        expect(h.commands.offers('fixture.create')).toBe(written === 1);
        expect(h.appended).toHaveLength(written);
      } finally {
        await h.close();
      }
    }
  });

  test('writes a decision into the store visited', async () => {
    const h = await openModuleHarness(4402, { visitStoreId: VISITED, anyStore: true });
    try {
      await h.commands.execute(createItem(h), input, h.commands.createContext(h.adminId));
      expect(h.appended.map((op) => op.storeId)).toEqual([VISITED]);
    } finally {
      await h.close();
    }
  });

  test('on a shared device, takes it only with the author’s proof', async () => {
    let proven = false;
    const h = await openModuleHarness(4403, {
      visitStoreId: VISITED,
      anyStore: true,
      decisionProven: () => proven,
    });
    try {
      const error = await refusal(
        h.commands.execute(createItem(h), input, h.commands.createContext(h.adminId)),
      );
      expect(error.code).toBe('PERMISSION_DENIED');
      expect(h.appended).toHaveLength(0);
      proven = true;
      await h.commands.execute(createItem(h), input, h.commands.createContext(h.adminId));
      expect(h.appended).toHaveLength(1);
    } finally {
      await h.close();
    }
  });

  test('the device’s own runtime runs everything, unproven, as before', async () => {
    const h = await openModuleHarness(4404, { decisionProven: () => false });
    try {
      expect(h.commands.visiting).toBe(false);
      await h.commands.execute(createItem(h), input, h.commands.createContext(h.adminId));
      expect(h.appended.map((op) => op.storeId)).toEqual([h.storeId]);
    } finally {
      await h.close();
    }
  });
});
