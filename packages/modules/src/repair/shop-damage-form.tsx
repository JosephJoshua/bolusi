// Writing down what the shop broke during a repair, the same on the phone and the PC. Each app only
// draws the form.
import { useState } from 'react';

import { useActionRunner } from '../screen-kit/index.js';

import { tn } from './i18n.js';
import type { TicketDetailRow } from './queries.js';
import { useRepairRuntime } from './runtime.js';
import { sameDamage, shopDamage, type ShopDamage } from './shop-damage.js';

export function useShopDamage(ticket: Pick<TicketDetailRow, 'id' | 'events'>, onDone: () => void) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  // What stood when the step opened: a colleague's word syncing in does not change the form.
  const [was] = useState<ShopDamage | null>(() => {
    const standing = shopDamage(ticket);
    return standing === null ? null : { what: standing.what, cost: standing.cost };
  });
  const [what, setWhat] = useState(was?.what ?? '');
  const [cost, setCost] = useState(was?.cost ?? null);
  // Emptied, what was recorded goes away.
  const damage = what.trim() === '' ? null : { what: what.trim(), cost };
  const changed = !sameDamage(damage, was);
  const submit = (): void => {
    if (!changed) return;
    void runner
      .run(() => runtime.run('setShopDamage', { ticketId: ticket.id, damage }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    what,
    setWhat,
    cost,
    setCost,
    /** Who reads it and, once something is recorded, how to take it away. */
    explain: [
      tn('repair.damage.explain'),
      ...(was === null ? [] : [tn('repair.damage.emptyRemoves')]),
    ].join(' '),
    changed,
    /** Something typed that leaving would lose, a cost with no description among it. */
    dirty: changed || cost !== (was?.cost ?? null),
    hint: changed ? null : tn(was === null ? 'repair.damage.hintWhat' : 'repair.damage.hintSame'),
    submit,
  };
}
