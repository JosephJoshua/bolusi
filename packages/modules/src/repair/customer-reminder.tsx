// Messages to a customer, the same on the phone and the PC: opening WhatsApp with a pickup reminder,
// a review ask or a waiting price counts as telling them, so the board and the automatic messages
// go by that tap; a message drafted in Tanya
// AI is written from the servisan as this device holds it. Each app only opens WhatsApp its own way.
import type { ActionRunner } from '../screen-kit/index.js';

import { RECORDED_MESSAGE, customerNote, type CustomerMessageKind } from './customer-message.js';
import { useRepairRuntime, type RepairRuntime } from './runtime.js';
import { whatsAppNumber } from '../shared/whatsapp.js';

/** Records that `kind` was opened for the servisan's customer, when it is a message that counts. */
export function useRecordCustomerMessage(
  runner: ActionRunner,
): (kind: CustomerMessageKind, ticketId: string) => void {
  const runtime = useRepairRuntime();
  return (kind, ticketId) => {
    if (kind === 'priceChange') {
      void runner.run(() => runtime.run('recordPriceAsked', { ticketId }));
      return;
    }
    const about = RECORDED_MESSAGE[kind];
    if (about === undefined) return;
    void runner.run(() => runtime.run('recordReminder', { ticketId, about }));
  };
}

/** A message as the customer gets it, and the number it goes to. */
export interface CustomerNote {
  /** As WhatsApp takes it, "62812…". */
  readonly number: string;
  /** As the servisan has it. */
  readonly phone: string;
  readonly text: string;
}

/**
 * `note` in the shop's usual message to the servisan's customer, or null when this device does not
 * hold the servisan or its customer's number cannot take a message.
 */
export async function writtenCustomerNote(
  runtime: RepairRuntime,
  ticketId: string,
  note: string,
): Promise<CustomerNote | null> {
  const ticket = (await runtime.query('getTicket', { ticketId })).rows[0];
  const phone = ticket?.customerPhone ?? null;
  const number = whatsAppNumber(phone);
  if (ticket === undefined || phone === null || number === null) return null;
  const storeName =
    (await runtime.query('printSettings', {})).rows[0]?.name ??
    (await runtime.printing?.storeName()) ??
    null;
  return { number, phone, text: customerNote(ticket, note, storeName, runtime.statusSite) };
}
