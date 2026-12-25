// The made-up store of the previews and Latihan is held to the real modules' own declarations
// (src/shared/demo-judge.ts): what the core refuses before a handler runs, it refuses too.
import { describe, expect, test } from 'vitest';

import { demoRepairRuntime } from '../src/repair/demo.js';
import { judgedPort } from '../src/shared/demo-judge.js';

const sort = 'createdAt.desc' as const;

describe('the made-up store', () => {
  test('refuses input the module refuses, and nothing changes', async () => {
    const store = demoRepairRuntime('owner');
    const before = (await store.money.query('cashDrawer', { drawer: 'cash' })).rows[0]!.expected;
    await expect(
      store.money.run('moveCash', { kind: 'expense', amount: -5_000, reason: 'Lakban' } as never),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const after = (await store.money.query('cashDrawer', { drawer: 'cash' })).rows[0]!.expected;
    expect(after).toBe(before);
  });

  test('refuses a list longer than a page, as the device does', async () => {
    const store = demoRepairRuntime('owner');
    await expect(
      store.query('listTickets', { filter: {}, sort, limit: 200 }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((await store.query('listTickets', { filter: {}, sort, limit: 100 })).rows).not.toEqual(
      [],
    );
  });

  test('refuses what the person may not do, though no button offers it', async () => {
    const technician = demoRepairRuntime('technician');
    await expect(technician.money.query('cashDrawer', { drawer: 'cash' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await expect(
      technician.run('setCancelFees', { beforeWork: 0, afterWork: 0, unrepairable: 0 } as never),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });

  test('asks for the permission of each record a command writes, as the core does', async () => {
    const wrote: unknown[] = [];
    const module = {
      commands: {
        lower: {
          permission: 'uji.sell',
          input: { parse: (value: unknown) => value },
          handler: () => ({ ops: [{ type: 'uji.lowered' }], result: null }),
        },
      },
      queries: {},
    };
    const port = {
      query: () => Promise.resolve(null),
      run: (_name: string, input: unknown) => Promise.resolve(wrote.push(input)),
    };
    const run = (held: readonly string[]) =>
      judgedPort(module, port, (id) => held.includes(id), {
        context: () => ({
          tenantId: 't',
          storeId: 's',
          deviceId: 'd',
          userId: 'u',
          limitOf: () => null,
        }),
        holds: () => true,
        read: () => Promise.resolve({ rows: [] }),
        permissionOf: () => 'uji.refund',
      }).run('lower', {});
    await expect(run(['uji.sell'])).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(wrote).toEqual([]);
    await run(['uji.sell', 'uji.refund']);
    expect(wrote).toHaveLength(1);
  });

  test('judges its own made-up ids as real ones, two of them as different', async () => {
    const store = demoRepairRuntime('owner');
    await store.run('setTechnicianSkills', {
      technicians: [
        { userId: 'u-budi', repairTypes: ['screen'] },
        { userId: 'u-yosua', repairTypes: ['battery'] },
      ],
    });
    await expect(
      store.run('setTechnicianSkills', {
        technicians: [
          { userId: 'u-budi', repairTypes: ['screen'] },
          { userId: 'u-budi', repairTypes: ['battery'] },
        ],
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  test('refuses an id where a month belongs', async () => {
    const store = demoRepairRuntime('owner');
    await expect(
      store.money.run('skipRecurringMonth', { id: 'rc-1', month: 'item-7' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  test('a visit hides what belongs to the store’s own devices, and still reads', async () => {
    const visited = demoRepairRuntime('owner', { offers: () => false });
    expect(visited.money.hasPermission('money.count_cash')).toBe(false);
    expect((await visited.money.query('cashDrawer', { drawer: 'cash' })).rows).toHaveLength(1);
  });

  test('finds one customer by id', async () => {
    const store = demoRepairRuntime('owner');
    const [ticket] = (await store.query('listTickets', { filter: {}, sort, limit: 1 })).rows;
    const [customer] = (await store.query('getCustomer', { customerId: ticket!.customerId })).rows;
    expect(customer!.name).toBe(ticket!.customerName);
  });
});
