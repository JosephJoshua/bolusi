// A supplier order Tanya AI filled in, placed where it was asked for: inside the chat. It is placed
// by the order form's own command (`useSaveOrder`), under the draft's own id, so it becomes one
// order however often the conversation is opened again.
import { useState } from 'react';

import { draftEndSaid, type DraftStanding } from '../screen-kit/draft.js';
import { useSaveOrder } from './actions.js';
import { useOftenFaulty } from './often-faulty.js';
import { orderMessage, type SendToSupplier } from './order-message.js';
import { tp, type PurchasingKey } from './i18n.js';
import {
  canSave,
  linePieces,
  linesInPieces,
  offeredOrderActions,
  orderMissing,
  type OrderDraft,
} from './order-form.js';
import type { OrderDetailRow } from './queries.js';
import { useOrderStoreName, usePurchasingQuery, usePurchasingRuntime } from './runtime.js';

/** The order as the answer drafted it. */
export interface OrderDraftInput extends DraftStanding {
  readonly supplierId: string | null;
  readonly supplierName: string | null;
  readonly lines: readonly {
    readonly itemId: string;
    readonly name: string;
    readonly qty: number;
  }[];
  /** Parts asked for that are not on the parts list, in the person's words. */
  readonly unmatched: readonly string[];
}

/** The draft as the order form holds it, under the id the order is saved with. */
export function useDraftedOrder(draft: OrderDraftInput): OrderDraft & { readonly orderId: string } {
  const runtime = usePurchasingRuntime();
  const [own] = useState(() => runtime.newId());
  return {
    supplierId: draft.supplierId,
    note: '',
    lines: linesInPieces(draft.lines),
    aiTurnId: draft.turnId,
    orderId: draft.turnId ?? own,
  };
}

/** How the draft's card stands. */
export type OrderDraftCardState =
  | { readonly kind: 'reading' }
  | { readonly kind: 'open' }
  /** The order it became. */
  | { readonly kind: 'saved'; readonly order: OrderDetailRow }
  /** Not placed from here, and why; `earlier` is the order it corrects, to cancel first. */
  | {
      readonly kind: 'closed';
      readonly said: string;
      readonly tone: 'muted' | 'warning';
      readonly earlier: OrderDetailRow | null;
    };

/**
 * What became of the draft. One that corrects an order already saved opens once that order is
 * cancelled, so the supplier is never asked for both.
 */
export function useOrderDraftCard(draft: OrderDraftInput, orderId: string): OrderDraftCardState {
  const replaces = draft.replaces ?? [];
  const read = usePurchasingQuery(
    async (rt) => {
      const saved = async (id: string): Promise<OrderDetailRow | null> =>
        (await rt.query('getOrder', { orderId: id })).rows[0] ?? null;
      const order = await saved(orderId);
      const earlier = await Promise.all(replaces.map(saved));
      return { order, earlier: earlier.find((row) => row !== null && row.stage !== 'cancelled') };
    },
    `orderDraft:${[orderId, ...replaces].join(',')}`,
  );
  if (read.status === 'loading') return { kind: 'reading' };
  const order = read.status === 'ready' ? read.data.order : null;
  if (order !== null) return { kind: 'saved', order };
  const closed = { kind: 'closed', earlier: null } as const;
  if (draft.corrected !== undefined) {
    return {
      ...closed,
      said: draftEndSaid(draft.corrected, tp('purchasing.aiDraft.corrected')),
      tone: 'muted',
    };
  }
  if (draft.elsewhere === true) {
    const said = tp('purchasing.aiDraft.elsewhere', { store: draft.store?.name ?? '' });
    return { ...closed, said, tone: 'warning' };
  }
  if (read.status !== 'ready') {
    return { ...closed, said: tp('purchasing.aiDraft.unreadable'), tone: 'warning' };
  }
  const { earlier } = read.data;
  if (earlier !== undefined && earlier !== null) {
    const said = tp('purchasing.aiDraft.earlier', { number: earlier.orderNumber });
    return { ...closed, said, tone: 'warning', earlier };
  }
  return { kind: 'open' };
}

/** What a draft not placed from here still shows: its supplier and parts. */
export function draftedText(draft: OrderDraftInput): {
  readonly headline: string;
  readonly lines: readonly string[];
} {
  return {
    headline: draft.supplierName ?? tp('purchasing.aiDraft.noSupplier'),
    lines: draft.lines.map(draftLineText),
  };
}

/** "5 × LCD Samsung Galaxy A14", as the card lists each part. */
export function draftLineText(line: { readonly qty: number; readonly name: string }): string {
  return tp('purchasing.aiDraft.line', { qty: line.qty, name: line.name });
}

/**
 * The parts asked for that are not on the parts list; null when there are none, or once the order
 * was finished on Belanja with more parts than were drafted.
 */
export function leftOut(
  draft: OrderDraftInput,
  saved?: OrderDetailRow,
): { readonly said: string; readonly items: readonly string[] } | null {
  if (draft.unmatched.length === 0) return null;
  if (saved !== undefined && saved.lines.length > draft.lines.length) return null;
  return { said: tp('purchasing.aiDraft.unmatched'), items: draft.unmatched };
}

/** What the card says of the order it became. Making it tells the supplier nothing yet. */
export function useSavedOrder(
  order: OrderDetailRow,
  /** Opens the order's message to the supplier; what to say after, or null when it opened. */
  sendToSupplier: SendToSupplier,
) {
  const runtime = usePurchasingRuntime();
  const storeName = useOrderStoreName();
  const [said, setSaid] = useState<PurchasingKey | null>(null);
  const sends = offeredOrderActions(order.stage, runtime).includes('send');
  return {
    outcome:
      order.stage === 'cancelled'
        ? ({ said: tp('purchasing.aiDraft.cancelled'), tone: 'muted' } as const)
        : order.stage === 'draft'
          ? ({ said: tp('purchasing.aiDraft.kept'), tone: 'muted' } as const)
          : ({ said: tp('purchasing.aiDraft.placed'), tone: 'success' } as const),
    hint: said === null ? tp('purchasing.aiDraft.sendNext') : tp(said),
    send: sends
      ? {
          label: tp('purchasing.action.send'),
          onPress: () =>
            void sendToSupplier(order.supplierPhone, orderMessage(order, storeName)).then(setSaid),
        }
      : undefined,
  };
}

/**
 * The draft still to place. It reads as a short card, and `edit` opens its supplier and counts; one
 * with no supplier starts open. A draft none of whose parts are on the list is finished on Belanja.
 */
export function useOrderDraftForm(draft: OrderDraftInput, start: OrderDraft) {
  const [order, setOrder] = useState(start);
  // Kept until the card has read the order back, so its button is never pressable in between.
  const [landed, setLanded] = useState(false);
  const { runner, save } = useSaveOrder(undefined, () => setLanded(true));
  const [editing, setEditing] = useState(draft.supplierId === null && draft.lines.length > 0);
  // What it held as its fields were opened, to go back to.
  const [before, setBefore] = useState<OrderDraft | null>(null);
  const suppliers = usePurchasingQuery(
    async (rt) => (await rt.query('listSuppliers', { text: '', includeArchived: false })).rows,
    'orderDraft.suppliers',
  );
  const rows = suppliers.status === 'ready' ? suppliers.data : [];
  const missing = orderMissing(order);
  const oftenFaulty = useOftenFaulty();
  return {
    /** What keeps coming back faulty among what it orders, each named, as the card has no row for it. */
    faulty: [
      { id: order.supplierId ?? '', note: oftenFaulty.supplier(order.supplierId) },
      ...order.lines.map((line) => {
        const note = oftenFaulty.item(line.itemId);
        return { id: line.itemId, note: note === null ? null : `${line.name}: ${note}` };
      }),
    ].flatMap(({ id, note }) => (note === null ? [] : [{ id, note }])),
    runner,
    order,
    setOrder,
    editing,
    /** Opens the fields, or goes back from them with nothing changed; null where they must be filled. */
    turn: editing
      ? before === null
        ? null
        : {
            label: tp('purchasing.aiDraft.cancelEdit'),
            press: () => {
              setOrder(before);
              setEditing(false);
            },
          }
      : {
          label: tp('purchasing.action.edit'),
          press: () => {
            setBefore(order);
            setEditing(true);
          },
        },
    suppliers: rows,
    supplierName:
      rows.find((row) => row.id === order.supplierId)?.name ??
      draft.supplierName ??
      tp('purchasing.aiDraft.noSupplier'),
    lines: order.lines.map((line) => draftLineText({ qty: linePieces(line), name: line.name })),
    warning: leftOut(draft),
    /** Every part was unknown or taken off: only Belanja can add one. */
    empty: order.lines.length === 0,
    hint: missing === null || order.lines.length === 0 ? null : tp(missing),
    ready: canSave(order),
    place: () => save(order, true),
    busy: runner.busy || landed,
  };
}
