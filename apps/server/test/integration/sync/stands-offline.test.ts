// Pay and kasbon are cash handed over: recorded on a device that had not heard of what another one
// changed (the month paid there too, new terms, kasbon given), they stand and an owner is told, never
// refused. A device that had heard is refused as before, and so is a limit passed on its own. Real
// Postgres, the production modules.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { MONEY_CONFLICT_KEY, MONEY_PERMISSION } from '@bolusi/modules/money';
import { BPJS_DEFAULT_RATES, standsKey, terRate } from '@bolusi/modules/pay';
import { formatTicketNumber } from '@bolusi/modules/repair';
import { ChainBuilder, makeWorld, type ChainWorld, type OpSpec } from '@bolusi/test-support';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, inject, test } from 'vitest';

import { paidElsewhere } from '../../../src/identity/paid-elsewhere.js';
import { recentLimitUses } from '../../../src/identity/limit-uses.js';
import { resolveDeps, SERVER_MODULES } from '../../../src/deps.js';
import { recordDepartures } from '../../../src/identity/departures.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import { processPushBatch } from '../../../src/oplog/pipeline.js';
import type { OplogPipelineDeps } from '../../../src/oplog/types.js';
import { buildConflictDetection } from '../../../src/sync/conflict-wiring.js';
import {
  grantRole,
  provenIdentity,
  seedDevice,
  seedRepairTicket,
  seedUser,
  seedWorld,
} from '../oplog/helpers.js';

let db: Kysely<DB>;
let closeDb: (() => Promise<void>) | undefined;

function forTenantOn(handle: Kysely<DB>): ForTenant {
  return <T>(tenantId: string, fn: (tdb: TenantDb) => Promise<T>) =>
    handle.transaction().execute(async (trx) => {
      await sql`SET LOCAL ROLE bolusi_app`.execute(trx);
      await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
      return fn(trx);
    });
}

beforeEach(async () => {
  const handle = await createTestDatabase(
    {
      maintenanceUri: inject('pgMaintenanceUri'),
      baseUri: inject('pgBaseUri'),
      owner: inject('pgOwner'),
    },
    expect.getState().testPath,
  );
  db = handle.db;
  closeDb = handle.close;
}, 120_000);

afterEach(async () => {
  await closeDb?.();
  closeDb = undefined;
});

const T0 = 1_726_000_100_000;
const MINUTE = 60_000;
const MONTH = '2024-09';
const id = (n: number): string =>
  `01920000-0000-7000-8000-0000000e${n.toString(16).padStart(4, '0')}`;
const STAFF = id(0x1ff);

/**
 * A counter PC and an owner's phone of one store, both last synced at T0. Each push arrives at the
 * minute it names; neither pulls again unless the test says so.
 */
async function store(seed: number) {
  const pc = makeWorld(seed, serverCryptoPort);
  const pcChain = new ChainBuilder(pc, serverCryptoPort, T0 - MINUTE);
  await seedWorld(db, pc, { lastSeq: 1, lastHash: pcChain.genesis().hash, grants: 'none' });
  await grantRole(db, {
    tenantId: pc.tenantId,
    userId: pc.userId,
    roleId: id(1),
    roleName: 'store_owner',
    permissionIds: SERVER_MODULES.flatMap((module) => Object.keys(module.permissions ?? {})),
  });
  const ownerId = id(0x1fd);
  await seedUser(db, pc.tenantId, ownerId);
  await grantRole(db, {
    tenantId: pc.tenantId,
    userId: ownerId,
    roleId: id(1),
    roleName: 'store_owner',
    permissionIds: [],
  });
  const phone: ChainWorld = {
    ...makeWorld(seed + 100, serverCryptoPort),
    tenantId: pc.tenantId,
    storeId: pc.storeId,
    userId: ownerId,
  };
  const phoneChain = new ChainBuilder(phone, serverCryptoPort, T0 - MINUTE);
  await seedDevice(db, phone, { lastSeq: 1, lastHash: phoneChain.genesis().hash });
  const system: ChainWorld = {
    ...makeWorld(seed + 500, serverCryptoPort),
    tenantId: pc.tenantId,
    storeId: pc.storeId,
    userId: id(0x1fc),
  };
  await seedUser(db, pc.tenantId, system.userId);
  await db.updateTable('users').set({ isSystem: true }).where('id', '=', system.userId).execute();
  await seedDevice(db, system, { deviceKind: 'system' });
  await db
    .insertInto('systemDeviceChainState')
    .values({ tenantId: pc.tenantId, deviceId: system.deviceId })
    .execute();
  await seedUser(db, pc.tenantId, STAFF);
  await grantRole(db, {
    tenantId: pc.tenantId,
    userId: STAFF,
    roleId: id(0x1fe),
    roleName: 'technician',
    permissionIds: ['pay.own'],
  });
  // As a real pull leaves it: the cursor on the newest op the server held then.
  const heardUntil = async (world: ChainWorld, at: number) => {
    const { seq } = await db
      .selectFrom('operations')
      .select((eb) => eb.fn.coalesce(eb.fn.max('serverSeq'), eb.lit(0)).as('seq'))
      .where('receivedAt', '<=', String(at))
      .executeTakeFirstOrThrow();
    await db
      .updateTable('devices')
      .set({ lastSyncAt: BigInt(at), lastPullCursor: BigInt(seq) })
      .where('id', '=', world.deviceId)
      .execute();
  };
  await heardUntil(pc, T0);
  await heardUntil(phone, T0);

  const push = async (
    world: ChainWorld,
    chain: ChainBuilder,
    minute: number,
    specs: readonly OpSpec[],
  ) => {
    const now = T0 + minute * MINUTE;
    const base = resolveDeps({ forTenant: forTenantOn(db), now: () => now });
    const deps: OplogPipelineDeps = {
      forTenant: base.forTenant,
      crypto: base.serverCrypto,
      now: base.now,
      newId: base.newOpLogId,
      registry: base.opRegistry,
      projections: base.projections,
      detectConflicts: buildConflictDetection({
        modules: SERVER_MODULES,
        keyStore: {
          getSystemSigner: () => (hash) => serverCryptoPort.sign(hash, system.secretKey),
        },
        crypto: serverCryptoPort,
        now: base.now,
        newId: base.newOpLogId,
      }),
    };
    const ops = specs.map((spec) => chain.append({ timestamp: now - 1_000, ...spec }));
    const { results } = await processPushBatch(deps, await provenIdentity(db, world), ops);
    return results.map((result) =>
      result.status === 'rejected' ? (result.reason ?? result.code) : result.status,
    );
  };
  return {
    pc,
    phone,
    pushPc: (minute: number, specs: readonly OpSpec[]) => push(pc, pcChain, minute, specs),
    pushPhone: (minute: number, specs: readonly OpSpec[]) => push(phone, phoneChain, minute, specs),
    push,
    /** The PC pulls everything there is at `minute`. */
    pcHears: (minute: number) => heardUntil(pc, T0 + minute * MINUTE),
  };
}

const terms = (salary: number): OpSpec => ({
  type: 'pay.terms_set',
  entityType: 'pay_employee',
  entityId: STAFF,
  payload: { salary, commissionPercent: null },
});

/** A month's pay in cash and its side of Kas, as Bayar gaji records it. */
function paid(n: number, salary: number, over: Record<string, unknown> = {}): OpSpec[] {
  const payload = {
    userId: STAFF,
    month: MONTH,
    salary,
    commission: 0,
    bpjs: 0,
    bpjsStore: 0,
    pph21: 0,
    taxGross: 0,
    taxPension: 0,
    taxMethod: 'ter',
    deduction: 0,
    repaymentId: null,
    paid: salary,
    account: 'cash',
    note: null,
    ...over,
  };
  return [
    {
      type: 'pay.salary_paid',
      entityType: 'pay_payout',
      entityId: id(n),
      schemaVersion: 4,
      payload,
    },
    {
      type: 'money.salary_paid',
      entityType: 'money_entry',
      entityId: id(n),
      payload: { amount: payload.paid, account: 'cash' },
    },
  ];
}

const kasbon = (n: number, amount: number, account = 'cash'): OpSpec[] => [
  {
    type: 'money.kasbon_granted',
    entityType: 'money_entry',
    entityId: id(n),
    schemaVersion: 2,
    payload: { amount, account },
  },
  {
    type: 'pay.advance_granted',
    entityType: 'pay_advance',
    entityId: id(n),
    schemaVersion: 2,
    payload: { userId: STAFF, amount, account, reason: 'Sewa', installment: 100_000 },
  },
];

const ACCEPTED = ['accepted', 'accepted'];

async function flags(): Promise<{ key: string; entityId: string }[]> {
  const rows = await db
    .selectFrom('conflicts')
    .select(['conflictKey', 'entityId', 'severity'])
    .orderBy('detectedAt')
    .execute();
  expect(rows.every((row) => row.severity === 'significant')).toBe(true);
  return rows.map((row) => ({ key: row.conflictKey, entityId: row.entityId }));
}

async function standing(table: 'payPayouts' | 'payAdvances'): Promise<string[]> {
  const rows = await db.selectFrom(table).select('id').where('voidedAt', 'is', null).execute();
  return rows.map((row) => row.id).sort();
}

test('a month another device had paid, unheard: both stand and the late one is flagged', async () => {
  const s = await store(7501);
  expect(await s.pushPc(1, [terms(2_000_000)])).toEqual(['accepted']);
  expect(await s.pushPhone(10, paid(0x20, 2_000_000))).toEqual(ACCEPTED);
  expect(await s.pushPc(30, paid(0x21, 2_000_000))).toEqual(ACCEPTED);
  expect(await standing('payPayouts')).toEqual([id(0x20), id(0x21)]);
  expect(await flags()).toEqual([{ key: standsKey('monthPaid'), entityId: id(0x21) }]);
});

test('a month already paid is refused on a device that had heard of it', async () => {
  const s = await store(7502);
  await s.pushPc(1, [terms(2_000_000)]);
  await s.pushPhone(10, paid(0x20, 2_000_000));
  await s.pcHears(20);
  expect((await s.pushPc(30, paid(0x21, 2_000_000)))[0]).toBe('pay.refusal.monthPaid');
  expect(await standing('payPayouts')).toEqual([id(0x20)]);
  expect(await flags()).toEqual([]);
});

test('a second payout from the same device is refused, however long it was offline', async () => {
  const s = await store(7503);
  await s.pushPc(1, [terms(2_000_000)]);
  await s.pushPc(10, paid(0x20, 2_000_000));
  // Something else of the store it had not heard of is no excuse.
  await s.pushPhone(12, kasbon(0x30, 100_000));
  expect((await s.pushPc(30, paid(0x21, 2_000_000)))[0]).toBe('pay.refusal.monthPaid');
  expect(await flags()).toEqual([]);
});

test.each([
  ['cut', 1_500_000, 'salaryAboveTerms'],
  ['raised', 2_500_000, 'salaryBelowTermsNote'],
] as const)('a salary %s elsewhere before it was paid stands as paid', async (_, now, why) => {
  const s = await store(now === 1_500_000 ? 7504 : 7505);
  await s.pushPc(1, [terms(2_000_000)]);
  // The PC has its own terms op; the owner's change reaches the server while it is offline.
  await s.pushPhone(10, [terms(now)]);
  expect(await s.pushPc(30, paid(0x21, 2_000_000))).toEqual(ACCEPTED);
  expect(await flags()).toEqual([{ key: standsKey(why), entityId: id(0x21) }]);
  // Once heard, the same pay is refused.
  await s.pcHears(40);
  const august = paid(0x22, 2_000_000, { month: '2024-08' });
  expect((await s.pushPc(50, august))[0]).toBe(`pay.refusal.${why}`);
});

test('an old stamp does not pay a month twice that the device had heard was paid', async () => {
  const s = await store(7513);
  await s.pushPc(1, [terms(2_000_000)]);
  await s.pcHears(5);
  await s.pushPhone(10, paid(0x20, 2_000_000));
  await s.pcHears(20);
  // The PC records something after that, then stamps a pay before it.
  expect(await s.pushPc(40, kasbon(0x30, 100_000))).toEqual(ACCEPTED);
  const again = paid(0x21, 2_000_000).map((spec) => ({ ...spec, timestamp: T0 + 7 * MINUTE }));
  expect((await s.pushPc(50, again))[0]).toBe('pay.refusal.monthPaid');
  expect(await standing('payPayouts')).toEqual([id(0x20)]);
});

test('a salary nobody ever set is refused, whatever the device had not heard', async () => {
  const s = await store(7507);
  await s.pushPc(1, [terms(2_000_000)]);
  await s.pushPhone(10, [terms(1_500_000)]);
  expect((await s.pushPc(30, paid(0x21, 3_000_000)))[0]).toBe('pay.refusal.salaryAboveTerms');
  expect(await standing('payPayouts')).toEqual([]);
  expect(await flags()).toEqual([]);
});

const adjusted = (n: number, amount: number): OpSpec => ({
  type: 'pay.commission_adjusted',
  entityType: 'pay_adjustment',
  entityId: id(n),
  payload: { userId: STAFF, amount, reason: 'Lembur' },
});
const withCommission = (n: number, commission: number) =>
  paid(n, 2_000_000, { commission, paid: 2_000_000 + commission });

test('commission nobody can have been shown is refused, whatever the device had not heard', async () => {
  const s = await store(7508);
  await s.pushPc(1, [terms(2_000_000), adjusted(0x40, 50_000)]);
  await s.pcHears(5);
  await s.pushPhone(10, kasbon(0x30, 100_000));
  for (const [n, commission] of [
    [0x21, 900_000_000],
    [0x22, 50_001],
    [0x23, -1],
  ] as const) {
    expect((await s.pushPc(30 + n, withCommission(n, commission)))[0]).toBe(
      'pay.refusal.commissionAboveOwed',
    );
  }
  expect(await standing('payPayouts')).toEqual([]);
  expect(await flags()).toEqual([]);
  expect(await s.pushPc(90, withCommission(0x24, 50_000))).toEqual(ACCEPTED);
});

test('commission taken off elsewhere stands as the paying device showed it, and no higher', async () => {
  const s = await store(7509);
  await s.pushPc(1, [terms(2_000_000), adjusted(0x40, 50_000)]);
  await s.pcHears(5);
  await s.pushPhone(10, [adjusted(0x41, -30_000)]);
  expect((await s.pushPc(30, withCommission(0x21, 50_001)))[0]).toBe(
    'pay.refusal.commissionAboveOwed',
  );
  expect(await s.pushPc(31, withCommission(0x22, 50_000))).toEqual(ACCEPTED);
  expect(await flags()).toEqual([{ key: 'pay_payout.overpaid', entityId: id(0x22) }]);
});

test('an old stamp does not make a device miss a pay it had heard of', async () => {
  const s = await store(7511);
  await s.pushPc(1, [terms(2_000_000), adjusted(0x40, 50_000)]);
  await s.pcHears(5);
  const august = { commission: 50_000, paid: 2_050_000, month: '2024-08' };
  expect(await s.pushPhone(10, paid(0x20, 2_000_000, august))).toEqual(ACCEPTED);
  await s.pcHears(20);
  // The PC records something after that, then stamps a pay before it.
  expect(await s.pushPc(40, kasbon(0x30, 100_000))).toEqual(ACCEPTED);
  const again = withCommission(0x21, 50_000).map((spec) => ({
    ...spec,
    timestamp: T0 + 7 * MINUTE,
  }));
  expect((await s.pushPc(50, again))[0]).toBe('pay.refusal.commissionAboveOwed');
});

test('a pay made before the device heard of a change stands when it is sent after', async () => {
  const s = await store(7512);
  await s.pushPc(1, [terms(2_000_000), adjusted(0x40, 50_000)]);
  await s.pcHears(5);
  await s.pushPhone(10, [adjusted(0x41, -30_000)]);
  await s.pcHears(20);
  const pay = withCommission(0x21, 50_000).map((spec) => ({ ...spec, timestamp: T0 + 7 * MINUTE }));
  expect(await s.pushPc(50, pay)).toEqual(ACCEPTED);
});

test('work the server refused does not raise the commission a device may pay', async () => {
  const s = await store(7510);
  await s.pushPc(1, [terms(2_000_000)]);
  await s.pcHears(5);
  await s.pushPhone(10, kasbon(0x30, 100_000));
  // Someone who may not change commission by hand: refused, though its device counted it.
  const results = await s.pushPc(30, [
    { ...adjusted(0x40, 500_000), userId: STAFF },
    ...withCommission(0x21, 500_000),
  ]);
  expect(results[0]).not.toBe('accepted');
  expect(results[1]).toBe('pay.refusal.commissionAboveOwed');
});

/** The PC's person works as a Manajer with these amounts here, instead of as an owner. */
async function worksAsManager(
  s: Awaited<ReturnType<typeof store>>,
  limits: Readonly<Record<'perRecord' | 'perDay', number>>,
  permissionIds: readonly string[],
): Promise<void> {
  const roleId = id(2);
  await db.deleteFrom('userRoles').where('userId', '=', s.pc.userId).execute();
  await grantRole(db, {
    tenantId: s.pc.tenantId,
    userId: s.pc.userId,
    roleId,
    roleName: 'manager',
    permissionIds,
  });
  await db.updateTable('roles').set({ limited: true }).where('id', '=', roleId).execute();
  await db
    .insertInto('roleLimits')
    .values(
      Object.entries(limits).map(([kind, amount]) => ({
        tenantId: s.pc.tenantId,
        roleId,
        storeId: s.pc.storeId,
        kind,
        amount: BigInt(amount),
        updatedBy: s.pc.userId,
        updatedAt: 1n,
      })),
    )
    .execute();
}

test('a Manajer gives no kasbon by themselves, whatever their limit', async () => {
  const s = await store(7506);
  await worksAsManager(s, { perRecord: 1_000_000, perDay: 1_000_000 }, [
    'pay.advances',
    'pay.own',
    MONEY_PERMISSION.read,
    MONEY_PERMISSION.moveCash,
  ]);
  expect(await s.pushPc(30, kasbon(0x31, 1_000))).toContain('money.refusal.overLimit');
  expect(await standing('payAdvances')).toEqual([]);
});

describe('what one person may take off in a day', () => {
  const DAY = 24 * 60;
  const ticket = (n: number): string => `01920000-0000-7000-8000-0000000${n}0000`;
  const OVER = 'repair.refusal.overLimit';
  /** Rp off servisan `n`, by the Manajer, whichever device they hold. */
  const off = (s: Awaited<ReturnType<typeof store>>, n: number, amount: number): OpSpec => {
    line += 1;
    return {
      type: 'repair.quote_changed',
      entityType: 'repair_ticket',
      entityId: ticket(n),
      schemaVersion: 2,
      userId: s.pc.userId,
      payload: {
        lineId: id(0x900 + line),
        kind: 'discount',
        description: 'Diskon',
        amount: -amount,
        reason: 'Langganan',
        customerAgreed: true,
        fromProposal: false,
        waitsForCustomer: false,
      },
    };
  };
  let line = 0;

  /** A Manajer who may take Rp 50.000 off a servisan and Rp 100.000 off in a day. */
  async function managed(seed: number) {
    const s = await store(seed);
    for (const n of [1, 2, 3, 4, 5]) {
      await seedRepairTicket(db, s.pc, ticket(n));
      const ticketNumber = `SEED-100${n}`;
      await db
        .updateTable('repairTickets')
        .set({ ticketNumber })
        .where('id', '=', ticket(n))
        .execute();
      await db
        .insertInto('repairQuoteLines')
        .values({
          id: id(0x800 + n),
          tenantId: s.pc.tenantId,
          storeId: s.pc.storeId,
          ticketId: ticket(n),
          kind: 'service',
          description: 'Ganti layar',
          amount: 650_000n,
          status: 'applied',
          createdBy: s.pc.userId,
          createdAt: BigInt(T0),
        })
        .execute();
    }
    // Something for the PC to have heard, so its later pushes do not count as hearing more.
    await s.pushPhone(0, [terms(1_000_000)]);
    await s.pcHears(0);
    await worksAsManager(s, { perRecord: 50_000, perDay: 100_000 }, [
      'repair.read',
      'repair.quote_change',
      'repair.discount',
    ]);
    return s;
  }

  test('it is all servisan together, and the next store day starts again', async () => {
    const s = await managed(7520);
    expect(await s.pushPc(1, [off(s, 1, 50_000), off(s, 2, 30_000)])).toEqual(ACCEPTED);
    expect(await s.pushPc(2, [off(s, 3, 20_001)])).toEqual([OVER]);
    // More off servisan 2 counts by what it comes to: Rp 50.000 fills the day.
    expect(await s.pushPc(3, [off(s, 2, 20_000), off(s, 3, 1)])).toEqual(['accepted', OVER]);
    expect(await flags()).toEqual([]);
    expect(await s.pushPc(DAY, [off(s, 3, 50_000)])).toEqual(['accepted']);
  });

  test('a refused discount uses nothing of the day', async () => {
    const s = await managed(7521);
    expect(await s.pushPc(1, [off(s, 1, 50_001)])).toEqual([OVER]);
    expect(await s.pushPc(2, [off(s, 1, 50_000), off(s, 2, 50_000)])).toEqual(ACCEPTED);
  });

  test('a clock set back to yesterday uses today', async () => {
    const s = await managed(7522);
    await s.pushPc(DAY, [off(s, 1, 50_000), off(s, 2, 50_000)]);
    const back = { ...off(s, 3, 50_000), timestamp: T0 };
    expect(await s.pushPc(DAY + 1, [back])).toEqual([OVER]);
  });

  test('days before the device last pulled are not spent again unseen', async () => {
    const s = await managed(7526);
    // It pulled today with everything sent, then sends work stamped on two days before.
    await db
      .updateTable('devices')
      .set({ lastPullAt: BigInt(T0 + 2 * DAY * MINUTE) })
      .where('id', '=', s.pc.deviceId)
      .execute();
    const on = (n: number, day: number) => ({
      ...off(s, n, 50_000),
      timestamp: T0 + day * DAY * MINUTE + n * MINUTE,
    });
    const at = 2 * DAY + 10;
    expect(await s.pushPc(at, [on(1, 0), on(2, 0), on(3, 1)])).toEqual([...ACCEPTED, 'accepted']);
    // The money is gone, so they stand; what one real day may not come to is an owner's to check.
    expect(await flags()).toEqual([
      { key: 'platform.refusal.dayLimitPassed', entityId: ticket(3) },
    ]);
  });

  test('a phone offline for days uses each day’s own', async () => {
    const s = await managed(7527);
    const on = (n: number, day: number) => ({
      ...off(s, n, 50_000),
      timestamp: T0 + day * DAY * MINUTE + n * MINUTE,
    });
    const at = 2 * DAY + 10;
    expect(await s.pushPc(at, [on(1, 0), on(2, 0), on(3, 1), on(4, 1)])).toEqual([
      ...ACCEPTED,
      ...ACCEPTED,
    ]);
    expect(await flags()).toEqual([]);
  });

  test('two devices offline: what only passes the day together stands, and an owner is told', async () => {
    const s = await managed(7523);
    expect(await s.pushPhone(10, [off(s, 1, 50_000), off(s, 2, 50_000)])).toEqual(ACCEPTED);
    // The PC has not heard of either.
    const late = off(s, 3, 50_000);
    expect(await s.pushPc(30, [late])).toEqual(['accepted']);
    expect(await flags()).toEqual([
      { key: 'platform.refusal.dayLimitPassed', entityId: ticket(3) },
    ]);
    // Its own two fill the day by themselves; a third is refused, whatever the phone gave.
    expect(await s.pushPc(31, [off(s, 4, 50_000)])).toEqual(['accepted']);
    expect(await s.pushPc(32, [off(s, 5, 1)])).toEqual([OVER]);
  });

  test('a device that heard of the others’ is refused', async () => {
    const s = await managed(7524);
    await s.pushPhone(10, [off(s, 1, 50_000), off(s, 2, 50_000)]);
    await s.pcHears(20);
    expect(await s.pushPc(30, [off(s, 3, 1)])).toEqual([OVER]);
  });

  test('every pull says what was used, today and yesterday, at this store', async () => {
    const s = await managed(7525);
    await s.pushPc(1, [off(s, 1, 50_000)]);
    const uses = (minute: number) =>
      forTenantOn(db)(s.pc.tenantId, (tenant) =>
        recentLimitUses(tenant, s.pc.storeId, T0 + minute * MINUTE),
      );
    expect(await uses(2)).toEqual([
      expect.objectContaining({
        userId: s.pc.userId,
        record: ticket(1),
        use: 'priceDrop',
        amount: 50_000,
      }),
    ]);
    expect(await uses(DAY + 2)).toHaveLength(1);
    expect(await uses(2 * DAY + 2)).toEqual([]);
    // One an owner has yet to check keeps saying how much it was.
    await s.pushPhone(3, [off(s, 2, 50_000)]);
    await s.pushPc(4, [off(s, 3, 50_000)]);
    expect(await flags()).toHaveLength(1);
    expect(await uses(9 * DAY)).toEqual([
      expect.objectContaining({ record: ticket(3), storeId: s.pc.storeId, amount: 50_000 }),
    ]);
  });
});

/** STAFF stops working at the store at `minute`, as the owner's phone has it. */
async function staffLeaves(s: Awaited<ReturnType<typeof store>>, minute: number): Promise<void> {
  // A store grant, as staff have; the harness's grants are the whole business's.
  await db
    .updateTable('userRoles')
    .set({ storeId: s.pc.storeId })
    .where('userId', '=', STAFF)
    .execute();
  await forTenantOn(db)(s.pc.tenantId, (tenant) =>
    recordDepartures(tenant, {
      tenantId: s.pc.tenantId,
      userId: STAFF,
      storeIds: [s.pc.storeId],
      at: T0 + minute * MINUTE,
    }),
  );
  await db.updateTable('users').set({ status: 'deactivated' }).where('id', '=', STAFF).execute();
}

/** The PC read who works here at `minute`. */
async function pcReadsStaff(s: Awaited<ReturnType<typeof store>>, minute: number): Promise<void> {
  await db
    .updateTable('devices')
    .set({ lastSeenAt: BigInt(T0 + minute * MINUTE) })
    .where('id', '=', s.pc.deviceId)
    .execute();
}

test('someone who left is paid the last months they worked, for a year and no longer', async () => {
  const s = await store(7514);
  await s.pushPc(1, [terms(2_000_000)]);
  const DAY = 24 * 60;
  const pay = async (minute: number, n: number, month: string, salary = 2_000_000) =>
    (await s.pushPc(minute, paid(n, salary, { month })))[0];
  // Nobody working here is paid for a month that long ago (it is September).
  expect(await pay(10, 0x21, '2024-05')).toBe('pay.refusal.monthOutOfRange');
  // They left early in July.
  await staffLeaves(s, -65 * DAY);
  await pcReadsStaff(s, 11);
  expect(await pay(12, 0x22, '2024-04')).toBe('pay.refusal.monthOutOfRange');
  expect(await pay(13, 0x23, '2024-05')).toBe('accepted');
  // A year and more after that, what was left was settled outside Bolusi.
  expect(await pay(400 * DAY, 0x24, '2024-06')).toBe('pay.refusal.monthOutOfRange');
  expect(await flags()).toEqual([]);
});

test('someone who left is paid part of that month, or none of it without BPJS, with a note', async () => {
  const s = await store(7518);
  const DAY = 24 * 60;
  const bpjs: OpSpec[] = [
    {
      type: 'pay.bpjs_set',
      entityType: 'pay_business',
      entityId: s.pc.tenantId,
      payload: { on: true, rates: BPJS_DEFAULT_RATES },
    },
    {
      type: 'pay.bpjs_terms_set',
      entityType: 'pay_employee',
      entityId: STAFF,
      payload: { programmes: ['jht'], wage: null },
    },
  ];
  expect(await s.pushPc(1, [terms(2_600_000), ...bpjs])).toEqual([
    'accepted',
    'accepted',
    'accepted',
  ]);
  await staffLeaves(s, -5 * DAY);
  await pcReadsStaff(s, 2);
  // JHT stays on the usual salary: 2% held back, 3,7% from the store.
  const held = { bpjs: 52_000, bpjsStore: 96_200 };
  const part = { ...held, paid: 348_000 };
  expect((await s.pushPc(10, paid(0x21, 400_000, part)))[0]).toBe(
    'pay.refusal.salaryBelowTermsNote',
  );
  expect((await s.pushPc(11, paid(0x22, 0)))[0]).toBe('pay.refusal.salaryBelowTermsNote');
  expect((await s.pushPc(12, paid(0x23, 0, { note: 'Tidak masuk' }).slice(0, 1)))[0]).toBe(
    'accepted',
  );
  // A month they worked whole is still owed its BPJS.
  const before = { month: '2024-08', note: 'Tidak masuk' };
  expect((await s.pushPc(13, paid(0x24, 0, before).slice(0, 1)))[0]).toBe(
    'pay.refusal.bpjsNotAsSet',
  );
  expect(
    await s.pushPc(14, paid(0x25, 400_000, { ...part, ...before, note: '4 dari 26 hari' })),
  ).toEqual(ACCEPTED);
});

test('leave changed on two devices apart becomes one leave: the later change is refused whole', async () => {
  const s = await store(7560);
  const leave = (days: number, replaces: string | null) => ({
    userId: STAFF,
    kind: 'sakit',
    fromDay: '2024-09-12',
    days,
    note: null,
    fromMinutes: null,
    toMinutes: null,
    replaces,
  });
  const recorded = (n: number, days: number, replaces: string | null): OpSpec => ({
    type: 'pay.leave_recorded',
    entityType: 'pay_leave',
    entityId: id(n),
    schemaVersion: 3,
    payload: leave(days, replaces),
  });
  const changed = (n: number, fromDay: string): OpSpec[] => [
    {
      type: 'pay.leave_voided',
      entityType: 'pay_leave',
      entityId: id(0x30),
      schemaVersion: 2,
      payload: { replacedBy: id(n) },
    },
    { ...recorded(n, 1, id(0x30)), payload: { ...leave(1, id(0x30)), fromDay } },
  ];
  expect(await s.pushPc(1, [recorded(0x30, 3, null)])).toEqual(['accepted']);
  await s.pcHears(5);
  expect(await s.pushPhone(10, changed(0x31, '2024-09-12'))).toEqual(ACCEPTED);
  // On other days, so nothing but the record it replaces stands in its way.
  const later = await s.pushPc(20, changed(0x32, '2024-09-20'));
  expect(later).toHaveLength(2);
  expect(later).not.toContain('accepted');
  const standing = await db
    .selectFrom('payLeaves')
    .select('id')
    .where('voidedAt', 'is', null)
    .execute();
  expect(standing).toEqual([{ id: id(0x31) }]);
  // A change without its other half is no change.
  expect(await s.pushPc(30, changed(0x33, '2024-09-22').slice(0, 1))).not.toContain('accepted');
});

const thrTerms: OpSpec = {
  type: 'pay.thr_terms_set',
  entityType: 'pay_employee',
  entityId: STAFF,
  payload: { holiday: 'waisak', startDay: '2024-03-01' },
};
/** A THR in cash for a holiday on 1 October, and its side of Kas. */
const thrCash = (n: number, amount: number, note: string | null = null): OpSpec[] => [
  {
    type: 'pay.extra_recorded',
    entityType: 'pay_extra',
    entityId: id(n),
    payload: {
      kind: 'thr',
      userId: STAFF,
      amount,
      account: 'cash',
      holiday: 'waisak',
      holidayDay: '2024-10-01',
      note,
    },
  },
  {
    type: 'money.salary_paid',
    entityType: 'money_entry',
    entityId: id(n),
    payload: { amount, account: 'cash' },
  },
];

test('the THR of someone who left counts to their last day, within 30 days of the holiday', async () => {
  const s = await store(7515);
  await s.pushPc(1, [terms(2_400_000)]);
  expect(await s.pushPc(2, [thrTerms])).toEqual(['accepted']);
  // Their last day is 2 September: six months worked, the holiday 29 days later.
  await staffLeaves(s, -8 * 24 * 60);
  await pcReadsStaff(s, 11);
  expect((await s.pushPc(12, thrCash(0x22, 1_400_000)))[0]).toBe('pay.refusal.thrChangedNote');
  expect(await s.pushPc(13, thrCash(0x23, 1_200_000))).toEqual(ACCEPTED);
});

test('a THR handed over by a device that had not heard they left stands as it counted it', async () => {
  const s = await store(7517);
  // Six months by the holiday, five by the day they leave.
  const since = { ...thrTerms, payload: { holiday: 'waisak', startDay: '2024-03-15' } };
  await s.pushPc(1, [terms(2_400_000), since]);
  await pcReadsStaff(s, 2);
  await staffLeaves(s, 5);
  expect(await s.pushPc(10, thrCash(0x21, 1_200_000))).toEqual(ACCEPTED);
});

test('the THR of someone who left longer before the holiday is nothing without a note', async () => {
  const s = await store(7516);
  await s.pushPc(1, [terms(2_400_000), thrTerms]);
  await staffLeaves(s, -12 * 24 * 60);
  await pcReadsStaff(s, 3);
  expect((await s.pushPc(10, thrCash(0x21, 1_200_000)))[0]).toBe('pay.refusal.thrChangedNote');
  expect(await s.pushPc(11, thrCash(0x22, 1_200_000, 'Kebijakan toko'))).toEqual(ACCEPTED);
});

const bonusCash = (n: number): OpSpec[] => [
  {
    type: 'pay.extra_recorded',
    entityType: 'pay_extra',
    entityId: id(n),
    payload: {
      kind: 'bonus',
      userId: STAFF,
      amount: 50_000,
      account: 'cash',
      holiday: null,
      holidayDay: null,
      note: 'Target',
    },
  },
  {
    type: 'money.salary_paid',
    entityType: 'money_entry',
    entityId: id(n),
    payload: { amount: 50_000, account: 'cash' },
  },
];

test('kasbon in cash to someone who had left, unheard, stands as their debt and is flagged', async () => {
  const s = await store(7530);
  await pcReadsStaff(s, 5);
  await staffLeaves(s, 10);
  // The store is quiet: the PC had pulled every change there was, but not that they left.
  expect(await s.pushPc(30, kasbon(0x31, 300_000))).toEqual(ACCEPTED);
  expect(await standing('payAdvances')).toEqual([id(0x31)]);
  expect(await flags()).toEqual([{ key: standsKey('notStaff'), entityId: id(0x31) }]);
});

test('kasbon handed over before they left stands, though the PC read that first', async () => {
  const s = await store(7534);
  await staffLeaves(s, 10);
  await pcReadsStaff(s, 20);
  const before = kasbon(0x32, 100_000).map((spec) => ({ ...spec, timestamp: T0 + 8 * MINUTE }));
  expect(await s.pushPc(30, before)).toEqual(ACCEPTED);
  expect(await flags()).toEqual([{ key: standsKey('notStaff'), entityId: id(0x32) }]);
});

test('kasbon to someone the device knew had left is refused, however it is stamped', async () => {
  const s = await store(7531);
  await staffLeaves(s, 10);
  await pcReadsStaff(s, 20);
  expect(await s.pushPc(30, kasbon(0x31, 300_000))).toContain('pay.refusal.notStaff');
  // The PC recorded something after it heard, then stamps a kasbon before they left.
  expect(await s.pushPc(40, [terms(1)])).toEqual(['pay.refusal.notStaff']);
  allAccepted(await s.pushPc(41, [bank(true)]));
  const stamped = kasbon(0x32, 300_000).map((spec) => ({ ...spec, timestamp: T0 + 5 * MINUTE }));
  expect(await s.pushPc(50, stamped)).toContain('pay.refusal.notStaff');
  expect(await standing('payAdvances')).toEqual([]);
  expect(await flags()).toEqual([]);
});

test('a bonus handed over in cash to someone who had left, unheard, stands; one still to pay does not', async () => {
  const s = await store(7532);
  await staffLeaves(s, 10);
  // Nothing was handed over yet, so nothing is lost by refusing it.
  const unpaid = {
    ...bonusCash(0x34)[0]!,
    payload: { ...(bonusCash(0x34)[0]!.payload as object), account: null },
  };
  expect(await s.pushPc(29, [unpaid])).toEqual(['pay.refusal.notStaff']);
  expect(await s.pushPc(30, bonusCash(0x33))).toEqual(ACCEPTED);
  expect(await flags()).toEqual([{ key: standsKey('notStaff'), entityId: id(0x33) }]);
});

const HELD_NOVEMBER = (10_000_000 * terRate('TK/0', 10_000_000)) / 10_000;
const inDecember = (n: number, minute: number) => ({
  minute,
  specs: paid(n, 10_000_000, { month: '2024-12', taxMethod: 'year', taxGross: 10_000_000 }),
});

/** PPh 21 on, and November paid on the owner's phone in December, before the PC settles the year. */
async function decemberStore(seed: number) {
  const s = await store(seed);
  expect(
    await s.pushPc(1, [
      terms(10_000_000),
      {
        type: 'pay.tax_set',
        entityType: 'pay_business',
        entityId: s.pc.tenantId,
        storeId: null,
        payload: { on: true },
      },
    ]),
  ).toEqual(['accepted', 'accepted']);
  const minute = Math.ceil((Date.UTC(2024, 11, 20) - T0) / MINUTE);
  await s.pcHears(minute);
  const november = paid(0x20, 10_000_000, {
    month: '2024-11',
    taxGross: 10_000_000,
    pph21: HELD_NOVEMBER,
    paid: 10_000_000 - HELD_NOVEMBER,
  });
  expect(await s.pushPhone(minute + 10, november)).toEqual(ACCEPTED);
  return { ...s, minute };
}

test('December settled without a month paid elsewhere, unheard, stands and is flagged', async () => {
  const s = await decemberStore(7540);
  const { minute, specs } = inDecember(0x21, s.minute + 30);
  expect(await s.pushPc(minute, specs)).toEqual(ACCEPTED);
  expect(await standing('payPayouts')).toEqual([id(0x20), id(0x21)]);
  expect(await flags()).toEqual([{ key: standsKey('taxNotAsSet'), entityId: id(0x21) }]);
});

test('December settled without a month the device had heard was paid is refused', async () => {
  const s = await decemberStore(7541);
  await s.pcHears(s.minute + 20);
  const { minute, specs } = inDecember(0x21, s.minute + 30);
  expect((await s.pushPc(minute, specs))[0]).toBe('pay.refusal.taxNotAsSet');
  expect(await standing('payPayouts')).toEqual([id(0x20)]);
});

/** Another store of the same business, where the same people work, with its own PC. */
async function secondStore(s: Awaited<ReturnType<typeof store>>, seed: number) {
  const there: ChainWorld = {
    ...makeWorld(seed, serverCryptoPort),
    tenantId: s.pc.tenantId,
    userId: s.pc.userId,
  };
  const { tenantId, storeId } = there;
  await db
    .insertInto('stores')
    .values({ id: storeId, tenantId, name: 'Toko B', createdAt: BigInt(T0) })
    .execute();
  for (const userId of [STAFF, s.pc.userId, s.phone.userId]) {
    await db
      .insertInto('userStores')
      .values({ userId, storeId, tenantId, joinedAt: BigInt(T0 - MINUTE) })
      .execute();
  }
  const chain = new ChainBuilder(there, serverCryptoPort, T0 - MINUTE);
  await seedDevice(db, there, { lastSeq: 1, lastHash: chain.genesis().hash });
  return {
    there,
    push: (minute: number, specs: readonly OpSpec[]) => s.push(there, chain, minute, specs),
  };
}

const taxOn = (tenantId: string): OpSpec => ({
  type: 'pay.tax_set',
  entityType: 'pay_business',
  entityId: tenantId,
  storeId: null,
  payload: { on: true },
});
const terTax = (gross: number, held = 0) =>
  Math.floor((gross * terRate('TK/0', gross)) / 10_000) - held;
const taxedMonth = (n: number, salary: number, pph21: number) =>
  paid(n, salary, { taxGross: salary, pph21, paid: salary - pph21 });

test('PPh 21 of someone at two stores is one rate on both pays, whichever pays first', async () => {
  const s = await store(7550);
  const b = await secondStore(s, 7551);
  await s.pushPc(1, [terms(6_000_000), taxOn(s.pc.tenantId)]);
  expect(await b.push(2, [terms(5_000_000)])).toEqual(['accepted']);
  const first = terTax(5_000_000);
  expect(await b.push(3, taxedMonth(0x31, 5_000_000, first))).toEqual(ACCEPTED);
  await s.pcHears(4);
  await pcReadsStaff(s, 4);
  // Alone, each pay is taxed far less than the two together.
  const alone = terTax(6_000_000);
  const rest = terTax(11_000_000, first);
  expect(rest).toBeGreaterThan(alone);
  expect((await s.pushPc(10, taxedMonth(0x21, 6_000_000, alone)))[0]).toBe(
    'pay.refusal.taxNotAsSet',
  );
  expect(await s.pushPc(11, taxedMonth(0x22, 6_000_000, rest))).toEqual(ACCEPTED);
  expect(await flags()).toEqual([]);
});

test('a pay handed over before the store heard of the other store’s stands and is flagged', async () => {
  const s = await store(7552);
  const b = await secondStore(s, 7553);
  await s.pushPc(1, [terms(6_000_000), taxOn(s.pc.tenantId)]);
  await b.push(2, [terms(5_000_000)]);
  await pcReadsStaff(s, 3);
  expect(await b.push(20, taxedMonth(0x31, 5_000_000, terTax(5_000_000)))).toEqual(ACCEPTED);
  expect(await s.pushPc(30, taxedMonth(0x21, 6_000_000, terTax(6_000_000)))).toEqual(ACCEPTED);
  expect(await flags()).toEqual([{ key: standsKey('taxNotAsSet'), entityId: id(0x21) }]);
});

test('a THR is on the salary of both stores and paid once, by either', async () => {
  const s = await store(7554);
  const b = await secondStore(s, 7555);
  // Seven months by the holiday.
  await s.pushPc(1, [terms(2_400_000), thrTerms]);
  await b.push(2, [terms(1_200_000)]);
  await s.pcHears(3);
  await pcReadsStaff(s, 3);
  expect((await s.pushPc(10, thrCash(0x21, 1_400_000)))[0]).toBe('pay.refusal.thrChangedNote');
  expect(await s.pushPc(11, thrCash(0x22, 2_100_000))).toEqual(ACCEPTED);
  await db
    .updateTable('devices')
    .set({ lastSeenAt: BigInt(T0 + 12 * MINUTE) })
    .where('id', '=', b.there.deviceId)
    .execute();
  // The holiday was only ever set at the first store: it is the person's.
  expect((await b.push(20, thrCash(0x31, 2_100_000)))[0]).toBe('pay.refusal.thrPaid');
  expect(await flags()).toEqual([]);
});

test('a THR set and paid before the next pull is on both salaries the device knew', async () => {
  const s = await store(7556);
  const b = await secondStore(s, 7557);
  await s.pushPc(1, [terms(2_400_000)]);
  await b.push(2, [terms(1_200_000)]);
  // The pull that brought store B's salary, though no THR was set anywhere yet.
  expect(
    await forTenantOn(db)(s.pc.tenantId, (tenant) =>
      paidElsewhere(tenant, s.pc.storeId, [STAFF], T0 + 3 * MINUTE),
    ),
  ).toMatchObject({
    [STAFF]: { salary: 1_200_000 },
  });
  await s.pcHears(3);
  await pcReadsStaff(s, 3);
  expect(await s.pushPc(10, [thrTerms, ...thrCash(0x21, 2_100_000)])).toEqual([
    'accepted',
    ...ACCEPTED,
  ]);
  expect(await flags()).toEqual([]);
});

test('a THR paid twice is flagged as that, though its PPh 21 changed too', async () => {
  const s = await store(7558);
  const b = await secondStore(s, 7559);
  await s.pushPc(1, [terms(2_400_000), thrTerms, taxOn(s.pc.tenantId)]);
  await s.pcHears(2);
  await pcReadsStaff(s, 2);
  expect(await b.push(5, thrCash(0x31, 1_400_000, 'Hanya satu toko'))).toEqual(ACCEPTED);
  const twice = thrCash(0x21, 1_400_000).map((spec) =>
    spec.type === 'pay.extra_recorded'
      ? { ...spec, schemaVersion: 2, payload: { ...(spec.payload as object), pph21: 0 } }
      : spec,
  );
  expect(await s.pushPc(6, twice)).toEqual(ACCEPTED);
  expect(await flags()).toEqual([{ key: standsKey('thrPaid'), entityId: id(0x21) }]);
});

test('the store someone moved from owes them no THR: one needs a note', async () => {
  const s = await store(7560);
  const b = await secondStore(s, 7561);
  await s.pushPc(1, [terms(2_400_000), thrTerms]);
  await b.push(2, [terms(1_200_000)]);
  await staffLeaves(s, 3);
  await db
    .deleteFrom('userStores')
    .where('userId', '=', STAFF)
    .where('storeId', '=', s.pc.storeId)
    .execute();
  await s.pcHears(4);
  await pcReadsStaff(s, 4);
  expect((await s.pushPc(10, thrCash(0x21, 2_100_000)))[0]).toBe('pay.refusal.thrChangedNote');
  // Long after they left, the old store hears no more of their pay at the new one.
  const later = (months: number) =>
    forTenantOn(db)(s.pc.tenantId, (tenant) =>
      paidElsewhere(tenant, s.pc.storeId, [STAFF], T0 + months * 31 * 24 * 60 * MINUTE),
    );
  expect(Object.keys(await later(11))).toEqual([STAFF]);
  expect(await later(14)).toEqual({});
});

test('someone who left is paid their commission with no salary and no note', async () => {
  const s = await store(7542);
  await s.pushPc(1, [terms(2_000_000), adjusted(0x40, 150_000)]);
  const only = (n: number) => paid(n, 0, { commission: 150_000, paid: 150_000 });
  // While they work here, no salary at all is a shortfall that says why.
  expect((await s.pushPc(5, only(0x21)))[0]).toBe('pay.refusal.salaryBelowTermsNote');
  await staffLeaves(s, 10);
  await pcReadsStaff(s, 20);
  // A month they worked in is not closed at nothing in silence, though they left since.
  expect((await s.pushPc(30, only(0x22)))[0]).toBe('pay.refusal.salaryBelowTermsNote');
  const october = Math.ceil((Date.UTC(2024, 9, 3) - T0) / MINUTE);
  const since = paid(0x23, 0, { month: '2024-10', commission: 150_000, paid: 150_000 });
  expect(await s.pushPc(october, since)).toEqual(ACCEPTED);
  expect(await flags()).toEqual([]);
});

test('kasbon to someone who never worked here, or an owner who left, is refused', async () => {
  const s = await store(7533);
  const stranger = id(0x1fa);
  await seedUser(db, s.pc.tenantId, stranger);
  await db.deleteFrom('userStores').where('userId', '=', stranger).execute();
  const to = (userId: string, n: number) =>
    kasbon(n, 100_000).map((spec) =>
      spec.type === 'pay.advance_granted'
        ? { ...spec, payload: { ...(spec.payload as object), userId } }
        : spec,
    );
  expect(await s.pushPc(30, to(stranger, 0x31))).toContain('pay.refusal.notStaff');
  await db
    .insertInto('rolePermissions')
    .values({ roleId: id(0x1fe), permissionId: 'pay.manage', tenantId: s.pc.tenantId })
    .execute();
  await staffLeaves(s, 10);
  expect(await s.pushPc(31, kasbon(0x32, 100_000))).toContain('pay.refusal.notStaff');
  // Settings hand nobody anything, so they are refused as before.
  expect(await s.pushPc(32, [terms(2_000_000)])).toEqual(['pay.refusal.notStaff']);
  expect(await standing('payAdvances')).toEqual([]);
  expect(await flags()).toEqual([]);
});

const BANK = id(0x70);
const bank = (active: boolean): OpSpec => ({
  type: 'money.account_saved',
  entityType: 'money_account',
  entityId: BANK,
  payload: { kind: 'transfer', name: 'BRI toko', active },
});
const deposited = (n: number): OpSpec => ({
  type: 'money.cash_moved',
  entityType: 'money_entry',
  entityId: id(n),
  schemaVersion: 3,
  payload: {
    kind: 'deposit',
    amount: 500_000,
    reason: 'Setor',
    account: `account:${BANK}`,
    category: null,
    receipt: null,
  },
});

test('money through an account another device closed, unheard, stands with one flag each', async () => {
  const s = await store(7511);
  expect(await s.pushPc(1, [bank(true)])).toEqual(['accepted']);
  expect(await s.pushPhone(10, [bank(false)])).toEqual(['accepted']);
  expect(
    await s.pushPc(30, [deposited(0x30), ...kasbon(0x31, 100_000, `account:${BANK}`)]),
  ).toEqual(['accepted', 'accepted', 'accepted']);
  expect(await standing('payAdvances')).toEqual([id(0x31)]);
  const key = 'money.refusal.accountNotUsable';
  const flagged = await flags();
  expect(flagged).toHaveLength(2);
  expect(flagged).toEqual(
    expect.arrayContaining([
      { key, entityId: id(0x30) },
      { key, entityId: id(0x31) },
    ]),
  );
});

test('a month paid through an account closed unheard stands, flagged on the money', async () => {
  const s = await store(7514);
  await s.pushPc(1, [terms(2_000_000), bank(true)]);
  await s.pushPhone(10, [bank(false)]);
  const account = `account:${BANK}`;
  const [pay, money] = paid(0x32, 2_000_000, { account });
  expect(
    await s.pushPc(30, [pay!, { ...money!, payload: { amount: 2_000_000, account } }]),
  ).toEqual(ACCEPTED);
  expect(await flags()).toEqual([{ key: 'money.refusal.accountNotUsable', entityId: id(0x32) }]);
});

test('cash is not moved into a drawer closed meanwhile', async () => {
  const s = await store(7515);
  const drawer = (active: boolean): OpSpec => ({
    ...bank(active),
    payload: { kind: 'drawer', name: 'Laci 2', active, roleIds: [], cashOutLimit: null },
  });
  allAccepted(await s.pushPc(1, [drawer(true)]));
  allAccepted(await s.pushPhone(10, [drawer(false)]));
  const into = deposited(0x33);
  expect(await s.pushPc(30, [{ ...into, payload: { ...into.payload, kind: 'transfer' } }])).toEqual(
    ['money.refusal.accountNotUsable'],
  );
});

test('money through a closed account is refused on a device that had heard', async () => {
  const s = await store(7512);
  await s.pushPc(1, [bank(true)]);
  await s.pushPhone(10, [bank(false)]);
  await s.pcHears(20);
  expect(await s.pushPc(30, [deposited(0x30)])).toEqual(['money.refusal.accountNotUsable']);
  expect(await flags()).toEqual([]);
});

test('work recorded after its author lost the right is refused, whatever the device had not heard', async () => {
  const s = await store(7513);
  await s.pushPc(1, [terms(2_000_000), bank(true)]);
  await s.pushPhone(10, [bank(false), ...paid(0x20, 2_000_000)]);
  // Another role now: neither pay nor the bank is theirs, and the PC has not heard of any of it.
  await db.deleteFrom('userRoles').where('userId', '=', s.pc.userId).execute();
  await grantRole(db, {
    tenantId: s.pc.tenantId,
    userId: s.pc.userId,
    roleId: id(0x1fb),
    roleName: 'technician',
    permissionIds: ['pay.own'],
  });
  const results = await s.pushPc(30, [
    ...paid(0x21, 2_000_000),
    deposited(0x30),
    ...kasbon(0x31, 100_000, `account:${BANK}`),
  ]);
  expect(results).toHaveLength(5);
  expect(results.filter((result) => result === 'accepted' || result === 'duplicate')).toEqual([]);
  expect(await standing('payPayouts')).toEqual([id(0x20)]);
  expect(await standing('payAdvances')).toEqual([]);
  expect(await flags()).toEqual([]);
});

const CASE = id(0x80);
const BUYER = id(0x81);
const RESELLER = id(0x82);
const GROSIR = id(0x83);
const item = { name: 'Softcase', nameAuto: false, code: null, barcode: null, categoryId: null };
const itemOp = (archived?: boolean): OpSpec => ({
  type: archived === undefined ? 'inventory.item_added' : 'inventory.item_edited',
  entityType: 'inventory_item',
  entityId: CASE,
  storeId: null,
  payload: {
    ...item,
    values: {},
    tags: [],
    fits: [],
    ...(archived === undefined ? {} : { archived }),
  },
});
const categorySet = (categoryId: string | null): OpSpec => ({
  type: 'sales.customer_category_set',
  entityType: 'sales_customer',
  entityId: BUYER,
  payload: { categoryId },
});

/** A case at Rp 50.000 (Reseller 40.000, Grosir 30.000), and a customer at Reseller. */
const shelf = (world: ChainWorld): OpSpec[] => [
  itemOp(),
  {
    type: 'inventory.stock_counted',
    entityType: 'inventory_movement',
    entityId: id(0x84),
    payload: { itemId: CASE, counted: 5, expected: 0, note: null },
  },
  {
    type: 'sales.price_categories_set',
    entityType: 'sales_price_categories',
    entityId: world.tenantId,
    storeId: null,
    schemaVersion: 2,
    payload: {
      basis: null,
      umum: { name: 'Umum', bonLimit: 0 },
      others: [
        { id: RESELLER, name: 'Reseller', bonLimit: 0 },
        { id: GROSIR, name: 'Grosir', bonLimit: 0 },
      ],
    },
  },
  {
    type: 'sales.prices_set',
    entityType: 'sales_prices',
    entityId: CASE,
    storeId: null,
    payload: {
      prices: [
        { categoryId: world.tenantId, price: 50_000 },
        { categoryId: RESELLER, price: 40_000 },
        { categoryId: GROSIR, price: 30_000 },
      ],
    },
  },
  {
    type: 'repair.customer_registered',
    entityType: 'repair_customer',
    entityId: BUYER,
    payload: { name: 'Konter Maju', phone: '081234567890' },
  },
  categorySet(RESELLER),
];

/** One case sold for cash, whole as the app sends it. */
function sold(
  world: ChainWorld,
  customerId: string | null,
  categoryId: string,
  price: number,
  n = 0x90,
): OpSpec[] {
  const label = `J-${formatTicketNumber(world.deviceId, n - 0x8f)}`;
  const document = { kind: 'sales.sale', id: id(n), label };
  const sale = (type: string, payload: Record<string, unknown>): OpSpec => ({
    type,
    entityType: 'sales_sale',
    entityId: id(n),
    payload,
  });
  const money = (type: string, at: number, payload: Record<string, unknown>): OpSpec => ({
    type,
    entityType: 'money_entry',
    entityId: id(at),
    payload: { document, amount: price, ...payload },
  });
  return [
    sale('sales.sale_recorded', {
      saleNumber: label,
      customerId,
      categoryId,
      lines: [{ itemId: CASE, name: 'Softcase', qty: 1, unitPrice: price }],
      total: price,
    }),
    {
      type: 'inventory.item_sold',
      entityType: 'inventory_movement',
      entityId: id(n + 0x100),
      payload: { itemId: CASE, qty: 1, sink: { kind: 'sale', id: id(n), label } },
    },
    money('money.charge_recorded', n + 0x200, { account: 'sales_revenue' }),
    money('money.payment_received', n + 0x300, {
      account: 'cash',
      reference: null,
      tendered: price,
    }),
    sale('sales.sale_settled', {}),
  ];
}
const allAccepted = (results: readonly string[]) =>
  expect(results.filter((result) => result !== 'accepted')).toEqual([]);

test('an item another device took off the list still sells on a phone that had not heard', async () => {
  const s = await store(7521);
  allAccepted(await s.pushPc(1, shelf(s.pc)));
  await s.pcHears(2);
  allAccepted(await s.pushPhone(10, [itemOp(true)]));
  allAccepted(await s.pushPc(30, sold(s.pc, null, s.pc.tenantId, 50_000)));
  // Nothing for an owner to put right: the goods and the money are both recorded.
  expect(await flags()).toEqual([]);
});

test('an item off the list does not sell once the phone had heard', async () => {
  const s = await store(7522);
  allAccepted(await s.pushPc(1, shelf(s.pc)));
  await s.pcHears(2);
  allAccepted(await s.pushPhone(10, [itemOp(true)]));
  await s.pcHears(20);
  expect((await s.pushPc(30, sold(s.pc, null, s.pc.tenantId, 50_000)))[0]).toBe(
    'sales.refusal.itemArchived',
  );
});

test('a customer moved to another category still buys at the one the phone knew, never at a third', async () => {
  const s = await store(7523);
  allAccepted(await s.pushPc(1, shelf(s.pc)));
  await s.pcHears(2);
  allAccepted(await s.pushPhone(10, [categorySet(null)]));
  const results = await s.pushPc(30, [
    ...sold(s.pc, BUYER, GROSIR, 30_000),
    ...sold(s.pc, BUYER, RESELLER, 40_000, 0x91),
  ]);
  expect(results[0]).toBe('sales.refusal.wrongCategory');
  allAccepted(results.slice(5));
});

test('the old category is refused once the phone had heard of the new one', async () => {
  const s = await store(7524);
  allAccepted(await s.pushPc(1, shelf(s.pc)));
  await s.pcHears(2);
  allAccepted(await s.pushPhone(10, [categorySet(null)]));
  await s.pcHears(20);
  expect((await s.pushPc(30, sold(s.pc, BUYER, RESELLER, 40_000)))[0]).toBe(
    'sales.refusal.wrongCategory',
  );
});

const SUPPLIER = id(0xa0);
const BILL = id(0xa1);
const billed = (world: ChainWorld): OpSpec[] => [
  {
    type: 'purchasing.supplier_added',
    entityType: 'purchasing_supplier',
    entityId: SUPPLIER,
    storeId: null,
    payload: { name: 'Sumber Jaya', phone: null, note: null },
  },
  {
    type: 'purchasing.opening_bill_recorded',
    entityType: 'purchasing_bill',
    entityId: BILL,
    payload: {
      billNumber: `TG-${formatTicketNumber(world.deviceId, 1)}`,
      supplierId: SUPPLIER,
      supplierRef: 'INV-1',
      billedOn: T0 - 86_400_000,
      dueOn: null,
      amount: 300_000,
      note: null,
    },
  },
];
const billVoided: OpSpec = {
  type: 'purchasing.bill_voided',
  entityType: 'purchasing_bill',
  entityId: BILL,
  payload: { reason: 'Nota dobel' },
};
const billPaid: OpSpec[] = [
  {
    type: 'money.supplier_paid',
    entityType: 'money_entry',
    entityId: id(0xa2),
    schemaVersion: 2,
    payload: { amount: 300_000, account: 'cash' },
  },
  {
    type: 'purchasing.supplier_paid',
    entityType: 'purchasing_payment',
    entityId: id(0xa2),
    schemaVersion: 2,
    payload: {
      supplierId: SUPPLIER,
      billId: BILL,
      amount: 300_000,
      source: 'cash',
      reference: null,
      note: null,
    },
  },
];

test('a supplier paid on a bill voided unheard keeps the payment', async () => {
  const s = await store(7525);
  allAccepted(await s.pushPc(1, billed(s.pc)));
  await s.pcHears(2);
  allAccepted(await s.pushPhone(10, [billVoided]));
  expect(await s.pushPc(30, billPaid)).toEqual(ACCEPTED);
});

test('a supplier is not paid on a bill the phone knew was void', async () => {
  const s = await store(7526);
  allAccepted(await s.pushPc(1, billed(s.pc)));
  await s.pcHears(2);
  allAccepted(await s.pushPhone(10, [billVoided]));
  await s.pcHears(20);
  expect(await s.pushPc(30, billPaid)).toContain('purchasing.refusal.billVoid');
});

test('a price changed unheard still sells at the old one, however long before the change was made', async () => {
  const s = await store(7527);
  allAccepted(await s.pushPc(1, shelf(s.pc)));
  await s.pcHears(2);
  const raised = shelf(s.pc)[3]!;
  // Made at minute 5 on a phone that was offline itself until minute 10.
  allAccepted(
    await s.pushPhone(10, [
      {
        ...raised,
        timestamp: T0 + 5 * MINUTE,
        payload: { prices: [{ categoryId: s.pc.tenantId, price: 60_000 }] },
      },
    ]),
  );
  allAccepted(await s.pushPc(30, sold(s.pc, null, s.pc.tenantId, 50_000)));
});

const TICKET = id(0x500);
const SERVISAN = { kind: 'repair.ticket', id: TICKET, label: 'SEED-0001' };
const onTicket = (type: string, payload: Record<string, unknown>): OpSpec => ({
  type,
  entityType: 'repair_ticket',
  entityId: TICKET,
  payload,
});
const money = (n: number, type: string, payload: Record<string, unknown>): OpSpec => ({
  type,
  entityType: 'money_entry',
  entityId: id(n),
  ...(type === 'money.charge_recorded' ? { schemaVersion: 2 } : {}),
  payload: { document: SERVISAN, ...payload },
});
const cashIn = (n: number, amount: number) =>
  money(n, 'money.payment_received', { account: 'cash', amount, reference: null, tendered: null });
const cashBack = (n: number, amount: number, over: Record<string, unknown> = {}) =>
  money(n, 'money.refund_paid', {
    account: 'cash',
    amount,
    reason: 'Batal',
    reference: null,
    ...over,
  });
const CANCELLED = {
  ...onTicket('repair.ticket_cancelled', { reason: 'Pelanggan batal', fee: 0, standardFee: 0 }),
  schemaVersion: 2,
};
const newFee = (fee: number) => onTicket('repair.cancel_fee_changed', { fee, reason: 'Diagnosa' });
const feeCharge = (n: number, amount: number) =>
  money(n, 'money.charge_recorded', { amount, account: 'cancel_fee_revenue' });

/** A servisan with Rp 100.000 paid ahead, cancelled for free, and a cashier at the PC. */
async function cancelledForFree(seed: number) {
  const s = await store(seed);
  await seedRepairTicket(db, s.pc, TICKET);
  await s.pushPc(1, [cashIn(0x501, 100_000)]);
  expect(await s.pushPhone(2, [CANCELLED])).toEqual(['accepted']);
  await db.deleteFrom('userRoles').where('userId', '=', s.pc.userId).execute();
  await grantRole(db, {
    tenantId: s.pc.tenantId,
    userId: s.pc.userId,
    roleId: id(2),
    roleName: 'cashier',
    permissionIds: [MONEY_PERMISSION.read, MONEY_PERMISSION.receive],
  });
  await s.pcHears(5);
  return s;
}

async function drawer(): Promise<number> {
  const { rows } = await sql<{ net: string }>`
    SELECT COALESCE(SUM(debit - credit), 0) AS net FROM money_lines WHERE account = 'cash'
  `.execute(db);
  return Number(rows[0]!.net);
}

test('a DP given back before the counter heard of a new fee stands, flagged', async () => {
  const s = await cancelledForFree(7540);
  expect(await s.pushPhone(10, [newFee(50_000)])).toEqual(['accepted']);
  expect(await s.pushPc(30, [cashBack(0x510, 100_000)])).toEqual(['accepted']);
  expect(await drawer()).toBe(0);
  expect(await flags()).toEqual([{ key: MONEY_CONFLICT_KEY.refundedUnheard, entityId: id(0x510) }]);
  // More than came in is still given back to nobody.
  expect(await s.pushPc(31, [cashBack(0x511, 1_000)])).toEqual(['money.refusal.refundAbovePaid']);
});

test('once the counter heard of the new fee, or while the work goes on, the DP waits for an owner', async () => {
  const s = await cancelledForFree(7541);
  await s.pushPhone(10, [newFee(50_000)]);
  await s.pcHears(20);
  expect(await s.pushPc(30, [cashBack(0x510, 100_000)])).toEqual(['money.refusal.notCharged']);
  // While the work goes on there is nothing to give back, whatever it had not heard of.
  await db.updateTable('repairTickets').set({ outcome: 'received' }).execute();
  await s.pushPhone(35, [onTicket('repair.technician_assigned', { technicianId: s.phone.userId })]);
  expect(await s.pushPc(40, [cashBack(0x512, 100_000)])).toEqual(['money.refusal.notCharged']);
  expect(await drawer()).toBe(100_000);
  expect(await flags()).toEqual([]);
});

test('one DP given back on two devices offline: both stand, and the second is flagged', async () => {
  const s = await cancelledForFree(7545);
  expect(await s.pushPhone(10, [cashBack(0x550, 100_000)])).toEqual(['accepted']);
  expect(await s.pushPc(30, [cashBack(0x551, 100_000)])).toEqual(['accepted']);
  expect(await drawer()).toBe(-100_000);
  expect(await flags()).toEqual([{ key: MONEY_CONFLICT_KEY.refundedTwice, entityId: id(0x551) }]);
  // Heard of, nobody gives it back a third time; nor more than the device knew came in.
  await s.pcHears(40);
  expect(await s.pushPc(50, [cashBack(0x552, 100_000)])).toEqual(['money.refusal.refundAbovePaid']);
});

test('a DP given back that another device had cancelled stands only unheard, flagged', async () => {
  const voided = {
    type: 'money.payment_voided',
    entityType: 'money_entry',
    entityId: id(0x501),
    payload: { reason: 'Salah catat' },
  };
  const s = await cancelledForFree(7548);
  await s.pushPhone(10, [voided]);
  expect(await s.pushPc(30, [cashBack(0x556, 100_000)])).toEqual(['accepted']);
  expect(await drawer()).toBe(-100_000);
  expect(await flags()).toEqual([{ key: MONEY_CONFLICT_KEY.refundedTooMuch, entityId: id(0x556) }]);
  // Never twice, and not at all once heard of.
  expect(await s.pushPc(31, [cashBack(0x557, 100_000)])).toEqual(['money.refusal.refundAbovePaid']);
  await s.pcHears(40);
  expect(await s.pushPc(50, [cashBack(0x558, 100_000)])).toEqual(['money.refusal.refundAbovePaid']);
});

test('a cancelled payment already pulled is not given back under an old stamp', async () => {
  const s = await cancelledForFree(7549);
  await s.pushPhone(10, [
    {
      type: 'money.payment_voided',
      entityType: 'money_entry',
      entityId: id(0x501),
      payload: { reason: 'Salah catat' },
    },
  ]);
  await s.pcHears(20);
  const early = { ...cashBack(0x559, 100_000), timestamp: T0 + 7 * MINUTE };
  expect(await s.pushPc(30, [early])).toEqual(['money.refusal.refundAbovePaid']);
  expect(await drawer()).toBe(0);
});

test('an owner’s refund on a bill still partly paid is nothing to check', async () => {
  const s = await store(7550);
  await seedRepairTicket(db, s.pc, TICKET);
  await db.updateTable('repairTickets').set({ outcome: 'repaired' }).execute();
  await s.pushPc(1, [
    money(0x570, 'money.charge_recorded', { amount: 650_000, account: 'service_revenue' }),
    cashIn(0x571, 400_000),
  ]);
  const goodwill = [
    money(0x572, 'money.charge_reduced', { amount: 100_000, reason: 'Maaf', forRefund: true }),
    cashBack(0x573, 100_000, { reducedBy: id(0x572) }),
  ];
  expect(await s.pushPc(30, goodwill)).toEqual(ACCEPTED);
  expect(await flags()).toEqual([]);
});

const picture = (world: ChainWorld, n: number) => ({
  mediaId: id(n),
  sha256: 'd'.repeat(64),
  mime: 'image/jpeg',
  type: 'image',
  sizeBytes: 50_000,
  capturedAt: T0,
  location: null,
  userId: world.userId,
  deviceId: world.deviceId,
});
const handedOver = (world: ChainWorld): OpSpec => ({
  ...onTicket('repair.device_returned', {
    handoverPhoto: picture(world, 0x5f0),
    signature: picture(world, 0x5f1),
    note: '',
    unpaidReason: null,
    checklist: [],
  }),
  schemaVersion: 3,
});

test('a handover excuses only a payment cancelled unheard, never what it gave back itself', async () => {
  const s = await store(7551);
  await seedRepairTicket(db, s.pc, TICKET);
  await db.updateTable('repairTickets').set({ outcome: 'repaired' }).execute();
  const together = (specs: OpSpec[]) => specs.map((spec) => ({ ...spec, timestamp: T0 + MINUTE }));
  const charge = (n: number) =>
    money(n, 'money.charge_recorded', { amount: 650_000, account: 'service_revenue' });
  expect(
    await s.pushPc(
      2,
      together([charge(0x580), cashIn(0x581, 1_300_000), cashBack(0x582, 650_000)]),
    ),
  ).toEqual([...ACCEPTED, 'accepted']);
  await db.updateTable('repairTickets').set({ quoteTotal: 1_300_000n }).execute();
  expect(await s.pushPc(3, together([charge(0x583), handedOver(s.pc)]))).toEqual([
    'accepted',
    'repair.refusal.notPaid',
  ]);
});

test('a phone paid in full but for a payment cancelled unheard goes home, flagged', async () => {
  const s = await store(7552);
  await seedRepairTicket(db, s.pc, TICKET);
  await db.updateTable('repairTickets').set({ outcome: 'repaired' }).execute();
  await s.pushPc(1, [cashIn(0x590, 100_000)]);
  await s.pushPhone(10, [
    {
      type: 'money.payment_voided',
      entityType: 'money_entry',
      entityId: id(0x590),
      payload: { reason: 'Salah catat' },
    },
  ]);
  const results = await s.pushPc(30, [
    money(0x591, 'money.charge_recorded', { amount: 650_000, account: 'service_revenue' }),
    cashIn(0x592, 650_000),
    cashBack(0x593, 100_000),
    handedOver(s.pc),
  ]);
  expect(results).toEqual([...ACCEPTED, ...ACCEPTED]);
  expect(await flags()).toEqual([{ key: MONEY_CONFLICT_KEY.refundedTooMuch, entityId: id(0x593) }]);
});

test('a counter offline gives back no more than it knew was left, and two parts of a DP are no double', async () => {
  const s = await cancelledForFree(7546);
  await s.pushPhone(10, [cashBack(0x553, 40_000)]);
  expect(await s.pushPc(30, [cashBack(0x554, 150_000)])).toEqual(['money.refusal.refundAbovePaid']);
  expect(await s.pushPc(31, [cashBack(0x555, 60_000)])).toEqual(['accepted']);
  expect(await flags()).toEqual([]);
  expect(await drawer()).toBe(0);
});

test('money given back at a cancel the server refused stands, and an owner is told', async () => {
  const s = await store(7560);
  await seedRepairTicket(db, s.pc, TICKET);
  await s.pushPc(1, [cashIn(0x501, 100_000)]);
  // The phone sends the servisan's phone out for repair; a phone that is out cannot be cancelled.
  const photo = {
    mediaId: id(0x502),
    sha256: 'e'.repeat(64),
    mime: 'image/jpeg',
    type: 'image',
    sizeBytes: 7,
    capturedAt: T0,
    location: null,
    userId: s.phone.userId,
    deviceId: s.phone.deviceId,
  };
  expect(
    await s.pushPhone(10, [
      onTicket('repair.device_sent_out', { to: 'Pak Budi', phone: null, note: '', photo }),
    ]),
  ).toEqual(['accepted']);
  const at = { timestamp: T0 + 5 * MINUTE };
  const [cancel, refund] = await s.pushPc(30, [
    { ...CANCELLED, ...at },
    { ...cashBack(0x510, 100_000), ...at },
  ]);
  expect(cancel).toContain('repair.refusal.');
  expect(refund).toBe('accepted');
  expect(await flags()).toEqual([
    { key: MONEY_CONFLICT_KEY.refundedForRefused, entityId: id(0x510) },
  ]);
  // Told of the refusal, an owner who gives money back on the open servisan chooses to.
  await s.pcHears(31);
  await s.pushPc(32, [cashIn(0x511, 20_000)]);
  expect(await s.pushPc(40, [{ ...cashBack(0x512, 20_000), timestamp: T0 + 35 * MINUTE }])).toEqual(
    ['accepted'],
  );
  expect(await flags()).toHaveLength(1);
});

test('a phone whose clock runs ahead tells an owner of the same refund', async () => {
  const s = await store(7561);
  await seedRepairTicket(db, s.pc, TICKET);
  await s.pushPc(1, [cashIn(0x501, 100_000)]);
  await s.pushPhone(10, [onTicket('repair.technician_assigned', { technicianId: s.phone.userId })]);
  // Refused for any reason: the cancel names a fee the store never had.
  const ahead = { timestamp: T0 + 35 * MINUTE };
  const [cancel, refund] = await s.pushPc(30, [
    { ...CANCELLED, payload: { ...CANCELLED.payload, fee: -1 }, ...ahead },
    { ...cashBack(0x510, 100_000), ...ahead },
  ]);
  expect(cancel).not.toBe('accepted');
  expect(refund).toBe('accepted');
  expect(await flags()).toEqual([
    { key: MONEY_CONFLICT_KEY.refundedForRefused, entityId: id(0x510) },
  ]);
});

test('two owners offline each give a whole bill back: both stand whole, flagged once', async () => {
  const s = await store(7547);
  await seedRepairTicket(db, s.pc, TICKET);
  await db.updateTable('repairTickets').set({ outcome: 'repaired' }).execute();
  await s.pushPc(1, [
    money(0x560, 'money.charge_recorded', { amount: 650_000, account: 'service_revenue' }),
    cashIn(0x561, 650_000),
  ]);
  await s.pushPhone(2, []);
  const whole = (n: number, amount: number) => [
    money(n, 'money.charge_reduced', { amount, reason: 'Batal', forRefund: true }),
    cashBack(n + 1, amount, { reducedBy: id(n) }),
  ];
  expect(await s.pushPhone(10, whole(0x562, 650_000))).toEqual(ACCEPTED);
  expect(await s.pushPc(30, whole(0x564, 600_000))).toEqual(ACCEPTED);
  expect(await flags()).toEqual([{ key: MONEY_CONFLICT_KEY.refundedTwice, entityId: id(0x565) }]);
});

test('two owners change the fee of a phone gone home: the first stands, fee and bill agree', async () => {
  const s = await store(7542);
  await seedRepairTicket(db, s.pc, TICKET);
  expect(await s.pushPc(1, [CANCELLED])).toEqual(['accepted']);
  await db.updateTable('repairTickets').set({ location: 'returned' }).execute();
  await s.pcHears(5);
  expect(await s.pushPhone(10, [newFee(50_000), feeCharge(0x520, 50_000)])).toEqual(ACCEPTED);
  expect(await s.pushPc(30, [newFee(80_000), feeCharge(0x521, 80_000)])).toEqual([
    'repair.refusal.feeChangedElsewhere',
    'money.refusal.chargeMismatch',
  ]);
  const { cancelFee } = await db
    .selectFrom('repairTickets')
    .select('cancelFee')
    .where('id', '=', TICKET)
    .executeTakeFirstOrThrow();
  expect(Number(cancelFee)).toBe(50_000);
  // Heard of, the change goes on from there.
  await s.pcHears(40);
  expect(await s.pushPc(50, [newFee(80_000), feeCharge(0x522, 30_000)])).toEqual(ACCEPTED);
});

test('an owner’s refund of money another device voided stands while unheard, flagged', async () => {
  const s = await store(7543);
  await seedRepairTicket(db, s.pc, TICKET);
  await db.updateTable('repairTickets').set({ outcome: 'repaired' }).execute();
  await s.pushPc(1, [
    money(0x530, 'money.charge_recorded', { amount: 650_000, account: 'service_revenue' }),
    cashIn(0x531, 650_000),
  ]);
  await s.pushPhone(10, [
    {
      type: 'money.payment_voided',
      entityType: 'money_entry',
      entityId: id(0x531),
      payload: { reason: 'Salah catat' },
    },
  ]);
  const refund = (n: number) => [
    money(n, 'money.charge_reduced', { amount: 100_000, reason: 'Batal', forRefund: true }),
    cashBack(n + 1, 100_000, { reducedBy: id(n) }),
  ];
  expect(await s.pushPc(30, refund(0x532))).toEqual(ACCEPTED);
  expect(await flags()).toEqual([{ key: MONEY_CONFLICT_KEY.refundedTooMuch, entityId: id(0x533) }]);
  // Heard of, nobody gives it back, and the bill is as it was.
  await s.pcHears(35);
  const known = await s.pushPc(36, refund(0x53a));
  expect(known).not.toContain('accepted');
  expect(known).toContain('money.refusal.refundAbovePaid');
  // Paid again, the same refund stands whole; a half of it never does.
  await s.pushPc(40, [cashIn(0x534, 650_000)]);
  expect(await s.pushPc(41, refund(0x535).slice(0, 1))).not.toContain('accepted');
  expect(await s.pushPc(42, refund(0x537))).toEqual(ACCEPTED);
});

// A drawer's opening money ("Uang awal laci") is no profit, so the server judges each claim of it on
// its own records, whatever the app that made it knew.
const count = (n: number, counted: number, over: Partial<OpSpec> = {}): OpSpec => ({
  type: 'money.cash_counted',
  entityType: 'money_entry',
  entityId: id(n),
  schemaVersion: 4,
  payload: { counted, note: '', firstCounted: null, checkedCount: null, expectedSeen: 0 },
  ...over,
});
const opened = (
  n: number,
  countId: number,
  amount: number,
  over: Partial<OpSpec> = {},
): OpSpec => ({
  type: 'money.drawer_opened',
  entityType: 'money_entry',
  entityId: id(n),
  payload: { drawer: 'cash', amount, countId: id(countId) },
  ...over,
});
const settled = (n: number, countId: number, payload: Record<string, unknown>): OpSpec => ({
  type: 'money.cash_adjusted',
  entityType: 'money_entry',
  entityId: id(n),
  schemaVersion: 4,
  payload: { countId: id(countId), drawer: 'cash', reason: null, ...payload },
});
const float = (n: number, amount: number, over: Partial<OpSpec> = {}): OpSpec => ({
  type: 'money.cash_moved',
  entityType: 'money_entry',
  entityId: id(n),
  schemaVersion: 3,
  payload: {
    kind: 'float',
    amount,
    reason: 'Modal',
    account: null,
    category: null,
    receipt: null,
  },
  ...over,
});
/** The book by account, credit positive for what is not cash. */
async function book(): Promise<Record<string, number>> {
  const { rows } = await sql<{ account: string; net: string }>`
    SELECT account, SUM(debit - credit) AS net FROM money_lines GROUP BY account
  `.execute(db);
  return Object.fromEntries(rows.map((row) => [row.account, Number(row.net)]));
}
const NOT_FIRST = 'money.refusal.openingNotFirst';

test('a cashier’s first count of an untouched drawer books its opening money, settled and no profit', async () => {
  const s = await store(7550);
  await db.deleteFrom('userRoles').where('userId', '=', s.pc.userId).execute();
  await grantRole(db, {
    tenantId: s.pc.tenantId,
    userId: s.pc.userId,
    roleId: id(2),
    roleName: 'cashier',
    permissionIds: [MONEY_PERMISSION.read, MONEY_PERMISSION.countCash],
  });
  expect(await s.pushPc(1, [count(0x600, 500_000), opened(0x601, 0x600, 500_000)])).toEqual(
    ACCEPTED,
  );
  expect(await book()).toEqual({ cash: 500_000, opening_balance: -500_000 });
  // Claimed twice, or by a later count, it is refused, and that count is an owner's to settle.
  expect(await s.pushPc(2, [opened(0x602, 0x600, 500_000)])).toEqual([
    'money.refusal.countNotFound',
  ]);
  expect(await s.pushPc(3, [count(0x603, 700_000), opened(0x604, 0x603, 700_000)])).toEqual([
    'accepted',
    NOT_FIRST,
  ]);
  expect(await book()).toEqual({ cash: 500_000, opening_balance: -500_000 });
  const at = T0 + 3 * MINUTE - 1_000;
  const later = { amount: 200_000, countedAt: at };
  // Nor does an owner's settlement make a later surplus opening money.
  expect(await s.pushPhone(5, [settled(0x605, 0x603, { ...later, opening: 200_000 })])).toEqual([
    'money.refusal.differenceChanged',
  ]);
  expect(
    await s.pushPhone(6, [settled(0x606, 0x603, { ...later, opening: 0, reason: 'Lebih' })]),
  ).toEqual(['accepted']);
  expect(await book()).toEqual({
    cash: 700_000,
    opening_balance: -500_000,
    cash_over_short: -200_000,
  });
});

test('a claim names the figure of a count made in the same command', async () => {
  const s = await store(7551);
  expect(await s.pushPc(1, [count(0x610, 500_000), opened(0x611, 0x610, 900_000)])).toEqual([
    'accepted',
    'money.refusal.countNotFound',
  ]);
  expect(await s.pushPc(2, [opened(0x612, 0x610, 500_000)])).toEqual([
    'money.refusal.countNotFound',
  ]);
});

test('with money moved before it, the first count’s surplus is opening money once an owner settles it', async () => {
  const s = await store(7552);
  await s.pushPhone(1, [float(0x620, 100_000)]);
  // The counter had not heard of the money put in: its claim is refused, its count stands.
  expect(await s.pushPc(10, [count(0x621, 600_000), opened(0x622, 0x621, 600_000)])).toEqual([
    'accepted',
    NOT_FIRST,
  ]);
  const at = T0 + 10 * MINUTE - 1_000;
  const settle = { amount: 500_000, countedAt: at };
  // Left as an ordinary difference it would be profit, so that is refused too.
  expect(
    await s.pushPhone(11, [settled(0x623, 0x621, { ...settle, opening: 0, reason: 'Lebih' })]),
  ).toEqual(['money.refusal.differenceChanged']);
  expect(await s.pushPhone(12, [settled(0x624, 0x621, { ...settle, opening: 500_000 })])).toEqual([
    'accepted',
  ]);
  expect(await book()).toEqual({
    cash: 600_000,
    owner_capital: -100_000,
    opening_balance: -500_000,
  });
});

test('a first count that is short is an ordinary difference', async () => {
  const s = await store(7553);
  await s.pushPhone(1, [float(0x630, 100_000)]);
  await s.pushPc(10, [count(0x631, 40_000)]);
  const settle = { amount: -60_000, countedAt: T0 + 10 * MINUTE - 1_000 };
  expect(await s.pushPhone(11, [settled(0x632, 0x631, { ...settle, opening: 0 })])).toEqual([
    'payload fails the registry schema for money.cash_adjusted',
  ]);
  expect(
    await s.pushPhone(12, [settled(0x633, 0x631, { ...settle, opening: 0, reason: 'Kurang' })]),
  ).toEqual(['accepted']);
  expect(await book()).toEqual({ cash: 40_000, owner_capital: -100_000, cash_over_short: 60_000 });
});

test('a drawer counted on two devices offline has one opening, whichever count arrives first', async () => {
  const s = await store(7554);
  // The phone's count is the earlier one, and arrives last.
  expect(await s.pushPc(30, [count(0x640, 500_000), opened(0x641, 0x640, 500_000)])).toEqual(
    ACCEPTED,
  );
  const early = { timestamp: T0 + 5 * MINUTE };
  expect(
    await s.pushPhone(31, [count(0x642, 450_000, early), opened(0x643, 0x642, 450_000, early)]),
  ).toEqual(['accepted', NOT_FIRST]);
  expect(await book()).toEqual({ cash: 500_000, opening_balance: -500_000 });

  // An exact or short earlier count that is here already makes a later surplus no opening money.
  await db.deleteFrom('moneyLines').execute();
  await db.deleteFrom('moneyEntries').execute();
  await s.pushPhone(40, [count(0x644, 0)]);
  expect(await s.pushPc(50, [count(0x645, 200_000), opened(0x646, 0x645, 200_000)])).toEqual([
    'accepted',
    NOT_FIRST,
  ]);
  const settle = { amount: 200_000, countedAt: T0 + 50 * MINUTE - 1_000 };
  expect(await s.pushPhone(51, [settled(0x647, 0x645, { ...settle, opening: 200_000 })])).toEqual([
    'money.refusal.differenceChanged',
  ]);
});

test('a settlement an older app signed folds as it always did', async () => {
  const s = await store(7555);
  await s.pushPc(1, [count(0x650, 500_000)]);
  expect(
    await s.pushPhone(2, [
      {
        ...settled(0x651, 0x650, {
          amount: 500_000,
          countedAt: T0 + MINUTE - 1_000,
          reason: 'Lebih',
        }),
        schemaVersion: 3,
      },
    ]),
  ).toEqual(['accepted']);
  expect(await book()).toEqual({ cash: 500_000, cash_over_short: -500_000 });
});

const PAID_TWICE = MONEY_CONFLICT_KEY.paidTwice;
const cancelled = (n: number): OpSpec => ({
  type: 'money.payment_voided',
  entityType: 'money_entry',
  entityId: id(n),
  payload: { reason: 'Dicatat dua kali' },
});

/** A repaired servisan of Rp 650.000 both devices know of, and a cashier who may refund a credit. */
async function charged(seed: number) {
  const s = await store(seed);
  await seedRepairTicket(db, s.pc, TICKET);
  await db.updateTable('repairTickets').set({ outcome: 'repaired' }).execute();
  await s.pushPc(1, [
    money(0x700, 'money.charge_recorded', { amount: 650_000, account: 'service_revenue' }),
  ]);
  const cashier = id(0x7f0);
  await seedUser(db, s.pc.tenantId, cashier);
  await grantRole(db, {
    tenantId: s.pc.tenantId,
    userId: cashier,
    roleId: id(2),
    roleName: 'cashier',
    permissionIds: [MONEY_PERMISSION.read, MONEY_PERMISSION.receive],
  });
  return { ...s, cashier };
}

test('one servisan paid on two devices offline is flagged, and gives nothing back until one is cancelled', async () => {
  const s = await charged(7560);
  expect(await s.pushPhone(10, [cashIn(0x701, 650_000)])).toEqual(['accepted']);
  expect(await flags()).toEqual([]);
  expect(await s.pushPc(30, [cashIn(0x702, 650_000)])).toEqual(['accepted']);
  expect(await flags()).toEqual([{ key: PAID_TWICE, entityId: id(0x702) }]);
  await s.pcHears(31);
  const back = { ...cashBack(0x703, 650_000), userId: s.cashier };
  expect(await s.pushPc(32, [back])).toEqual(['money.refusal.refundAwaitsOwner']);
  expect(await drawer()).toBe(1_300_000);
  // One of the two cancelled: the book is square, and nothing is left to give back.
  expect(await s.pushPhone(33, [cancelled(0x702)])).toEqual(['accepted']);
  expect(await drawer()).toBe(650_000);
  expect(await s.pushPc(34, [{ ...cashBack(0x704, 650_000), userId: s.cashier }])).toEqual([
    'money.refusal.refundAboveCredit',
  ]);
});

test('once an owner looked, the counter gives back what the customer did pay twice', async () => {
  const s = await charged(7561);
  await s.pushPhone(10, [cashIn(0x711, 650_000)]);
  await s.pushPc(30, [cashIn(0x712, 650_000)]);
  await db.updateTable('conflicts').set({ status: 'acknowledged' }).execute();
  await s.pcHears(31);
  expect(await s.pushPc(32, [{ ...cashBack(0x713, 650_000), userId: s.cashier }])).toEqual([
    'accepted',
  ]);
});

test('a second payment is not flagged when heard of, while money is still owed, or on one device', async () => {
  const s = await charged(7562);
  // Two parts of one bill, taken on both devices: nothing is above it.
  await s.pushPhone(10, [cashIn(0x721, 300_000)]);
  await s.pushPc(20, [cashIn(0x722, 350_000)]);
  expect(await flags()).toEqual([]);
  await s.pushPhone(21, [cancelled(0x721), cancelled(0x722)]);
  await s.pcHears(22);
  await s.pushPhone(23, [cashIn(0x723, 650_000)]);
  await s.pcHears(24);
  await s.pushPc(25, [cashIn(0x724, 650_000), cashIn(0x725, 650_000)]);
  expect(await flags()).toEqual([]);
});

test('a DP taken on both devices before the bill is flagged when the amounts are the same', async () => {
  const s = await store(7563);
  await seedRepairTicket(db, s.pc, TICKET);
  await s.pushPhone(10, [cashIn(0x731, 100_000)]);
  await s.pushPc(20, [cashIn(0x732, 200_000)]);
  expect(await flags()).toEqual([]);
  await s.pushPc(21, [cashIn(0x733, 100_000)]);
  expect(await flags()).toEqual([{ key: PAID_TWICE, entityId: id(0x733) }]);
});

test('a bon both devices took the payment of is flagged the same way', async () => {
  const s = await store(7564);
  allAccepted(await s.pushPc(1, shelf(s.pc)));
  const bon = sold(s.pc, null, s.pc.tenantId, 50_000);
  allAccepted(await s.pushPc(2, bon));
  const first = bon.find((spec) => spec.type === 'money.payment_received')!;
  // As a bon: what was paid at the sale is cancelled, so the sale is owed.
  await s.pushPhone(3, [{ ...cancelled(0), entityId: first.entityId! }]);
  const pay = (n: number): OpSpec => ({ ...first, entityId: id(n) });
  await s.pushPhone(10, [pay(0x741)]);
  await s.pushPc(20, [pay(0x742)]);
  expect(await flags()).toEqual([{ key: PAID_TWICE, entityId: id(0x742) }]);
});

test('two devices record one phone back from outside: one repair, and the cash paid for it stands', async () => {
  const s = await store(7544);
  await seedRepairTicket(db, s.pc, TICKET);
  const photo = {
    mediaId: id(0x540),
    sha256: 'd'.repeat(64),
    mime: 'image/jpeg',
    type: 'image',
    sizeBytes: 50_000,
    capturedAt: T0,
    location: null,
    userId: s.pc.userId,
    deviceId: s.pc.deviceId,
  };
  const trip = id(0x541);
  const sent = await s.pushPc(1, [
    cashIn(0x542, 200_000),
    {
      ...onTicket('repair.device_sent_out', { to: 'Pak Budi', phone: null, note: '', photo }),
      id: trip,
    },
  ]);
  expect(sent).toEqual(ACCEPTED);
  const back = (opId: string, price: number | null): OpSpec => ({
    ...onTicket('repair.device_came_back', {
      note: '',
      from: 'Pak Budi',
      price,
      storeJobId: null,
      trip,
    }),
    id: opId,
    schemaVersion: 4,
  });
  await s.pcHears(2);
  expect(await s.pushPhone(10, [back(id(0x543), null)])).toEqual(['accepted']);
  // The PC had not heard of it: its own return comes with the price and the cash handed over.
  const paid: OpSpec = {
    type: 'money.cash_moved',
    entityType: 'money_entry',
    entityId: id(0x545),
    schemaVersion: 5,
    payload: {
      kind: 'expense',
      amount: 90_000,
      reason: 'Servis di luar',
      account: null,
      category: null,
      receipt: { ...photo, mediaId: id(0x547) },
      shippingOfReturn: null,
      outsideJob: id(0x544),
    },
  };
  expect(await s.pushPc(30, [back(id(0x544), 90_000), paid])).toEqual(ACCEPTED);
  const jobs = await db.selectFrom('repairOutsideJobs').select(['id', 'price']).execute();
  expect(jobs.map((job) => Number(job.price))).toEqual([90_000]);
  // Once it has heard, a second return of a phone already here is refused as before.
  await s.pcHears(40);
  expect(await s.pushPc(50, [back(id(0x546), 90_000)])).toEqual(['repair.refusal.notOutside']);
});

test('a kasbon’s record under an id the log holds for something else leaves no money out alone', async () => {
  const s = await store(7516);
  const [money, record] = kasbon(0x30, 100_000);
  const known = id(0x5f0);
  expect(await s.pushPc(1, [{ ...bank(true), id: known }])).toEqual(['accepted']);
  const results = await s.pushPc(2, [money!, { ...record!, id: known }]);
  expect(results[0]).toContain('platform.refusal.idTaken');
  expect(results[1]).toContain('platform.refusal.idTaken');
  const out = await db.selectFrom('moneyEntries').select('id').execute();
  expect(out).toEqual([]);
  // The PC is not stuck behind it.
  expect(await s.pushPc(3, kasbon(0x31, 100_000))).toEqual(ACCEPTED);
});

describe('another store’s phone taken in after its own store closed the job', () => {
  const JOB = id(0x60);
  const OTHER_STORE = id(0x61);
  // Apart before their last group: each seeded customer takes its ticket's id up to there.
  const THERE = '01920000-0000-7000-8000-0000001e0001';
  const HERE = '01920000-0000-7000-8000-0000002e0001';
  const onJob = (type: string, payload: Record<string, unknown>, storeId: string): OpSpec => ({
    type,
    entityType: 'repair_store_job',
    entityId: JOB,
    payload,
    storeId,
  });

  /** The job sent here at T0, which the other store's phone closes at minute 10. */
  async function closed(seed: number) {
    const s = await store(seed);
    const { tenantId, storeId } = s.pc;
    await db
      .insertInto('stores')
      .values({ id: OTHER_STORE, tenantId, name: 'Toko B', createdAt: BigInt(T0) })
      .execute();
    await db
      .insertInto('userStores')
      .values({ tenantId, userId: s.phone.userId, storeId: OTHER_STORE })
      .execute();
    await db
      .updateTable('devices')
      .set({ storeId: OTHER_STORE })
      .where('id', '=', s.phone.deviceId)
      .execute();
    await seedRepairTicket(db, { ...s.phone, storeId: OTHER_STORE }, THERE);
    await seedRepairTicket(db, s.pc, HERE);
    // Opened in the intake that takes the phone in.
    await db
      .updateTable('repairTickets')
      .set({ createdBy: s.pc.userId, createdAt: BigInt(T0 + 5 * MINUTE) })
      .where('id', '=', HERE)
      .execute();
    await db
      .insertInto('repairStoreJobs')
      .values({
        id: JOB,
        tenantId,
        storeId: OTHER_STORE,
        toStoreId: storeId,
        ticketId: THERE,
        ticketNumber: 'B0B-0001',
        complaint: 'Mati total',
        sentBy: s.phone.userId,
        sentAt: BigInt(T0),
      })
      .execute();
    expect(
      await s.pushPhone(10, [
        onJob('repair.store_job_closed', { toStoreId: storeId }, OTHER_STORE),
      ]),
    ).toEqual(['accepted']);
    // Taken in at minute 5, by the time the PC says.
    const taken: OpSpec = {
      ...onJob('repair.store_job_taken', { fromStoreId: OTHER_STORE, ticketId: HERE }, storeId),
      timestamp: T0 + 5 * MINUTE,
    };
    return { s, taken };
  }

  test('offline all along it stands, and an owner is told', async () => {
    const { s, taken } = await closed(7520);
    expect(await s.pushPc(30, [taken])).toEqual(['accepted']);
    expect(await flags()).toEqual([{ key: 'repair.refusal.storeJobTakenBack', entityId: JOB }]);
  });

  test('by a PC that had pulled the close it is refused, whatever time it says', async () => {
    const { s, taken } = await closed(7521);
    await s.pcHears(20);
    expect(await s.pushPc(30, [taken])).toEqual(['repair.refusal.storeJobTakenBack']);
    expect(await flags()).toEqual([]);
  });
});

describe('a phone out for repair, taken back and paid for on one device, recorded lost on another', () => {
  const TICKET = '01920000-0000-7000-8000-0000003e0001';
  const JOB = id(0x70);
  const THERE = id(0x72);
  const photo = (n: number, by: ChainWorld) => ({
    mediaId: id(n),
    sha256: n.toString(16).padStart(64, 'e'),
    mime: 'image/jpeg',
    type: 'image',
    sizeBytes: 7,
    capturedAt: T0,
    location: null,
    userId: by.userId,
    deviceId: by.deviceId,
  });
  const onTicket = (type: string, payload: Record<string, unknown>, version = 1): OpSpec => ({
    type,
    entityType: 'repair_ticket',
    entityId: TICKET,
    schemaVersion: version,
    payload,
  });

  /** Both know it left at minute 1; the owner's phone records it lost at minute 10. */
  async function lost(seed: number, otherStore = false) {
    const s = await store(seed);
    await seedRepairTicket(db, s.pc, TICKET);
    expect(
      await s.pushPhone(1, [
        onTicket('repair.device_sent_out', {
          to: 'Pak Budi',
          phone: null,
          note: '',
          photo: photo(0x71, s.phone),
        }),
      ]),
    ).toEqual(['accepted']);
    if (otherStore) {
      await db
        .insertInto('stores')
        .values({ id: THERE, tenantId: s.pc.tenantId, name: 'Toko B', createdAt: BigInt(T0) })
        .execute();
      await db
        .insertInto('repairStoreJobs')
        .values({
          id: JOB,
          tenantId: s.pc.tenantId,
          storeId: s.pc.storeId,
          toStoreId: THERE,
          ticketId: TICKET,
          ticketNumber: 'SEED-0001',
          complaint: 'Mati total',
          sentBy: s.phone.userId,
          sentAt: BigInt(T0 + MINUTE - 1_000),
        })
        .execute();
    }
    await s.pcHears(2);
    const closesJob: OpSpec = {
      type: 'repair.store_job_closed',
      entityType: 'repair_store_job',
      entityId: JOB,
      payload: { toStoreId: THERE },
    };
    const ends = otherStore ? [closesJob] : [];
    expect(
      await s.pushPhone(10, [onTicket('repair.device_lost', { reason: 'Hilang' }), ...ends]),
    ).toEqual(['accepted', ...ends.map(() => 'accepted')]);
    const { id: trip } = await db
      .selectFrom('operations')
      .select('id')
      .where('type', '=', 'repair.device_sent_out')
      .executeTakeFirstOrThrow();
    const back = onTicket(
      'repair.device_came_back',
      {
        note: '',
        from: 'Pak Budi',
        price: otherStore ? null : 90_000,
        storeJobId: otherStore ? JOB : null,
        trip,
      },
      4,
    );
    return { s, back, ends };
  }

  /** The cash given to Pak Budi, which names the return as its repair. */
  const cost = async (by: ChainWorld, refusedReturn?: string): Promise<OpSpec> => {
    const accepted = async () =>
      (
        await db
          .selectFrom('operations')
          .select('id')
          .where('type', '=', 'repair.device_came_back')
          .executeTakeFirstOrThrow()
      ).id;
    const outsideJob = refusedReturn ?? (await accepted());
    return {
      type: 'money.cash_moved',
      entityType: 'money_entry',
      entityId: id(0x73),
      schemaVersion: 5,
      payload: {
        kind: 'expense',
        amount: 90_000,
        reason: 'Servis luar Pak Budi',
        account: null,
        category: null,
        receipt: photo(0x74, by),
        shippingOfReturn: null,
        outsideJob,
      },
    };
  };

  const flagged = [{ key: 'repair_ticket.location', entityId: TICKET }];
  const location = async () =>
    await db
      .selectFrom('repairTickets')
      .select(['location', 'outAt'])
      .where('id', '=', TICKET)
      .executeTakeFirstOrThrow();

  test('offline all along, the return and its cash stand, and an owner sees both changes', async () => {
    const { s, back } = await lost(7530);
    expect(await s.pushPc(30, [back])).toEqual(['accepted']);
    expect(await s.pushPc(31, [await cost(s.pc)])).toEqual(['accepted']);
    expect(await flags()).toEqual(flagged);
    expect(await location()).toEqual({ location: 'lost', outAt: null });
  });

  test('from another store of the business it stands with the job it names', async () => {
    const { s, back, ends } = await lost(7531, true);
    expect(await s.pushPc(30, [back, ...ends])).toEqual(ACCEPTED);
    expect(await flags()).toEqual(flagged);
  });

  test('by a PC that had pulled the loss it is refused, whatever time it says', async () => {
    const { s, back } = await lost(7532);
    await s.pcHears(20);
    expect(await s.pushPc(30, [{ ...back, timestamp: T0 + 5 * MINUTE }])).toEqual([
      'repair.refusal.lost',
    ]);
    expect(await flags()).toEqual([]);
  });

  test('by a PC that had pulled the loss it is refused, though the servisan changed again since', async () => {
    const { s, back } = await lost(7534);
    await s.pcHears(20);
    expect(await s.pushPhone(25, [onTicket('repair.slip_printed', { slip: 'intake' })])).toEqual([
      'accepted',
    ]);
    // Nor does an earlier time on it help.
    for (const timestamp of [T0 + 5 * MINUTE, T0 + 29 * MINUTE]) {
      expect(await s.pushPc(30, [{ ...back, timestamp }])).toEqual(['repair.refusal.lost']);
    }
  });

  const missing = [{ key: MONEY_CONFLICT_KEY.outsideJobMissing, entityId: id(0x73) }];

  test('when the PC also sent it out, the trip is refused and the cash it paid still stands', async () => {
    const { s, back } = await lost(7535);
    const [out, came] = [id(0x75), id(0x76)];
    const sends = onTicket('repair.device_sent_out', {
      to: 'Pak Budi',
      phone: null,
      note: '',
      photo: photo(0x77, s.pc),
    });
    expect(
      await s.pushPc(30, [
        back,
        { ...sends, id: out },
        { ...back, id: came, payload: { ...back.payload, trip: out } },
      ]),
    ).toEqual(['accepted', 'repair.refusal.lost', 'repair.refusal.lost']);
    expect(await s.pushPc(31, [await cost(s.pc, came)])).toEqual(['accepted']);
    expect(await flags()).toEqual(expect.arrayContaining(missing));
  });

  test('from an app that does not name the trip, the return is refused and its cash stands', async () => {
    const { s, back } = await lost(7536);
    const unnamed = { note: '', from: 'Pak Budi', price: 90_000, storeJobId: null };
    expect(await s.pushPc(30, [{ ...back, schemaVersion: 3, payload: unnamed }])).toEqual([
      'repair.refusal.lost',
    ]);
    expect(await s.pushPc(31, [await cost(s.pc, id(0x78))])).toEqual(['accepted']);
    expect(await flags()).toEqual(missing);
    const { amount } = await db
      .selectFrom('moneyEntries')
      .select('amount')
      .where('id', '=', id(0x73))
      .executeTakeFirstOrThrow();
    expect(Number(amount)).toBe(90_000);
  });

  test('from someone who never had the phone it is refused', async () => {
    const { s, back } = await lost(7533);
    expect(
      await s.pushPc(30, [{ ...back, payload: { ...back.payload, from: 'Pak Anton' } }]),
    ).toEqual(['repair.refusal.outsideOther']);
  });
});

test('the main drawer’s settings are no drawer of their own: nothing moves through them', async () => {
  const s = await store(7401);
  await seedRepairTicket(db, s.pc, TICKET);
  const settings = `account:${s.pc.storeId}`;
  await s.pushPhone(1, [
    {
      type: 'money.account_saved',
      entityType: 'money_account',
      entityId: s.pc.storeId!,
      payload: {
        kind: 'drawer',
        name: 'Laci depan',
        active: true,
        roleIds: [],
        cashOutLimit: null,
      },
    },
    float(0x900, 300_000),
  ]);
  const refused = ['money.refusal.accountNotUsable'];
  expect(
    await s.pushPc(2, [
      float(0x901, 0, {
        payload: {
          kind: 'transfer',
          amount: 200_000,
          reason: 'Pindah',
          account: settings,
          category: null,
          receipt: null,
        },
      }),
    ]),
  ).toEqual(refused);
  expect(
    await s.pushPc(3, [
      money(0x902, 'money.payment_received', {
        account: settings,
        amount: 150_000,
        reference: null,
        tendered: null,
      }),
    ]),
  ).toEqual(refused);
  expect(await drawer()).toBe(300_000);
});

test('a second refund stamped before the first, which its device had heard of, is flagged all the same', async () => {
  const s = await cancelledForFree(7402);
  await s.pushPhone(10, [cashBack(0x550, 100_000)]);
  await s.pcHears(20);
  const second = { ...cashBack(0x552, 100_000), timestamp: T0 + 9 * MINUTE };
  expect(await s.pushPc(30, [second])).toEqual(['accepted']);
  expect(await flags()).toEqual([{ key: MONEY_CONFLICT_KEY.refundedTwice, entityId: id(0x552) }]);
});

/** Cash the phone took `at` minutes in, whenever it reaches the server. */
const paidAt = (n: number, amount: number, at: number): OpSpec => ({
  ...cashIn(n, amount),
  timestamp: T0 + at * MINUTE,
});
const seen = (counted: number, over: Record<string, unknown>) => ({
  payload: { counted, note: '', firstCounted: null, checkedCount: null, expectedSeen: 0, ...over },
});

test('cash dated before the first count that comes in after it leaves a shortage, never less opening money', async () => {
  const s = await store(7403);
  await seedRepairTicket(db, s.pc, TICKET);
  expect(await s.pushPc(10, [count(0x600, 500_000), opened(0x601, 0x600, 500_000)])).toEqual([
    'accepted',
    'accepted',
  ]);
  // Honest from another device, or stamped back on the counter's own: neither is told from the
  // other here, and cash that is not in the drawer must show.
  expect(await s.pushPc(20, [paidAt(0x602, 100_000, 5)])).toEqual(['accepted']);
  expect(await book()).toEqual({
    receivable: -100_000,
    opening_balance: -500_000,
    cash: 600_000,
  });
});

test('a settled count that a late sale moved is settled again for what is left, once', async () => {
  const s = await store(7405);
  await seedRepairTicket(db, s.pc, TICKET);
  await db
    .updateTable('devices')
    .set({ personalUserId: s.phone.userId })
    .where('id', '=', s.phone.deviceId)
    .execute();
  await s.pushPhone(1, [float(0x610, 100_000)]);
  await s.pushPc(2, [count(0x618, 100_000)]);
  // 150.000 counted: 50.000 of it from a sale still on another device.
  expect(await s.pushPc(10, [count(0x611, 150_000)])).toEqual(['accepted']);
  const countedAt = T0 + 10 * MINUTE - 1_000;
  const settle = (n: number, amount: number) =>
    settled(n, 0x611, { amount, countedAt, opening: 0, reason: 'Uang lebih' });
  expect(await s.pushPhone(20, [settle(0x612, 50_000)])).toEqual(['accepted']);
  expect(await s.pushPhone(21, [settle(0x613, 50_000)])).toEqual(['money.refusal.countSettled']);
  expect(await s.pushPhone(30, [paidAt(0x614, 50_000, 5)])).toEqual(['accepted']);
  expect(await drawer()).toBe(200_000);
  expect(await s.pushPhone(31, [settle(0x615, 50_000)])).toEqual([
    'money.refusal.differenceChanged',
  ]);
  expect(await s.pushPhone(32, [settle(0x616, -50_000)])).toEqual(['accepted']);
  expect(await drawer()).toBe(150_000);
  expect(await s.pushPhone(33, [settle(0x617, -50_000)])).toEqual(['money.refusal.countSettled']);
});

test('a count is judged by what its device knew: another device’s work in between refuses none', async () => {
  const s = await store(7406);
  await seedRepairTicket(db, s.pc, TICKET);
  await s.pushPc(1, [float(0x620, 500_000)]);
  // Cash the PC has not heard of, and a check of the same drawer on the phone.
  expect(
    await s.pushPhone(10, [
      paidAt(0x621, 100_000, 8),
      { ...count(0x622, 1, seen(1, { expectedSeen: 600_000 })), timestamp: T0 + 9 * MINUTE },
    ]),
  ).toEqual(['accepted', 'accepted']);
  const at = (minute: number) => ({ timestamp: T0 + minute * MINUTE });
  // Checked, counted again exactly, as the PC reads its book: no reason to give.
  expect(
    await s.pushPc(20, [
      { ...count(0x623, 490_000, seen(490_000, { expectedSeen: 500_000 })), ...at(11) },
      {
        ...count(
          0x624,
          500_000,
          seen(500_000, { expectedSeen: 500_000, firstCounted: 490_000, checkedCount: id(0x623) }),
        ),
        ...at(12),
      },
    ]),
  ).toEqual(['accepted', 'accepted']);
  // Its own check, left open, is still followed.
  expect(
    await s.pushPc(21, [
      { ...count(0x625, 1, seen(1, { expectedSeen: 500_000 })), ...at(13) },
      { ...count(0x626, 500_000, seen(500_000, { expectedSeen: 500_000 })), ...at(14) },
    ]),
  ).toEqual(['accepted', 'money.refusal.checkSkipped']);
});
