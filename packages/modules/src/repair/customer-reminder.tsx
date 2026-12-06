// Messages to a customer, the same on the phone and the PC: opening WhatsApp with a pickup reminder
// or a review ask is the reminder, so the board counts it from that tap; a message drafted in Tanya
// AI is written from the servisan as this device holds it. Each app only opens WhatsApp its own way.
import type { ActionRunner } from '../screen-kit/index.js';

import { RECORDED_MESSAGE, customerNote, type CustomerMessageKind } from './customer-message.js';
import { useRepairRuntime, type RepairRuntime } from './runtime.js';
import { whatsAppNumber, whatsAppUrl } from '../shared/whatsapp.js';

/** Records that `kind` was opened for the servisan's customer, when it is a message that counts. */
export function useRecordCustomerMessage(
  runner: ActionRunner,
): (kind: CustomerMessageKind, ticketId: string) => void {
  const runtime = useRepairRuntime();
  return (kind, ticketId) => {
    const about = RECORDED_MESSAGE[kind];
    if (about === undefined) return;
    void runner.run(() => runtime.run('recordReminder', { ticketId, about }));
  };
}

/**
 * The WhatsApp link that opens `note` to the servisan's customer, or null when this device does not
 * hold the servisan or its customer's number cannot take a message.
 */
export async function customerNoteUrl(
  runtime: RepairRuntime,
  ticketId: string,
  note: string,
  link: (number: string, text: string) => string = whatsAppUrl,
): Promise<string | null> {
  const ticket = (await runtime.query('getTicket', { ticketId })).rows[0];
  const number = whatsAppNumber(ticket?.customerPhone ?? null);
  if (ticket === undefined || number === null) return null;
  const storeName =
    (await runtime.query('printSettings', {})).rows[0]?.name ??
    (await runtime.printing?.storeName()) ??
    null;
  return link(number, customerNote(ticket, note, storeName, runtime.statusSite));
}
