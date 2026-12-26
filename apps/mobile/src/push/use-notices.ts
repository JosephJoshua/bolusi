// The phone's notifications kept in step with who is here and what they have read (notices.ts).
import type { ChatController } from '@bolusi/device/bootstrap/chat';
import type { ChatState } from '@bolusi/device/models/chat/state';
import { inboxOf } from '@bolusi/device/models/chat/view';
import type { ChatTone } from '@bolusi/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';

import { DEFAULT_TONE, type PhoneNotices } from './notices.js';

/** What of the chats a shown notification hangs on: nothing is looked up while this stays the same. */
function heldBy(state: ChatState): string {
  return JSON.stringify([
    inboxOf(state).map(({ conversation, unread, marked, mentioned }) => [
      conversation.id,
      unread,
      marked,
      mentioned,
      conversation.muted,
    ]),
    [...state.drafts.keys()],
  ]);
}

export function useNotices(params: {
  readonly notices: PhoneNotices | undefined;
  readonly chat: ChatController | undefined;
  /** When this device last synced; the chats are fetched after each. */
  readonly lastSyncAt: number | null;
  /** Who has it unlocked; null while it is locked. */
  readonly userId: string | null;
  readonly personalDevice: boolean | null;
}): void {
  const { notices, chat, lastSyncAt, userId, personalDevice } = params;

  // Only chats just fetched say what no longer holds: kept ones may be older than a notification.
  const fetched = useRef<ChatController | null>(null);
  const held = useRef('');
  const follow = useCallback(
    (chats: ChatController) => {
      if (notices === undefined || fetched.current !== chats) return;
      const now = heldBy(chats.state());
      if (now === held.current) return;
      held.current = now;
      void notices.follow(chats.state());
    },
    [notices],
  );
  // The server's poke starts a sync cycle; the chats are fetched with each one that ends.
  useEffect(() => {
    if (lastSyncAt === null || chat === undefined) return;
    void chat.sync().then((outcome) => {
      if (outcome !== 'synced') return;
      if (fetched.current !== chat) held.current = '';
      fetched.current = chat;
      follow(chat);
    });
  }, [chat, lastSyncAt, follow]);
  useEffect(() => chat?.subscribe(() => follow(chat)), [chat, follow]);

  useEffect(() => {
    if (personalDevice !== null) void notices?.setOwn(personalDevice);
  }, [notices, personalDevice]);

  // The last one's chats leave the screen with them on a shared phone. On somebody's own a lock
  // takes nothing away: what they have not read, or a reply not sent, still waits for them.
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (userId === null && personalDevice === true) return;
    if (last.current !== null && last.current !== userId) void notices?.clear();
    last.current = userId;
  }, [notices, personalDevice, userId]);
}

export interface ChatToneChoice {
  readonly tone: ChatTone;
  /** Plays it and remembers it. */
  readonly choose: (tone: ChatTone) => void;
  /** They are done trying: the phone and the server take the last one. */
  readonly done: () => void;
}

/** "Nada pesan": the tone Chat has here, and choosing another. */
export function useChatTone(
  notices: PhoneNotices | undefined,
  /** Tells the server, which then sends to the new tone's channel. */
  onChosen: () => void,
): ChatToneChoice | undefined {
  const [tone, setTone] = useState<ChatTone>(DEFAULT_TONE);
  const told = useRef<ChatTone | null>(null);
  useEffect(() => {
    void notices?.tone().then((kept) => {
      told.current = kept;
      setTone(kept);
    });
  }, [notices]);
  if (notices === undefined) return undefined;
  return {
    tone,
    choose: (next) => {
      setTone(next);
      notices.playTone(next);
      void notices.chooseTone(next);
    },
    done: () => {
      if (told.current === tone) return;
      told.current = tone;
      void notices.prepare().then(onChosen);
    },
  };
}
