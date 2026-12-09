// "Catatan dari staf nonaktif" in the visual harnesses (PC demo, phone web gallery): one former
// cashier's changes from a store device, held in memory until the owner answers. NODE-SAFE.
import type { HeldWorkDecided, HeldWorkGroup } from '@bolusi/schemas';

import type { HeldWorkControls } from '../../bootstrap/staff.js';

const MINUTE = 60 * 1000;

/** The demo's held work, read relative to `now`; answering clears it until the page reloads. */
export function createDemoHeldWork(
  now: number,
  wait: () => Promise<void> = () => Promise.resolve(),
): HeldWorkControls {
  const leftAt = now - 26 * 60 * MINUTE;
  let groups: readonly HeldWorkGroup[] = [
    {
      deviceId: '00000000-0000-4000-8000-0000000000d1',
      deviceName: 'HP Kasir Depan',
      userId: '00000000-0000-4000-8000-0000000000a1',
      userName: 'Selfina Ayomi',
      storeId: '00000000-0000-4000-8000-0000000000c1',
      leftAt,
      changes: [
        change(1, 'repair.ticket_opened', 'repair_ticket', leftAt - 190 * MINUTE),
        change(2, 'inventory.item_taken', 'inventory_item', leftAt - 150 * MINUTE),
        change(3, 'repair.work_started', 'repair_ticket', leftAt - 140 * MINUTE),
        change(4, 'money.payment_received', 'money_payment', leftAt - 35 * MINUTE),
      ],
    },
  ];
  return {
    list: () => Promise.resolve(groups),
    decide: async (group, decision): Promise<HeldWorkDecided> => {
      await wait();
      const answered = groups.find(
        (g) =>
          g.deviceId === group.deviceId && g.userId === group.userId && g.storeId === group.storeId,
      );
      groups = groups.filter((g) => g !== answered);
      const count = answered?.changes.length ?? 0;
      return decision === 'accept'
        ? { accepted: count, declined: 0, refused: [] }
        : { accepted: 0, declined: count, refused: [] };
    },
  };
}

function change(
  n: number,
  type: string,
  entityType: string,
  at: number,
): HeldWorkGroup['changes'][number] {
  const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  return { id, type, entityType, entityId: id, at };
}
