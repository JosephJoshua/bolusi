// Servis di luar: the phone leaves for someone else to repair and comes back. It stays this
// store's servisan, but nothing done to the phone itself can be recorded until it is here again.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { refusalKeyOf } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';

import { attentionGroups, readAttention } from '../src/repair/attention.js';
import { REPAIR_OP, SENT_OUT_PHOTO_PREFIX } from '../src/repair/constants.js';
import {
  arrangeTicketActions,
  boardFilter,
  boardSort,
  repairAbilities,
  takeableFilter,
  ticketActions,
  ticketStatus,
  type BoardView,
} from '../src/repair/flows.js';
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { historyEntry, outsideFact, outsideLine } from '../src/repair/labels.js';
import type { OutsideJobMoney } from '../src/repair/outside-jobs.js';
import type { RepairRuntime } from '../src/repair/runtime.js';
import type { TicketDetailRow } from '../src/repair/queries.js';

import { judgedStore } from './support/judged-store.js';
import {
  intake,
  openRepairHarness,
  paidHandover,
  type RepairHarness,
} from './support/repair-harness.js';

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

async function opened(h: RepairHarness): Promise<string> {
  const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as { ticketId: string };
  return ticketId;
}

async function ticketOf(h: RepairHarness, ticketId: string): Promise<TicketDetailRow> {
  return (await h.query('getTicket', { ticketId }, h.ownerId)).rows[0] as TicketDetailRow;
}

const send = (h: RepairHarness, ticketId: string, input: object = {}, by = h.cashierId) =>
  h.run('sendDeviceOut', { ticketId, to: 'Pak Budi', photo: h.photo(40), ...input }, by);
const back = (h: RepairHarness, ticketId: string, by = h.cashierId, note = '') =>
  h.run('takeDeviceBack', { ticketId, note }, by);

const refusal = (p: Promise<unknown>): Promise<string | null> =>
  p.then(
    () => 'accepted',
    (e: unknown) => refusalKeyOf(e),
  );

const board = async (h: RepairHarness, view: BoardView): Promise<string[]> =>
  (
    (
      await h.query(
        'listTickets',
        { filter: boardFilter(view, h.cashierId, 0), sort: boardSort(view) },
        h.cashierId,
      )
    ).rows as { id: string }[]
  ).map((row) => row.id);

describe('a phone sent to someone else to repair', () => {
  test('it says who has it and since when, and is out of the store until it is taken back', async () => {
    const h = await harness(6801);
    const ticketId = await opened(h);
    await send(h, ticketId, { phone: '0812-3456-7890', note: 'Ganti IC' });
    const out = await ticketOf(h, ticketId);
    expect(out).toMatchObject({
      outcome: 'in_repair',
      location: 'in_store',
      outTo: 'Pak Budi',
      workStarted: true,
    });
    expect(ticketStatus(out)).toBe('outside');
    expect(outsideLine(out, out.outAt!)).toBe('Di Pak Budi · hari ini');
    expect(outsideLine(out, out.outAt! + 3 * DAY)).toBe('Di Pak Budi · 3 hari');
    expect(outsideFact(out, out.outAt! + 3 * DAY)?.who).toBe('Pak Budi');
    expect(outsideFact(out, out.outAt! + 3 * DAY)?.lines.at(-1)).toBe('Ganti IC');
    const entry = historyEntry(out.events.at(-1)!);
    expect(entry.detail).toContain('Pak Budi');
    expect(entry.detail).toContain('Ganti IC');
    expect(out.photos.some((photo) => photo.slot.startsWith(SENT_OUT_PHOTO_PREFIX))).toBe(true);
    expect(await board(h, 'outside')).toEqual([ticketId]);
    // Cek HP counts the shelves, and it is not on them.
    expect(await board(h, 'inStore')).toEqual([]);

    await back(h, ticketId, h.technicianId, 'IC sudah diganti');
    const here = await ticketOf(h, ticketId);
    expect(here).toMatchObject({ outcome: 'in_repair', outAt: null, outTo: null, outPhone: null });
    expect(ticketStatus(here)).toBe('in_repair');
    expect(await board(h, 'outside')).toEqual([]);
    expect(await board(h, 'inStore')).toEqual([ticketId]);
    await h.run('claimTicket', { ticketId }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(41)] }, h.technicianId);
    await h.run('returnDevice', (await paidHandover(h, ticketId)) as never, h.cashierId);
    expect((await ticketOf(h, ticketId)).location).toBe('returned');
  });

  test('nothing is recorded on a phone that is not here, but the paperwork goes on', async () => {
    const h = await harness(6802);
    const ticketId = await opened(h);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
    await send(h, ticketId, {}, h.technicianId);
    const tech = h.technicianId;
    const steps: readonly [string, () => Promise<unknown>][] = [
      ['again', () => send(h, ticketId)],
      ['take over', () => h.run('claimTicket', { ticketId }, h.technician2Id)],
      ['pause', () => h.run('markWaitingForParts', { ticketId, note: '' }, tech)],
      ['finish', () => h.run('markRepaired', { ticketId, afterPhotos: [h.photo(2)] }, tech)],
      [
        'give up',
        () => h.run('markUnrepairable', { ticketId, photos: [h.photo(3)], reason: 'board' }, tech),
      ],
      [
        'cancel',
        () => h.run('cancelTicket', { ticketId, reason: 'Batal', fee: 0 }, h.storeOwnerId),
      ],
      [
        'hand over',
        async () => h.run('returnDevice', (await paidHandover(h, ticketId)) as never, h.cashierId),
      ],
    ];
    for (const [name, step] of steps) {
      expect(await refusal(step()), name).toBe('repair.refusal.outside');
    }
    await h.run('recordDownPayment', { ticketId, amount: 50_000 }, h.cashierId);
    await h.run('assignTechnician', { ticketId, technicianId: h.technician2Id }, h.cashierId);
    await h.run('markDeviceLost', { ticketId, reason: 'Hilang di sana' }, h.storeOwnerId);
    const lost = await ticketOf(h, ticketId);
    expect(ticketStatus(lost)).toBe('lost');
    expect(await board(h, 'outside')).toEqual([]);
    expect(await refusal(back(h, ticketId))).toBe('repair.refusal.lost');
  });

  test('a phone out for repair that nobody holds is passed over by "Ambil servisan berikutnya"', async () => {
    const h = await harness(6821);
    const away = await opened(h);
    const here = await opened(h);
    await send(h, away);
    const next = async (): Promise<string[]> =>
      (
        (
          await h.query(
            'listTickets',
            { filter: takeableFilter(h.technicianId), sort: 'queue.asc' },
            h.technicianId,
          )
        ).rows as readonly { id: string }[]
      ).map((row) => row.id);
    expect(await next()).toEqual([here]);
    // It still waits for a technician, whom the counter may name meanwhile.
    expect(await board(h, 'unassigned')).toEqual(expect.arrayContaining([away, here]));
    await back(h, away);
    expect(await next()).toEqual(expect.arrayContaining([away, here]));
  });

  test('sent by the counter or the technician who holds it, taken back by whoever is in the store', async () => {
    const h = await harness(6803);
    const ticketId = await opened(h);
    expect(await refusal(back(h, ticketId))).toBe('repair.refusal.notOutside');
    await expect(send(h, ticketId, {}, h.zeroUserId)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    // Nobody holds it, so the technician who sends it out keeps it.
    await send(h, ticketId, { takes: true }, h.technicianId);
    expect((await ticketOf(h, ticketId)).technicianId).toBe(h.technicianId);
    await expect(back(h, ticketId, h.zeroUserId)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await back(h, ticketId, h.technician2Id);
    expect(await refusal(send(h, ticketId, {}, h.technician2Id))).toBe(
      'repair.refusal.outsideNotYours',
    );
    // The counter does not take it by sending it.
    await send(h, ticketId, { takes: true });
    expect((await ticketOf(h, ticketId)).technicianId).toBe(h.technicianId);
  });

  test('a finished phone or a cancelled one has nothing left to send out for', async () => {
    const h = await harness(6804);
    const done = await opened(h);
    await h.run('startWork', { ticketId: done, beforePhotos: [h.photo(1)] }, h.technicianId);
    await h.run('markRepaired', { ticketId: done, afterPhotos: [h.photo(2)] }, h.technicianId);
    expect(await refusal(send(h, done))).not.toBe('accepted');
    const gone = await opened(h);
    await h.run('cancelTicket', { ticketId: gone, reason: 'Batal', fee: 0 }, h.storeOwnerId);
    expect(await refusal(send(h, gone))).toBe('repair.refusal.cancelled');
    await expect(send(h, await opened(h), { to: '  ' })).rejects.toThrow();
  });

  test('once started elsewhere it costs what a started repair costs to cancel', async () => {
    const h = await harness(6805);
    await h.run(
      'setCancelFees',
      { beforeWork: 10_000, afterWork: 50_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const ticketId = await opened(h);
    await send(h, ticketId);
    await back(h, ticketId);
    await h.run('cancelTicket', { ticketId, reason: 'Batal', fee: 50_000 }, h.storeOwnerId);
    expect((await ticketOf(h, ticketId)).cancelStandardFee).toBe(50_000);
  });

  test('it is on nobody’s bench, and the names used before are offered, the latest first', async () => {
    const h = await harness(6806);
    const loads = async () => (await h.query('technicianLoads', {}, h.cashierId)).rows;
    const names = async () => (await h.query('outsideTechnicians', {}, h.cashierId)).rows;
    expect(await names()).toEqual([]);
    const ticketId = await opened(h);
    await h.run('claimTicket', { ticketId }, h.technicianId);
    expect(await loads()).toHaveLength(1);
    await send(h, ticketId, { phone: '081234567890' });
    expect(await loads()).toEqual([]);
    await back(h, ticketId);
    await send(h, ticketId, { to: 'Sinar Cell' });
    await back(h, ticketId);
    await send(h, ticketId, { to: 'pak budi' });
    expect(await names()).toEqual([
      { name: 'pak budi', phone: '081234567890' },
      { name: 'Sinar Cell', phone: null },
    ]);
  });

  test('Perlu dicek counts it only once it is out longer than a servisan may take', async () => {
    const h = await harness(6808);
    await send(h, await opened(h));
    const rt = {
      userId: h.cashierId,
      hasPermission: (id: string) => h.hasPermission(h.cashierId, id),
      limitOf: () => 0,
      colleagueHasPermission: (who: string, id: string) => h.hasPermission(who, id),
      query: (name: string, input: unknown) => h.query(name as never, input, h.cashierId),
      approvals: { hasPermission: () => false },
      money: { hasPermission: () => false },
    } as unknown as RepairRuntime;
    expect((await readAttention(rt, h.now())).outside).toBe(0);
    expect((await readAttention(rt, h.now() + 4 * DAY)).outside).toBe(1);
  });

  test('the screen puts taking it back first, and offers no work on it meanwhile', async () => {
    const h = await harness(6807);
    const ticketId = await opened(h);
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
    const layout = async (userId: string) => {
      const row = await ticketOf(h, ticketId);
      const can = repairAbilities((id) => h.hasPermission(userId, id));
      return arrangeTicketActions(ticketActions(row, can, userId, h.now()), row, userId);
    };
    expect((await layout(h.technicianId)).more).toContain('sendOut');
    expect((await layout(h.technician2Id)).more).not.toContain('sendOut');
    await send(h, ticketId);
    for (const userId of [h.technicianId, h.technician2Id, h.cashierId, h.storeOwnerId]) {
      const { next, alternative, more } = await layout(userId);
      expect(next).toBe('takeBack');
      for (const action of ['sendOut', 'markRepaired', 'markUnrepairable', 'claim'] as const) {
        expect([alternative, ...more]).not.toContain(action);
      }
    }
  });
});

describe('two devices record the same return without hearing each other', () => {
  /** One phone out, known to both devices. */
  const outOnBoth = async (seed: number) => {
    const store = await judgedStore(seed, open);
    const { first, second, push, pull } = store;
    await second.money(
      'moveCash',
      { kind: 'float', amount: 1_000_000, reason: 'Modal' },
      second.storeOwnerId,
    );
    const ticketId = await opened(first);
    await send(first, ticketId);
    await push(first);
    await push(second);
    await pull(second);
    return { ...store, ticketId };
  };
  const pay = async (h: RepairHarness, ticketId: string, amount: number) => {
    const [job] = (await ticketOf(h, ticketId)).outsideJobs;
    await h.money(
      'moveCash',
      {
        kind: 'expense',
        amount,
        reason: 'Servis luar Pak Budi',
        receipt: h.photo(950),
        outsideJob: job!.id,
      },
      h.cashierId,
    );
  };

  test('the cash paid with the second is kept, on one repair that is owed once', async () => {
    const { first, second, server, other, push, pull, refused, ticketId } = await outOnBoth(6831);
    await back(first, ticketId, first.technicianId);
    await second.run('takeDeviceBack', { ticketId, note: '', price: 200_000 }, second.cashierId);
    await pay(second, ticketId, 200_000);
    await push(first);
    await push(second, true);
    await pull(first);
    await pull(second);
    await pull(other);
    expect(refused).toEqual([]);
    for (const h of [first, second, server, other]) {
      const ticket = await ticketOf(h, ticketId);
      expect(ticket.outAt).toBeNull();
      expect(ticket.outsideJobs).toMatchObject([{ technician: 'Pak Budi', price: 200_000 }]);
      expect((await h.query('outsideJobs', { ticketId }, h.cashierId)).rows).toMatchObject([
        { price: 200_000, paid: 200_000, stage: 'settled' },
      ]);
      // Kas opens the servisan from the cost, though the repair's row is under the other return.
      const costs = await h.db
        .selectFrom('moneyEntries' as never)
        .select('id' as never)
        .where('kind' as never, '=', 'cash_moved' as never)
        .where('relatedEntryId' as never, 'is not', null as never)
        .execute();
      const entryIds = (costs as unknown as { id: string }[]).map((row) => row.id);
      expect((await h.query('outsidePayments', { entryIds }, h.cashierId)).rows).toMatchObject([
        { ticketId, technician: 'Pak Budi' },
      ]);
    }
    const [drawer] = (await server.moneyQuery('cashDrawer', {}, server.cashierId)).rows;
    expect(drawer).toMatchObject({ expected: 800_000 });
    // A price that names either return is about the same repair, and the phone can go out again.
    const both = (await ticketOf(first, ticketId)).events.filter(
      (event) => event.kind === REPAIR_OP.deviceCameBack,
    );
    for (const [n, { id }] of both.entries()) {
      await first.run(
        'priceOutsideJob',
        { ticketId, jobId: id, price: 210_000 + n },
        first.cashierId,
      );
      expect((await ticketOf(first, ticketId)).outsideJobs).toMatchObject([{ price: 210_000 + n }]);
    }
    await send(first, ticketId, { to: 'Sinar Cell' });
    expect((await ticketOf(first, ticketId)).outTo).toBe('Sinar Cell');
  });

  test('both paid: Perlu dicek shows what went out too much', async () => {
    const { first, second, server, push, refused, ticketId } = await outOnBoth(6841);
    await first.money(
      'moveCash',
      { kind: 'float', amount: 1_000_000, reason: 'Modal' },
      first.storeOwnerId,
    );
    for (const h of [first, second]) {
      await h.run('takeDeviceBack', { ticketId, note: '', price: 200_000 }, h.cashierId);
      await pay(h, ticketId, 200_000);
    }
    await push(first);
    await push(second, true);
    expect(refused).toEqual([]);
    expect((await server.query('outsideJobs', {}, server.cashierId)).rows).toMatchObject([
      { price: 200_000, paid: 400_000, stage: 'overpaid' },
    ]);
  });

  test('it stands after the phone went out again, which it does not bring back', async () => {
    const { first, second, server, push, refused, ticketId } = await outOnBoth(6851);
    await second.run('takeDeviceBack', { ticketId, note: '', price: 200_000 }, second.cashierId);
    await pay(second, ticketId, 200_000);
    await back(first, ticketId);
    await send(first, ticketId, { to: 'Sinar Cell' });
    await push(first);
    await push(second, true);
    expect(refused).toEqual([]);
    expect(await ticketOf(server, ticketId)).toMatchObject({
      outTo: 'Sinar Cell',
      outsideJobs: [{ price: 200_000 }],
    });
  });

  test('a second return is refused from a device that had heard of the first', async () => {
    const { first, second, push, refused, ticketId } = await outOnBoth(6861);
    await back(second, ticketId);
    await back(first, ticketId);
    await push(first);
    await push(second);
    expect(refused).toEqual([`${REPAIR_OP.deviceCameBack}:repair.refusal.notOutside`]);
  });

  test('what was paid for a phone the other recorded lost left the drawer all the same', async () => {
    const { first, second, server, push, refused, ticketId } = await outOnBoth(6881);
    await second.run('takeDeviceBack', { ticketId, note: '', price: 200_000 }, second.cashierId);
    await pay(second, ticketId, 200_000);
    await first.run('markDeviceLost', { ticketId, reason: 'Hilang' }, first.storeOwnerId);
    await push(first);
    await push(second, true);
    expect(refused).toEqual([]);
    expect(await ticketOf(server, ticketId)).toMatchObject({
      location: 'lost',
      outAt: null,
      outsideJobs: [{ technician: 'Pak Budi', price: 200_000 }],
    });
    const [drawer] = (await server.moneyQuery('cashDrawer', {}, server.cashierId)).rows;
    expect(drawer).toMatchObject({ expected: 800_000 });
  });

  test('a phone recorded lost is not taken back by a device that had heard so', async () => {
    const { first, second, push, refused, ticketId } = await outOnBoth(6891);
    await back(second, ticketId);
    await first.run('markDeviceLost', { ticketId, reason: 'Hilang' }, first.storeOwnerId);
    await push(first);
    await push(second);
    expect(refused).toEqual([`${REPAIR_OP.deviceCameBack}:repair.refusal.lost`]);
  });
});

test('the PC board’s Servis di luar table lists the phones out, the longest out first', async () => {
  const h = await harness(6871);
  const early = await opened(h);
  const late = await opened(h);
  await send(h, early);
  h.advance(DAY);
  await send(h, late);
  const { rows } = await h.query(
    'listTickets',
    { filter: { outside: true }, sort: 'outAt.asc', limit: 50, offset: 0 },
    h.cashierId,
  );
  expect(rows.map((row) => row.id)).toEqual([early, late]);
});

describe('what an outside technician asks, and paying them', () => {
  /** A phone back from "Pak Budi", at the price said then; with its job. */
  const came = async (h: RepairHarness, price: number | null) => {
    const ticketId = await opened(h);
    await send(h, ticketId);
    await h.run('takeDeviceBack', { ticketId, note: '', price }, h.cashierId);
    return { ticketId, jobId: (await ticketOf(h, ticketId)).outsideJobs[0]!.id };
  };
  let receipt = 900;
  const pay = async (h: RepairHarness, outsideJob: string, amount: number, by = h.cashierId) =>
    (
      (await h.money(
        'moveCash',
        {
          kind: 'expense',
          amount,
          reason: 'Servis luar Pak Budi',
          receipt: h.photo((receipt += 1)),
          outsideJob,
        },
        by,
      )) as { entryId: string }
    ).entryId;
  const standing = async (h: RepairHarness, ticketId: string | null = null) =>
    (await h.query('outsideJobs', { ticketId }, h.cashierId)).rows as unknown as OutsideJobMoney[];
  const float = (h: RepairHarness) =>
    h.money('moveCash', { kind: 'float', amount: 2_000_000, reason: 'Modal' }, h.storeOwnerId);

  test('a price said when it comes back is owed until store costs that name it cover it', async () => {
    const h = await harness(6821);
    await float(h);
    const { ticketId, jobId } = await came(h, 150_000);
    expect(await standing(h)).toMatchObject([
      { id: jobId, ticketId, technician: 'Pak Budi', price: 150_000, paid: 0, stage: 'owed' },
    ]);
    await pay(h, jobId, 100_000);
    expect(await standing(h)).toMatchObject([{ paid: 100_000, stage: 'owed' }]);
    const last = await pay(h, jobId, 50_000);
    expect(await standing(h)).toEqual([]);
    expect(await standing(h, ticketId)).toMatchObject([{ paid: 150_000, stage: 'settled' }]);
    // Kas finds the servisan each cost was for.
    expect((await h.query('outsidePayments', { entryIds: [last] }, h.cashierId)).rows).toEqual([
      {
        entryId: last,
        technician: 'Pak Budi',
        ticketId,
        ticketNumber: (await ticketOf(h, ticketId)).ticketNumber,
      },
    ]);
    // The money left the drawer as any store cost does.
    const [drawer] = (await h.moneyQuery('cashDrawer', {}, h.cashierId)).rows;
    expect(drawer).toMatchObject({ expected: 1_850_000 });
    // A cost cancelled in Kas is owed again.
    await h.money('voidCashMove', { entryId: last, reason: 'Salah' }, h.storeOwnerId);
    expect(await standing(h)).toMatchObject([{ paid: 100_000, stage: 'owed' }]);
  });

  test('a price not known yet waits to be filled in, free owes nothing, and too much stays seen', async () => {
    const h = await harness(6822);
    await float(h);
    expect(await standing(h, (await came(h, 0)).ticketId)).toMatchObject([{ stage: 'settled' }]);
    const { ticketId, jobId } = await came(h, null);
    expect(await standing(h)).toMatchObject([{ id: jobId, price: null, stage: 'unpriced' }]);
    await h.run('priceOutsideJob', { ticketId, jobId, price: 80_000 }, h.technicianId);
    await pay(h, jobId, 80_000);
    await h.run('priceOutsideJob', { ticketId, jobId, price: 60_000 }, h.cashierId);
    expect(await standing(h)).toMatchObject([{ price: 60_000, paid: 80_000, stage: 'overpaid' }]);
    const said = (await ticketOf(h, ticketId)).events.filter(
      (event) => event.kind === REPAIR_OP.outsidePriced,
    );
    expect(said).toHaveLength(2);
  });

  test('each trip has its own price, and a price names a trip of that servisan', async () => {
    const h = await harness(6823);
    const { ticketId, jobId } = await came(h, 10_000);
    await send(h, ticketId, { to: 'Sinar Cell' });
    await h.run('takeDeviceBack', { ticketId, note: '', price: 20_000 }, h.cashierId);
    expect((await ticketOf(h, ticketId)).outsideJobs).toMatchObject([
      { technician: 'Pak Budi', price: 10_000 },
      { technician: 'Sinar Cell', price: 20_000 },
    ]);
    const other = await opened(h);
    expect(
      await refusal(
        h.run('priceOutsideJob', { ticketId: other, jobId, price: 5_000 }, h.cashierId),
      ),
    ).toBe('repair.refusal.outsideJobNotFound');
    await expect(
      h.run('priceOutsideJob', { ticketId, jobId, price: -1 }, h.cashierId),
    ).rejects.toThrow();
  });

  test('the counter or its technician says the price; nobody else', async () => {
    const h = await harness(6824);
    const { ticketId, jobId } = await came(h, null);
    await h.run('claimTicket', { ticketId }, h.technicianId);
    const price = (by: string) => h.run('priceOutsideJob', { ticketId, jobId, price: 5_000 }, by);
    expect(await refusal(price(h.technician2Id))).toBe('repair.refusal.outsideNotYours');
    await expect(price(h.zeroUserId)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    await price(h.technicianId);
    expect((await ticketOf(h, ticketId)).outsideJobs[0]!.price).toBe(5_000);
  });

  test('a payment names a real repair, and only a store cost pays one', async () => {
    const h = await harness(6825);
    await float(h);
    const { jobId } = await came(h, 50_000);
    expect(await refusal(pay(h, h.photo(1).mediaId, 50_000))).toBe(
      'money.refusal.outsideJobNotFound',
    );
    // An altered app cannot tie money that is no cost to it, nor name someone who never had it.
    const paid = await pay(h, jobId, 50_000);
    const op = (await h.ownOps()).find((one) => one.entityId === paid)!;
    await expect(
      h.checkRule({
        ...op,
        entityId: h.photo(2).mediaId,
        payload: { ...(op.payload as object), outsideJob: h.photo(3).mediaId },
      } as typeof op),
    ).rejects.toThrow();
    const ticketId = await opened(h);
    await send(h, ticketId);
    const back = (await h.ownOps()).find((one) => one.type === REPAIR_OP.deviceCameBack)!;
    const forged = (from: string) =>
      h.checkRule({
        ...back,
        entityId: ticketId,
        payload: { note: '', from, price: 999_000 },
      } as typeof back);
    expect(await refusal(forged('Orang lain'))).toBe('repair.refusal.outsideOther');
    expect(await refusal(forged('Pak Budi'))).toBe('accepted');
  });

  test('its technician’s commission waits for the price, then is counted after it', async () => {
    const h = await harness(6826);
    await float(h);
    await h.pay('setStoreCommission', { commissionPercent: 50 }, h.storeOwnerId);
    const { ticketId, jobId } = await came(h, null);
    await h.run('claimTicket', { ticketId }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(41)] }, h.technicianId);
    await h.run('returnDevice', (await paidHandover(h, ticketId)) as never, h.cashierId);
    const earned = async () =>
      (
        (await h.payQuery('payPerson', { userId: h.technicianId, at: h.now() }, h.storeOwnerId))
          .rows[0] as unknown as {
          servisan: { revenue: number; partCost: number | null; commission: number | null }[];
        }
      ).servisan[0]!;
    expect(await earned()).toMatchObject({ partCost: null, commission: null });
    await h.run('priceOutsideJob', { ticketId, jobId, price: 40_000 }, h.cashierId);
    const after = await earned();
    expect(after.partCost).toBe(40_000);
    expect(after.commission).toBe((after.revenue - 40_000) / 2);
  });

  test('Perlu dicek lists what is left to price or pay, for whoever records store costs', async () => {
    const h = await harness(6827);
    const { jobId } = await came(h, 70_000);
    await came(h, 0);
    const read = async (records: boolean) => {
      const rt = {
        userId: h.cashierId,
        hasPermission: (id: string) => h.hasPermission(h.cashierId, id),
        limitOf: () => 0,
        colleagueHasPermission: (who: string, id: string) => h.hasPermission(who, id),
        query: (name: string, input: unknown) => h.query(name as never, input, h.cashierId),
        approvals: { hasPermission: () => false },
        money: {
          hasPermission: (id: string) =>
            records && (id === 'money.read' || id === 'money.move_cash' || id === 'money.receive'),
          query: () => Promise.resolve({ rows: [], nextCursor: null }),
        },
      } as unknown as RepairRuntime;
      return readAttention(rt, h.now());
    };
    expect((await read(false)).outsidePay).toBeNull();
    const seen = await read(true);
    expect(seen.outsidePay).toMatchObject([{ id: jobId, stage: 'owed' }]);
    const [group] = attentionGroups(seen, h.now()).filter((one) => one.section === 'outsidePay');
    expect(group!.items[0]!.line).toMatchObject({
      what: 'Belum bayar Pak Budi',
      value: 'Rp\u00A070.000',
    });
  });
});

test('two phones record a trip out and back in any order; every one ends where the server did', async () => {
  const a = await openRepairHarness(6811);
  const shared = {
    tenantId: a.tenantId,
    storeId: a.storeId,
    users: [a.cashierId, a.technicianId, a.technician2Id, a.zeroUserId, a.ownerId, a.storeOwnerId],
  };
  // The second phone's clock is about 17 minutes ahead, so what it signs folds last.
  const b = await openRepairHarness(6812, shared);
  const server = await openRepairHarness(6813, shared);
  const other = await openRepairHarness(6814, shared);
  open.push(a, b, server, other);

  const { ticketId } = (await b.run('openTicket', intake(b), b.cashierId)) as { ticketId: string };
  const intakeOps = await b.ownOps();
  let n = 0;
  for (const op of intakeOps) await a.deliverPulled(op, (n += 1));
  await send(b, ticketId);
  const sent = (await b.ownOps()).slice(intakeOps.length);
  for (const op of sent) await a.deliverPulled(op, (n += 1));
  // Signed on the phone running behind: it folds before the trip it ends, even before the intake.
  await back(a, ticketId);
  // Its price too, said on the same phone, over the none it came back with.
  const [trip] = (await a.ownOps()).filter((op) => op.type === REPAIR_OP.deviceCameBack);
  await a.run('priceOutsideJob', { ticketId, jobId: trip!.id, price: 45_000 }, a.cashierId);
  const returned = await a.ownOps();

  let arrived = 0;
  for (const op of [...intakeOps, ...sent, ...returned]) {
    await server.checkRule(op);
    await server.deliverPulled(op, (arrived += 1));
  }
  arrived = 0;
  for (const op of [...returned, ...sent, ...intakeOps]) {
    await other.deliverPulled(op, (arrived += 1));
  }
  for (const h of [server, other]) {
    const ticket = await ticketOf(h, ticketId);
    expect(ticket).toMatchObject({ outAt: null, outTo: null, outcome: 'in_repair' });
    expect(ticket.outsideJobs).toMatchObject([{ technician: 'Pak Budi', price: 45_000 }]);
    expect(ticket.events.map((event) => event.kind)).toEqual(
      expect.arrayContaining([REPAIR_OP.deviceSentOut, REPAIR_OP.deviceCameBack]),
    );
  }
});
