// Goods for another store Tanya AI filled in, sent where it was asked for: inside the chat. They are
// sent by the send form's own command (`useSendTransfer`), under the draft's own id, so it becomes
// one transfer however often the conversation is opened again.
import type { StockTransferDraft } from '@bolusi/schemas';
import { useState } from 'react';

import type { DraftStanding } from '../../screen-kit/draft.js';
import { ti } from '../i18n.js';
import { useInventoryQuery } from '../runtime.js';
import { useSendTransfer } from './actions.js';
import { canSend, type SendDraft, type SendLine } from './form.js';
import type { TransferDetailRow } from './queries.js';
import { answersLine } from './request-forms.js';
import type { StockRequestDetailRow } from './requests.js';
import { transferUndone } from './state.js';

/** The transfer as the answer drafted it. */
export type DraftedTransfer = Pick<
  StockTransferDraft,
  'toStoreId' | 'toStoreName' | 'lines' | 'unmatched'
> &
  DraftStanding;

/** "3 × LCD Samsung Galaxy A15", as the card lists each part. */
export const transferLineText = (line: { readonly qty: number; readonly name: string }): string =>
  ti('inventory.transfer.ai.line', { qty: line.qty, name: line.name });

const headingTo = (store: string): string => ti('inventory.transfer.list.to', { store });

/** How the draft's card stands. */
export type TransferCardState =
  | { readonly kind: 'reading' }
  /**
   * Still to send: the draft as the send form holds it, with what this store has of each part, and
   * what the store it goes to is waiting for from here.
   */
  | {
      readonly kind: 'open';
      readonly start: SendDraft;
      readonly requests: readonly StockRequestDetailRow[];
    }
  /** The transfer it became. */
  | { readonly kind: 'sent'; readonly transfer: TransferDetailRow }
  /** Not sent from here, and why; `earlier` is the transfer it corrects, to cancel first. */
  | {
      readonly kind: 'closed';
      readonly said: string;
      readonly tone: 'muted' | 'warning';
      readonly earlier: TransferDetailRow | null;
    };

/**
 * What became of the draft. One that corrects a transfer already sent opens once that one is back;
 * one this device has not heard of yet is found by the server (`transferSentRule`).
 */
export function useTransferCard(draft: DraftedTransfer): TransferCardState {
  const { turnId, toStoreId, replaces = [] } = draft;
  const read = useInventoryQuery(
    async (rt) => {
      const sent = async (transferId: string): Promise<TransferDetailRow | null> =>
        (await rt.query('getTransfer', { transferId })).rows[0] ?? null;
      const lines = await Promise.all(
        draft.lines.map(async (line) => {
          const item = (await rt.query('getItem', { itemId: line.itemId })).rows[0];
          return { ...line, name: item?.name ?? line.name, onHand: item?.onHand ?? 0 };
        }),
      );
      const earlier = await Promise.all(replaces.map(sent));
      const asked = (await rt.query('listStockRequests', { now: (rt.now ?? Date.now)() })).rows;
      const requests = await Promise.all(
        asked
          .filter(
            (row) => row.direction === 'in' && row.storeId === toStoreId && row.closedAs === null,
          )
          .map(async (row) => (await rt.query('getStockRequest', { requestId: row.id })).rows),
      );
      return {
        transfer: turnId === null ? null : await sent(turnId),
        earlier: earlier.find((row) => row !== null && !transferUndone(row.lines)) ?? null,
        lines,
        requests: requests.flat(),
      };
    },
    `aiTransfer:${[turnId ?? '', ...replaces].join(',')}`,
  );
  if (read.status === 'loading') return { kind: 'reading' };
  const known = read.status === 'ready' ? read.data : null;
  if (known !== null && known.transfer !== null) return { kind: 'sent', transfer: known.transfer };
  const closed = { kind: 'closed', earlier: null } as const;
  if (draft.corrected === true) {
    return { ...closed, said: ti('inventory.transfer.ai.corrected'), tone: 'muted' };
  }
  if (draft.elsewhere === true) {
    const said = ti('inventory.transfer.ai.elsewhere', { store: draft.store?.name ?? '' });
    return { ...closed, said, tone: 'warning' };
  }
  if (known === null) {
    return { ...closed, said: ti('inventory.transfer.ai.unreadable'), tone: 'warning' };
  }
  const { earlier } = known;
  if (earlier !== null) {
    const number = earlier.transferNumber;
    const said = earlier.can.cancel
      ? ti('inventory.transfer.ai.earlier', { number })
      : ti('inventory.transfer.ai.earlierArrived', { number });
    return { ...closed, said, tone: 'warning', earlier };
  }
  return {
    kind: 'open',
    requests: known.requests,
    start: {
      toStoreId,
      lines: known.lines,
      note: '',
      requestId: null,
      ...(turnId === null ? {} : { aiTurnId: turnId }),
      ...(replaces.length === 0 ? {} : { replaces }),
    },
  };
}

/** What a draft not sent from here still shows: where it goes and its parts. */
export const draftedTransferText = (draft: DraftedTransfer) => ({
  headline: headingTo(draft.toStoreName),
  lines: draft.lines.map(transferLineText),
});

/** What was asked for and is not going, for as long as nothing says otherwise. */
export const notSent = (draft: DraftedTransfer) =>
  draft.unmatched.length === 0
    ? null
    : { said: ti('inventory.transfer.ai.unmatched'), items: draft.unmatched };

/** Where the goods come from: the store the draft was filled in for. */
export const sentFrom = (draft: DraftedTransfer): string | undefined =>
  draft.store === undefined
    ? undefined
    : ti('inventory.transfer.ai.from', { store: draft.store.name });

/** What the card says of the transfer it became. */
export function useSentTransfer(draft: DraftedTransfer, transfer: TransferDetailRow) {
  const cancelled = transfer.stage === 'cancelled';
  return {
    headline: headingTo(draft.toStoreName),
    lines: transfer.lines.map((line) => transferLineText({ name: line.name, qty: line.sent })),
    outcome: {
      said: ti(`inventory.transfer.stage.${transfer.stage}`),
      tone: cancelled ? ('muted' as const) : ('success' as const),
    },
  };
}

/** The draft still to send. It reads as a short card, and `turn` opens its counts. */
export function useTransferDraftForm(
  draft: DraftedTransfer,
  start: SendDraft,
  requests: readonly StockRequestDetailRow[],
) {
  const [counts, setSend] = useState(start);
  // The counts are the person's; the stock beside them is read again as it changes.
  const send: SendDraft = {
    ...counts,
    lines: counts.lines.map((line) => ({
      ...line,
      onHand: start.lines.find((now) => now.itemId === line.itemId)?.onHand ?? line.onHand,
    })),
  };
  const askedFor = (request: StockRequestDetailRow, line: SendLine): number =>
    request.lines.find((one) => one.itemId === line.itemId)?.qty ?? 0;
  const about = requests.filter((one) => send.lines.some((line) => askedFor(one, line) > 0));
  // Goods within what that store asked for answer its request, which closes it.
  const answers = about.find((one) => send.lines.every((line) => line.qty <= askedFor(one, line)));

  // Kept until the card has read the transfer back, so its button is never pressable in between.
  const [landed, setLanded] = useState(false);
  const sending = useSendTransfer(() => setLanded(true));
  const [editing, setEditing] = useState(false);
  // What it held as its fields were opened, to go back to.
  const [before, setBefore] = useState(start);
  const isShort = (line: SendLine): boolean => line.qty > Math.max(0, line.onHand);
  return {
    runner: sending.runner,
    draft: send,
    setDraft: setSend,
    editing,
    /** Opens the counts, or goes back from them with nothing changed. */
    turn: editing
      ? {
          label: ti('inventory.transfer.ai.cancelEdit'),
          press: () => {
            setSend(before);
            setEditing(false);
          },
        }
      : {
          label: ti('inventory.transfer.ai.edit'),
          press: () => {
            setBefore(send);
            setEditing(true);
          },
        },
    headline: headingTo(draft.toStoreName),
    lines: send.lines.map((line) =>
      isShort(line)
        ? ti('inventory.transfer.ai.shortLine', {
            line: transferLineText(line),
            extra: line.qty - Math.max(0, line.onHand),
          })
        : transferLineText(line),
    ),
    /** What was not found, else that more goes than the stock here. */
    warning:
      notSent(draft) ?? (send.lines.some(isShort) ? ti('inventory.transfer.ai.short') : null),
    /** The request of that store it answers, or null. */
    answers:
      answers === undefined
        ? null
        : answersLine({ ...send, requestId: answers.id, requestedAt: answers.createdAt }, [
            { id: draft.toStoreId, name: draft.toStoreName },
          ]),
    /** Goods that store asked for apart from this, else what the button does. */
    hint:
      about.length > 0 && answers === undefined
        ? ti('inventory.transfer.ai.requested', { store: draft.toStoreName })
        : ti('inventory.transfer.form.stockLeaves'),
    ready: canSend(send),
    send: () => sending.send({ ...send, requestId: answers?.id ?? null }),
    busy: sending.runner.busy || landed,
  };
}
