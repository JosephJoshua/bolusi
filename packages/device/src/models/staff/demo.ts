// The staff demos of the visual harnesses (PC demo, phone web gallery): "Catatan menunggu
// diterima", a former cashier's changes from a store device and a sale made on the counter before
// the owner moved its cashier to the bench, held in memory until the owner answers; and "Toko & Gudang", the business's stores, added and renamed in memory. NODE-SAFE.
import { StaffAdminError, type StoreName } from '@bolusi/core';
import type { HeldWorkDecided, HeldWorkGroup } from '@bolusi/schemas';

import type { HeldWorkControls, StaffControls } from '../../bootstrap/staff.js';

const MINUTE = 60 * 1000;

/** The demo's held work, read relative to `now`; answering clears it until the page reloads. */
export function createDemoHeldWork(
  now: number,
  wait: () => Promise<void> = () => Promise.resolve(),
): HeldWorkControls {
  const leftAt = now - 26 * 60 * MINUTE;
  const rolesChangedAt = now - 50 * MINUTE;
  let groups: readonly HeldWorkGroup[] = [
    {
      deviceId: '00000000-0000-4000-8000-0000000000d1',
      deviceName: 'HP Kasir Depan',
      userId: '00000000-0000-4000-8000-0000000000a1',
      userName: 'Selfina Ayomi',
      storeId: '00000000-0000-4000-8000-0000000000c1',
      leftAt,
      changes: [
        change(1, 'repair.ticket_opened', 'repair_ticket', leftAt - 190 * MINUTE, {
          subject: 'K7Q-0031',
        }),
        change(2, 'inventory.item_taken', 'inventory_item', leftAt - 150 * MINUTE, {
          subject: 'K7Q-0031',
          part: { name: 'LCD Samsung A14', qty: 1 },
        }),
        change(3, 'repair.work_started', 'repair_ticket', leftAt - 140 * MINUTE, {
          subject: 'K7Q-0031',
        }),
        change(4, 'money.payment_received', 'money_payment', leftAt - 35 * MINUTE, {
          subject: 'K7Q-0031',
          amount: 150_000,
        }),
        change(5, 'money.cash_moved', 'money_move', leftAt - 20 * MINUTE, {
          kind: 'expense',
          amount: 25_000,
        }),
      ],
    },
    {
      deviceId: '00000000-0000-4000-8000-0000000000d2',
      deviceName: 'Komputer Kasir',
      userId: '00000000-0000-4000-8000-0000000000a2',
      userName: 'Maria Kambu',
      storeId: '00000000-0000-4000-8000-0000000000c1',
      leftAt: rolesChangedAt,
      rolesChanged: true,
      changes: [
        change(6, 'sales.sale_recorded', 'sales_sale', rolesChangedAt - 12 * MINUTE, {
          amount: 85_000,
        }),
        change(7, 'money.payment_received', 'money_payment', rolesChangedAt - 12 * MINUTE, {
          amount: 85_000,
        }),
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
  details: Pick<HeldWorkGroup['changes'][number], 'subject' | 'part' | 'amount' | 'kind'> = {},
): HeldWorkGroup['changes'][number] {
  const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  return { id, type, entityType, entityId: id, at, ...details };
}

/** The demo business's stores around `home`; changes last until the page reloads. */
export function createDemoStores(
  home: StoreName,
  wait: () => Promise<void> = () => Promise.resolve(),
): Pick<StaffControls, 'loadStores' | 'onAddStore' | 'onRenameStore'> {
  let stores: readonly StoreName[] = [
    home,
    ...[
      { id: 'st-demo-jayapura', name: 'Toko Jayapura Abepura', kind: 'store' as const },
      { id: 'st-demo-manokwari', name: 'Toko Manokwari', kind: 'store' as const },
      { id: 'st-demo-gudang', name: 'Gudang Jakarta', kind: 'warehouse' as const },
      { id: 'st-demo-sorong', name: 'Toko Sorong Kota', kind: 'store' as const },
    ].filter((store) => store.name !== home.name),
  ];
  return {
    loadStores: () => Promise.resolve({ homeStoreId: home.id, stores }),
    onAddStore: async (name, kind) => {
      await wait();
      const storeId = `st-demo-${String(stores.length)}`;
      stores = [...stores, { id: storeId, name, kind }];
      return { storeId };
    },
    onRenameStore: async (storeId, name) => {
      await wait();
      if (!stores.some((store) => store.id === storeId)) throw new StaffAdminError('denied');
      stores = stores.map((store) => (store.id === storeId ? { ...store, name } : store));
    },
  };
}
