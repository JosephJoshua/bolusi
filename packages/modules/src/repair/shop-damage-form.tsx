// Writing down what the shop broke during a repair, the same on the phone and the PC. Each app only
// draws the form.
import { useState } from 'react';

import { useActionRunner } from '../screen-kit/index.js';

import { tn } from './i18n.js';
import type { TicketDetailRow } from './queries.js';
import { useRepairRuntime } from './runtime.js';
import { sameDamage, shopDamage, type ShopDamage } from './shop-damage.js';

export function useShopDamage(
  ticket: Pick<TicketDetailRow, 'id' | 'events'>,
  /** Told what was recorded, for the servisan's page to say. */
  onDone: (said: string) => void,
) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  // What stood when the step opened: a colleague's word syncing in does not change the form.
  const [was] = useState<ShopDamage | null>(() => {
    const standing = shopDamage(ticket);
    return standing === null ? null : { what: standing.what, cost: standing.cost };
  });
  const [what, setWhat] = useState(was?.what ?? '');
  const [cost, setCost] = useState(was?.cost ?? null);
  const [removing, setRemoving] = useState(false);
  const damage = what.trim() === '' ? null : { what: what.trim(), cost };
  const changed = damage !== null && !sameDamage(damage, was);
  const record = (next: ShopDamage | null, said: string): void => {
    void runner
      .run(() => runtime.run('setShopDamage', { ticketId: ticket.id, damage: next }))
      .then((result) => {
        if (result !== undefined) onDone(said);
      });
  };
  return {
    runner,
    what,
    setWhat,
    cost,
    setCost,
    changed,
    /** Something typed that leaving would lose. */
    dirty: what !== (was?.what ?? '') || cost !== (was?.cost ?? null),
    hint: changed
      ? null
      : tn(damage === null ? 'repair.damage.hintWhat' : 'repair.damage.hintSame'),
    submit: () => {
      if (changed) record(damage, tn('repair.done.shopDamage'));
    },
    /** Something is recorded, so it can be taken away, which is asked once more. */
    recorded: was !== null,
    removing,
    askRemove: () => setRemoving(true),
    keep: () => setRemoving(false),
    remove: () => record(null, tn('repair.done.shopDamageRemoved')),
  };
}
