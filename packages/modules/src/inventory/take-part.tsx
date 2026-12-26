// Parts on a use (a servisan), on the phone and the PC alike: what it has out, choosing a part to
// take (the parts that fit the phone being repaired come first, before anything is typed, and only
// spareparts are offered) and putting one back. Each app only draws these.
import type { MediaRef } from '@bolusi/schemas';
import { useState } from 'react';

import {
  useActionRunner,
  useSettledValue,
  type ActionRunner,
  type QueryState,
} from '../screen-kit/index.js';

import { INVENTORY_PERMISSION, type RusakCause } from './constants.js';
import { ti } from './i18n.js';
import type { PartUse } from './part-use.js';
import type { ItemRow, PartsForUseRow, UseCostRow, UsedPartRow } from './queries.js';
import { useInventoryQuery, useInventoryRuntime, type InventoryRuntime } from './runtime.js';

export type { PartUse };

/** How many parts the take step lists before the user narrows it with search. */
export const PICK_LIMIT = 30;

/** Said under the list when it shows as many as it lists: the rest are a search away. */
export function moreHint(choices: TakeChoices): string | null {
  return choices.rest.length >= PICK_LIMIT ? ti('inventory.use.searchMore') : null;
}

/**
 * Said under the quantity when it is more than the stock records. Taking it is still allowed (the
 * count can be wrong, and the owner sees stock below zero flagged), but a typo is caught here.
 */
export function overStockHint(part: Pick<ItemRow, 'onHand'>, qty: number): string | null {
  const extra = qty - Math.max(part.onHand, 0);
  return extra > 0 ? ti('inventory.use.overStock', { extra }) : null;
}

export interface TakeChoices {
  /** Parts that fit the phone, when nothing is typed. */
  readonly fitting: readonly ItemRow[];
  readonly rest: readonly ItemRow[];
}

export function useTakeChoices(
  searchText: string,
  device: { readonly brand: string; readonly model: string } | undefined,
  reloadNonce: number,
): QueryState<TakeChoices> {
  const fitsDevice = searchText === '' && device !== undefined && device.model.trim() !== '';
  return useInventoryQuery(
    async (rt) => {
      const all = (
        await rt.query('listItems', {
          text: searchText,
          filter: 'active',
          partsOnly: true,
          limit: PICK_LIMIT,
        })
      ).rows;
      if (!fitsDevice) return { fitting: [], rest: all };
      const fitting = (await rt.query('itemsFitting', { brand: device.brand, model: device.model }))
        .rows;
      const ids = new Set(fitting.map((row) => row.id));
      return { fitting, rest: all.filter((row) => !ids.has(row.id)) };
    },
    `take:${searchText}:${fitsDevice ? `${device.brand}\u0000${device.model}` : ''}:${String(reloadNonce)}`,
  );
}

/**
 * The part a scanned or typed code names, when it names exactly one sparepart still on the list:
 * only those can be taken, as when picked by hand. Null otherwise.
 */
export async function partForCode(
  runtime: Pick<InventoryRuntime, 'query'>,
  code: string,
): Promise<ItemRow | null> {
  const [found, parts] = await Promise.all([
    runtime.query('findByCode', { code }).then((page) => page.rows),
    runtime.query('listItems', { text: code, partsOnly: true, limit: 20 }).then((p) => p.rows),
  ]).catch(() => [[], []] as const);
  const only = found.length === 1 ? found[0] : undefined;
  const part = parts.find((row) => row.id === only?.id);
  return part !== undefined && !part.archived ? part : null;
}

/** The parts a use still has out. `hidden` once there are none and none may be taken. */
export function useUsedParts(
  use: PartUse,
  takeable: boolean,
): {
  readonly query: QueryState<PartsForUseRow | undefined>;
  readonly parts: readonly UsedPartRow[];
  readonly hidden: boolean;
  readonly retry: () => void;
} {
  const [reloadNonce, setReloadNonce] = useState(0);
  const query = useInventoryQuery(
    async (rt) => (await rt.query('partsForUse', { useKind: use.kind, useId: use.id })).rows[0],
    `used:${use.kind}:${use.id}:${String(reloadNonce)}`,
  );
  // A put-back to zero leaves the part's history, not a row reading "0 diambil".
  const parts = query.status === 'ready' ? (query.data?.parts ?? []).filter((p) => p.out > 0) : [];
  return {
    query,
    parts,
    hidden: query.status === 'ready' && parts.length === 0 && !takeable,
    retry: () => setReloadNonce((n) => n + 1),
  };
}

/**
 * What the parts on a use cost the store, for people who may see buy prices: read apart from the
 * parts, so a store device holding no costs still shows the parts. `shown` is false for everyone
 * else. `total` adds the priced parts; `unpriced` counts the rest.
 */
export function useUseCost(use: PartUse): {
  readonly shown: boolean;
  readonly query: QueryState<readonly UseCostRow[]>;
  readonly total: number;
  readonly unpriced: number;
  readonly retry: () => void;
} {
  const runtime = useInventoryRuntime();
  const [reloadNonce, setReloadNonce] = useState(0);
  const shown = runtime.hasPermission(INVENTORY_PERMISSION.readCost);
  const query = useInventoryQuery(
    async (rt) =>
      shown ? (await rt.query('useCost', { useKind: use.kind, useId: use.id })).rows : [],
    `useCost:${use.kind}:${use.id}:${String(shown)}:${String(reloadNonce)}`,
  );
  const rows = query.status === 'ready' ? query.data : [];
  return {
    shown,
    query,
    total: rows.reduce((sum, row) => sum + (row.cost ?? 0), 0),
    unpriced: rows.filter((row) => row.cost === null).length,
    retry: () => setReloadNonce((n) => n + 1),
  };
}

/**
 * Searching the store's spareparts for a use, the parts that fit the phone first: what the take step
 * and Tunggu sparepart's part picker share.
 */
export function usePartSearch(
  device: { readonly brand: string; readonly model: string } | undefined,
): {
  readonly text: string;
  readonly setText: (text: string) => void;
  /** What the list is searched for: nothing while the box is empty, else the settled text. */
  readonly searchText: string;
  readonly query: QueryState<TakeChoices>;
  readonly retry: () => void;
  /** The part a scanned or typed code names, when it names exactly one. */
  readonly partFor: (code: string) => Promise<ItemRow | null>;
} {
  const runtime = useInventoryRuntime();
  const [text, setText] = useState('');
  const [reloadNonce, setReloadNonce] = useState(0);
  const typed = text.trim();
  const settled = useSettledValue(typed);
  const searchText = typed === '' ? '' : settled;
  const query = useTakeChoices(searchText, device, reloadNonce);
  return {
    text,
    setText,
    searchText,
    query,
    retry: () => setReloadNonce((n) => n + 1),
    partFor: (code) => partForCode(runtime, code),
  };
}

/** Pick a part, say how many, take it. Stock may go below zero; the owner sees it flagged. */
export function useTakePart(
  use: PartUse,
  device: { readonly brand: string; readonly model: string } | undefined,
  onDone: () => void,
): {
  readonly text: string;
  readonly setText: (text: string) => void;
  /** What the list is searched for: nothing while the box is empty, else the settled text. */
  readonly searchText: string;
  readonly query: QueryState<TakeChoices>;
  readonly retry: () => void;
  readonly picked: ItemRow | null;
  readonly pick: (row: ItemRow) => void;
  readonly qty: number;
  readonly setQty: (qty: number) => void;
  /** A scanned or typed code picks its part when it names exactly one. */
  readonly pickCode: (code: string) => Promise<void>;
  readonly take: () => void;
  readonly runner: ActionRunner;
} {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const search = usePartSearch(device);
  const [picked, setPicked] = useState<ItemRow | null>(null);
  const [qty, setQty] = useState(1);
  const pick = (row: ItemRow): void => {
    setPicked(row);
    setQty(1);
  };
  return {
    text: search.text,
    setText: search.setText,
    searchText: search.searchText,
    query: search.query,
    retry: search.retry,
    picked,
    pick,
    qty,
    setQty,
    pickCode: async (code) => {
      const part = await search.partFor(code);
      if (part !== null) pick(part);
    },
    take: () => {
      if (picked === null) return;
      void runner
        .run(() => runtime.run('takePart', { itemId: picked.id, qty, use }))
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
    runner,
  };
}

/** How a part comes back off a use: still good (on the shelf) or damaged (into Rusak). */
export const PUT_BACK_CONDITIONS = ['good', 'rusak'] as const;
export type PutBackCondition = (typeof PUT_BACK_CONDITIONS)[number];

/**
 * Put parts back off a use, good or damaged: at most what this use took. A damaged part says what
 * was wrong with it, a note or a photo (inventory rules.ts `requireRusakProof`), for the owner.
 */
export function usePutBack(
  use: PartUse,
  part: UsedPartRow,
  /** `said`: what the page says it did, back on the shelf or into Rusak. */
  onDone: (said: string) => void,
): {
  readonly qty: number;
  readonly setQty: (qty: number) => void;
  readonly condition: PutBackCondition;
  readonly setCondition: (condition: PutBackCondition) => void;
  /** What happens to the part, said under the choice. */
  readonly message: string;
  /** What was wrong with a damaged part. */
  readonly note: string;
  readonly setNote: (note: string) => void;
  readonly photo: MediaRef | null;
  /** Opens the camera for a damaged part's photo; null where this device has none. */
  readonly takePhoto: (() => void) | null;
  /** Why a damaged part broke: the supplier's fault or the store's; null until picked. */
  readonly cause: RusakCause | null;
  readonly setCause: (cause: RusakCause) => void;
  /** A damaged part with no cause, or neither note nor photo, yet: what stops the save, said under it. */
  readonly missing: string | null;
  readonly dirty: boolean;
  readonly putBack: () => void;
  readonly runner: ActionRunner;
} {
  const runtime = useInventoryRuntime();
  const runner = useActionRunner();
  const [qty, setQty] = useState(1);
  const [condition, setCondition] = useState<PutBackCondition>('good');
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<MediaRef | null>(null);
  const [cause, setCause] = useState<RusakCause | null>(null);
  const rusak = condition === 'rusak';
  const camera = runtime.capturePhoto;
  const missing = !rusak
    ? null
    : cause === null
      ? ti('inventory.rusak.causeHint')
      : note.trim() === '' && photo === null
        ? ti('inventory.use.rusakProofHint')
        : null;
  return {
    dirty:
      qty !== 1 || condition !== 'good' || note.trim() !== '' || photo !== null || cause !== null,
    qty,
    setQty,
    condition,
    setCondition,
    message: ti(rusak ? 'inventory.use.putBackRusakMessage' : 'inventory.use.putBackMessage', {
      name: part.name,
    }),
    note,
    setNote,
    photo,
    takePhoto:
      camera === undefined
        ? null
        : () => {
            void runner
              .run(() => camera({ title: ti('inventory.use.rusakPhoto') }))
              .then((captured) => {
                if (captured !== undefined && captured !== null) setPhoto(captured.mediaRef);
              });
          },
    cause,
    setCause,
    missing,
    putBack: () => {
      if (missing !== null) return;
      void runner
        .run(() =>
          runtime.run('putBackPart', {
            itemId: part.itemId,
            qty,
            use,
            rusak,
            ...(rusak ? { note: note.trim() === '' ? null : note.trim(), photo, cause } : {}),
          }),
        )
        .then((result) => {
          if (result === undefined) return;
          onDone(ti(rusak ? 'inventory.rusak.toRusak.done' : 'inventory.done.putBack'));
        });
    },
    runner,
  };
}
