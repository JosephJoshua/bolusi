// A message to a customer Tanya AI wrote, checked and changed inside the chat exactly as the customer
// will read it, then opened in WhatsApp for the person to send.
import { useEffect, useState } from 'react';

import { useOpenAttempt } from '../screen-kit/index.js';

import { writtenCustomerNote, type CustomerNote } from './customer-reminder.js';
import type { RepairRuntime } from './runtime.js';

/** The message as the answer drafted it. */
export interface MessageDraftInput {
  readonly ticketId: string;
  readonly ticketNumber: string;
  readonly customerName: string;
  /** The phone, as the servisan names it. */
  readonly device: string;
  readonly note: string;
}

export interface MessageDraftCardProps {
  readonly draft: MessageDraftInput;
  readonly runtime: RepairRuntime;
  /** Opens WhatsApp on the number with these words; false when it could not. */
  readonly onOpen: (message: CustomerNote) => Promise<boolean>;
}

export function useMessageDraft({ draft, runtime, onOpen }: MessageDraftCardProps) {
  const [note, setNote] = useState(draft.note);
  // The words the fields were opened with, to go back to; null while they are closed.
  const [before, setBefore] = useState<string | null>(null);
  // Undefined while it is written; null when this device cannot write to the customer.
  const [message, setMessage] = useState<CustomerNote | null | undefined>(undefined);
  const { ticketId } = draft;
  useEffect(() => {
    let current = true;
    void writtenCustomerNote(runtime, ticketId, note.trim()).then(
      (written) => {
        if (current) setMessage(written);
      },
      () => {
        if (current) setMessage(null);
      },
    );
    return () => {
      current = false;
    };
  }, [runtime, ticketId, note]);
  const opening = useOpenAttempt(() =>
    message === null || message === undefined ? Promise.resolve(false) : onOpen(message),
  );
  return {
    note,
    setNote,
    editing: before !== null,
    turn:
      before === null
        ? { cancel: false, press: () => setBefore(note) }
        : {
            cancel: true,
            press: () => {
              setNote(before);
              setBefore(null);
            },
          },
    /** The whole message, greeting and all; the news alone where it cannot be written here. */
    text: message?.text ?? note,
    phone: message?.phone ?? null,
    ready: note.trim() !== '' && message !== null && message !== undefined,
    open: () => opening.open?.(),
    failed: opening.failed || message === null,
    /** The phone's name stays on one line ("Samsung Galaxy A14"), never split mid-name. */
    device: draft.device.replace(/ /g, '\u00a0'),
  };
}
