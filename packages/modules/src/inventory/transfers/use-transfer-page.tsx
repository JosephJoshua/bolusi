import { useState } from 'react';

import { useDoneNote, type ActionRunner, type QueryState } from '../../screen-kit/index.js';
import type { RecordPage } from '../../screen-kit/record-page.js';
import { ti, type InventoryKey } from '../i18n.js';
import { useInventoryQuery, useInventoryRuntime } from '../runtime.js';
import { useCancelTransfer } from './actions.js';
import type { TransferDetailRow } from './queries.js';
import { useShippingPriceAccess } from './shipping-price-forms.js';
import { showsShippingPrices } from './shipping-price-view.js';
import { useStores } from './stores.js';
import { transferPage, type TransferMove } from './transfer-page.js';

/** A Kiriman's page kept live for the phone and the PC, with cancelling it. */
export function useTransferPage({
  transferId,
  notice,
  onClearNotice,
}: {
  readonly transferId: string;
  readonly notice: InventoryKey | null;
  readonly onClearNotice: () => void;
}): {
  readonly query: QueryState<TransferDetailRow | undefined>;
  readonly transfer: TransferDetailRow | undefined;
  readonly page: RecordPage<TransferMove> | undefined;
  readonly runner: ActionRunner;
  readonly reload: () => void;
  readonly shown: InventoryKey | null;
  readonly say: (key: InventoryKey | null) => void;
  readonly cancel: (transfer: TransferDetailRow) => void;
} {
  const runtime = useInventoryRuntime();
  const stores = useStores();
  const access = useShippingPriceAccess();
  const { note: done, say: setDone } = useDoneNote<InventoryKey>((key) => ti(key));
  const say = (key: InventoryKey | null): void => {
    onClearNotice();
    setDone(key);
  };
  const { runner, cancel } = useCancelTransfer(() => say('inventory.transfer.done.cancelled'));
  const [reloads, setReloads] = useState(0);
  const reload = (): void => setReloads((n) => n + 1);
  const query = useInventoryQuery(
    async (rt) => (await rt.query('getTransfer', { transferId })).rows[0],
    `transfer:${transferId}:${String(reloads)}`,
  );
  const transfer = query.status === 'ready' ? query.data : undefined;
  // Read apart from the Kiriman: on a device holding no costs only the prices need internet.
  const priced = transfer !== undefined && showsShippingPrices(transfer, access);
  const prices = useInventoryQuery(
    async (rt) => (priced ? (await rt.query('shippingPrices', { transferId })).rows : []),
    `shippingPrices:${transferId}:${String(priced)}:${String(reloads)}`,
  );
  return {
    query,
    transfer,
    page:
      transfer === undefined
        ? undefined
        : transferPage(transfer, {
            who: runtime,
            stores,
            now: runtime.now?.() ?? Date.now(),
            prices: priced ? { query: prices, onRetry: reload } : null,
            setsPrices: access.sets,
          }),
    runner,
    reload,
    shown: done ?? notice,
    say,
    cancel: (row) => {
      say(null);
      cancel(row);
    },
  };
}
