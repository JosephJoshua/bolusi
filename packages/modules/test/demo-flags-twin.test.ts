/**
 * Perlu dicek reads what the server flagged, and Latihan and the previews keep that list
 * themselves (money/demo.ts). The made-up store's flags are put in a real store here, and
 * everyone reads and checks them the same way in both.
 */
import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { beforeAll, expect, test } from 'vitest';

import { readAttention } from '../src/repair/attention.js';
import { DEMO_REPAIR_ROLES, demoRepairRuntime, type DemoRepairRole } from '../src/repair/demo.js';
import { NOBODY, ROLES, realStore, type TwinStore } from './support/twin-stores.js';
import type { RepairHarness } from './support/repair-harness.js';

interface Flag {
  readonly id: string;
  readonly conflictKey: string;
  readonly detectedAt: number;
  readonly authors: readonly string[];
}
interface Asks {
  readonly read: (role: DemoRepairRole, name: string, input: object) => Promise<unknown>;
  readonly check: (role: DemoRepairRole, conflictId: string) => Promise<unknown>;
}

let flags: readonly Flag[];
let real: Asks;
let madeUp: Asks;

/** What was answered, or why it was refused. */
async function said(answer: Promise<unknown>): Promise<unknown> {
  try {
    return await answer;
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return refusalKeyOf(error) ?? error.code;
  }
}

beforeAll(async () => {
  const { store, harness }: { store: TwinStore; harness: RepairHarness } = await realStore(7601);
  const demo = demoRepairRuntime('owner', { now: store.now() });
  const madeUpFlags = demo.conflicts!;
  const roleOf = new Map(ROLES.map((role) => [DEMO_REPAIR_ROLES[role].userId as string, role]));
  /** Who the made-up store's `userId` is in the real one. */
  const inReal = (userId: string) => {
    const role = roleOf.get(userId);
    return role === undefined ? userId : store.userOf(role);
  };
  const roles = new Map(ROLES.map((role) => [store.userOf(role), `<${role}>`]));
  for (const role of ROLES) roles.set(DEMO_REPAIR_ROLES[role].userId, `<${role}>`);
  /** The real store takes only ids of its own kind, in the order the made-up ones sort. */
  const ids = new Map<string, string>();
  const realId = (id: string) => ids.get(id) ?? NOBODY;
  const told = (value: unknown): unknown =>
    JSON.parse(JSON.stringify(value), (key, one: unknown) =>
      key === 'acknowledgedAt' && one !== null
        ? '<when>'
        : key === 'acknowledgementOpId' || key === 'storeId'
          ? undefined
          : typeof one === 'string'
            ? (roles.get(one) ?? one)
            : one,
    );
  madeUp = {
    read: async (role, name, input) => {
      demo.actAs(role);
      return said(madeUpFlags.query(name as never, input as never).then(told));
    },
    check: async (role, conflictId) => {
      demo.actAs(role);
      return said(madeUpFlags.run('acknowledgeConflict', { conflictId } as never));
    },
  };
  real = {
    read: (role, name, input) => {
      const { conflictId } = input as { readonly conflictId?: string };
      const asked = conflictId === undefined ? input : { ...input, conflictId: realId(conflictId) };
      return said(
        harness.queryPlatform(name as never, asked as never, store.userOf(role)).then(told),
      );
    },
    check: (role, conflictId) =>
      said(
        harness
          .platform(
            'acknowledgeConflict',
            { conflictId: realId(conflictId) } as never,
            store.userOf(role),
          )
          .then(told),
      ),
  };
  demo.actAs('owner');
  const page = await madeUpFlags.query('listConflicts', { limit: 100 } as never);
  flags = page.rows as unknown as readonly Flag[];
  for (const [n, id] of flags
    .map((flag) => flag.id)
    .sort()
    .entries()) {
    ids.set(id, `01920000-0000-7000-8000-${String(n).padStart(12, '0')}`);
    roles.set(realId(id), id);
  }
  await harness.db
    .insertInto('conflicts')
    .values(
      (page.rows as unknown as Record<string, unknown>[]).map(({ authors, nota, ...flag }) => ({
        ...flag,
        id: realId(flag['id'] as string),
        tenantId: harness.tenantId,
        storeId: harness.storeId,
        authorsJson: JSON.stringify((authors as string[]).map(inReal)),
        notaJson: nota === null ? null : JSON.stringify(nota),
      })) as never,
    )
    .execute();
  const marks = await madeUpFlags.query('practiceMarks', {} as never);
  await harness.db
    .insertInto('practiceMarks')
    .values(
      (marks.rows as unknown as { userId: string; mark: string; markedAt: number }[]).map(
        (mark) => ({ ...mark, userId: inReal(mark.userId), tenantId: harness.tenantId }),
      ) as never,
    )
    .execute();
}, 60_000);

test('everyone reads the same flags, the newest first', async () => {
  expect(flags.length).toBeGreaterThan(15);
  const asked = [
    { limit: 100 },
    {},
    { status: 'surfaced', limit: 5 },
    { sort: 'detectedAt.asc', limit: 3 },
    { conflictId: flags[3]!.id },
    { conflictId: 'c-demo-none' },
    { conflictKey: flags[0]!.conflictKey, status: 'surfaced' },
    { status: 'acknowledged' },
  ];
  for (const role of ROLES) {
    for (const input of asked) {
      const [ours, theirs] = [
        await madeUp.read(role, 'listConflicts', input),
        await real.read(role, 'listConflicts', input),
      ].map((page) => (typeof page === 'string' ? page : (page as { rows: unknown }).rows));
      expect(ours, `${role} ${JSON.stringify(input)}`).toEqual(theirs);
    }
  }
});

test('the next page goes on where the last one ended', async () => {
  const pages = async (asks: Asks) => {
    const ids: string[] = [];
    let cursor: string | null | undefined;
    do {
      const page = (await asks.read('owner', 'listConflicts', {
        limit: 4,
        ...(cursor == null ? {} : { cursor }),
      })) as { readonly rows: readonly Flag[]; readonly nextCursor: string | null };
      ids.push(...page.rows.map((row) => row.id));
      cursor = page.nextCursor;
    } while (cursor !== null);
    return ids;
  };
  expect(await pages(madeUp)).toEqual(await pages(real));
  expect((await pages(real)).length).toBe(flags.length);
});

test('everyone sees the practice they may see', async () => {
  for (const role of ROLES) {
    expect(await madeUp.read(role, 'practiceMarks', {}), role).toEqual(
      await real.read(role, 'practiceMarks', {}),
    );
  }
});

test('only whoever may check a flag does, and once', async () => {
  const byManager = flags.find((flag) => flag.authors.includes(DEMO_REPAIR_ROLES.manager.userId))!;
  const byCounter = flags.find((flag) => flag.authors.includes(DEMO_REPAIR_ROLES.counter.userId))!;
  const steps: readonly (readonly [DemoRepairRole, string])[] = [
    ['technician', byCounter.id],
    ['counter', byCounter.id],
    ['manager', byManager.id],
    ['storeOwner', byManager.id],
    ['storeOwner', byManager.id],
    ['owner', byCounter.id],
    ['owner', 'c-demo-none'],
  ];
  const answers: unknown[] = [];
  for (const [role, id] of steps) {
    const answer = await real.check(role, id);
    answers.push(answer);
    expect(await madeUp.check(role, id), `${role} ${id}`).toEqual(answer);
    expect(await madeUp.read('owner', 'listConflicts', { limit: 100 })).toEqual(
      expect.objectContaining({
        rows: ((await real.read('owner', 'listConflicts', { limit: 100 })) as { rows: unknown })
          .rows,
      }),
    );
  }
  expect(answers).toContainEqual({ conflictId: byManager.id });
  expect(answers).toContain('INVALID_TRANSITION');
});

test('Perlu dicek opens for everyone who has it, with all they may check', async () => {
  initI18n({ locale: 'id' });
  const now = Date.parse('2026-12-22T09:00:00+09:00');
  for (const volume of ['sample', 'store'] as const) {
    // An accountant has Laporan alone, and a salesperson Jual and the price check.
    for (const role of ROLES.filter((one) => one !== 'accountant' && one !== 'sales')) {
      const runtime = demoRepairRuntime(role, { now, volume, busyAttention: true });
      await expect(readAttention(runtime, now), `${role} ${volume}`).resolves.toBeDefined();
    }
  }
});
