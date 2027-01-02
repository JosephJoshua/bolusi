// "Ambil untuk kerja" on an item's page, and putting back what was not used after all
// (shop-work.ts): the phone's sheet and the PC's dialog draw the same form.
import { useState } from 'react';

import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';

import { INVENTORY_PERMISSION, MAX_MOVEMENT_QTY, SHOP_WORK_USE_KIND } from './constants.js';
import { ti } from './i18n.js';
import type { ItemRow, MovementRow } from './queries.js';
import { useInventoryRuntime, type InventoryRuntime } from './runtime.js';
import { mayPutBackWork } from './shop-work.js';
import { overStockHint } from './take-part.js';

/** A take for work with pieces this person may put back. */
export interface WorkTake {
  readonly id: string;
  readonly out: number;
}

/** What the form does: takes the item for work, or puts pieces of one take back. */
export type WorkTask = 'take' | WorkTake;

/** Whether "Ambil untuk kerja" is offered on this item. */
export function takesForWork(
  runtime: Pick<InventoryRuntime, 'hasPermission'>,
  item: Pick<ItemRow, 'archived' | 'service'>,
): boolean {
  return runtime.hasPermission(INVENTORY_PERMISSION.useParts) && !item.archived && !item.service;
}

/**
 * The take a line of an item's history can put pieces back on; null for any other line, for one all
 * put back, and for whoever may not. What came back is newer than its take, so it is on the list.
 */
export function workTakeOf(
  movement: MovementRow,
  history: readonly MovementRow[],
  runtime: Pick<InventoryRuntime, 'hasPermission' | 'userId'>,
): WorkTake | null {
  if (movement.kind !== 'taken' || movement.useKind !== SHOP_WORK_USE_KIND) return null;
  if (!mayPutBackWork(movement, runtime.userId, (id) => runtime.hasPermission(id))) return null;
  const out = -history
    .filter((one) => one.useKind === SHOP_WORK_USE_KIND && one.useId === movement.useId)
    .reduce((sum, one) => sum + one.qty, 0);
  return out > 0 ? { id: movement.id, out } : null;
}

export interface WorkForm {
  readonly runner: ActionRunner;
  readonly title: string;
  readonly message: string;
  readonly action: string;
  readonly qty: number;
  readonly setQty: (qty: number) => void;
  readonly max: number;
  /** What the store holds, or that it is more than that. */
  readonly caption: string;
  readonly save: () => void;
}

export function useWorkForm(
  item: Pick<ItemRow, 'id' | 'onHand'>,
  task: WorkTask,
  onDone: (said: string) => void,
): WorkForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const taking = task === 'take';
  const [qty, setQty] = useState(taking ? 1 : task.out);
  return {
    runner,
    title: ti(taking ? 'inventory.work.take' : 'inventory.work.putBack'),
    message: ti(taking ? 'inventory.work.takeMessage' : 'inventory.work.putBackMessage'),
    action: ti(taking ? 'inventory.work.takeAction' : 'inventory.work.putBackAction'),
    qty,
    setQty,
    max: taking ? MAX_MOVEMENT_QTY : task.out,
    caption: taking
      ? (overStockHint(item, qty) ?? ti('inventory.count.recorded', { count: item.onHand }))
      : ti('inventory.use.out', { count: task.out }),
    save: () =>
      void runner
        .run(() =>
          taking
            ? runtime.run('takeForWork', { itemId: item.id, qty })
            : runtime.run('putBackFromWork', { itemId: item.id, takeId: task.id, qty }),
        )
        .then((result) => {
          if (result === undefined) return;
          onDone(ti(taking ? 'inventory.work.taken' : 'inventory.work.back'));
        }),
  };
}
