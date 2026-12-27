// Parts taken out of a dead phone the shop may keep, on the phone and the PC alike: what came out of
// it, and choosing the item in Barang a part comes in as. One of each part; each app only draws it.
import { useState } from 'react';

import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';

import { INVENTORY_PERMISSION } from './constants.js';
import { ti } from './i18n.js';
import type { DonorPhone, ItemRow, PartFromPhoneRow } from './queries.js';
import { useInventoryQuery, useInventoryRuntime } from './runtime.js';

/** What came out of a phone. `hidden` when nothing did and this person may not add anything. */
export function usePartsFromPhone(phone: DonorPhone): {
  readonly query: QueryState<readonly PartFromPhoneRow[]>;
  readonly parts: readonly PartFromPhoneRow[];
  readonly takeable: boolean;
  readonly hidden: boolean;
  readonly retry: () => void;
} {
  const runtime = useInventoryRuntime();
  const [reloadNonce, setReloadNonce] = useState(0);
  const query = useInventoryQuery(
    async (rt) => (await rt.query('partsFromPhone', { phoneId: phone.id })).rows,
    `fromPhone:${phone.id}:${String(reloadNonce)}`,
  );
  const parts = query.status === 'ready' ? query.data : [];
  const takeable = runtime.hasPermission(INVENTORY_PERMISSION.receive);
  return {
    query,
    parts,
    takeable,
    hidden: !takeable && parts.length === 0,
    retry: () => setReloadNonce((n) => n + 1),
  };
}

/**
 * Pick the item a part comes in as, then take it: only spareparts listed for this phone, less what
 * already came out of it.
 */
export function useTakeFromPhone(
  phone: DonorPhone,
  device: { readonly brand: string; readonly model: string },
  onDone: () => void,
): {
  readonly query: QueryState<readonly ItemRow[]>;
  readonly retry: () => void;
  /** Why there is nothing to pick; null when there is. */
  readonly none: string | null;
  readonly picked: ItemRow | null;
  readonly pick: (row: ItemRow) => void;
  readonly take: () => void;
  readonly runner: ActionRunner;
} {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const { brand, model } = device;
  const [reloadNonce, setReloadNonce] = useState(0);
  const [picked, setPicked] = useState<ItemRow | null>(null);
  const query = useInventoryQuery(
    async (rt) => {
      const [fitting, out] = await Promise.all([
        rt.query('itemsFitting', { brand, model, limit: 50 }),
        rt.query('partsFromPhone', { phoneId: phone.id }),
      ]);
      const taken = new Set(out.rows.map((part) => part.itemId));
      return {
        left: fitting.rows.filter((row) => !taken.has(row.id)),
        allTaken: fitting.rows.length > 0,
      };
    },
    `takeFrom:${phone.id}:${brand}\u0000${model}:${String(reloadNonce)}`,
  );
  return {
    query: query.status === 'ready' ? { ...query, data: query.data.left } : query,
    retry: () => setReloadNonce((n) => n + 1),
    none:
      query.status !== 'ready' || query.data.left.length > 0
        ? null
        : query.data.allTaken
          ? ti('inventory.fromPhone.allTaken')
          : ti('inventory.fromPhone.noneFit', { model: `${brand} ${model}`.trim() }),
    picked,
    pick: setPicked,
    take: () => {
      if (picked === null) return;
      void runner
        .run(() => runtime.run('takeFromPhone', { itemId: picked.id, phone }))
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
    runner,
  };
}
