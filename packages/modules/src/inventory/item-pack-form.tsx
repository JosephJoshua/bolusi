// A part's "Satuan beli" on the phone and the PC: how it reads, and the form that sets it, changes
// it or takes it off. The screens only draw them.
import { useState } from 'react';

import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';

import { ti } from './i18n.js';
import { MAX_PACK_NAME, MAX_PACK_SIZE, type ItemPack } from './item-pack.js';
import { useInventoryRuntime } from './runtime.js';

/** "Dus isi 12", or "Dibeli per satuan". */
export function packLine(pack: ItemPack | null): string {
  return pack === null ? ti('inventory.pack.none') : ti('inventory.pack.value', pack);
}

export interface ItemPackForm {
  readonly runner: ActionRunner;
  readonly name: string;
  readonly setName: (typed: string) => void;
  readonly size: string;
  readonly setSize: (typed: string) => void;
  readonly nameError: string | undefined;
  readonly sizeError: string | undefined;
  /** "1 Dus = 12 satuan" once both are typed, else what a pack does. */
  readonly preview: string;
  /** Whether anything differs from the pack the part has now. */
  readonly dirty: boolean;
  /** The part has a pack, so taking it off is offered. */
  readonly canRemove: boolean;
  readonly save: () => void;
  readonly remove: () => void;
}

/** Setting the part's pack; `onDone` runs after a save or a removal. */
export function useItemPackForm(
  itemId: string,
  pack: ItemPack | null,
  onDone: (removed: boolean) => void,
): ItemPackForm {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [name, setName] = useState(pack?.name ?? ti('inventory.pack.defaultName'));
  const [size, setSize] = useState(pack === null ? '' : String(pack.size));
  const [attempted, setAttempted] = useState(false);
  const trimmed = name.trim();
  const parsedSize = size === '' ? null : Number(size);
  const sizeOk = parsedSize !== null && parsedSize >= 2 && parsedSize <= MAX_PACK_SIZE;

  const send = (next: ItemPack | null): void => {
    void runner
      .run(() => runtime.run('setItemPack', { itemId, pack: next }))
      .then((result) => {
        if (result !== undefined) onDone(next === null);
      });
  };

  return {
    runner,
    name,
    setName: (typed) => setName(typed.slice(0, MAX_PACK_NAME)),
    size,
    setSize: (typed) => setSize(typed.replace(/\D/g, '').slice(0, 5)),
    preview:
      trimmed !== '' && sizeOk
        ? ti('inventory.pack.preview', { name: trimmed, size: parsedSize })
        : ti('inventory.pack.hint'),
    nameError: attempted && trimmed === '' ? ti('inventory.pack.nameMissing') : undefined,
    sizeError: attempted && !sizeOk ? ti('inventory.pack.badSize') : undefined,
    dirty:
      trimmed !== (pack?.name ?? ti('inventory.pack.defaultName')) ||
      size !== String(pack?.size ?? ''),
    canRemove: pack !== null,
    save: () => {
      if (runner.busy) return;
      if (trimmed === '' || !sizeOk) {
        setAttempted(true);
        return;
      }
      if (pack !== null && pack.name === trimmed && pack.size === parsedSize) {
        onDone(false);
        return;
      }
      send({ name: trimmed, size: parsedSize });
    },
    remove: () => {
      if (!runner.busy) send(null);
    },
  };
}
