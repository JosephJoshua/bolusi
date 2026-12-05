// Recording a message to a customer, the same on the phone and the PC: opening WhatsApp with a
// pickup reminder or a review ask is the reminder, so the board counts it from that tap. Each app
// only opens WhatsApp its own way.
import type { ActionRunner } from '../screen-kit/index.js';

import { RECORDED_MESSAGE, type CustomerMessageKind } from './customer-message.js';
import { useRepairRuntime } from './runtime.js';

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
