import { useState } from 'react';

import { useDoneNote, type QueryState } from '../../screen-kit/index.js';
import type { RecordPage } from '../../screen-kit/record-page.js';
import { useReturnShipping } from '../claims/claim-hooks.js';
import { returnMessage } from '../claims/claim-list.js';
import type { ReturnShippingRow } from '../claims/queries.js';
import { PURCHASING_PERMISSION } from '../constants.js';
import { tp, type PurchasingKey } from '../i18n.js';
import type { SendToSupplier } from '../order-message.js';
import { useOrderStoreName, usePurchasingQuery, usePurchasingRuntime } from '../runtime.js';
import type { ReturnDetailRow } from './queries.js';
import { returnPage, type ReturnMove } from './return-page.js';

/** A return's page kept live for the phone and the PC, and its message to the supplier. */
export function useReturnPage({
  returnId,
  copies,
  sendToSupplier,
  notice,
  onClearNotice,
}: {
  readonly returnId: string;
  readonly copies: boolean;
  readonly sendToSupplier: SendToSupplier;
  readonly notice: PurchasingKey | null;
  readonly onClearNotice: () => void;
}): {
  readonly query: QueryState<ReturnDetailRow | undefined>;
  readonly row: ReturnDetailRow | undefined;
  readonly page: RecordPage<ReturnMove> | undefined;
  readonly reload: () => void;
  readonly shown: PurchasingKey | null;
  readonly say: (key: PurchasingKey | null) => void;
  readonly send: (row: ReturnDetailRow, shipping: ReturnShippingRow) => void;
} {
  const runtime = usePurchasingRuntime();
  const storeName = useOrderStoreName();
  const { note: done, say: setDone } = useDoneNote<PurchasingKey>((key) => tp(key));
  const [reloads, setReloads] = useState(0);
  const query = usePurchasingQuery(
    async (rt) => (await rt.query('getReturn', { returnId })).rows[0],
    `return:${returnId}:${String(reloads)}`,
  );
  const shipping = useReturnShipping(returnId, reloads);
  const readsCredit = runtime.hasPermission(PURCHASING_PERMISSION.bills);
  const credits = usePurchasingQuery(
    async (rt) => (readsCredit ? (await rt.query('returnCredits', { returnId })).rows : []),
    `returnCredits:${returnId}:${String(readsCredit)}:${String(reloads)}`,
  );
  const row = query.status === 'ready' ? query.data : undefined;
  return {
    query,
    row,
    page:
      row === undefined
        ? undefined
        : returnPage(row, {
            who: runtime,
            shipping: shipping.status === 'ready' ? shipping.data : null,
            credits: credits.status === 'ready' ? credits.data : [],
            copies,
          }),
    reload: () => setReloads((n) => n + 1),
    shown: done ?? notice,
    say: (key) => {
      onClearNotice();
      setDone(key);
    },
    // What the page says stays until something new replaces it, so its buttons do not jump.
    send: (to, travels) => {
      void sendToSupplier(travels.supplierPhone, returnMessage(to, travels, storeName)).then(
        (said) => {
          if (said !== null) setDone(said);
        },
      );
    },
  };
}
