import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_SYNONYMS } from '@bolusi/core';

import {
  intakeHints,
  NO_HINTS,
  type HintTicket,
  type IntakeHints,
} from '../src/repair/intake-hints.js';

import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const ticket = (complaint: string, types: readonly string[], charged: number): HintTicket => ({
  complaint,
  types: types.map((item) => ({ item, label: null })),
  charged,
});

describe('intakeHints', () => {
  it('counts what like servisan turned out to be, the most common first', () => {
    const hints = intakeHints(
      [
        ticket('Layar retak', ['screen'], 450_000),
        ticket('layar retak parah', ['screen'], 500_000),
        ticket('Layar retak', ['screen'], 400_000),
        ticket('Layar retak dan baterai boros', ['screen', 'battery'], 700_000),
        ticket('Layar retak, baterai kembung', ['screen', 'battery'], 650_000),
        ticket('Tidak dapat dicas', ['chargingPort'], 120_000),
      ],
      'layar retak',
    );
    expect(hints.servisan).toBe(5);
    expect(hints.rows).toEqual([
      // The usual price reads only servisan with that one repair: a mixed bill says nothing of it.
      { repairType: 'screen', label: null, count: 5, usual: 450_000 },
      { repairType: 'battery', label: null, count: 2, usual: null },
    ]);
  });

  it('says nothing from too few servisan or a repair seen once', () => {
    const two = [ticket('Mati total', ['noPower'], 150_000), ticket('Mati total', ['noPower'], 0)];
    expect(intakeHints(two, 'mati total')).toBe(NO_HINTS);
    const spread = [
      ticket('Mati total', ['noPower'], 150_000),
      ticket('Mati total', ['battery'], 180_000),
      ticket('Mati total', ['chargingPort'], 120_000),
    ];
    expect(intakeHints(spread, 'mati total')).toBe(NO_HINTS);
    expect(intakeHints(spread, '   ')).toBe(NO_HINTS);
  });

  it('takes the lower middle price and skips servisan that charged nothing', () => {
    const hints = intakeHints(
      [
        ticket('Mati total', ['noPower'], 200_000),
        ticket('Mati total', ['noPower'], 150_000),
        ticket('Mati total', ['noPower'], 0),
        ticket('Mati total', ['noPower'], 300_000),
        ticket('Mati total', ['noPower'], 175_000),
      ],
      'mati total',
    );
    expect(hints.rows).toEqual([{ repairType: 'noPower', label: null, count: 5, usual: 175_000 }]);
  });

  it('reads the shop words and a servisan with no repair recorded is left out', () => {
    const tickets = [
      ticket('Mati total', ['noPower'], 150_000),
      ticket('hp mati total', ['noPower'], 150_000),
      ticket('Mati total', ['noPower'], 150_000),
      ticket('Mati total', [], 0),
    ];
    const hints = intakeHints(tickets, 'matot', DEFAULT_SYNONYMS);
    expect(hints.servisan).toBe(3);
    expect(hints.rows[0]?.count).toBe(3);
  });
});

describe('the intake hints query', () => {
  const open: RepairHarness[] = [];
  afterEach(async () => {
    for (const h of open.splice(0)) await h.close();
  });

  it('reads this store’s repaired servisan of the same phone, however it was written', async () => {
    const h = await openRepairHarness(71);
    open.push(h);
    const take = async (
      model: string,
      complaint: string,
      repairTypes: string[],
      amount: number,
      repaired = true,
    ): Promise<void> => {
      const { ticketId } = (await h.run(
        'openTicket',
        intake(h, {
          device: { ...intake(h).device, brand: 'Samsung', model },
          complaint,
          repairTypes,
          quoteLines: [{ kind: 'part', description: 'Servis', amount }],
        }),
        h.cashierId,
      )) as { ticketId: string };
      if (!repaired) return;
      await h.run('startWork', { ticketId, beforePhotos: [h.photo(7)] }, h.technicianId);
      await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(8)] }, h.technicianId);
    };
    await take('Galaxy A14', 'Layar retak', ['screen'], 650_000);
    await take('A14', 'layar retak parah', ['screen'], 700_000);
    await take('Galaxy A14', 'Layar retak dan bergaris', ['screen'], 600_000);
    // Still on the bench: what it turns out to be is not known yet.
    await take('Galaxy A14', 'Layar retak', ['battery'], 150_000, false);
    // Another phone, and another complaint on this one.
    await take('Galaxy A54', 'Layar retak', ['screen'], 1_500_000);
    await take('Galaxy A14', 'Tidak dapat dicas', ['chargingPort'], 120_000);

    const ask = async (model: string, complaint: string): Promise<IntakeHints> =>
      (
        await h.query(
          'intakeHints',
          { brand: 'Samsung', model, complaint, now: h.now() },
          h.cashierId,
        )
      ).rows[0] as IntakeHints;
    expect(await ask('Galaxy A14', 'layar retak')).toEqual({
      servisan: 3,
      rows: [{ repairType: 'screen', label: null, count: 3, usual: 650_000 }],
    });
    expect((await ask('A14', 'Layar retak')).servisan).toBe(3);
    expect(await ask('Galaxy A54', 'layar retak')).toEqual(NO_HINTS);
    expect(await ask('Galaxy A14', '')).toEqual(NO_HINTS);
  });
});
