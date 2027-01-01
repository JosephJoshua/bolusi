// "Beli + pasang sparepart" (owner decision 2027-01-01): the customer buys the sparepart from the
// store and pays a fee for fitting it, without a warranty. What the counter may charge, and what the
// technician earns.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';

import { commissionOf, installPercent } from '../src/pay/commission.js';
import {
  emptyIntakeDraft,
  stepProblems,
  toOpenTicketInput,
  type IntakeDraft,
  type QuoteLineDraft,
} from '../src/repair/flows.js';
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { registerRepairCatalog } from '../src/repair/i18n.js';
import {
  installPartsProblem,
  repricedParts,
  toggledRepairType,
  withRepairTypeToggled,
  withPart,
} from '../src/repair/install-job.js';
import { DEFAULT_INTAKE_OPTIONS, INSTALL_REPAIR_TYPE } from '../src/repair/intake-options.js';
import { installPartsUndercharged } from '../src/repair/rules.js';
import {
  intake,
  openRepairHarness,
  ORIGINAL_PARTS,
  paidHandover,
  type RepairHarness,
} from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idCatalog, en: enCatalog });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

const COST = 200_000;
const JUAL = 300_000;
const FEE = 50_000;
const INSTALL = { id: INSTALL_REPAIR_TYPE, label: null, warrantyDays: 0, needsVideo: false };

interface Shop {
  readonly h: RepairHarness;
  /** An LCD with a Jual price and five on the shelf, bought at COST. */
  readonly lcd: string;
}

async function addPart(h: RepairHarness, name: string, price: number | null): Promise<string> {
  const { itemId } = (await h.runInventory(
    'addItem',
    { name, code: null, fits: [] },
    h.ownerId,
  )) as { itemId: string };
  if (price !== null) await setJual(h, itemId, price);
  return itemId;
}

const setJual = (h: RepairHarness, itemId: string, price: number) =>
  h.sales('setPrices', { itemId, prices: [{ categoryId: h.tenantId, price }] }, h.ownerId);

async function stock(h: RepairHarness, itemId: string): Promise<void> {
  const { supplierId } = (await h.purchasing(
    'addSupplier',
    { name: `Pemasok ${itemId}`, phone: null, note: null },
    h.ownerId,
  )) as { supplierId: string };
  const { orderId } = (await h.purchasing(
    'draftOrder',
    { supplierId, note: null, lines: [{ itemId, qty: 5 }], place: true },
    h.ownerId,
  )) as { orderId: string };
  await h.purchasing(
    'receiveOrder',
    { orderId, lines: [{ itemId, qty: 5, unitCost: COST }] },
    h.ownerId,
  );
}

async function shop(seed: number): Promise<Shop> {
  const h = await openRepairHarness(seed);
  open.push(h);
  await h.money('moveCash', { kind: 'float', amount: 5_000_000, reason: 'Modal' }, h.cashierId);
  const items = [...DEFAULT_INTAKE_OPTIONS.repairTypes, INSTALL];
  await h.run('changeIntakeOptions', { list: 'repairTypes', items }, h.ownerId);
  const lcd = await addPart(h, 'LCD Galaxy A14', JUAL);
  await stock(h, lcd);
  return { h, lcd };
}

const part = (itemId: string | null, amount = JUAL) => ({
  kind: 'part',
  description: 'LCD Galaxy A14',
  amount,
  itemId,
});
const fee = (amount = FEE) => ({ kind: 'labour', description: 'Ongkos pasang', amount });

const take = async (
  h: RepairHarness,
  quoteLines: readonly object[],
  over: Record<string, unknown> = {},
  userId = h.cashierId,
) =>
  (await h.run(
    'openTicket',
    intake(h, { repairTypes: [INSTALL_REPAIR_TYPE], quoteLines, ...over }),
    userId,
  )) as { ticketId: string; ticketNumber: string };

async function expectRefusal(work: Promise<unknown>, reason: string): Promise<void> {
  const error = await work.then(
    () => new Error(`expected ${reason}, but the call resolved`),
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(DomainError);
  expect(refusalKeyOf(error as DomainError)).toBe(`repair.refusal.${reason}`);
}

/** Fitted by the technician with these parts; the change that finished it. */
async function fitted(
  h: RepairHarness,
  { ticketId, ticketNumber }: { ticketId: string; ticketNumber: string },
  parts: readonly string[],
) {
  await h.run('startWork', { ticketId, beforePhotos: [h.photo(20)] }, h.technicianId);
  for (const itemId of parts) {
    await h.runInventory(
      'takePart',
      { itemId, qty: 1, use: { kind: 'repair_ticket', id: ticketId, label: ticketNumber } },
      h.technicianId,
    );
  }
  await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(21)] }, h.technicianId);
  return (await h.ownOps()).filter((op) => op.type === 'repair.marked_repaired').at(-1)!;
}

const handOver = async (h: RepairHarness, ticketId: string) =>
  h.run('returnDevice', (await paidHandover(h, ticketId)) as never, h.cashierId);

const earned = async (h: RepairHarness) =>
  (await h.payQuery('payPerson', { userId: h.technicianId, at: h.now() }, h.ownerId)).rows[0]!;

describe('what the counter may charge', () => {
  test('the sparepart at its Jual price and the fee, without a warranty', async () => {
    const { h, lcd } = await shop(8801);
    const { ticketId } = await take(h, [part(lcd), fee()]);
    const ticket = (await h.query('getTicket', { ticketId }, h.cashierId)).rows[0]!;
    expect(ticket.quoteTotal).toBe(JUAL + FEE);
    expect(ticket.repairTypes).toMatchObject([{ item: INSTALL_REPAIR_TYPE, warrantyDays: 0 }]);
  });

  test('a sparepart is an item of Barang, at its Jual price or above', async () => {
    const { h, lcd } = await shop(8802);
    await expectRefusal(take(h, [fee()]), 'installPartNotPicked');
    await expectRefusal(take(h, [part(null), fee()]), 'installPartNotPicked');
    await expectRefusal(take(h, [part(h.storeId), fee()]), 'installPartNotPicked');
    await expectRefusal(take(h, [part(lcd, JUAL - 1), fee()]), 'installPartBelowPrice');
    await take(h, [part(lcd, JUAL + 50_000), fee()]);
    // One without a Jual price is priced by hand, and one still to be checked comes in at Rp 0.
    await take(h, [part(await addPart(h, 'Baterai A14', null), 10_000), fee()]);
    await take(h, [{ kind: 'labour', description: 'Cek dulu', amount: 0 }]);
    const noPrice = await addPart(h, 'Lem B-7000', null);
    await expectRefusal(take(h, [part(noPrice, 0), fee()]), 'installPartUnpriced');
  });

  test('a lower price is a discount, with the permission a discount asks', async () => {
    const { h, lcd } = await shop(8803);
    const lines = [part(lcd), { kind: 'discount', description: 'Diskon', amount: -20_000 }, fee()];
    await expectRefusal(take(h, lines), 'discountOwnerOnly');
    await take(h, lines, {}, h.ownerId);
  });

  test("it is held to the customer's own price category", async () => {
    const { h, lcd } = await shop(8804);
    const first = await take(h, [part(lcd), fee()]);
    const { customerId } = (await h.query('getTicket', { ticketId: first.ticketId }, h.cashierId))
      .rows[0]!;
    await h.sales(
      'setPriceCategories',
      {
        basis: null,
        umum: { name: 'Umum', bonLimit: 0 },
        others: [{ name: 'Reseller', bonLimit: 0 }],
      },
      h.ownerId,
    );
    const reseller = (await h.salesQuery('priceCategories', {}, h.ownerId)).rows.find(
      (row) => !row.isUmum,
    )!.id as string;
    await h.sales(
      'setPrices',
      { itemId: lcd, prices: [{ categoryId: reseller, price: 250_000 }] },
      h.ownerId,
    );
    await h.sales('setCustomerCategory', { customerId, categoryId: reseller }, h.ownerId);
    const customer = { customerId };
    await take(h, [part(lcd, 250_000), fee()], { customer });
    await expectRefusal(
      take(h, [part(lcd, 249_999), fee()], { customer }),
      'installPartBelowPrice',
    );
  });

  test('a price raised after the counter took it in offline is not held against it', async () => {
    const { h, lcd } = await shop(8805);
    h.advance(120_000);
    await setJual(h, lcd, JUAL + 100_000);
    await expectRefusal(take(h, [part(lcd), fee()]), 'installPartBelowPrice');
    h.advance(-60_000);
    await take(h, [part(lcd), fee()]);
  });

  test('it stands alone on its servisan, at intake and after', async () => {
    const { h, lcd } = await shop(8806);
    const types = [INSTALL_REPAIR_TYPE, 'chargingPort'];
    await expectRefusal(take(h, [part(lcd), fee()], { repairTypes: types }), 'installMixed');
    const { ticketId } = await take(h, [part(lcd), fee()]);
    await expectRefusal(
      h.run(
        'setRepairTypes',
        { ticketId, repairTypes: types, grades: ORIGINAL_PARTS },
        h.cashierId,
      ),
      'installMixed',
    );
    const offered = [INSTALL_REPAIR_TYPE, 'chargingPort'].map((item) => ({
      description: item,
      amount: 200_000,
      repairType: { item, grade: 'original' },
    }));
    const ordinary = await take(h, [fee(0)], { repairTypes: ['chargingPort'] });
    await expectRefusal(
      h.run('offerPriceChoices', { ticketId: ordinary.ticketId, choices: offered }, h.cashierId),
      'installMixed',
    );
  });

  test('its technician cannot turn a priced repair into one, or back', async () => {
    const { h } = await shop(8807);
    const change = (ticketId: string, type: string, userId: string) =>
      h.run('setRepairTypes', { ticketId, repairTypes: [type], grades: ORIGINAL_PARTS }, userId);
    const ordinary = await take(h, [fee(400_000)], { repairTypes: ['chargingPort'] });
    await h.run('claimTicket', { ticketId: ordinary.ticketId }, h.technicianId);
    await expectRefusal(
      change(ordinary.ticketId, INSTALL_REPAIR_TYPE, h.technicianId),
      'installSwitchNotYours',
    );
    await change(ordinary.ticketId, 'noPower', h.technicianId);
    await change(ordinary.ticketId, INSTALL_REPAIR_TYPE, h.cashierId);
    await expectRefusal(
      change(ordinary.ticketId, 'chargingPort', h.technicianId),
      'installSwitchNotYours',
    );
    await change(ordinary.ticketId, 'chargingPort', h.ownerId);
    // Nobody's share is counted on one without a price yet.
    const unpriced = await take(h, [{ kind: 'labour', description: 'Cek dulu', amount: 0 }]);
    await h.run('claimTicket', { ticketId: unpriced.ticketId }, h.technicianId);
    await change(unpriced.ticketId, 'chargingPort', h.technicianId);
  });
});

describe('parts taken that the customer was not charged for', () => {
  test('a dearer sparepart than the one sold is flagged, the one sold is not', async () => {
    const { h, lcd } = await shop(8811);
    const dearer = await addPart(h, 'LCD Galaxy A14 original', JUAL + 200_000);
    await stock(h, dearer);
    const right = await fitted(h, await take(h, [part(lcd), fee()]), [lcd]);
    expect(await installPartsUndercharged(h.db as never, right)).toBe(false);
    const wrong = await fitted(h, await take(h, [part(lcd), fee()]), [dearer]);
    expect(await installPartsUndercharged(h.db as never, wrong)).toBe(true);
    const twice = await fitted(h, await take(h, [part(lcd), fee()]), [lcd, lcd]);
    expect(await installPartsUndercharged(h.db as never, twice)).toBe(true);
  });

  test('a part hidden in the fee is flagged; an ordinary repair never is', async () => {
    const { h, lcd } = await shop(8812);
    const cheap = await addPart(h, 'Baut', 1_000);
    const hidden = await fitted(h, await take(h, [part(cheap, 1_000), fee(JUAL)]), [lcd]);
    expect(await installPartsUndercharged(h.db as never, hidden)).toBe(true);
    const ordinary = await fitted(
      h,
      await take(h, [fee(10_000)], { repairTypes: ['chargingPort'] }),
      [lcd],
    );
    expect(await installPartsUndercharged(h.db as never, ordinary)).toBe(false);
  });

  test('a part priced by hand counts at the Jual price it got since', async () => {
    const { h } = await shop(8814);
    const glue = await addPart(h, 'Lem B-7000', null);
    await stock(h, glue);
    const taken = await take(h, [part(glue, 10_000), fee()]);
    await setJual(h, glue, 40_000);
    const done = await fitted(h, taken, [glue]);
    expect(await installPartsUndercharged(h.db as never, done)).toBe(true);
  });

  test('a fitting still at Rp 0 waits for its price, not for the owner', async () => {
    const { h, lcd } = await shop(8815);
    const free = [{ kind: 'labour', description: 'Cek dulu', amount: 0 }];
    const done = await fitted(h, await take(h, free), [lcd]);
    expect(await installPartsUndercharged(h.db as never, done)).toBe(false);
  });

  test('a Jual price raised while the phone was here is not held against it', async () => {
    const { h, lcd } = await shop(8813);
    const taken = await take(h, [part(lcd), fee()]);
    await setJual(h, lcd, JUAL + 100_000);
    const done = await fitted(h, taken, [lcd]);
    expect(await installPartsUndercharged(h.db as never, done)).toBe(false);
  });
});

describe("the technician's share", () => {
  test('is its own percentage of the fee, whatever the part earned the store', async () => {
    const { h, lcd } = await shop(8821);
    await h.pay('setStoreCommission', { commissionPercent: 10 }, h.ownerId);
    await h.pay('setStoreInstallCommission', { commissionPercent: 60 }, h.ownerId);
    const taken = await take(h, [part(lcd), fee()]);
    await fitted(h, taken, [lcd]);
    await handOver(h, taken.ticketId);
    const { servisan, commission } = await earned(h);
    expect(servisan).toMatchObject([{ installFee: FEE, percent: 60, commission: 30_000 }]);
    expect(commission.owed).toBe(30_000);
  });

  test('is the ordinary percentage of the fee while none of its own is set', async () => {
    const { h, lcd } = await shop(8822);
    await h.pay('setStoreCommission', { commissionPercent: 10 }, h.ownerId);
    const taken = await take(h, [part(lcd), fee()]);
    await fitted(h, taken, [lcd]);
    await handOver(h, taken.ticketId);
    expect((await earned(h)).commission.owed).toBe(5_000);
  });

  test('counts at a store that pays for nothing else, and only for that work', async () => {
    const { h, lcd } = await shop(8823);
    await h.pay('setStoreInstallCommission', { commissionPercent: 50 }, h.ownerId);
    const installed = await take(h, [part(lcd), fee()]);
    await fitted(h, installed, [lcd]);
    await handOver(h, installed.ticketId);
    const ordinary = await take(h, [fee(400_000)], { repairTypes: ['chargingPort'] });
    await fitted(h, ordinary, []);
    await handOver(h, ordinary.ticketId);
    const { servisan, commission } = await earned(h);
    expect(servisan).toHaveLength(1);
    expect(commission.owed).toBe(25_000);
  });

  test('never exceeds its percentage of what the store made on the job', () => {
    const earning = { earnedAt: 0, revenue: 350_000, percent: 50 };
    expect(commissionOf(earning, 200_000, 50_000)).toBe(25_000);
    // The part written down as part of the fee: Rp 30.000 was made on it, not Rp 340.000.
    expect(commissionOf(earning, 320_000, 340_000)).toBe(15_000);
    expect(commissionOf(earning, 400_000, 50_000)).toBe(0);
    expect(commissionOf(earning, null, 50_000)).toBeNull();
  });

  test("its own percentage goes before the technician's, from the day it is set", () => {
    const rate = (at: number, percent: number | null) => ({ at, percent });
    const [store, own] = [[rate(0, 10)], [rate(0, 20)]];
    expect(installPercent([rate(5, 60)], store, own, 6)).toBe(60);
    expect(installPercent([rate(5, 60)], store, own, 4)).toBe(20);
    expect(installPercent([rate(5, 60), rate(8, null)], store, own, 9)).toBe(20);
    expect(installPercent([], [], own, 9)).toBeNull();
  });
});

describe('the draft', () => {
  const line = (over: Partial<QuoteLineDraft>): QuoteLineDraft => ({
    kind: 'part',
    description: 'LCD',
    amount: 0,
    ...over,
  });
  const LCD = { id: 'lcd', name: 'LCD' };

  test('picking it takes the other repairs out, and picking another takes it out', () => {
    expect(toggledRepairType(['screen', 'battery'], INSTALL_REPAIR_TYPE)).toEqual([
      INSTALL_REPAIR_TYPE,
    ]);
    expect(toggledRepairType([INSTALL_REPAIR_TYPE], 'screen')).toEqual(['screen']);
    expect(toggledRepairType(['screen'], 'battery')).toEqual(['screen', 'battery']);
    expect(toggledRepairType([INSTALL_REPAIR_TYPE], INSTALL_REPAIR_TYPE)).toEqual([]);
  });

  test('leaving it takes out what it sold, and nothing typed by hand', () => {
    const lines = [
      line({ amount: JUAL, part: { itemId: 'lcd', price: JUAL } }),
      line({ kind: 'discount', description: 'Diskon', amount: 10_000 }),
      line({ kind: 'labour', description: 'Ongkos pasang', amount: FEE }),
      line({ kind: 'labour', description: 'Bersihkan', amount: 5_000 }),
    ];
    const draft = { ...emptyIntakeDraft(), repairTypes: [INSTALL_REPAIR_TYPE], lines };
    expect(withRepairTypeToggled(draft, 'screen', 'Ongkos pasang')).toEqual({
      repairTypes: ['screen'],
      lines: [lines[3]],
    });
    const ordinary = { ...draft, repairTypes: ['battery'] };
    expect(withRepairTypeToggled(ordinary, 'screen', 'Ongkos pasang').lines).toBe(lines);
  });

  test('a picked sparepart brings its price and a line for the fee', () => {
    const picked = withPart([line({ description: '' })], LCD, 'Ongkos pasang');
    expect(picked).toEqual([
      line({ part: { itemId: 'lcd' } }),
      { kind: 'labour', description: 'Ongkos pasang', amount: 0 },
    ]);
    const priced = repricedParts(picked, new Map([['lcd', JUAL]]));
    expect(priced[0]).toEqual(line({ amount: JUAL, part: { itemId: 'lcd', price: JUAL } }));
    // Read again, nothing changes; for another customer an amount not typed by hand follows.
    expect(repricedParts(priced, new Map([['lcd', JUAL]]))).toBe(priced);
    expect(repricedParts(priced, new Map([['lcd', 250_000]]))[0]!.amount).toBe(250_000);
    const typed = priced.map((one) => (one.part ? { ...one, amount: 310_000 } : one));
    expect(repricedParts(typed, new Map([['lcd', 250_000]]))[0]!.amount).toBe(310_000);
  });

  test('a second sparepart goes after the first and its discount, with no second fee', () => {
    const first = line({ amount: JUAL, part: { itemId: 'lcd', price: JUAL } });
    const discount: QuoteLineDraft = { kind: 'discount', description: 'Diskon', amount: 10_000 };
    const labour: QuoteLineDraft = { kind: 'labour', description: 'Ongkos pasang', amount: FEE };
    const next = withPart([first, discount, labour], { id: 'lem', name: 'Lem' }, 'Ongkos pasang');
    expect(next.map((one) => one.description)).toEqual(['LCD', 'Diskon', 'Lem', 'Ongkos pasang']);
  });

  test('the price step asks for the sparepart, its price and the fee', () => {
    const draft = (lines: QuoteLineDraft[]): IntakeDraft => ({
      ...emptyIntakeDraft(),
      repairTypes: [INSTALL_REPAIR_TYPE],
      lines,
    });
    const problems = (lines: QuoteLineDraft[]) =>
      stepProblems(draft(lines), 'price', DEFAULT_INTAKE_OPTIONS);
    const labour: QuoteLineDraft = { kind: 'labour', description: 'Ongkos pasang', amount: FEE };
    const sold = line({ amount: JUAL, part: { itemId: 'lcd', price: JUAL } });
    expect(problems([labour])).toEqual(['installPart']);
    expect(problems([line({ amount: JUAL }), labour])).toEqual(['installPart']);
    expect(problems([{ ...sold, amount: JUAL - 1 }, labour])).toEqual(['belowList']);
    const again = line({ part: { itemId: 'lcd' } });
    expect(problems([{ ...sold, amount: JUAL - 1 }, again, labour])).toEqual(['belowList']);
    const unpriced = line({ part: { itemId: 'lem', price: null } });
    expect(problems([unpriced, labour])).toEqual(['installPartPrice']);
    expect(problems([sold])).toEqual(['installFee']);
    expect(problems([sold, labour])).toEqual([]);
    const input = toOpenTicketInput(draft([sold, labour]), DEFAULT_INTAKE_OPTIONS, 0, [], 'cash');
    expect(input.quoteLines).toMatchObject([{ itemId: 'lcd' }, { itemId: null }]);
  });

  test('a part that costs nothing in all still waits for its price', () => {
    expect(installPartsProblem([{ kind: 'part', amount: 0, itemId: null }], new Map())).toBeNull();
  });
});
