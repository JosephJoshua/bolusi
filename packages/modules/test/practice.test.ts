// Latihan's made-up store (src/repair/practice.tsx) and the way out of the app it closes
// (src/shared/outside.ts).
import { afterEach, describe, expect, test, vi } from 'vitest';

import { OWNER_POWER_PERMISSIONS, refusalKeyOf } from '@bolusi/core';

import { MONEY_PERMISSION } from '../src/money/constants.js';
import { PAY_PERMISSION } from '../src/pay/constants.js';
import { REPAIR_PERMISSION } from '../src/repair/constants.js';
import { practiceRuntime } from '../src/repair/practice.js';
import { heldInPractice, holdOutside } from '../src/shared/outside.js';

const NOW = Date.UTC(2026, 11, 22, 3);
const everything = (): boolean => true;

let release: (() => void) | undefined;
afterEach(() => release?.());

describe('the practice store', () => {
  test('is as new every time: nothing done in one practice is in the next', async () => {
    const count = async (runtime: ReturnType<typeof practiceRuntime>): Promise<number> =>
      (await runtime.query('listTickets', { filter: {}, sort: 'createdAt.desc', limit: 100 })).rows
        .length;
    const start = { tasks: ['work'] as const, hasPermission: everything };
    const first = practiceRuntime(start, NOW);
    const seeded = await count(first);
    const open = (
      await first.query('listTickets', {
        filter: { outcomes: ['received'] },
        sort: 'queue.asc',
        limit: 1,
      })
    ).rows[0]!;
    await first.run('claimTicket', { ticketId: open.id });
    const read = async (runtime: ReturnType<typeof practiceRuntime>) =>
      (await runtime.query('getTicket', { ticketId: open.id })).rows[0]!.technicianId;
    expect(await read(first)).not.toBeNull();
    const next = practiceRuntime(start, NOW);
    expect(await read(next)).toBeNull();
    expect(await count(next)).toBe(seeded);
  });

  test('offers only what the person may do for real, and not the person’s own pay', () => {
    const cashier = practiceRuntime(
      {
        tasks: ['receive', 'handover', 'sell'],
        hasPermission: (permission) => permission !== MONEY_PERMISSION.countCash,
      },
      NOW,
    );
    expect(cashier.hasPermission(REPAIR_PERMISSION.intake)).toBe(true);
    expect(cashier.hasPermission(MONEY_PERMISSION.countCash)).toBe(false);
    expect(cashier.hasPermission(PAY_PERMISSION.own)).toBe(false);
    expect(cashier.hasPermission(PAY_PERMISSION.clock)).toBe(true);
  });

  test('someone who works the counter and the bench practises both', () => {
    const both = practiceRuntime({ tasks: ['receive', 'work'], hasPermission: everything }, NOW);
    expect(both.hasPermission(REPAIR_PERMISSION.intake)).toBe(true);
    expect(both.hasPermission(REPAIR_PERMISSION.work)).toBe(true);
  });

  test('keeps what an owner decides from someone who only stands in for one', async () => {
    const settle = async (hasPermission: (permission: string) => boolean) => {
      const { money } = practiceRuntime({ tasks: [], hasPermission }, NOW);
      const { entryId } = (await money!.run('moveCash', {
        kind: 'deposit',
        amount: 50_000,
        account: 'account:01920000-0000-7000-8000-00000000a003',
        reason: 'Setor',
      })) as { entryId: string };
      const settled = {
        depositId: entryId,
        amount: 50_000,
        account: 'account:01920000-0000-7000-8000-00000000a003',
      };
      return money!.run('writeOffDeposit', { ...settled, reason: 'Hilang' });
    };
    const manager = (permission: string) => !OWNER_POWER_PERMISSIONS.includes(permission);
    await expect(settle(manager)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    // The owner is only told that this deposit is not missing.
    await expect(settle(everything)).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
  });

  test('has someone else check a deposit of theirs, unless they are an owner', async () => {
    const check = async (hasPermission: (permission: string) => boolean) => {
      const { money } = practiceRuntime({ tasks: [], hasPermission }, NOW);
      const { entryId } = (await money!.run('moveCash', {
        kind: 'deposit',
        amount: 50_000,
        account: 'account:01920000-0000-7000-8000-00000000a003',
        reason: 'Setor',
      })) as { entryId: string };
      return money!.run('checkPayment', { entryId, outcome: 'matched' });
    };
    const refused = await check(
      (permission) => !OWNER_POWER_PERMISSIONS.includes(permission),
    ).catch((error: unknown) => refusalKeyOf(error));
    expect(refused).toBe('money.refusal.ownEntry');
    await check(everything);
  });

  test('prints nothing and says so', async () => {
    const heard = vi.fn();
    release = holdOutside(heard);
    const { printing } = practiceRuntime({ tasks: ['receive'], hasPermission: everything }, NOW);
    await printing!.output({} as never, {} as never);
    expect(heard).toHaveBeenCalledWith('print');
  });
});

describe('what would leave the app', () => {
  test('is held while practising and let through before and after', () => {
    expect(heldInPractice('message')).toBe(false);
    const heard = vi.fn();
    const leave = holdOutside(heard);
    expect(heldInPractice('message')).toBe(true);
    expect(heard).toHaveBeenCalledWith('message');
    leave();
    expect(heldInPractice('message')).toBe(false);
  });

  test('a practice opened after another is not ended by the first one leaving', () => {
    const first = holdOutside(() => undefined);
    release = holdOutside(() => undefined);
    first();
    expect(heldInPractice('message')).toBe(true);
  });
});
