// WhatsApp messages from the counter to the customer (owner decision, 2026-10-28): the link to follow
// the repair online, the phone is ready to collect, or a price change waits for the customer's yes. The app writes the message and opens
// WhatsApp on the customer's number; the counter person checks it and presses send. The messages the server
// sends by itself are templates of their own (apps/server/src/whatsapp/templates.ts).
//
// Platform-free, so the phone and the counter PC write the same words.
import { unrepairableReasonLabel } from './labels.js';
import { formatMoney } from '@bolusi/i18n';

import { amountOwed, balanceAfterDownPayment, type RepairAbilities } from './flows.js';
import { greetingName } from './greeting.js';
import { tn, type RepairKey } from './i18n.js';
import type { QuoteLineRow, TicketDetailRow } from './queries.js';
import { whatsAppNumber, whatsAppUrl } from '../shared/whatsapp.js';
import { flaggedMissing } from './phone-check.js';
import { paperDate } from '../screen-kit/paper-dates.js';
import { statusLink } from './status-link.js';
import { reviewAsked } from './reminders.js';

export { whatsAppNumber, whatsAppUrl };

export type CustomerMessageKind = 'statusLink' | 'ready' | 'priceChange' | 'review' | 'readyBy';

/** The button that writes each message: send the link, tell the customer, or ask them. */
export const MESSAGE_ACTION_KEY: Readonly<Record<CustomerMessageKind, RepairKey>> = {
  statusLink: 'repair.message.sendLink',
  ready: 'repair.message.notify',
  priceChange: 'repair.message.ask',
  review: 'repair.message.askReview',
  readyBy: 'repair.message.notify',
};

/** The messages whose tap is recorded: a reminder to collect, and the review ask. */
export const RECORDED_MESSAGE: Readonly<Partial<Record<CustomerMessageKind, 'pickup' | 'review'>>> =
  { ready: 'pickup', review: 'review' };

/** The servisan's status page under `site`; null without a link code or a site. */
function linkOf(ticket: Pick<TicketDetailRow, 'statusCode'>, site: string | null): string | null {
  return ticket.statusCode === null || site === null ? null : statusLink(site, ticket.statusCode);
}

/**
 * The message the counter can send now, or null. A finished phone still in the store with no price
 * waiting is ready to collect, unless the latest Cek HP did not find it; an open one with changes
 * waiting needs the customer's answer; any other phone in the store can have its status link sent
 * (right after intake, mostly). Mirrors who talks to the customer: whoever takes in phones and
 * records the customer's yes.
 */
export function customerMessageKind(
  ticket: Pick<
    TicketDetailRow,
    | 'location'
    | 'outcome'
    | 'pendingProposals'
    | 'customerPhone'
    | 'statusCode'
    | 'claimOfTicketId'
    | 'events'
    | 'outAt'
    | 'missingSince'
  >,
  can: Pick<RepairAbilities, 'intake' | 'quoteChange'>,
  site: string | null = null,
  reviewLink: string | null = null,
): CustomerMessageKind | null {
  if (whatsAppNumber(ticket.customerPhone) === null) return null;
  if (ticket.location !== 'in_store') {
    // After pickup, when this customer is due a review ask (the caller passes the link only then);
    // a claim's customer is not asked to praise a repair that came back.
    return can.intake &&
      reviewLink !== null &&
      ticket.outcome === 'repaired' &&
      ticket.claimOfTicketId === null &&
      !reviewAsked(ticket.events)
      ? 'review'
      : null;
  }
  // Not on its shelf at the latest Cek HP: nobody is told to come for it until it is found.
  const ready = can.intake && !flaggedMissing(ticket) ? 'ready' : null;
  if (ticket.outcome === 'cancelled') return ready;
  if (ticket.pendingProposals > 0) return can.quoteChange ? 'priceChange' : null;
  if (ticket.outcome === 'repaired') return ready;
  return can.intake && linkOf(ticket, site) !== null ? 'statusLink' : null;
}

/** The WhatsApp link that opens this message to the customer, or null without a usable number. */
export function customerMessageUrl(
  kind: CustomerMessageKind,
  ticket: TicketDetailRow,
  storeName: string | null,
  site: string | null = null,
  link: (number: string, text: string) => string = whatsAppUrl,
  reviewLink: string | null = null,
): string | null {
  const number = whatsAppNumber(ticket.customerPhone);
  return number === null
    ? null
    : link(number, customerMessage(kind, ticket, storeName, site, reviewLink));
}

const READY_OPENING = {
  repaired: {
    first: { plain: 'repair.message.ready', at: 'repair.message.readyAt' },
    reminder: { plain: 'repair.message.reminder', at: 'repair.message.reminderAt' },
  },
  cancelled: {
    first: { plain: 'repair.message.cancelled', at: 'repair.message.cancelledAt' },
    reminder: {
      plain: 'repair.message.reminderCancelled',
      at: 'repair.message.reminderCancelledAt',
    },
  },
  unrepairable: {
    first: { plain: 'repair.message.unrepairable', at: 'repair.message.unrepairableAt' },
    reminder: {
      plain: 'repair.message.reminderCancelled',
      at: 'repair.message.reminderCancelledAt',
    },
  },
} as const satisfies Record<string, Record<string, { plain: RepairKey; at: RepairKey }>>;

function device(ticket: Pick<TicketDetailRow, 'deviceBrand' | 'deviceModel'>): string {
  return [ticket.deviceBrand.trim(), ticket.deviceModel.trim()].filter((s) => s !== '').join(' ');
}

/** What their deposit ("Titipan") paid and what is left, so the customer can check it. */
function depositLines({ deposit }: TicketDetailRow): string[] {
  return deposit === null
    ? []
    : [
        tn('repair.message.fromDeposit', {
          paid: formatMoney(deposit.paid),
          left: formatMoney(deposit.left),
        }),
      ];
}

/** The money lines of a ready message: what is owed, and the down payment taken off it. */
function owedLines(ticket: TicketDetailRow): string[] {
  const owed = amountOwed(ticket);
  const cancelled = ticket.outcome === 'cancelled';
  const lines: string[] = [];
  if (!cancelled || owed > 0) {
    lines.push(
      tn(
        ticket.unrepairableReason !== null
          ? 'repair.message.checkFee'
          : cancelled
            ? 'repair.message.fee'
            : 'repair.message.total',
        { amount: formatMoney(owed) },
      ),
    );
  }
  if (ticket.downPayment !== null) {
    const balance = balanceAfterDownPayment(owed, ticket.downPayment);
    lines.push(tn('repair.message.downPayment', { amount: formatMoney(ticket.downPayment) }));
    const key: RepairKey =
      balance.kind === 'refund' ? 'repair.message.refund' : 'repair.message.due';
    lines.push(tn(key, { amount: formatMoney(balance.amount) }));
  }
  return [...lines, ...depositLines(ticket)];
}

function priceLine(line: QuoteLineRow): string {
  return `- ${line.description}: ${formatMoney(line.amount)}`;
}

/**
 * The words of a message, in the app's language like the slips. `storeName` is the name the customer
 * knows the store by (the slips' header); null leaves it out. With a `site`, every message carries
 * the servisan's status link.
 */
export function customerMessage(
  kind: CustomerMessageKind,
  ticket: TicketDetailRow,
  storeName: string | null,
  site: string | null = null,
  reviewLink: string | null = null,
): string {
  // "Kak Yakobus", not "Kak Yakobus Mandowen": the first name is how the counter greets them.
  const name = greetingName(ticket.customerName);
  const phone = device(ticket);
  const number = tn('repair.message.number', { number: ticket.ticketNumber });
  const link = linkOf(ticket, site);
  const track = link === null ? [] : [tn('repair.message.track', { link })];
  if (kind === 'statusLink') {
    const waits = ticket.outcome === 'waiting_for_parts';
    const values = { name, device: phone };
    return [
      storeName === null
        ? tn(waits ? 'repair.message.update' : 'repair.message.received', values)
        : tn(waits ? 'repair.message.updateAt' : 'repair.message.receivedAt', {
            ...values,
            store: storeName,
          }),
      number,
      ...(waits
        ? [
            tn('repair.message.status', {
              status: tn('repair.customerPage.step.waitingForParts'),
            }),
          ]
        : []),
      ...depositLines(ticket),
      ...track,
      tn('repair.message.thanks'),
    ].join('\n');
  }
  if (kind === 'readyBy') {
    const at = ticket.estimatedReadyAt;
    return [
      at === null
        ? tn('repair.message.readyByUnknown', { name, device: phone })
        : tn('repair.message.readyBy', { name, device: phone, date: paperDate(at) }),
      number,
      ...track,
      tn('repair.message.thanks'),
    ].join('\n');
  }
  if (kind === 'priceChange') {
    const waiting = ticket.quoteLines.filter((line) => line.status === 'proposed');
    // Prices to pick one from have no total together.
    if (waiting.some((line) => line.choiceId !== null)) {
      return [
        tn('repair.message.priceChoices', { name, device: phone }),
        number,
        ...waiting.map(priceLine),
        ...track,
        tn('repair.message.askPick'),
      ].join('\n');
    }
    const total = ticket.quoteTotal + waiting.reduce((sum, line) => sum + line.amount, 0);
    return [
      tn('repair.message.priceChange', { name, device: phone }),
      number,
      ...waiting.map(priceLine),
      tn('repair.message.newTotal', { amount: formatMoney(total) }),
      ...track,
      tn('repair.message.askAgree'),
    ].join('\n');
  }
  if (kind === 'review') {
    return [
      storeName === null
        ? tn('repair.message.review', { name, device: phone })
        : tn('repair.message.reviewAt', { name, device: phone, store: storeName }),
      ...(reviewLink === null ? [] : [tn('repair.message.reviewLink', { link: reviewLink })]),
      tn('repair.message.thanks'),
    ].join('\n');
  }
  // Told before since it was ready: the next message reminds rather than announces.
  const key =
    READY_OPENING[
      ticket.unrepairableReason !== null
        ? 'unrepairable'
        : ticket.outcome === 'cancelled'
          ? 'cancelled'
          : 'repaired'
    ][ticket.reminders > 0 ? 'reminder' : 'first'];
  const opening =
    storeName === null
      ? tn(key.plain, { name, device: phone })
      : tn(key.at, { name, device: phone, store: storeName });
  const why =
    ticket.unrepairableReason === null || ticket.reminders > 0
      ? []
      : [
          tn('repair.message.unrepairableReason', {
            reason: unrepairableReasonLabel(ticket.unrepairableReason),
          }),
        ];
  return [
    opening,
    number,
    ...why,
    ...owedLines(ticket),
    ...track,
    tn('repair.message.thanks'),
  ].join('\n');
}

/**
 * A message with news written in Tanya AI about this servisan: the usual greeting, the news, the
 * servisan number and its status link. The person reads it again in WhatsApp before sending.
 */
export function customerNote(
  ticket: TicketDetailRow,
  note: string,
  storeName: string | null,
  site: string | null = null,
): string {
  const name = greetingName(ticket.customerName);
  const phone = device(ticket);
  const link = linkOf(ticket, site);
  return [
    storeName === null
      ? tn('repair.message.update', { name, device: phone })
      : tn('repair.message.updateAt', { name, device: phone, store: storeName }),
    note.trim(),
    tn('repair.message.number', { number: ticket.ticketNumber }),
    ...(link === null ? [] : [tn('repair.message.track', { link })]),
    tn('repair.message.thanks'),
  ].join('\n');
}
