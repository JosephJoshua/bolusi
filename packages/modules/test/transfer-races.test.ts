// Every pair of steps two offline devices can take on one Kiriman, at either store, from every
// situation it can be in (support/races.ts). The random walks in transfer-walk-model.test.ts go
// further than two steps apart, and take in Permintaan barang.
import { expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';

import { STOCK_PLACES } from '../src/inventory/constants.js';
import type { TransferDetailRow } from '../src/inventory/index.js';
import { stockByPart } from '../src/inventory/stock-sql.js';
import type { RepairHarness } from './support/repair-harness.js';
import { runRaces, type RaceStep } from './support/races.js';

const PIECES = 5;
const SENT = 3;
const OTHER_STORE = '01920000-0000-7000-8000-00000000b0b0';
const REASON = 'Pecah di jalan';

interface Sent {
  readonly transferId: string;
  readonly itemId: string;
}

async function start(h: RepairHarness): Promise<Sent> {
  const { itemId } = (await h.runInventory(
    'addItem',
    { name: 'LCD Redmi Note 10', code: null, fits: [] },
    h.ownerId,
  )) as { itemId: string };
  await h.runInventory('countStock', { counts: [{ itemId, counted: PIECES }] }, h.ownerId);
  const lines = [{ itemId, qty: SENT }];
  const { transferId } = (await h.runInventory(
    'sendTransfer',
    { toStoreId: OTHER_STORE, note: null, lines },
    h.ownerId,
  )) as { transferId: string };
  return { transferId, itemId };
}

const transferAt = async (h: RepairHarness, { transferId }: Sent): Promise<TransferDetailRow> =>
  (await h.queryInventory('getTransfer', { transferId }, h.ownerId)).rows[0] as TransferDetailRow;

const receive = (pieces: (left: number) => number): RaceStep<Sent> => ({
  atOther: true,
  run: async (h, sent) => {
    const line = (await transferAt(h, sent)).lines[0]!;
    const lines = [{ itemId: sent.itemId, qty: pieces(line.sent - line.arrived) }];
    return h.runInventory(
      'receiveTransfer',
      { transferId: sent.transferId, lines, note: null },
      h.ownerId,
    );
  },
});

const settle = (
  outcome: 'back' | 'lost' | 'arrived',
  pieces: (missing: number) => number,
): RaceStep<Sent> => ({
  run: async (h, sent) => {
    const { missing } = (await transferAt(h, sent)).lines[0]!;
    const lines = [{ itemId: sent.itemId, outcome, qty: Math.max(0, pieces(missing)) }];
    return h.runInventory(
      'settleTransfer',
      { transferId: sent.transferId, reason: REASON, lines },
      h.ownerId,
    );
  },
});

const STEPS: Readonly<Record<string, RaceStep<Sent>>> = {
  'receive one': receive(() => 1),
  'receive the rest': receive((left) => left),
  'void the last arrival': {
    atOther: true,
    run: async (h, sent) => {
      const arrival = (await transferAt(h, sent)).arrivals.find((each) => each.voidedAt === null);
      if (arrival === undefined) throw new DomainError('ENTITY_NOT_FOUND', {});
      return h.runInventory(
        'voidTransferArrival',
        { transferId: sent.transferId, arrivalId: arrival.id, reason: REASON },
        h.ownerId,
      );
    },
  },
  'break one that arrived': {
    atOther: true,
    dated: true,
    run: (h, { itemId }) =>
      h.runInventory('moveToRusak', { itemId, qty: 1, note: REASON, cause: 'store' }, h.ownerId),
  },
  cancel: {
    run: (h, { transferId }) =>
      h.runInventory('cancelTransfer', { transferId, reason: REASON }, h.ownerId),
  },
  'put one back': settle('back', () => 1),
  'put the rest back': settle('back', (missing) => missing),
  'write one off': settle('lost', () => 1),
  'write the rest off': settle('lost', (missing) => missing),
  'settle what is over': settle('arrived', (missing) => -missing),
};

/** The Kiriman as both stores read it. */
async function sharedBy(h: RepairHarness, sent: Sent) {
  const { stage, lines, arrivals } = await transferAt(h, sent);
  const line = lines[0]!;
  return {
    stage,
    arrivals: arrivals.filter((each) => each.voidedAt === null).length,
    sent: line.sent,
    arrived: line.arrived,
    back: line.back,
    lost: line.lost,
    found: line.found,
    late: line.arrivedLate,
    missing: line.missing,
  };
}

async function standing(h: RepairHarness, sent: Sent) {
  const pieces = async (storeId: string): Promise<number> => {
    const scope = { db: h.db as never, tenantId: h.tenantId, storeId };
    let sum = 0;
    for (const place of STOCK_PLACES) {
      const row = await stockByPart(scope, place, [sent.itemId]).executeTakeFirst();
      sum += Number(row?.onHand ?? 0);
    }
    return sum;
  };
  const [here, there] = [await pieces(h.storeId), await pieces(OTHER_STORE)];
  return { ...(await sharedBy(h, sent)), here, there };
}
type Standing = Awaited<ReturnType<typeof standing>>;

/** Situations that offer the same steps are tried once: what was settled and undone again is over. */
const situation = (s: Standing): string =>
  JSON.stringify([
    s.stage,
    s.arrivals > 0,
    s.arrived,
    s.missing,
    s.back > s.late,
    s.lost > s.found,
  ]);

function wrongWith(s: Standing): string[] {
  return [
    s.sent !== SENT ? `${s.sent} sent` : '',
    s.arrived < 0 || s.arrived > SENT ? `${s.arrived} of ${SENT} arrived` : '',
    s.here !== PIECES - SENT + s.back - s.late ? `the sender holds ${s.here}` : '',
    s.there !== s.arrived ? `the receiver holds ${s.there} of ${s.arrived}` : '',
    s.missing !== s.sent - s.arrived - s.back + s.late - s.lost + s.found
      ? `${s.missing} still to come`
      : '',
    s.late > s.back || s.found > s.lost ? 'more undone than was settled' : '',
  ].filter((each) => each !== '');
}

test(
  'whatever two offline devices do to a Kiriman, in any order, it ends the same and adds up',
  { timeout: 300_000 },
  async () => {
    const { situations, problems } = await runRaces({
      seed: 5201,
      otherStoreId: OTHER_STORE,
      start,
      steps: STEPS,
      standing,
      sharedBy,
      situation,
      wrongWith,
      tables: [
        'inventory_transfers',
        'inventory_transfer_lines',
        'inventory_transfer_arrivals',
        'inventory_transfer_arrival_lines',
        'inventory_transfer_settlements',
        'inventory_transfer_settlement_lines',
        'inventory_items',
        'inventory_movements',
      ],
    });
    expect(problems).toEqual([]);
    expect(situations).toBeGreaterThan(15);
  },
);
