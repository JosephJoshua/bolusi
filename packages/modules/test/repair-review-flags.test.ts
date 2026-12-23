// What the server flags on a servisan for an owner beside the price list (owner decisions
// 2026-12-09): a priced servisan finished with no repair type, which the list never judged, and an
// accessory taken off intake's list, which the handover then no longer asks for. The server's checks
// call these on its own database; here they run on a device's, through the real commands.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';
import type { SignedOperation } from '@bolusi/schemas';

import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { readClaimPartsMissing, readPartsAfterCancel } from '../src/repair/below-list-flags.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';
import { eventNote } from '../src/repair/labels.js';
import { accessoriesRemoved, pricedWithoutRepairType } from '../src/repair/rules.js';
import { demoRepairRuntime } from '../src/repair/demo.js';
import { INVENTORY_PERMISSION } from '../src/inventory/constants.js';

import {
  ORIGINAL_PARTS,
  intake,
  openRepairHarness,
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

async function harness(seed: number): Promise<RepairHarness> {
  const h = await openRepairHarness(seed);
  open.push(h);
  return h;
}

async function lastOp(h: RepairHarness, type: string): Promise<SignedOperation> {
  return (await h.ownOps()).filter((op) => op.type === type).at(-1)!;
}

describe('a priced servisan finished with no repair type', () => {
  async function finish(h: RepairHarness, overrides: Record<string, unknown>): Promise<boolean> {
    const { ticketId } = (await h.run('openTicket', intake(h, overrides), h.cashierId)) as {
      ticketId: string;
    };
    await h.run('startWork', { ticketId, beforePhotos: [h.photo(20)] }, h.technicianId);
    await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(21)] }, h.technicianId);
    return pricedWithoutRepairType(h.db as never, await lastOp(h, 'repair.marked_repaired'));
  }

  test('is flagged at Selesai', async () => {
    expect(await finish(await harness(9201), {})).toBe(true);
  });

  test('is not when it names a repair type, or has no price yet', async () => {
    const h = await harness(9202);
    expect(await finish(h, { repairTypes: ['screen'], grades: ORIGINAL_PARTS })).toBe(false);
    expect(
      await finish(h, { quoteLines: [{ kind: 'part', description: 'Cek dulu', amount: 0 }] }),
    ).toBe(false);
  });
});

describe('an accessory taken off a servisan', () => {
  async function corrected(h: RepairHarness, peripherals: { item: string; label: null }[]) {
    const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as {
      ticketId: string;
    };
    await h.run(
      'correctTicketDetails',
      { ticketId, peripherals, reason: 'Dibawa pulang' },
      h.cashierId,
    );
    const op = await lastOp(h, 'repair.ticket_details_corrected');
    const t = (await h.query('getTicket', { ticketId }, h.cashierId)).rows[0] as {
      events: { id: string; detail: Record<string, unknown> }[];
    };
    const event = t.events.find((row) => row.id === op.id)!;
    return { flagged: await accessoriesRemoved(h.db as never, op), note: eventNote(event.detail) };
  }

  test('is flagged, and its history names what was removed', async () => {
    const h = await harness(9203);
    const { flagged, note } = await corrected(h, [{ item: 'case', label: null }]);
    expect(flagged).toBe(true);
    expect(note).toContain('Kelengkapan dihapus: Charger');
  });

  test('is not when an accessory is only added', async () => {
    const h = await harness(9204);
    const { flagged } = await corrected(h, [
      { item: 'charger', label: null },
      { item: 'case', label: null },
      { item: 'box', label: null },
    ]);
    expect(flagged).toBe(false);
  });
});

describe('flags about parts', () => {
  test('are left out for someone who may not see the stock, not failing their whole page', async () => {
    const demo = demoRepairRuntime();
    const inventory = {
      ...demo.inventory!,
      hasPermission: (permission: string) =>
        permission !== INVENTORY_PERMISSION.read && demo.inventory!.hasPermission(permission),
      query: () => Promise.reject(new Error('PERMISSION_DENIED')),
    } as unknown as typeof demo.inventory;
    const flag = {
      id: 'c1',
      entityId: (await demo.query('listTickets', {})).rows[0]!.id,
      authors: [],
    };
    const conflicts = {
      ...demo.conflicts!,
      hasPermission: () => true,
      query: () => Promise.resolve({ rows: [flag], nextCursor: null }),
    } as unknown as typeof demo.conflicts;
    for (const read of [readPartsAfterCancel, readClaimPartsMissing]) {
      expect(await read({ ...demo, inventory }, conflicts)).toBeNull();
    }
  });
});
