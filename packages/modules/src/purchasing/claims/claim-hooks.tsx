// The supplier claim screens' reads and form rules, shared by the phone and the PC: the lots ready
// to claim, how a return travels, and the form that notes its courier, resi and shipping cost.
// Whether each may be recorded is its ops' rules, on the device and the server.
import { useState } from 'react';

import type { MediaRef } from '@bolusi/schemas';

import {
  useActionRunner,
  useCapture,
  type ActionRunner,
  type QueryState,
} from '../../screen-kit/index.js';
import { MAX_COURIER, MAX_PAYMENT, MAX_RESI } from '../constants.js';
import { tp, type PurchasingKey } from '../i18n.js';
import { returnAllows, returnStage } from '../returns/machine.js';
import type { ReturnRow } from '../returns/queries.js';
import { usePurchasingQuery, usePurchasingRuntime } from '../runtime.js';
import { claimGroups, type ClaimGroup } from './claim-list.js';
import type { ReturnShippingRow, ShippingDrawerRow } from './queries.js';

/** The lots ready to claim, by supplier. */
export function useClaimable(): QueryState<readonly ClaimGroup[]> {
  // The day the list is read on: what is past its warranty goes last.
  const [now] = useState(() => Date.now());
  return usePurchasingQuery(
    async (rt) => claimGroups((await rt.query('claimable', {})).rows, now),
    'claimable',
  );
}

const NO_SHIPPING: ReturnShippingRow = {
  courier: null,
  resi: null,
  photo: null,
  supplierPhone: null,
  paid: null,
};

/** How a return travels; `nonce` reads it again after it is noted. */
export function useReturnShipping(returnId: string, nonce: number): QueryState<ReturnShippingRow> {
  return usePurchasingQuery(
    async (rt) => (await rt.query('returnShipping', { returnId })).rows[0] ?? NO_SHIPPING,
    `returnShipping:${returnId}:${String(nonce)}`,
  );
}

/** A shipping cost paid from a drawer, while the return has none standing. */
export interface ShippingCostForm {
  /** Digits only; empty for no cost. */
  readonly text: string;
  readonly setText: (text: string) => void;
  /** The drawers it can be paid from; one is picked. */
  readonly drawers: readonly ShippingDrawerRow[];
  readonly drawer: string;
  readonly setDrawer: (ref: string) => void;
}

export interface ShippingForm {
  readonly runner: ActionRunner;
  readonly courier: string;
  readonly setCourier: (courier: string) => void;
  readonly resi: string;
  readonly setResi: (resi: string) => void;
  /** Courier and resi can still change: the parts are still out (machine.ts). */
  readonly tracks: boolean;
  readonly photo: MediaRef | null;
  /** Takes the resi's photo; null where the device has no camera wired. */
  readonly takePhoto: (() => void) | null;
  /** Null where no cost can be added: one stands already, or this person pays from no drawer. */
  readonly cost: ShippingCostForm | null;
  /** What still stops the save, said under its button; null when it can go. */
  readonly problem: string | null;
  readonly dirty: boolean;
  readonly save: () => void;
}

export const SHIPPING_MAX = { courier: MAX_COURIER, resi: MAX_RESI } as const;

/**
 * Whether the return's shipping can still be noted: its courier and resi while the parts are out,
 * or its cost while none is paid (machine.ts).
 */
export function shippingEditable(
  row: Pick<ReturnRow, 'open'>,
  shipping: Pick<ReturnShippingRow, 'paid'>,
): boolean {
  const stage = returnStage(row);
  return (
    returnAllows(stage, 'track') || (returnAllows(stage, 'payShipping') && shipping.paid === null)
  );
}

/** Whether the supplier can be sent the return's WhatsApp text: while it still holds parts. */
export function returnMessageOffered(row: Pick<ReturnRow, 'open'>): boolean {
  return returnAllows(returnStage(row), 'message');
}

export function useShippingForm(
  row: Pick<ReturnRow, 'id' | 'returnNumber' | 'open'>,
  shipping: ReturnShippingRow,
  onDone: () => void,
): ShippingForm {
  const tracks = returnAllows(returnStage(row), 'track');
  const runtime = usePurchasingRuntime();
  const runner = useActionRunner();
  const [courier, setCourier] = useState(shipping.courier ?? '');
  const [resi, setResi] = useState(shipping.resi ?? '');
  const [photo, setPhoto] = useState<MediaRef | null>(shipping.photo);
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  // The day's limit is read once for the form: it is checked again on save and on the server.
  const [at] = useState(() => Date.now());
  const drawersQuery = usePurchasingQuery(
    async (rt) => (await rt.query('shippingDrawers', { at })).rows,
    'shippingDrawers',
  );
  const drawers = drawersQuery.status === 'ready' ? drawersQuery.data : [];
  const drawer = drawers.find((option) => option.ref === picked) ?? drawers[0] ?? null;
  const offersCost = shipping.paid === null && drawer !== null;
  const amount = offersCost ? Math.min(MAX_PAYMENT, Number.parseInt(text, 10) || 0) : 0;
  const details = { courier: courier.trim() || null, resi: resi.trim() || null };
  const tracked =
    tracks &&
    (details.courier !== shipping.courier ||
      details.resi !== shipping.resi ||
      photo?.mediaId !== shipping.photo?.mediaId);
  const changed = tracked || amount > 0;

  const key: PurchasingKey | null =
    details.courier === null && details.resi === null && photo === null && amount === 0
      ? 'purchasing.shipping.needSomething'
      : amount > 0 && photo === null
        ? 'purchasing.shipping.needPhoto'
        : amount > 0 &&
            drawer !== null &&
            drawer.limit !== null &&
            drawer.takenToday + amount > drawer.limit
          ? 'purchasing.shipping.aboveLimit'
          : null;

  const capturePhoto = runtime.capturePhoto;
  const { capture } = useCapture(runner);
  return {
    runner,
    tracks,
    courier,
    setCourier,
    resi,
    setResi,
    photo,
    takePhoto:
      capturePhoto === undefined
        ? null
        : () => {
            void capture(() => capturePhoto({ title: tp('purchasing.shipping.photo') })).then(
              (captured) => {
                if (captured !== undefined && captured !== null) setPhoto(captured.mediaRef);
              },
            );
          },
    cost:
      offersCost && drawer !== null
        ? {
            text,
            setText: (next) => setText(next.replace(/\D/g, '').slice(0, 9)),
            drawers,
            drawer: drawer.ref,
            setDrawer: setPicked,
          }
        : null,
    problem: key === null ? null : tp(key),
    dirty: changed,
    save: () => {
      if (runner.busy || key !== null) return;
      if (!changed) {
        onDone();
        return;
      }
      void runner
        .run(() =>
          runtime.run('noteReturnShipping', {
            returnId: row.id,
            ...details,
            photo,
            track: tracked,
            paid:
              amount > 0 && drawer !== null
                ? {
                    amount,
                    drawer: drawer.ref,
                    reason: tp('purchasing.shipping.kasReason', { number: row.returnNumber }),
                    category: 'transport',
                  }
                : null,
          }),
        )
        .then((done) => {
          if (done !== undefined) onDone();
        });
    },
  };
}
