// Latihan's made-up store (src/repair/practice.tsx) and the way out of the app it closes
// (src/shared/outside.ts).
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import {
  PRACTICE_LATER,
  PRACTICE_LATER_OWN_PHONE,
  OWNER_POWER_PERMISSIONS,
  PLATFORM_PERMISSION,
  refusalKeyOf,
} from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';

import { MONEY_PERMISSION } from '../src/money/constants.js';
import { NOTES_PERMISSION } from '../src/notes/constants.js';
import { PAY_PERMISSION } from '../src/pay/constants.js';
import { REPAIR_PERMISSION } from '../src/repair/constants.js';
import { readAttention } from '../src/repair/attention.js';
import { DEMO_REPAIR_ROLES, demoRepairRuntime } from '../src/repair/demo.js';
import { opensAttention } from '../src/repair/flows.js';
import { outcomeOf } from '../src/repair/lesson.js';
import { lessonsFor, lessonsHere } from '../src/repair/lessons.js';
import { LEARN_PAGES, lessonOnPage, putAwayMark } from '../src/repair/learn-pages.js';
import { practiceOffer } from '../src/repair/practice-marks.js';
import { PRACTICE_CHAT_STORE, PRACTICE_CHAT_WITH } from '../src/repair/practice-chat.js';
import { practiceRuntime } from '../src/repair/practice.js';
import type { StartTask } from '../src/repair/start.js';
import {
  permissionsFor,
  PRESET_ROLE_ABILITIES,
  ROLE_ABILITIES,
  toggleAbility,
  type RoleAbilityId,
} from '../src/role-abilities.js';
import { heldInPractice, holdOutside } from '../src/shared/outside.js';

/** Asking the assistant and notes: the made-up store has neither. */
const NOT_THERE: readonly string[] = [
  PLATFORM_PERMISSION.aiAsk,
  ...Object.values(NOTES_PERMISSION),
];
const NOW = Date.UTC(2026, 11, 22, 3);
const everything = (): boolean => true;
const unlimited = (): number | null => null;

beforeAll(() => void initI18n({ locale: 'id' }));
let release: (() => void) | undefined;
afterEach(() => release?.());

describe('the practice store', () => {
  test('is as new every time: nothing done in one practice is in the next', async () => {
    const count = async (runtime: ReturnType<typeof practiceRuntime>): Promise<number> =>
      (await runtime.query('listTickets', { filter: {}, sort: 'createdAt.desc', limit: 100 })).rows
        .length;
    const start = { tasks: ['work'] as const, hasPermission: everything, limitOf: unlimited };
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

  test('opens on nobody’s forgotten clock out from the day before', async () => {
    const start = { tasks: ['receive'] as const, hasPermission: everything, limitOf: unlimited };
    const { rows } = await practiceRuntime(start, NOW, 'counter').pay!.query('unclosedDay', {
      at: NOW,
    });
    expect(rows).toEqual([]);
    // The preview's counter forgot hers, so Absen can show how it asks.
    const demo = demoRepairRuntime('counter', { now: NOW });
    expect((await demo.pay!.query('unclosedDay', { at: NOW })).rows).toHaveLength(1);
  });

  test('offers only what the person may do for real, and not the person’s own pay', () => {
    const cashier = practiceRuntime(
      {
        tasks: ['receive', 'handover', 'sell'],
        hasPermission: (permission) => permission !== MONEY_PERMISSION.countCash,
        limitOf: unlimited,
      },
      NOW,
    );
    expect(cashier.hasPermission(REPAIR_PERMISSION.intake)).toBe(true);
    expect(cashier.hasPermission(MONEY_PERMISSION.countCash)).toBe(false);
    expect(cashier.hasPermission(PAY_PERMISSION.own)).toBe(false);
    expect(cashier.hasPermission(PAY_PERMISSION.clock)).toBe(true);
  });

  test('someone who works the counter and the bench practises both', () => {
    const both = practiceRuntime(
      { tasks: ['receive', 'work'], hasPermission: everything, limitOf: unlimited },
      NOW,
    );
    expect(both.hasPermission(REPAIR_PERMISSION.intake)).toBe(true);
    expect(both.hasPermission(REPAIR_PERMISSION.work)).toBe(true);
  });

  describe('someone with a role of their own has all of it there', () => {
    /** A role the owner made: `abilities` on, and `limited` where the role has limits. */
    const made = (abilities: readonly RoleAbilityId[], limited = false) => {
      const held = permissionsFor(new Set(abilities));
      return {
        hasPermission: (permission: string) => held.includes(permission),
        limitOf: (permission: string) => (!held.includes(permission) ? 0 : limited ? 25_000 : null),
      };
    };
    // Every switch on its own, at the counter, the bench, both and neither.
    test.each(ROLE_ABILITIES.map(({ id }) => id as RoleAbilityId))('%s', async (id) => {
      const role = made([...toggleAbility(new Set(), id, true)] as RoleAbilityId[]);
      const theirs = permissionsFor(toggleAbility(new Set(), id, true)).filter(
        (permission) => permission !== PAY_PERMISSION.own && !NOT_THERE.includes(permission),
      );
      for (const tasks of [[], ['receive', 'sell'], ['work'], ['work', 'receive']] as const) {
        const runtime = practiceRuntime({ tasks, ...role }, NOW);
        const { hasPermission } = runtime;
        expect(theirs.filter((permission) => !hasPermission(permission))).toEqual([]);
        // And nothing more: neither shown, nor done when asked for anyway.
        const more = DEMO_REPAIR_ROLES.owner.permissions.filter(
          (permission) => hasPermission(permission) && !theirs.includes(permission),
        );
        expect(more).toEqual([]);
        if (opensAttention(runtime)) await readAttention(runtime, NOW);
      }
    });

    test('a Kasir who also orders goes through with it', async () => {
      const buyer = made([...PRESET_ROLE_ABILITIES.cashier, 'stockBuy']);
      const { purchasing } = practiceRuntime({ tasks: ['receive', 'sell'], ...buyer }, NOW);
      await expect(
        purchasing!.run('addSupplier', { name: 'Toko Baru', phone: null, note: null }),
      ).resolves.toMatchObject({ supplierId: expect.any(String) as string });
      const kasir = made(PRESET_ROLE_ABILITIES.cashier);
      const plain = practiceRuntime({ tasks: ['receive', 'sell'], ...kasir }, NOW);
      await expect(
        plain.purchasing!.run('addSupplier', { name: 'Toko Baru', phone: null, note: null }),
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    });

    test('is limited there where they are for real, by the made-up store’s amounts', () => {
      const abilities = [...PRESET_ROLE_ABILITIES.cashier, 'repairDiscount'] as const;
      const limitOf = (limited: boolean) =>
        practiceRuntime({ tasks: ['receive', 'sell'], ...made(abilities, limited) }, NOW).limitOf(
          REPAIR_PERMISSION.discount,
        );
      expect(limitOf(true)).toBe(DEMO_REPAIR_ROLES.manager.limits[REPAIR_PERMISSION.discount]);
      expect(limitOf(false)).toBeNull();
    });

    test('checks the payments of the counter, but not over an owner', async () => {
      const checker = made([...PRESET_ROLE_ABILITIES.cashier, 'moneyCheck']);
      const { money } = practiceRuntime({ tasks: ['receive', 'sell'], ...checker }, NOW);
      const check = (entryId: string) =>
        money!.run('checkPayment', { entryId, outcome: 'matched' }).then(
          () => 'checked',
          (error: unknown) => refusalKeyOf(error),
        );
      const { rows } = await money!.query('paymentChecks', {});
      const waiting = rows.find((row) => row.checkedOutcome === null)!;
      expect(await check(waiting.id)).toBe('checked');
      const missing = rows.find((row) => row.checkedOutcome === 'missing')!;
      expect(await check(missing.id)).toBe('money.refusal.checkedByOwner');
    });

    test('is offered the lessons they can finish', () => {
      const lessons = (tasks: readonly StartTask[], ...abilities: RoleAbilityId[]) =>
        lessonsFor({ tasks, chats: false, ...made(abilities) }).map(({ id }) => id);
      const { cashier } = PRESET_ROLE_ABILITIES;
      // The request to answer asks for a discount.
      expect(lessons(['receive'], ...cashier, 'moneyRefund')).not.toContain('decide');
      expect(lessons(['receive'], ...cashier, 'repairDiscount')).toContain('decide');
      // The customer pays as the phone goes home.
      expect(lessons(['handover'], 'repairView', 'repairHandover')).not.toContain('handover');
      expect(lessons(['handover'], ...cashier)).toContain('handover');
    });

    test('goes through this device’s own work first', () => {
      const kasir = {
        tasks: ['receive', 'sell'] as const,
        chats: true,
        ...made(PRESET_ROLE_ABILITIES.cashier),
      };
      const ids = (ownPhone: boolean) => {
        const { here, atStore } = lessonsHere({ ...kasir, ownPhone });
        return [here.map(({ id }) => id), atStore.map(({ id }) => id)];
      };
      const [own, after] = ids(true);
      expect(own).toEqual(['clock', 'chat']);
      expect(after).toContain('receive');
      // At the store nothing is set apart, and nothing is lost either way.
      expect(ids(false)).toEqual([[...own!, ...after!], []]);
    });

    test('is offered it once at the store and once on their own phone, whichever comes first', () => {
      const kasir = {
        tasks: ['receive', 'handover', 'sell', 'closeKas'] as const,
        chats: true,
        ...made(PRESET_ROLE_ABILITIES.cashier),
      };
      const offered = (ownPhone: boolean, ...marks: readonly string[]) =>
        practiceOffer({ ...kasir, ownPhone }, new Set(marks))?.id ?? null;
      expect([offered(false), offered(true)]).toEqual(['clock', 'clock']);
      // Put off, or done, in one place only.
      expect(offered(true, PRACTICE_LATER, 'clock', 'receive')).toBe('chat');
      expect(offered(false, PRACTICE_LATER_OWN_PHONE, 'clock', 'chat')).not.toBeNull();
      expect(offered(false, PRACTICE_LATER)).toBeNull();
      expect(offered(true, PRACTICE_LATER_OWN_PHONE)).toBeNull();
      // Begun on the counter's work, or nothing left to learn on the phone.
      expect(offered(false, 'receive')).toBeNull();
      expect(offered(true, 'clock', 'chat')).toBeNull();
    });

    test('offers a rarely opened page its own lessons in turn, until put away', () => {
      const owner = lessonsFor({ tasks: [], chats: true, hasPermission: everything });
      const on = (...marks: readonly string[]) =>
        lessonOnPage('transfers', owner, new Set(marks))?.id ?? null;
      expect([on(), on('unpack'), on('unpack', 'send')]).toEqual(['unpack', 'send', null]);
      expect(on(putAwayMark('transfers'))).toBeNull();
      expect(on(putAwayMark('orders'))).toBe('unpack');
      // Nothing to learn there for whoever may not do it.
      const nobody = lessonsFor({ tasks: [], chats: true, ...made([]) });
      for (const page of LEARN_PAGES) {
        expect(putAwayMark(page)).toMatch(/^[a-zA-Z]{1,40}$/u);
        expect(lessonOnPage(page, nobody, new Set())).toBeNull();
      }
    });

    test('answers Maria, and not someone else, in Chat', () => {
      const chat = lessonsFor({ tasks: ['receive'], chats: true, ...made([]) }).find(
        ({ id }) => id === 'chat',
      )!;
      expect(outcomeOf(chat, 'sendChat', { conversationId: PRACTICE_CHAT_WITH })).toBe('done');
      expect(outcomeOf(chat, 'sendChat', { conversationId: PRACTICE_CHAT_STORE })).toBe('missed');
    });

    test('counts a delivery in with its price only where they buy', async () => {
      const outcome = (abilities: readonly RoleAbilityId[], unitCost: number | undefined) =>
        outcomeOf(
          lessonsFor({ tasks: ['receive'], chats: false, ...made(abilities) }).find(
            ({ id }) => id === 'arrive',
          )!,
          'receiveOrder',
          {
            lines: [{ itemId: 'item-40', qty: 1, ...(unitCost === undefined ? {} : { unitCost }) }],
          },
        );
      const { cashier } = PRESET_ROLE_ABILITIES;
      expect(outcome(cashier, undefined)).toBe('done');
      expect(outcome([...cashier, 'stockBuy'], undefined)).toBe('missed');
      expect(outcome([...cashier, 'stockBuy'], 90_000)).toBe('done');
    });

    test('is no owner there, whatever else they may do', async () => {
      const all = made(ROLE_ABILITIES.map(({ id }) => id as RoleAbilityId));
      const { money, pay } = practiceRuntime({ tasks: ['work', 'receive'], ...all }, NOW);
      expect(OWNER_POWER_PERMISSIONS.filter((id) => money!.hasPermission(id))).toEqual([]);
      expect(pay!.hasPermission(PAY_PERMISSION.manage)).toBe(false);
    });

    test('a lesson keeps to what whoever it is told of may do', () => {
      const start = { tasks: ['receive', 'sell'] as const, hasPermission: everything };
      const told = practiceRuntime({ ...start, limitOf: unlimited }, NOW, 'counter');
      expect(told.hasPermission(REPAIR_PERMISSION.intake)).toBe(true);
      expect(told.hasPermission(REPAIR_PERMISSION.discount)).toBe(false);
    });
  });

  test('keeps what an owner decides from someone who only stands in for one', async () => {
    const settle = async (hasPermission: (permission: string) => boolean) => {
      const { money } = practiceRuntime({ tasks: [], hasPermission, limitOf: unlimited }, NOW);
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
      const { money } = practiceRuntime({ tasks: [], hasPermission, limitOf: unlimited }, NOW);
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
    const { printing } = practiceRuntime(
      { tasks: ['receive'], hasPermission: everything, limitOf: unlimited },
      NOW,
    );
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
