// Warranty claims through the real runtime: a new servisan that names the one it claims on, free
// while that one's warranty runs, an owner's call once it ended or when the customer pays, and
// never a claim on a claim. Also the counter's view of when a claim can start, and its intake.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { storeDayBounds } from '@bolusi/schemas';

import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import { readCustomerStatus } from '../src/repair/customer-status.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';

import { REPAIR_OP, REPAIR_PERMISSION } from '../src/repair/constants.js';
import { DEFAULT_INTAKE_OPTIONS, warrantyUntil } from '../src/repair/intake-options.js';
import {
  asksDownPayment,
  claimIntakeDraft,
  claimWarrantyEnded,
  intakeDownPayment,
  lockFilledFrom,
  stepProblems,
  toOpenTicketInput,
  withLock,
  warrantyClaimAction,
} from '../src/repair/flows.js';
import { encodeScreenLock } from '../src/repair/screen-lock.js';

import {
  intake,
  openRepairHarness,
  paidHandover,
  ORIGINAL_PARTS,
  type RepairHarness,
} from './support/repair-harness.js';
import { sampleTicket } from './support/repair-rows.js';

const DAY = 86_400_000;

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idCatalog, en: enCatalog });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

async function expectRefusal(p: Promise<unknown>, code: string, reason: string): Promise<void> {
  const err = await p.then(
    () => new Error(`expected ${code}, but the call resolved`),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe(code);
  expect(JSON.stringify(err)).toContain(reason);
}

async function ticket(h: RepairHarness, ticketId: string) {
  return (await h.query('getTicket', { ticketId }, h.cashierId)).rows[0];
}

/** A screen repair (30 days' warranty) that went home repaired. */
async function pickedUp(h: RepairHarness, repairTypes: string[] = ['screen']): Promise<string> {
  const ownershipVideo = repairTypes.includes('unlock') ? h.video(9) : null;
  const { ticketId } = (await h.run(
    'openTicket',
    intake(h, { repairTypes, ownershipVideo }),
    h.cashierId,
  )) as { ticketId: string };
  await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
  await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(2)] }, h.technicianId);
  await h.run('returnDevice', (await paidHandover(h, ticketId, {}, [3, 4])) as never, h.cashierId);
  return ticketId;
}

async function claim(
  h: RepairHarness,
  original: string,
  userId: string,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const row = await ticket(h, original);
  const { ticketId } = (await h.run(
    'openTicket',
    intake(h, {
      customer: { customerId: row.customerId },
      complaint: 'Layar berkedip lagi',
      quoteLines: [{ kind: 'labour', description: 'Klaim garansi', amount: 0 }],
      claimOf: original,
      ...overrides,
    }),
    userId,
  )) as { ticketId: string };
  return ticketId;
}

test('the first slip’s status page leads to the claim while it has the phone', async () => {
  const h = await harness(6231);
  const original = await pickedUp(h);
  const leadsTo = async () => {
    const where = { tenantId: h.tenantId, storeId: h.storeId, ticketId: original };
    const read = await readCustomerStatus(h.db as never, where, 'Bolusi', h.now());
    return read.kind === 'found' ? read.status.claimCode : read.kind;
  };
  expect(await leadsTo()).toBeNull();
  h.advance(5 * DAY);
  const claimId = await claim(h, original, h.cashierId);
  const { statusCode } = await ticket(h, claimId);
  expect(statusCode).toBeTypeOf('string');
  expect(await leadsTo()).toBe(statusCode);
  await h.run('startWork', { ticketId: claimId, beforePhotos: [h.photo(5)] }, h.technicianId);
  await h.run(
    'markRepaired',
    {
      ticketId: claimId,
      afterPhotos: [h.photo(6)],
      claimReason: { reason: 'work', part: null },
    },
    h.technicianId,
  );
  await h.run('returnDevice', (await paidHandover(h, claimId, {}, [7, 8])) as never, h.cashierId);
  expect(await leadsTo()).toBeNull();
});

describe('opening a claim', () => {
  test('the counter opens a free claim while the warranty runs; both servisan link to each other', async () => {
    const h = await harness(6201);
    const original = await pickedUp(h);
    h.advance(29 * DAY);
    const claimId = await claim(h, original, h.cashierId);

    const opened = await ticket(h, claimId);
    expect(opened.claimOfTicketId).toBe(original);
    expect(opened.claimOf).toMatchObject({ id: original, repairTypes: [{ item: 'screen' }] });
    expect(opened.repairTypes).toEqual([]);
    expect(opened.quoteTotal).toBe(0);
    expect((await ticket(h, original)).claims).toEqual([
      { id: claimId, ticketNumber: opened.ticketNumber, inStore: true },
    ]);
  });

  test('once the warranty ended only an owner opens one', async () => {
    const h = await harness(6202);
    const original = await pickedUp(h);
    h.advance(31 * DAY);
    await expectRefusal(claim(h, original, h.cashierId), 'PERMISSION_DENIED', 'warrantyEnded');
    await claim(h, original, h.storeOwnerId);
  });

  test('a servisan whose types carry no warranty has none to claim on, except by an owner', async () => {
    const h = await harness(6203);
    const original = await pickedUp(h, ['unlock']);
    await expectRefusal(claim(h, original, h.cashierId), 'PERMISSION_DENIED', 'warrantyEnded');
    await claim(h, original, h.ownerId);
  });

  test('charging for a claim is an owner’s call, even while the warranty runs', async () => {
    const h = await harness(6204);
    const original = await pickedUp(h);
    const charged = {
      quoteLines: [{ kind: 'labour', description: 'Ganti konektor', amount: 50_000 }],
    };
    await expectRefusal(
      claim(h, original, h.cashierId, charged),
      'PERMISSION_DENIED',
      'claimChargeOwnerOnly',
    );
    await claim(h, original, h.storeOwnerId, charged);
  });

  test('only on a phone that went home repaired, never on a claim, and never with its own types', async () => {
    const h = await harness(6205);
    const { ticketId: inStore } = (await h.run(
      'openTicket',
      intake(h, { repairTypes: ['screen'] }),
      h.cashierId,
    )) as { ticketId: string };
    await expectRefusal(claim(h, inStore, h.ownerId), 'VALIDATION_FAILED', 'claimNotReturned');

    const original = await pickedUp(h);
    await expectRefusal(
      claim(h, original, h.cashierId, { repairTypes: ['battery'] }),
      'VALIDATION_FAILED',
      'claimWithTypes',
    );
    const first = await claim(h, original, h.cashierId);
    // The phone is in the store for that claim: no second one until it has gone home.
    await expectRefusal(claim(h, original, h.ownerId), 'VALIDATION_FAILED', 'claimStillOpen');
    expect((await ticket(h, original)).claims).toEqual([
      expect.objectContaining({ id: first, inStore: true }),
    ]);
    await h.run('startWork', { ticketId: first, beforePhotos: [h.photo(5)] }, h.technicianId);
    await h.run(
      'markRepaired',
      { ticketId: first, afterPhotos: [h.photo(6)], claimReason: { reason: 'work', part: null } },
      h.technicianId,
    );
    await h.run('returnDevice', (await paidHandover(h, first, {}, [7, 8])) as never, h.cashierId);
    await expectRefusal(claim(h, first, h.ownerId), 'VALIDATION_FAILED', 'claimOfClaim');
    // A second claim names the first servisan again, under the same warranty.
    await claim(h, original, h.cashierId);
    expect((await ticket(h, original)).claims).toHaveLength(2);
  });
});

describe('whose phone, and when', () => {
  test('only for the same customer and phone, whoever asks', async () => {
    const h = await harness(6208);
    const original = await pickedUp(h);
    const other = (await h.run(
      'registerCustomer',
      { name: 'Paulus Mote', phone: '0812-1111-2222' },
      h.cashierId,
    )) as { customerId: string };
    await expectRefusal(
      claim(h, original, h.ownerId, { customer: { customerId: other.customerId } }),
      'VALIDATION_FAILED',
      'claimOtherPhone',
    );
    const otherPhone = {
      brand: 'Samsung',
      model: 'Galaxy A14',
      color: 'Hitam',
      imei: '350000000000006',
    };
    // Another IMEI is named as the reason, so the counter knows what to check.
    await expectRefusal(
      claim(h, original, h.ownerId, { device: otherPhone }),
      'VALIDATION_FAILED',
      'claimOtherImei',
    );
    // A phone whose IMEI was not written down can still be claimed on.
    const first = await claim(h, original, h.cashierId, { device: { ...otherPhone, imei: '' } });
    await h.run('startWork', { ticketId: first, beforePhotos: [h.photo(5)] }, h.technicianId);
    await h.run(
      'markRepaired',
      { ticketId: first, afterPhotos: [h.photo(6)], claimReason: { reason: 'work', part: null } },
      h.technicianId,
    );
    await h.run('returnDevice', (await paidHandover(h, first, {}, [7, 8])) as never, h.cashierId);
    // But not another model brought in under its number (PC exploratory QA, F6).
    await expectRefusal(
      claim(h, original, h.ownerId, {
        device: { brand: 'Apple', model: 'iPhone 15 Pro Max', color: 'Hitam', imei: '' },
      }),
      'VALIDATION_FAILED',
      'claimOtherPhone',
    );
    await expectRefusal(
      claim(h, original, h.ownerId, { device: { ...otherPhone, model: 'Galaxy A54', imei: '' } }),
      'VALIDATION_FAILED',
      'claimOtherPhone',
    );
    // The same phone written another way is the same phone.
    await claim(h, original, h.cashierId, {
      device: { ...otherPhone, brand: 'samsung', model: 'A14', imei: '' },
    });
  });

  test('a claim signed before the phone went home is not covered', async () => {
    const h = await harness(6209);
    const original = await pickedUp(h);
    // A phone clock set back past the pickup.
    h.advance(-DAY);
    await expectRefusal(claim(h, original, h.cashierId), 'PERMISSION_DENIED', 'warrantyEnded');
  });

  test('a free claim made within the warranty stands however late it reaches the server', async () => {
    const h = await harness(6211);
    const server = await openRepairHarness(6261, {
      tenantId: h.tenantId,
      storeId: h.storeId,
      users: [
        h.cashierId,
        h.technicianId,
        h.technician2Id,
        h.zeroUserId,
        h.ownerId,
        h.storeOwnerId,
      ],
    });
    open.push(server);
    const original = await pickedUp(h);
    const returnedAt = (await ticket(h, original)).returnedAt as number;
    // Signed on a phone clock a day after pickup, whenever it really was.
    h.advance(DAY);
    await claim(h, original, h.cashierId);
    const ops = await h.ownOps();
    const claimOp = [...ops].reverse().find((op) => op.type === REPAIR_OP.ticketOpened)!;
    expect(claimOp.type).toBe(REPAIR_OP.ticketOpened);
    let arrival = 0;
    for (const op of ops.slice(0, ops.indexOf(claimOp))) {
      await server.deliverPulled(op, (arrival += 1));
    }

    const cashier = (userId: string, permissionId: string) =>
      Promise.resolve(
        userId !== h.cashierId || permissionId !== REPAIR_PERMISSION.warrantyException,
      );
    const judge = (receivedAt?: number) =>
      server.checkRule(claimOp, undefined, {
        holdsPermission: cashier,
        ...(receivedAt === undefined ? {} : { receivedAt }),
      });
    // Judged by when it was made: one reaching the server after the warranty ended (the store
    // was offline) still stands, and the server flags it for the owner (repair/arrived-late.ts).
    await judge();
    await judge(returnedAt + 2 * DAY);
    await judge(returnedAt + 31 * DAY);
  });

  test('cancelling a claim costs nothing unless the owner sets a fee', async () => {
    const h = await harness(6210);
    await h.run(
      'setCancelFees',
      { beforeWork: 10_000, afterWork: 50_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const free = await claim(h, await pickedUp(h), h.cashierId);
    await h.run('cancelTicket', { ticketId: free, reason: 'Tidak jadi' }, h.storeOwnerId);
    expect((await ticket(h, free)).cancelFee).toBe(0);
    expect((await ticket(h, free)).cancelStandardFee).toBe(0);
  });
});

describe('a claim once open', () => {
  test('a price rise needs an owner; a technician may still propose one', async () => {
    const h = await harness(6206);
    const claimId = await claim(h, await pickedUp(h), h.cashierId);
    const rise = {
      ticketId: claimId,
      kind: 'part',
      description: 'Konektor LCD',
      amount: 75_000,
      reason: 'Konektor ikut rusak',
    };
    await expectRefusal(
      h.run('changeQuote', { ...rise, customerAgreed: true }, h.cashierId),
      'PERMISSION_DENIED',
      'claimChargeOwnerOnly',
    );
    await h.run('proposeQuoteChange', rise, h.technicianId);
    await h.run('changeQuote', { ...rise, customerAgreed: true }, h.storeOwnerId);
    expect((await ticket(h, claimId)).quoteTotal).toBe(75_000);
  });

  test('gets no repair types of its own', async () => {
    const h = await harness(6207);
    const claimId = await claim(h, await pickedUp(h), h.cashierId);
    await expectRefusal(
      h.run(
        'setRepairTypes',
        { ticketId: claimId, repairTypes: ['battery'], grades: ORIGINAL_PARTS },
        h.cashierId,
      ),
      'INVALID_TRANSITION',
      'claimWithTypes',
    );
  });
});

describe('the counter’s claim button and intake', () => {
  const returnedAt = Date.UTC(2026, 9, 1);
  const screen = { item: 'screen', label: null, warrantyDays: 30, needsVideo: false };
  const home = sampleTicket({
    outcome: 'repaired',
    location: 'returned',
    returnedAt,
    repairTypes: [screen],
  });
  const counter = { intake: true, warrantyException: false };
  const owner = { intake: true, warrantyException: true };

  test('free while the warranty runs, the owner’s after; never in the store or on a claim', () => {
    const until = warrantyUntil(home.repairTypes, returnedAt)!;
    expect(warrantyClaimAction(home, counter, until)).toBe('free');
    expect(warrantyClaimAction(home, counter, until + 1)).toBeNull();
    expect(warrantyClaimAction(home, owner, until + 1)).toBe('owner');
    expect(warrantyClaimAction({ ...home, location: 'in_store' }, owner, returnedAt)).toBeNull();
    expect(warrantyClaimAction({ ...home, outcome: 'cancelled' }, owner, returnedAt)).toBeNull();
    expect(warrantyClaimAction({ ...home, claimOfTicketId: 't0' }, owner, returnedAt)).toBeNull();
    const claimed = (inStore: boolean) => ({
      ...home,
      claims: [{ id: 'c1', ticketNumber: 'WPA-0002', inStore }],
    });
    expect(warrantyClaimAction(claimed(true), owner, returnedAt)).toBeNull();
    expect(warrantyClaimAction(claimed(false), counter, returnedAt)).toBe('free');
    expect(warrantyClaimAction(home, { intake: false, warrantyException: true }, returnedAt)).toBe(
      null,
    );
  });

  test('keeps the lock of the servisan it is on, to be asked about again', () => {
    const locked = {
      ...home,
      devicePasscode: encodeScreenLock({ kind: 'pattern', value: '1478' }),
    };
    const draft = claimIntakeDraft(locked, 'Klaim garansi');
    expect(draft.device).toMatchObject({ lockKind: 'pattern', passcode: '1478' });
    expect(lockFilledFrom(draft)).toBe(home.ticketNumber);
    expect(lockFilledFrom({ ...draft, ...withLock(draft, 'none', '') })).toBeNull();
    // One that wrote no lock down has nothing to ask about.
    expect(lockFilledFrom(claimIntakeDraft({ ...home, devicePasscode: null }, 'x'))).toBeNull();
  });

  test('a free claim takes no DP, and stays free with its line cleared', () => {
    const draft = { ...claimIntakeDraft(home, 'Klaim garansi'), downPayment: '50.000' };
    expect(asksDownPayment(draft)).toBe(false);
    expect(intakeDownPayment(draft)).toBe(0);
    const cleared = { ...draft, lines: [{ kind: 'labour' as const, description: '', amount: 0 }] };
    expect(stepProblems(cleared, 'price', DEFAULT_INTAKE_OPTIONS)).not.toContain('quoteLines');
    expect(
      toOpenTicketInput(cleared, DEFAULT_INTAKE_OPTIONS, returnedAt + DAY, [], 'cash').quoteLines,
    ).toMatchObject([{ kind: 'labour', amount: 0 }]);
    // A charge on it is paid like any other.
    const charged = {
      ...draft,
      lines: [{ kind: 'part' as const, description: 'Kaca', amount: 200_000 }],
    };
    expect(intakeDownPayment(charged)).toBe(50_000);
  });

  test('starts from the same customer and phone with a free line, and sends no types', () => {
    // The whole of the last day counts, until the store's midnight.
    const lastMoment = storeDayBounds(returnedAt + 30 * DAY).end - 1;
    const draft = claimIntakeDraft(home, 'Klaim garansi');
    expect(draft.customer).toEqual({
      kind: 'existing',
      customerId: home.customerId,
      name: home.customerName,
      phone: home.customerPhone,
    });
    expect(draft.device).toMatchObject({ brand: 'Samsung', model: 'Galaxy A15' });
    expect(draft.complaint).toBe('');
    expect(draft.claimOf).toEqual({
      ticketId: home.id,
      ticketNumber: home.ticketNumber,
      warrantyUntil: lastMoment,
      imei: home.deviceImei ?? '',
      lockAsked: false,
    });
    // Judged when shown: an intake kept past the warranty's last day says it ended.
    expect(claimWarrantyEnded(draft.claimOf!, lastMoment)).toBe(false);
    expect(claimWarrantyEnded(draft.claimOf!, lastMoment + 1)).toBe(true);
    const input = toOpenTicketInput(
      { ...draft, repairTypes: ['screen'] },
      DEFAULT_INTAKE_OPTIONS,
      returnedAt + DAY,
      [],
      'cash',
    );
    expect(input.claimOf).toBe(home.id);
    // The IMEI is the claimed phone's, whatever an old draft's device field says.
    const kept = toOpenTicketInput(
      {
        ...draft,
        claimOf: { ...draft.claimOf!, imei: '356789104455667' },
        device: { ...draft.device, imei: '350000000000001' },
      },
      DEFAULT_INTAKE_OPTIONS,
      returnedAt + DAY,
      [],
      'cash',
    );
    expect(kept.device.imei).toBe('356789104455667');
    expect(input.claimOf).toBe(home.id);
    expect(input.repairTypes).toEqual([]);
    expect(input.quoteLines).toEqual([{ kind: 'labour', description: 'Klaim garansi', amount: 0 }]);
  });
});
