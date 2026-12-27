// What a person does with several chats or messages at once (product-scope.md, "Internal chat"),
// for phone and PC alike: only the unread chats, several messages ticked, and a day to go to.
import { storeDayOf } from '@bolusi/schemas';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { StaffChatSearch } from './staff-chat-search.js';

export interface StaffChatUnread {
  /** Only the chats with something unread are listed. */
  readonly on: boolean;
  readonly toggle: () => void;
  readonly off: () => void;
}

/**
 * The list of chats narrowed to the unread ones. It and a search never narrow the list together:
 * whichever is asked for last clears the other.
 */
export function useStaffChatUnread(
  search: Pick<StaffChatSearch, 'text' | 'kinds' | 'starred' | 'clear'>,
): StaffChatUnread {
  const [on, setOn] = useState(false);
  const { clear } = search;
  const asking = search.text !== '' || search.kinds.length > 0 || search.starred;
  if (on && asking) setOn(false);
  return {
    on: on && !asking,
    toggle: () => {
      if (!on) clear();
      setOn(!on);
    },
    off: useCallback(() => setOn(false), []),
  };
}

export interface StaffChatSelection {
  /** Messages are being ticked: a press on one ticks it. */
  readonly active: boolean;
  /** The ticked ones that still stand. */
  readonly chosen: ReadonlySet<string>;
  /** One more was pressed than go together. */
  readonly full: boolean;
  /** Starts with this message ticked. */
  readonly start: (messageId: string) => void;
  readonly toggle: (messageId: string) => void;
  readonly leave: () => void;
}

const NONE: ReadonlySet<string> = new Set();

/** Several messages of one open conversation ticked. With the last tick gone it is over. */
export function useStaffChatSelection({
  stands,
  most,
}: {
  /** Which of these can still be ticked: one deleted meanwhile falls out. */
  readonly stands: (chosen: ReadonlySet<string>) => readonly string[];
  readonly most: number;
}): StaffChatSelection {
  const [ticked, setTicked] = useState(NONE);
  const [full, setFull] = useState(false);
  const chosen = useMemo(
    () => (ticked.size === 0 ? NONE : new Set(stands(ticked))),
    [ticked, stands],
  );
  const now = useRef(chosen);
  now.current = chosen;
  const start = useCallback((messageId: string) => {
    setFull(false);
    setTicked(new Set([messageId]));
  }, []);
  const toggle = useCallback(
    (messageId: string) => {
      const next = new Set(now.current);
      const over = !next.delete(messageId) && next.size >= most;
      setFull(over);
      if (over) return;
      if (!now.current.has(messageId)) next.add(messageId);
      setTicked(next);
    },
    [most],
  );
  const leave = useCallback(() => {
    setFull(false);
    setTicked(NONE);
  }, []);
  // One deleted meanwhile leaves room again.
  return {
    active: chosen.size > 0,
    chosen,
    full: full && chosen.size >= most,
    start,
    toggle,
    leave,
  };
}

/** Why the day asked for did not open. */
export type StaffChatDayTrouble = 'none' | 'offline' | 'failed';

export interface StaffChatDay {
  /** The day the server is being asked about; null when none is. */
  readonly asking: number | null;
  readonly trouble: { readonly kind: StaffChatDayTrouble; readonly day: number } | null;
  readonly choose: (day: number) => void;
}

/** The first message of a day in one conversation, found and gone to. */
export function useStaffChatDay({
  conversationId,
  find,
  onFound,
}: {
  readonly conversationId: string | null;
  readonly find: (
    conversationId: string,
    day: string,
  ) => Promise<
    | {
        readonly ok: true;
        readonly value: {
          readonly message: { readonly id: string; readonly receivedAt: number } | null;
        };
      }
    | { readonly ok: false; readonly reason: 'offline' | 'refused' | 'gone' | 'failed' }
  >;
  /** `later`: nothing was written on the day asked for, and the message is from this later time. */
  readonly onFound: (messageId: string, day: number, later: number | null) => void;
}): StaffChatDay {
  const [asking, setAsking] = useState<number | null>(null);
  const [trouble, setTrouble] = useState<StaffChatDay['trouble']>(null);
  // An answer to a day that is no longer the one asked for, or for another conversation, is dropped.
  const asked = useRef(0);
  useEffect(() => {
    setAsking(null);
    setTrouble(null);
    return () => {
      asked.current += 1;
    };
  }, [conversationId]);
  const found = useRef(onFound);
  found.current = onFound;
  const choose = useCallback(
    (day: number) => {
      if (conversationId === null) return;
      asked.current += 1;
      const mine = asked.current;
      const on = storeDayOf(day);
      setAsking(day);
      setTrouble(null);
      void find(conversationId, on).then((answer) => {
        if (asked.current !== mine) return;
        setAsking(null);
        if (!answer.ok) {
          setTrouble({ kind: answer.reason === 'offline' ? 'offline' : 'failed', day });
          return;
        }
        const { message } = answer.value;
        if (message === null) setTrouble({ kind: 'none', day });
        else {
          const { id, receivedAt } = message;
          found.current(id, day, storeDayOf(receivedAt) === on ? null : receivedAt);
        }
      });
    },
    [conversationId, find],
  );
  return { asking, trouble, choose };
}
