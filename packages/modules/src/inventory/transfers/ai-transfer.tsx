// Goods for another store Tanya AI filled in, sent where it was asked for: inside the chat. They are
// sent by the send form's own command (`useSendTransfer`), under the draft's own id, so it becomes
// one transfer however often the conversation is opened again.
import type { StockTransferDraft } from '@bolusi/schemas';
import { useState } from 'react';

import { draftEndSaid, type DraftLine, type DraftStanding } from '../../screen-kit/draft.js';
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
  if (draft.corrected !== undefined) {
    return {
      ...closed,
      said: draftEndSaid(draft.corrected, ti('inventory.transfer.ai.corrected')),
      tone: 'muted',
    };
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
  lines: [...sentFrom(draft), ...draft.lines.map(transferLineText)],
});

/** What was asked for and is not going, for as long as nothing says otherwise. */
export const notSent = (draft: DraftedTransfer) =>
  draft.unmatched.length === 0
    ? null
    : { said: ti('inventory.transfer.ai.unmatched'), items: draft.unmatched };

/** Where the goods come from: the store the draft was filled in for. */
const sentFrom = (draft: DraftedTransfer): readonly DraftLine[] =>
  draft.store === undefined
    ? []
    : [{ said: ti('inventory.transfer.ai.from', { store: draft.store.name }), tone: 'muted' }];

/** What the stock here does not reach for, or null where it does. */
export function shortOf(line: Pick<SendLine, 'qty' | 'onHand'>): string | null {
  const count = Math.max(0, line.onHand);
  if (line.qty <= count) return null;
  return count === 0
    ? ti('inventory.transfer.ai.none')
    : ti('inventory.transfer.ai.short', { count });
}

/** What the card says of the transfer it became. */
export function useSentTransfer(draft: DraftedTransfer, transfer: TransferDetailRow) {
  const cancelled = transfer.stage === 'cancelled';
  return {
    headline: headingTo(draft.toStoreName),
    lines: [
      ...sentFrom(draft),
      ...transfer.lines.map((line) => transferLineText({ name: line.name, qty: line.sent })),
      ...(draft.unmatched.length === 0
        ? []
        : [
            {
              said: ti('inventory.transfer.ai.notSent', { items: draft.unmatched.join(', ') }),
              tone: 'muted' as const,
            },
          ]),
    ],
    outcome: {
      said:
        transfer.stage === 'sent'
          ? ti('inventory.transfer.ai.went')
          : ti(`inventory.transfer.stage.${transfer.stage}`),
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

  const asked = answers === undefined ? about[0] : undefined;

  // Kept until the card has read the transfer back, so its button is never pressable in between.
  const [landed, setLanded] = useState(false);
  const sending = useSendTransfer(() => setLanded(true));
  const asks = sending.asks(send);
  const [editing, setEditing] = useState(false);
  // What it held as its fields were opened, to go back to.
  const [before, setBefore] = useState(start);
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
    from: sentFrom(draft),
    lines: send.lines.flatMap((line): readonly DraftLine[] => {
      const short = shortOf(line);
      return short === null
        ? [transferLineText(line)]
        : [transferLineText(line), { said: short, tone: 'warning' }];
    }),
    /** The request of that store it answers, or null. */
    answers:
      answers === undefined
        ? null
        : answersLine({ ...send, requestId: answers.id, requestedAt: answers.createdAt }, [
            { id: draft.toStoreId, name: draft.toStoreName },
          ]),
    /** What the press asks first, goods that store asked for apart from this, or what it does. */
    hint:
      asks ??
      (asked === undefined
        ? ti('inventory.transfer.form.stockLeaves')
        : ti('inventory.transfer.ai.requested', {
            store: draft.toStoreName,
            items: send.lines
              .filter((line) => askedFor(asked, line) > 0)
              .map((line) => line.name)
              .join(', '),
          })),
    hintWarns: asks !== null || asked !== undefined,
    /** The request to send from instead. */
    requestId: asked?.id ?? null,
    ready: canSend(send),
    send: () => sending.send({ ...send, requestId: answers?.id ?? null }),
    busy: sending.runner.busy || landed,
  };
}
