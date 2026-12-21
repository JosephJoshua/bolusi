// An owner looking over every conversation (product-scope.md, "Internal chat"), for the phone and
// the PC alike: the list read live from the server, one conversation opened from it, and its
// earlier pages. Nothing is kept: leaving the screen drops what was read.
import type {
  ChatOverseenConversation,
  ChatOverseenHistoryResponse,
  ChatOverseenMessage,
  ChatOverseeResponse,
} from '@bolusi/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';

type Answer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: 'offline' | 'refused' | 'gone' | 'failed' };

/** Where a read stands: asked, here, or why it brought nothing. */
export type StaffChatOversightStage = 'loading' | 'ready' | 'offline' | 'refused' | 'failed';

export interface StaffChatOversightRoom {
  readonly conversation: ChatOverseenConversation;
  readonly stage: StaffChatOversightStage;
  /** Oldest first. */
  readonly messages: readonly ChatOverseenMessage[];
  readonly hasOlder: boolean;
  /** An earlier page is on its way. */
  readonly loadingOlder: boolean;
  readonly loadOlder: () => void;
  readonly retry: () => void;
}

export interface StaffChatOversight {
  readonly stage: StaffChatOversightStage;
  readonly conversations: readonly ChatOverseenConversation[];
  /** Reads the list again. */
  readonly reload: () => void;
  readonly text: string;
  readonly setText: (text: string) => void;
  /** The conversation being read; null on the list. */
  readonly room: StaffChatOversightRoom | null;
  readonly open: (conversationId: string) => void;
  readonly close: () => void;
}

const stageOf = (reason: 'offline' | 'refused' | 'gone' | 'failed'): StaffChatOversightStage =>
  reason === 'offline' ? 'offline' : reason === 'refused' ? 'refused' : 'failed';

export function useStaffChatOversight({
  oversee,
  overseeHistory,
}: {
  /** Asks the server for every conversation the person may look over. Never rejects. */
  readonly oversee: () => Promise<Answer<ChatOverseeResponse>>;
  /** A page of one of them before a place in it. Never rejects. */
  readonly overseeHistory: (
    conversationId: string,
    before: number,
  ) => Promise<Answer<ChatOverseenHistoryResponse>>;
}): StaffChatOversight {
  const [stage, setStage] = useState<StaffChatOversightStage>('loading');
  const [conversations, setConversations] = useState<readonly ChatOverseenConversation[]>([]);
  const [text, setText] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [roomStage, setRoomStage] = useState<StaffChatOversightStage>('loading');
  const [messages, setMessages] = useState<readonly ChatOverseenMessage[]>([]);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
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
  const open = useCallback(
    (conversationId: string) => {
      setOpenId(conversationId);
      read(conversationId);
    },
    [read],
  );
  const close = useCallback(() => {
    roomAsk.current += 1;
    setOpenId(null);
    setMessages([]);
  }, []);
  const oldest = messages[0]?.seq;
  const loadOlder = useCallback(() => {
    if (openId === null || oldest === undefined || loadingOlder || !hasOlder) return;
    const mine = roomAsk.current;
    setLoadingOlder(true);
    void overseeHistory(openId, oldest).then((answer) => {
      if (roomAsk.current !== mine) return;
      setLoadingOlder(false);
      if (!answer.ok) return;
      setMessages((held) => [...[...answer.value.messages].reverse(), ...held]);
      setHasOlder(answer.value.hasMore);
    });
  }, [openId, oldest, loadingOlder, hasOlder, overseeHistory]);

  const conversation = openId === null ? undefined : conversations.find((one) => one.id === openId);
  return {
    stage,
    conversations,
    reload,
    text,
    setText,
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
            retry: () => read(conversation.id),
          },
    open,
    close,
  };
}
