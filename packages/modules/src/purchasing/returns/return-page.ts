// One return's page, described once for the phone and the PC (screen-kit/record-page.ts): whose
// parts went back and why, how they travel, what became of each, every result the supplier gave,
// and what may be done with it.
import { formatDayTime, formatMoney, keepNumbersWhole } from '@bolusi/i18n';

import { INVENTORY_PERMISSION } from '../../inventory/constants.js';
import type {
  RecordAction,
  RecordBlock,
  RecordPage,
  RecordRow,
} from '../../screen-kit/record-page.js';
import { whatsAppNumber } from '../../shared/whatsapp.js';
import { returnMessageOffered, shippingEditable } from '../claims/claim-list.js';
import type { ReturnShippingRow } from '../claims/queries.js';
import { sendsReturns } from '../constants.js';
import { tp } from '../i18n.js';
import { returnAllows, returnStage } from './machine.js';
import type { ReturnCreditRow, ReturnDetailRow, ReturnSettlementRow } from './queries.js';
import {
  creditWho,
  lineSettled,
  OUTCOME_LABEL,
  PLACE_LABEL,
  recordedAndUndone,
  returnChip,
  returnWhen,
} from './return-form.js';

export type ReturnMove =
  | { readonly kind: 'settle' }
  | { readonly kind: 'message'; readonly shipping: ReturnShippingRow }
  | { readonly kind: 'shipping'; readonly shipping: ReturnShippingRow }
  | { readonly kind: 'voidCredit'; readonly credit: ReturnCreditRow }
  | { readonly kind: 'undoAnswer'; readonly answer: ReturnSettlementRow }
  | { readonly kind: 'cancel'; readonly shippingPaid: boolean };

export function returnPage(
  row: ReturnDetailRow,
  {
    who,
    shipping,
    credits,
    copies,
  }: {
    readonly who: { hasPermission(permissionId: string): boolean };
    /** Null while it is read, and for whoever may not. */
    readonly shipping: ReturnShippingRow | null;
    /** Credit notes are money: empty for whoever does not read the store's bills. */
    readonly credits: readonly ReturnCreditRow[];
    /** Without the supplier's number this app copies the message; the other shares it. */
    readonly copies: boolean;
  },
): RecordPage<ReturnMove> {
  const chip = returnChip(row);
  const settles =
    returnAllows(returnStage(row), 'settle') && who.hasPermission(INVENTORY_PERMISSION.returnParts);
  const travelled =
    shipping !== null &&
    (shipping.courier !== null ||
      shipping.resi !== null ||
      shipping.photo !== null ||
      shipping.paid !== null);
  const sends = shipping !== null && sendsReturns(who);
  const copied = copies && shipping !== null && whatsAppNumber(shipping.supplierPhone) === null;
  const history = historyRows(row, credits, who.hasPermission(INVENTORY_PERMISSION.voidReceipt));
  return {
    title: row.supplierName,
    number: row.returnNumber,
    reference: null,
    chip: { label: tp(chip.key), icon: chip.icon, tone: chip.tone },
    lead: null,
    when: returnWhen(row),
    facts: [
      {
        id: 'reason',
        text: tp('purchasing.return.reasonLine', { reason: keepNumbersWhole(row.reason) }),
        tone: 'text',
      },
    ],
    warning: null,
    primary: settles
      ? {
          id: 'settle',
          label: tp('purchasing.return.settleAction'),
          icon: 'answer',
          move: { kind: 'settle' },
        }
      : null,
    secondary: null,
    send:
      sends && returnMessageOffered(row)
        ? {
            id: 'message',
            label: tp(copied ? 'purchasing.claim.copy' : 'purchasing.claim.whatsapp'),
            icon: copied ? 'copy' : 'send',
            move: { kind: 'message', shipping },
          }
        : null,
    more: [],
    blocks: [
      // A cancelled return says how it travelled only when it did.
      ...(shipping === null || (row.cancelled && !travelled)
        ? []
        : [shippingBlock(shipping, sends && shippingEditable(row, shipping))]),
      {
        kind: 'rows',
        id: 'lines',
        title: tp('purchasing.return.lines'),
        rows: row.lines.map((line) => {
          const settled = lineSettled(line);
          return {
            id: `line.${line.itemId}`,
            title: line.name,
            detail: [
              tp('purchasing.return.lineSent', {
                qty: line.sent,
                place: tp(PLACE_LABEL[line.place]),
              }),
              ...(settled === '' ? [] : [settled]),
            ].join('\n'),
            standing:
              line.open > 0 ? tp('purchasing.return.line.open', { qty: line.open }) : undefined,
            warning: null,
            amount: null,
          };
        }),
        totals: [],
      },
      ...(history.length === 0
        ? []
        : [
            {
              kind: 'rows' as const,
              id: 'history',
              title: tp('purchasing.return.history'),
              rows: history,
              totals: [],
            },
          ]),
    ],
    recorded: null,
    // Recorded by mistake: only while the supplier answered none of it.
    last:
      settles && row.open === row.sent
        ? [
            {
              id: 'cancel',
              label: tp('purchasing.return.cancel'),
              icon: 'cancel',
              danger: true,
              move: { kind: 'cancel', shippingPaid: shipping?.paid != null },
            },
          ]
        : [],
  };
}

/** The courier and its resi, and the shipping paid from the drawer. */
function shippingBlock(shipping: ReturnShippingRow, editable: boolean): RecordBlock<ReturnMove> {
  const photo = shipping.photo === null ? null : tp('purchasing.shipping.photo');
  const [title, ...details] = [shipping.courier, shipping.resi, photo].filter(
    (part): part is string => part !== null,
  );
  const action: RecordAction<ReturnMove> = {
    id: 'shipping.edit',
    label: tp(title === undefined ? 'purchasing.shipping.add' : 'purchasing.shipping.edit'),
    icon: 'travel',
    move: { kind: 'shipping', shipping },
  };
  return {
    kind: 'rows',
    id: 'shipping',
    title: tp('purchasing.shipping.title'),
    ...(editable ? { action } : {}),
    empty: tp('purchasing.shipping.none'),
    rows: [
      ...(title === undefined
        ? []
        : [
            {
              id: 'shipping.travel',
              title,
              detail: details.length === 0 ? null : details.join('\n'),
              warning: null,
              amount: null,
            },
          ]),
      ...(shipping.paid === null
        ? []
        : [
            {
              id: 'shipping.paid',
              title: tp('purchasing.shipping.cost'),
              detail: tp('purchasing.shipping.paidFrom'),
              warning: null,
              amount: shipping.paid.amount,
            },
          ]),
    ],
    totals: [],
  };
}

/** What the supplier decided, newest first, then what was undone, struck through. */
function historyRows(
  row: ReturnDetailRow,
  credits: readonly ReturnCreditRow[],
  undoes: boolean,
): readonly RecordRow<ReturnMove>[] {
  return [
    ...row.settlements.map((settlement) =>
      settlementRow(
        settlement,
        credits.find((credit) => credit.id === settlement.id && credit.voidedAt === null),
        undoes,
      ),
    ),
    ...credits
      .filter((credit) => credit.voidedAt !== null)
      .map((credit) => ({
        id: `voidedCredit.${credit.id}`,
        title: tp('purchasing.return.creditVoided'),
        detail: [
          tp('purchasing.return.reasonLine', { reason: credit.voidReason ?? '' }),
          ...creditWho(credit),
        ].join('\n'),
        warning: null,
        amount: credit.amount,
        struck: true,
      })),
    ...row.undone.map((answer) => ({
      id: `undone.${answer.id}`,
      title: tp('purchasing.return.undone', { outcome: tp(OUTCOME_LABEL[answer.outcome]) }),
      detail: [
        ...answer.lines.map((line) => `${line.name} (${String(line.qty)})`),
        tp('purchasing.return.reasonLine', { reason: answer.reason }),
        ...recordedAndUndone(
          { name: answer.userName, at: answer.at },
          { name: answer.undoneByName, at: answer.undoneAt },
        ),
      ].join('\n'),
      warning: null,
      amount: null,
      struck: true,
    })),
  ];
}

function settlementRow(
  settlement: ReturnSettlementRow,
  credit: ReturnCreditRow | undefined,
  undoes: boolean,
): RecordRow<ReturnMove> {
  const at = formatDayTime(settlement.at);
  return {
    id: `settlement.${settlement.id}`,
    title: tp('purchasing.return.historyTitle', {
      outcome: tp(OUTCOME_LABEL[settlement.outcome]),
      count: settlement.lines.reduce((sum, line) => sum + line.qty, 0),
    }),
    detail: [
      ...settlement.lines.map((line) => `${line.name} (${String(line.qty)})`),
      ...(credit === undefined
        ? []
        : [
            credit.billNumber === null
              ? tp('purchasing.return.creditHeld')
              : tp('purchasing.return.creditBill', { bill: credit.billNumber }),
          ]),
      ...(settlement.note === null
        ? []
        : [
            settlement.outcome === 'cancelled'
              ? tp('purchasing.return.cancelReasonLine', { reason: settlement.note })
              : tp('purchasing.bill.noteLine', { note: settlement.note }),
          ]),
      settlement.userName === null ? at : `${settlement.userName} · ${at}`,
    ].join('\n'),
    warning: null,
    amount: credit === undefined ? null : credit.amount,
    ...(settlement.outcome !== 'credited' && settlement.outcome !== 'cancelled' && undoes
      ? {
          action: {
            id: `undo.${settlement.id}`,
            label: tp('purchasing.return.undo'),
            icon: 'undo',
            spoken: `${tp('purchasing.return.undo')}: ${tp(OUTCOME_LABEL[settlement.outcome])}, ${at}`,
            danger: true,
            move: { kind: 'undoAnswer', answer: settlement },
          },
        }
      : {}),
    ...(credit === undefined
      ? {}
      : {
          action: {
            id: `voidCredit.${credit.id}`,
            label: tp('purchasing.return.voidCredit'),
            icon: 'undo',
            spoken: `${tp('purchasing.return.voidCredit')}: ${formatMoney(credit.amount)}`,
            danger: true,
            move: { kind: 'voidCredit', credit },
          },
        }),
  };
}
