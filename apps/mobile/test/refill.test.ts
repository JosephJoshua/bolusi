// "Isi lagi" (device bootstrap/refused-work.ts): what the server refused comes back as the form it was
// saved from, and saving that form again is what settles the refusal.
import { bindModulePort, markSyncResult } from '@bolusi/core';
import { readRefill } from '@bolusi/device/bootstrap/refused-work';
import { readSyncStatusRows } from '@bolusi/device/bootstrap/sync-status-reads';
import { REPAIR_REJECTED_SUBJECTS } from '@bolusi/device/bootstrap/repair';
import {
  DEFAULT_INTAKE_OPTIONS,
  REPAIR_PERMISSION,
  repairModule,
  storeIntakeOptions,
  readyAtFor,
  toOpenTicketInput,
  refusedIntakeDraft,
  REPAIR_OP,
  type OpenTicketInput,
} from '@bolusi/modules/repair';
import { insertMediaItem } from '@bolusi/device/media/queue';
import { MONEY_OP, MONEY_PERMISSION } from '@bolusi/modules/money';
import { parseSalesDraft } from '@bolusi/modules/sales';
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY',
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
  setItemAsync: vi.fn(async () => undefined),
  getItemAsync: vi.fn(async () => null),
  deleteItemAsync: vi.fn(async () => undefined),
}));

vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));

vi.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 4, DEFAULT: 3, LOW: 2, MIN: 1 },
  setNotificationChannelAsync: vi.fn(async () => undefined),
  getNotificationChannelsAsync: vi.fn(async () => []),
}));

vi.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: vi.fn(async () => ({ status: 'denied' })),
  getForegroundPermissionsAsync: vi.fn(async () => ({ status: 'denied' })),
  watchPositionAsync: vi.fn(async () => ({ remove: () => undefined })),
}));

import {
  bootFixture,
  enrolledDevice,
  runtimeFor,
  seedTwoUsers,
  type Fixture,
} from './live-shell-support.js';
import { intake, openRepairScreenHarness, type RepairHarness } from './repair-support.js';
import { refuseOwnOp } from '../../../packages/modules/test/support/repair-harness.js';

let h: RepairHarness | null = null;
let fixture: Fixture | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
  await fixture?.close();
  fixture = null;
});

const noTicket = () => Promise.resolve(null);
const listed = (harness: RepairHarness, userId: string) =>
  readSyncStatusRows(harness.db as never, REPAIR_REJECTED_SUBJECTS, userId);

/** Everything the device recorded after `before`, refused by the server. */
async function refuseSince(harness: RepairHarness, before: number): Promise<void> {
  for (const op of (await harness.ownOps()).slice(before)) await refuseOwnOp(harness, op);
}

test('a refused intake comes back whole, and is saved as it was', async () => {
  h = await openRepairScreenHarness(7101);
  const before = (await h.ownOps()).length;
  const input = {
    ...intake(h),
    device: {
      brand: 'Samsung',
      model: 'Galaxy A14',
      color: 'Hitam',
      imei: '356789104455660',
      passcode: 'pattern:15963',
    },
    intakeNotes: 'Casing penyok',
    repairTypes: ['screen'],
    grades: { screen: 'original' },
    quoteLines: [
      { kind: 'part', description: 'LCD A14 original', amount: 650_000 },
      { kind: 'discount', description: 'Pelanggan lama', amount: -50_000 },
    ],
    downPayment: 200_000,
    waiting: true,
    technicianId: h.technicianId,
    estimatedReadyAt: readyAtFor('3', Date.now()),
  };
  const { ticketId } = (await h.run('openTicket', input, h.ownerId)) as { ticketId: string };
  await refuseSince(h, before);
  // The first photo is gone from the phone; the rest are still on it.
  for (const { ref } of input.photos.slice(1)) {
    await insertMediaItem(
      h.db as never,
      {
        ...ref,
        id: ref.mediaId,
        tenantId: h.tenantId,
        storeId: null,
        localPath: '/x.jpg',
      } as never,
      (fn) => fn(),
    );
  }

  const [row, ...others] = (await listed(h, h.ownerId)).rejected;
  expect(others).toEqual([]);
  expect(row?.refill).toBe(true);
  const refill = await readRefill(h.db as never, h.ownerId, row!.opId, noTicket, Date.now());
  if (refill?.kind !== 'intake') throw new Error('expected an intake');
  const again = toOpenTicketInput(
    refill.draft,
    storeIntakeOptions({
      lists: DEFAULT_INTAKE_OPTIONS,
      hidden: Object.fromEntries(Object.keys(DEFAULT_INTAKE_OPTIONS).map((list) => [list, []])),
    } as never),
    Date.now(),
    [],
    'cash',
  );
  expect(again).toMatchObject({
    ticketId,
    customer: { name: 'Yohanis Wenda' },
    device: input.device,
    complaint: input.complaint,
    intakeNotes: input.intakeNotes,
    repairTypes: ['screen'],
    grades: { screen: 'original' },
    peripherals: input.peripherals,
    quoteLines: input.quoteLines,
    estimatedReadyAt: input.estimatedReadyAt,
    downPayment: 200_000,
    downPaymentAccount: 'cash',
    waiting: true,
    technicianId: h.technicianId,
  });
  // The photo that is gone is taken again.
  expect(refill.draft.photos).toEqual(
    Object.fromEntries(input.photos.slice(1).map(({ slot, ref }) => [slot, ref])),
  );
  // Consent to messages is asked again, never assumed.
  expect(refill.draft.messagesAgreed).toBeNull();
  // Nobody else gets a colleague's refused intake.
  expect(await readRefill(h.db as never, h.cashierId, row!.opId, noTicket, Date.now())).toBeNull();
});

test('an intake comes back with the sparepart it sells, or as an app before that signed it', async () => {
  h = await openRepairScreenHarness(7103);
  const before = (await h.ownOps()).length;
  const { ticketId } = (await h.run('openTicket', intake(h), h.ownerId)) as { ticketId: string };
  const ops = (await h.ownOps()).slice(before);
  const itemId = '01920000-0000-7000-8000-0000000000bb';
  type Line = Record<string, unknown>;
  const filled = (change: (line: Line) => Line) =>
    refusedIntakeDraft({
      ticketId,
      step: ops.map(({ type, entityId, payload }) => {
        const signed = payload as Record<string, unknown>;
        return {
          type,
          entityId,
          payload:
            type === REPAIR_OP.ticketOpened
              ? { ...signed, quoteLines: (signed['quoteLines'] as Line[]).map(change) }
              : signed,
        };
      }),
      customer: null,
      claimed: null,
      kept: () => true,
      now: Date.now(),
    });
  expect(filled((line) => ({ ...line, itemId }))?.lines[0]?.part).toEqual({ itemId });
  const older = filled((line) =>
    Object.fromEntries(Object.entries(line).filter(([key]) => key !== 'itemId')),
  );
  expect(older?.lines).toHaveLength(intake(h).quoteLines.length);
  expect(older?.lines[0]?.part).toBeUndefined();
});

test('a claim whose servisan is not here is not filled in as an ordinary, paid one', async () => {
  h = await openRepairScreenHarness(7102);
  const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as { ticketId: string };
  const step = (await h.ownOps())
    .filter((op) => op.entityId === ticketId)
    .map(({ type, entityId, payload }) => ({ type, entityId, payload: { ...payload } }));
  const customer = { id: 'c', name: 'Yohanis Wenda', phone: null };
  const refused = { ticketId, step, customer, claimed: null, kept: () => true, now: 0 };

  expect(refusedIntakeDraft(refused)).not.toBeNull();
  const claim = step.map((op) =>
    op.type === REPAIR_OP.ticketOpened
      ? { ...op, payload: { ...op.payload, claimOf: '01920000-0000-7000-8000-0000000000aa' } }
      : op,
  );
  expect(refusedIntakeDraft({ ...refused, step: claim })).toBeNull();
});

test('a refused sale comes back as its cart, payments left to enter again', async () => {
  h = await openRepairScreenHarness(7103);
  const { itemId } = (await h.runInventory(
    'addItem',
    { name: 'Softcase', code: null, fits: [] },
    h.storeOwnerId,
  )) as { itemId: string };
  await h.runInventory('countStock', { counts: [{ itemId, counted: 5 }] }, h.storeOwnerId);
  await h.sales(
    'setPrices',
    { itemId, prices: [{ categoryId: h.tenantId, price: 35_000 }] },
    h.ownerId,
  );
  const before = (await h.ownOps()).length;
  const { saleId } = (await h.sales(
    'recordSale',
    {
      customerId: null,
      lines: [{ itemId, qty: 2 }],
      payments: [{ account: 'cash', amount: 70_000 }],
    },
    h.cashierId,
  )) as { saleId: string };
  await refuseSince(h, before);

  const row = (await listed(h, h.cashierId)).rejected.find((one) => one.refill === true);
  const refill = await readRefill(h.db as never, h.cashierId, row!.opId, noTicket, Date.now());
  if (refill?.kind !== 'sale') throw new Error('expected a sale');
  expect(refill.cart).toMatchObject({
    saleId,
    customer: null,
    lines: [{ itemId, name: 'Softcase', qty: 2 }],
    bon: null,
    discount: null,
  });
  // The device reads the cart back as one of its own.
  expect(parseSalesDraft({ current: refill.cart, held: [] })?.current).toEqual(refill.cart);
});

test.each([
  { name: 'with its DP again', downPayment: 150_000, left: [] },
  { name: 'without its DP, which was taken', downPayment: 0, left: [MONEY_OP.paymentReceived] },
])('saving the form $name settles the step, nothing later', async ({ downPayment, left }) => {
  fixture = await bootFixture();
  await enrolledDevice(fixture);
  await seedTwoUsers(fixture, undefined, [
    ...Object.values(REPAIR_PERMISSION),
    ...Object.values(MONEY_PERMISSION),
  ]);
  const { app, userId, tenantId, storeId, deviceId } = fixture;
  const runtime = runtimeFor(app);
  await runtime.evaluator.prime();
  const home = { tenantId, storeId, deviceId };
  const port = bindModulePort(repairModule, runtime.moduleRuntimeFor(home), { ...home, userId });
  h = await openRepairScreenHarness(7104);
  const input = { ...intake(h), downPayment: 200_000 } as OpenTicketInput;
  const { ticketId } = await port.run('openTicket', input);
  // A later change to the same servisan, refused as well: it was not in the form.
  await port.run('setCustomerWaiting', { ticketId, waiting: true });
  const refusedOps = await app.db.db
    .selectFrom('operations')
    .select(['id', 'type'])
    .where('syncStatus', '=', 'local')
    .where('type', '!=', 'auth.device_enrolled')
    .orderBy('seq')
    .execute();
  for (const op of refusedOps) {
    await markSyncResult(app.db.db as never, {
      id: op.id!,
      currentStatus: 'local',
      event: { kind: 'rejected', rejectionCode: 'RULE_VIOLATED', rejectionReason: 'x' },
    });
  }
  for (const table of ['repairTickets', 'repairCustomers', 'moneyEntries'] as const) {
    await app.db.db.deleteFrom(table).execute();
  }

  await port.run('openTicket', { ...input, ticketId, downPayment });

  const open = await app.db.db
    .selectFrom('operations')
    .select('type')
    .where('syncStatus', '=', 'rejected')
    .where('rejectionHandledAt', 'is', null)
    .orderBy('seq')
    .execute();
  expect(open.map(({ type }) => type)).toEqual([...left, REPAIR_OP.customerWaitingSet]);
});
