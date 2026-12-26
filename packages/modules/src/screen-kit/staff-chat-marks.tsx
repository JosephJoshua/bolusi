// What an open staff chat shows around its lines (product-scope.md, "Internal chat"): the
// messages pinned at its top, and the place reading stopped when it was opened.
import { useCallback, useEffect, useRef, useState } from 'react';

import type { StaffChatOlder } from './staff-chat.js';

/** Who types in which conversation, as the device's chat controller tells it. */
export type StaffChatTyping = ReadonlyMap<string, readonly string[]>;

export interface StaffChatTypingActions {
  watchTyping(listener: (typing: StaffChatTyping) => void): () => void;
}

const NOBODY_TYPES: StaffChatTyping = new Map();

/**
 * Who types in the person's conversations now, for the list of them. `watching` is true while the
 * list is on show in front of the person: nothing is asked, and nobody is shown, otherwise.
 */
export function useStaffChatTyping(
  actions: StaffChatTypingActions,
  watching: boolean,
): StaffChatTyping {
  const [typing, setTyping] = useState(NOBODY_TYPES);
  useEffect(() => {
    if (!watching) return undefined;
    const stop = actions.watchTyping(setTyping);
    return () => {
      stop();
      setTyping(NOBODY_TYPES);
    };
  }, [actions, watching]);
  return watching ? typing : NOBODY_TYPES;
}

const MINUTE_MS = 60_000;

/**
 * What a conversation's lines are drawn from: the chats and the clock as they were, until something
 * a line shows changes (`same`) or a minute passes. Typing and what is kept of it redraw no line.
 */
export function useStaffChatTalk<S>(
  state: S,
  now: number,
  same: (a: S, b: S) => boolean,
): { readonly talk: S; readonly minute: number } {
  const held = useRef(state);
  if (!same(held.current, state)) held.current = state;
  return { talk: held.current, minute: now - (now % MINUTE_MS) };
}

export interface StaffChatPins<P> {
  /** The pin the bar shows; null when none is pinned. */
  readonly shown: P | null;
  /** Its place among them, from 1, the last pinned first. */
  readonly position: number;
  readonly total: number;
  /** Goes to the message shown, which the bar keeps showing; pressed again, to the one before it. */
  readonly press: () => void;
  /** Pins a message, or asks first when it would take the oldest pin's place. */
  readonly pin: (messageId: string) => void;
  /** The pin a new one would replace, while that is being asked. */
  readonly replacing: P | null;
  readonly replace: () => void;
  readonly keep: () => void;
}

/** The pinned messages of one open conversation, `pins` last pinned first. */
export function useStaffChatPins<P extends { readonly messageId: string }>({
  pins,
  most,
  onPin,
  onGo,
}: {
  readonly pins: readonly P[];
  /** How many a conversation keeps. */
  readonly most: number;
  readonly onPin: (messageId: string) => void;
  readonly onGo: (messageId: string) => void;
}): StaffChatPins<P> {
  const [at, setAt] = useState(0);
  // The message shown has been gone to.
  const [went, setWent] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  // A pin added or taken away starts the bar again at the newest.
  const key = pins.map((pin) => pin.messageId).join(',');
  const [keyed, setKeyed] = useState(key);
  if (keyed !== key) {
    setKeyed(key);
    setAt(0);
    setWent(false);
  }
  const index = keyed === key && at < pins.length ? at : 0;
  const shown = pins[index] ?? null;
  const oldest = pins.length >= most ? (pins[pins.length - 1] ?? null) : null;
  return {
    shown,
    position: index + 1,
    total: pins.length,
    press: () => {
      const next = went ? (index + 1) % pins.length : index;
      const pin = pins[next];
      if (pin === undefined) return;
      onGo(pin.messageId);
      setAt(next);
      setWent(true);
    },
    pin: (messageId) => {
      if (oldest === null) onPin(messageId);
      else setAsking(messageId);
    },
    replacing: asking === null ? null : oldest,
    replace: () => {
      if (asking !== null) onPin(asking);
      setAsking(null);
    },
    keep: () => setAsking(null),
  };
}

export interface StaffChatStart {
  /** The message "Pesan baru" stands over; null when nothing was unread. */
  readonly newFrom: string | null;
  /** The conversation has yet to be brought to that place: nothing counts as seen until then. */
  readonly placing: boolean;
  /** The place is known: it is to be brought on show now. */
  readonly known: boolean;
  /** Older messages are needed before the place is known. */
  readonly older: boolean;
  /** The place is on show, or cannot be reached. */
  readonly placed: () => void;
}

/** How long an opened conversation waits at most to hear whether something in it is unread. */
const START_WAIT_MS = 5_000;

/**
 * Where an open conversation starts: at the first message not read when it was opened. `readTo` is
 * how far it was read, null when nothing is unread, undefined until the conversation is here.
 * What the device held may be older than the message the person came for, so with nothing unread it
 * asks the server (`sync`) before it says so. Mounted anew for each conversation opened. Opened at
 * a found message, it does not move there.
 */
export function useStaffChatStart(
  readTo: number | null | undefined,
  first: (readTo: number | null) => { readonly messageId: string | null; readonly older: boolean },
  elsewhere: boolean,
  sync: () => Promise<unknown>,
): StaffChatStart {
  const [asking, setAsking] = useState(!elsewhere && typeof readTo !== 'number');
  const ask = useRef(sync);
  useEffect(() => {
    if (!asking) return undefined;
    const answered = (): void => setAsking(false);
    const timer = setTimeout(answered, START_WAIT_MS);
    void ask.current().then(answered, answered);
    return () => clearTimeout(timer);
  }, [asking]);
  // Kept from the opening, so the line does not move as the messages under it are read.
  const opened = useRef<number | null | undefined>(undefined);
  if (opened.current === undefined && (typeof readTo === 'number' || !asking)) {
    opened.current = readTo;
  }
  const waiting = asking && opened.current === undefined;
  const [done, setDone] = useState(elsewhere);
  const { messageId, older } = first(opened.current ?? null);
  const newFrom = older ? null : messageId;
  const placing = !done && (waiting || older || newFrom !== null);
  return {
    newFrom,
    older,
    placing,
    known: placing && !waiting && !older,
    placed: useCallback(() => setDone(true), []),
  };
}

/** Fetches the older messages the start needs, and gives up on it where they cannot be had. */
export function useStaffChatStartOlder(
  start: StaffChatStart,
  room: { readonly older: StaffChatOlder; readonly loadOlder: () => void },
): void {
  const needed = start.placing && start.older;
  const { placed } = start;
  const { older, loadOlder } = room;
  useEffect(() => {
    if (!needed) return;
    if (older === 'idle') loadOlder();
    else if (older !== 'loading') placed();
  }, [needed, older, loadOlder, placed]);
}
