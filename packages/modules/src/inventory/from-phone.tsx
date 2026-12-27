// Parts taken out of a dead phone the shop may keep, on the phone and the PC alike: what came out of
// it, and choosing the item in Barang a part comes in as. One of each part; each app only draws it.
import { useState } from 'react';

import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';

import { INVENTORY_PERMISSION } from './constants.js';
import type { DonorPhone, ItemRow, PartFromPhoneRow } from './queries.js';
import { useInventoryQuery, useInventoryRuntime } from './runtime.js';
import { usePartSearch, type TakeChoices } from './take-part.js';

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

/** Pick the item a part comes in as, then take it. What already came out of the phone is left out. */
export function useTakeFromPhone(
  phone: DonorPhone,
  device: { readonly brand: string; readonly model: string },
  onDone: () => void,
): {
  readonly search: ReturnType<typeof usePartSearch>;
  readonly picked: ItemRow | null;
  readonly pick: (row: ItemRow) => void;
  readonly pickCode: (code: string) => Promise<void>;
  readonly take: () => void;
  readonly runner: ActionRunner;
} {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const search = usePartSearch(device);
  const { parts } = usePartsFromPhone(phone);
  const [picked, setPicked] = useState<ItemRow | null>(null);
  const out = new Set(parts.map((part) => part.itemId));
  const left = (choices: TakeChoices): TakeChoices => ({
    fitting: choices.fitting.filter((row) => !out.has(row.id)),
    rest: choices.rest.filter((row) => !out.has(row.id)),
  });
  return {
    search: {
      ...search,
      query:
        search.query.status === 'ready'
          ? { ...search.query, data: left(search.query.data) }
          : search.query,
    },
    picked,
    pick: setPicked,
    pickCode: async (code) => {
      const part = await search.partFor(code);
      if (part !== null && !out.has(part.id)) setPicked(part);
    },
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
