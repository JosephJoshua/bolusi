// Small steps on a servisan, the same on the phone and the PC: the day the phone is promised for
// moved, which the customer can be told at once, a note for whoever has the phone next, and a call
// to the customer.
// Each app only draws the form.
import { formatDayTime, formatPhone } from '@bolusi/i18n';
import { useState } from 'react';

import { useActionRunner } from '../screen-kit/index.js';

import { bookingDayLabel } from './bookings-view.js';
import { whatsAppNumber } from './customer-message.js';
import { readyAtFor } from './flows.js';
import { tn } from './i18n.js';
import { READY_UNKNOWN, sortReadyOptions, storeIntakeOptions } from './intake-options.js';
import type { TicketDetailRow } from './queries.js';
import { useIntakeOptionSettings, useRepairRuntime, useStoreHours } from './runtime.js';

/** Offered beside the store's own choices: a phone waiting for a part takes longer than intake. */
const LATER_DAYS = ['7', '14'];

/**
 * `onDone` gets the servisan as it reads now, and whether the customer is to be told. The days are
 * said as dates: "3 hari" would count from today here, and from the intake on the slip.
 */
export function useChangeReadyBy(
  ticket: TicketDetailRow,
  now: () => number,
  onDone: (moved: TicketDetailRow, tell: boolean) => void,
) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const settings = useIntakeOptionSettings();
  const hours = useStoreHours();
  // The days stand still while the step is open.
  const [opened] = useState(now);
  const [picked, setPicked] = useState('');
  const own = settings.status === 'ready' ? storeIntakeOptions(settings.data).readyBy : [];
  const was = ticket.estimatedReadyAt;
  // The same day again is no news to the customer, whatever its hour.
  const kept = was !== null && was > opened ? bookingDayLabel(was, opened) : null;
  const ids = new Set([...own.map(({ id }) => id), ...LATER_DAYS, READY_UNKNOWN]);
  const choices = sortReadyOptions([...ids].map((id) => ({ id, label: null })))
    .map(({ id }) => ({ id, at: readyAtFor(id, opened, hours) }))
    .map(({ id, at }) => ({
      id,
      at,
      label: at === null ? tn('repair.ready.unknown') : bookingDayLabel(at, opened),
    }))
    // A day is offered once, at its later hour: late in the evening "today" falls on tomorrow too.
    .filter(
      ({ at, label }, n, all) =>
        at !== was && label !== kept && !all.slice(n + 1).some((later) => later.label === label),
    );
  const choice = choices.find(({ id }) => id === picked);
  const save = (tell: boolean): void => {
    if (choice === undefined) return;
    const estimatedReadyAt = choice.at;
    void runner
      .run(() => runtime.run('changeReadyBy', { ticketId: ticket.id, estimatedReadyAt }))
      .then((result) => {
        if (result !== undefined) onDone({ ...ticket, estimatedReadyAt }, tell);
      });
  };
  return {
    runner,
    options: choices.map(({ id, label }) => ({ value: id, label })),
    picked,
    pick: setPicked,
    was: was === null ? null : tn('repair.ticket.readyByWas', { date: formatDayTime(was) }),
    /** The customer has a number WhatsApp can open. */
    canTell: whatsAppNumber(ticket.customerPhone) !== null,
    complete: choice !== undefined,
    save,
  };
}

/** What the page says once the day is moved, with the day, so nobody has to look for it. */
export function readyByDone(moved: Pick<TicketDetailRow, 'estimatedReadyAt'>, now: number): string {
  const at = moved.estimatedReadyAt;
  return at === null
    ? tn('repair.done.readyByUnknown')
    : tn('repair.done.readyByChanged', { date: bookingDayLabel(at, now) });
}

/**
 * After ringing the customer: did they answer, and a note if one is worth keeping. `phones` holds
 * the number tapped; the PC, which dials nothing, gives both and asks which.
 */
export function useLogCall(ticketId: string, phones: readonly string[], onDone: () => void) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [answered, setAnswered] = useState<'yes' | 'no' | ''>('');
  const [phone, setPhone] = useState(phones.length === 1 ? phones[0]! : '');
  const [note, setNote] = useState('');
  const submit = (): void => {
    if (answered === '' || phone === '') return;
    void runner
      .run(() => runtime.run('logCall', { ticketId, phone, answered: answered === 'yes', note }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    options: [
      { value: 'yes' as const, label: tn('repair.call.answered') },
      { value: 'no' as const, label: tn('repair.call.unanswered') },
    ],
    answered,
    setAnswered,
    note,
    setNote,
    phones: phones.map((value) => ({ value, label: formatPhone(value) })),
    phone,
    setPhone,
    complete: answered !== '' && phone !== '',
    dirty: answered !== '' || note.trim() !== '',
    submit,
  };
}

export function useAddNote(ticketId: string, onDone: () => void) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [note, setNote] = useState('');
  const complete = note.trim() !== '';
  const submit = (): void => {
    if (!complete) return;
    void runner
      .run(() => runtime.run('addNote', { ticketId, note }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return { runner, note, setNote, complete, submit };
}
