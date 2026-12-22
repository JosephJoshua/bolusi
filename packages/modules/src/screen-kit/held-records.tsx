// Records named in a list the server made (a Tanya AI answer): only those this device holds, and
// this person may read here, open. Each is looked up as the staff chat's cards are.
import { useEffect, useRef, useState } from 'react';
import type { ChatCardRef } from '@bolusi/schemas';

import { recordPress } from './record-opener.js';
import type { StaffChatCards } from './staff-chat.js';

/** How the app finds a record here and opens it; the chat's cards do both. */
export interface HeldRecords extends Pick<StaffChatCards, 'lookup' | 'opener'> {
  /** Opens a message of Chat at its place in its conversation; absent where Chat is not. */
  readonly openMessage?: ((message: MessagePlace) => void) | undefined;
}

/** Where a message stands. */
export interface MessagePlace {
  readonly conversationId: string;
  readonly messageId: string;
}

export interface NamedRecord extends ChatCardRef {
  readonly at: number;
}

const keyOf = (record: ChatCardRef): string => `${record.kind}:${record.id}`;

/** What opens each record of a list; undefined while it is looked up, or where it is not held. */
export function useHeldRecords(
  held: HeldRecords | undefined,
  records: readonly (NamedRecord | null)[],
): (record: NamedRecord | null) => (() => void) | undefined {
  const [here, setHere] = useState<ReadonlySet<string>>(() => new Set());
  const asked = useRef(new Set<string>());
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    if (held === undefined) return;
    for (const record of records) {
      if (record === null || recordPress(record, record.at, held.opener) === undefined) continue;
      const key = keyOf(record);
      if (asked.current.has(key)) continue;
      asked.current.add(key);
      void held.lookup({ kind: record.kind, id: record.id }).then((hit) => {
        if (hit !== null && live.current) setHere((now) => new Set(now).add(key));
      });
    }
  }, [held, records]);
  return (record) =>
    record !== null && here.has(keyOf(record))
      ? recordPress({ kind: record.kind, id: record.id }, record.at, held?.opener)
      : undefined;
}
