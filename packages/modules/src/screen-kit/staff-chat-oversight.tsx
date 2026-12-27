// An owner looking over every conversation (product-scope.md, "Internal chat"), for the phone and
// the PC alike: the list read live from the server, one conversation opened from it, and its
// earlier pages. Nothing is kept: leaving the screen drops what was read.
import type {
  ChatOverseenConversation,
  ChatOverseenHistoryResponse,
  ChatOverseenMessage,
  ChatOverseeResponse,
  ChatOverseeSearchAsk,
} from '@bolusi/schemas';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useStaffChatFinds, type StaffChatFinds } from './staff-chat-search.js';

type Answer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: 'offline' | 'refused' | 'gone' | 'failed' };

/** Where a read stands: asked, here, or why it brought nothing. */
export type StaffChatOversightStage = 'loading' | 'ready' | 'offline' | 'refused' | 'failed';

/** How long a message stays marked: found from its quote in a conversation being read already. */
export const FOUND_MS = 1_600;
/** The same for one a person arrives at from elsewhere, who first has to find their way. */
export const ARRIVED_MS = 6_000;

/** A message to open the list at: its conversation, read back until the message is there. */
export interface OverseenStart {
  readonly conversationId: string;
  readonly messageId: string;
}

export interface StaffChatOversightRoom {
  readonly conversation: ChatOverseenConversation;
  readonly stage: StaffChatOversightStage;
  /** Oldest first. */
  readonly messages: readonly ChatOverseenMessage[];
  readonly hasOlder: boolean;
  /** An earlier page is on its way. */
  readonly loadingOlder: boolean;
  readonly loadOlder: () => void;
  /** The message it was opened at, once it is among `messages`; null otherwise. */
  readonly found: string | null;
  readonly retry: () => void;
}

export interface StaffChatOversight {
  readonly stage: StaffChatOversightStage;
  readonly conversations: readonly ChatOverseenConversation[];
  /** Reads the list again. */
  readonly reload: () => void;
  readonly text: string;
  readonly setText: (text: string) => void;
  /** Whether the deleted messages can be asked for: there are some, or they are being shown. */
  readonly deletedOffered: boolean;
  /** Only the messages their writers deleted. */
  readonly deletedOnly: boolean;
  readonly toggleDeleted: () => void;
  /** The messages that fit the words, or every deleted one. */
  readonly search: StaffChatFinds<ChatOverseenMessage>;
  /** The conversation being read; null on the list. */
  readonly room: StaffChatOversightRoom | null;
  readonly open: (conversationId: string) => void;
  /** Opens a conversation at one of its messages, read back until that is there. */
  readonly openAt: (at: OverseenStart) => void;
  readonly close: () => void;
}

const stageOf = (reason: 'offline' | 'refused' | 'gone' | 'failed'): StaffChatOversightStage =>
  reason === 'offline' ? 'offline' : reason === 'refused' ? 'refused' : 'failed';

export function useStaffChatOversight({
  oversee,
  overseeHistory,
  overseeSearch,
  start,
}: {
  /** Asks the server for every conversation the person may look over. Never rejects. */
  readonly oversee: () => Promise<Answer<ChatOverseeResponse>>;
  /** A page of one of them before a place in it. Never rejects. */
  readonly overseeHistory: (
    conversationId: string,
    before: number,
    /** As much at once as the server gives. */
    far?: boolean,
  ) => Promise<Answer<ChatOverseenHistoryResponse>>;
  /** What fits among all of them. Never rejects. */
  readonly overseeSearch: (
    ask: ChatOverseeSearchAsk,
  ) => Promise<Answer<ChatOverseenHistoryResponse>>;
  readonly start?: OverseenStart | undefined;
}): StaffChatOversight {
  const [stage, setStage] = useState<StaffChatOversightStage>('loading');
  const [conversations, setConversations] = useState<readonly ChatOverseenConversation[]>([]);
  const [text, setText] = useState('');
  const [deletedOnly, setDeletedOnly] = useState(false);
  const typed = text.trim();
  const ask = useMemo(
    () => (typed === '' && !deletedOnly ? null : { text: typed, deleted: deletedOnly }),
    [typed, deletedOnly],
  );
  const search = useStaffChatFinds({ ask, search: overseeSearch });
  const toggleDeleted = useCallback(() => setDeletedOnly((was) => !was), []);
  const [openId, setOpenId] = useState<string | null>(null);
  const [roomStage, setRoomStage] = useState<StaffChatOversightStage>('loading');
  const [messages, setMessages] = useState<readonly ChatOverseenMessage[]>([]);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [seeking, setSeeking] = useState<OverseenStart | null>(start ?? null);
  // An older page did not come: asking for it again goes on looking.
  const [stalled, setStalled] = useState(false);
  const [found, setFound] = useState<string | null>(null);
  // Each read has a number: an answer to one that is no longer the newest is dropped.
  const listAsk = useRef(0);
  const roomAsk = useRef(0);

  const reload = useCallback(() => {
    listAsk.current += 1;
    const mine = listAsk.current;
    setStage('loading');
    void oversee().then((answer) => {
      if (listAsk.current !== mine) return;
      if (answer.ok) {
        setConversations(answer.value.conversations);
        setStage('ready');
      } else setStage(stageOf(answer.reason));
    });
  }, [oversee]);
  useEffect(() => {
    reload();
    return () => {
      listAsk.current += 1;
      roomAsk.current += 1;
    };
  }, [reload]);

  // A message found in a conversation begun since the list was read: the list is read again, once
  // for each such conversation, and the find shows with it.
  const lookedFor = useRef(new Set<string>());
  useEffect(() => {
    if (stage !== 'ready') return;
    const known = new Set(conversations.map((one) => one.id));
    const missing = search.finds
      .map((find) => find.conversationId)
      .filter((id) => !known.has(id) && !lookedFor.current.has(id));
    if (missing.length === 0) return;
    for (const id of missing) lookedFor.current.add(id);
    listAsk.current += 1;
    const mine = listAsk.current;
    void oversee().then((answer) => {
      if (listAsk.current !== mine) return;
      if (answer.ok) setConversations(answer.value.conversations);
      else setStage(stageOf(answer.reason));
    });
  }, [stage, conversations, search.finds, oversee]);

  const read = useCallback(
    (conversationId: string) => {
      roomAsk.current += 1;
      const mine = roomAsk.current;
      setRoomStage('loading');
      setMessages([]);
      setHasOlder(false);
      setLoadingOlder(false);
      void overseeHistory(conversationId, Number.MAX_SAFE_INTEGER).then((answer) => {
        if (roomAsk.current !== mine) return;
        if (answer.ok) {
          setMessages([...answer.value.messages].reverse());
          setHasOlder(answer.value.hasMore);
          setRoomStage('ready');
        } else setRoomStage(stageOf(answer.reason));
      });
    },
    [overseeHistory],
  );
  const show = useCallback(
    (conversationId: string) => {
      setOpenId(conversationId);
      setFound(null);
      read(conversationId);
    },
    [read],
  );
  const open = useCallback(
    (conversationId: string) => {
      setSeeking(null);
      show(conversationId);
    },
    [show],
  );
  const openAt = useCallback(
    (at: OverseenStart) => {
      setStalled(false);
      setSeeking(at);
      // Read already: only its place is looked for.
      if (at.conversationId === openId && roomStage === 'ready') setFound(null);
      else show(at.conversationId);
    },
    [openId, roomStage, show],
  );
  const close = useCallback(() => {
    roomAsk.current += 1;
    setSeeking(null);
    setOpenId(null);
    setMessages([]);
  }, []);
  const oldest = messages[0]?.seq;
  const loadOlder = useCallback(() => {
    if (openId === null || oldest === undefined || loadingOlder || !hasOlder) return;
    const mine = roomAsk.current;
    setLoadingOlder(true);
    setStalled(false);
    void overseeHistory(openId, oldest, seeking !== null).then((answer) => {
      if (roomAsk.current !== mine) return;
      setLoadingOlder(false);
      if (!answer.ok) {
        setStalled(true);
        return;
      }
      setMessages((held) => [...[...answer.value.messages].reverse(), ...held]);
      setHasOlder(answer.value.hasMore);
    });
  }, [openId, oldest, loadingOlder, hasOlder, overseeHistory, seeking]);

  // The list opened at a message: its conversation opens, and the older pages are read one after
  // another until the message is here.
  useEffect(() => {
    if (seeking === null || stalled || stage !== 'ready') return;
    if (openId === null) {
      if (conversations.some((one) => one.id === seeking.conversationId)) {
        show(seeking.conversationId);
      } else setSeeking(null);
    } else if (openId !== seeking.conversationId) setSeeking(null);
    else if (roomStage !== 'ready') return;
    else if (messages.some((one) => one.id === seeking.messageId)) {
      setFound(seeking.messageId);
      setSeeking(null);
    } else if (hasOlder) loadOlder();
    else setSeeking(null);
  }, [
    seeking,
    stalled,
    stage,
    conversations,
    openId,
    show,
    roomStage,
    messages,
    hasOlder,
    loadOlder,
  ]);

  const conversation = openId === null ? undefined : conversations.find((one) => one.id === openId);
  return {
    stage,
    conversations,
    reload,
    text,
    setText,
    deletedOffered: deletedOnly || conversations.some((one) => one.deleted > 0),
    deletedOnly,
    toggleDeleted,
    search,
    room:
      conversation === undefined
        ? null
        : {
            conversation,
            stage: roomStage,
            messages,
            hasOlder,
            loadingOlder,
            loadOlder,
            found,
            retry: () => read(conversation.id),
          },
    open,
    openAt,
    close,
  };
}
