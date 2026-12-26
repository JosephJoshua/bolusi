/**
 * Searching the chat, for phone and PC alike: what is typed and which kinds are asked for, the
 * finds the server answers with page by page, and, with no way to the server, the finds among
 * what this device holds, said as such.
 */
import type {
  ChatMessage,
  ChatSearchAsk,
  ChatSearchKind,
  ChatSearchResponse,
} from '@bolusi/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';

/** The pause after the last key before the server is asked. */
export const CHAT_SEARCH_PAUSE_MS = 300;
/** How many finds the server is asked for at a time. */
const PAGE = 30;

export type StaffChatSearchStage =
  /** Nothing asked: no words, no kind and no star. */
  | 'idle'
  | 'searching'
  /** The finds are the server's: everything that fits, as far as loaded. */
  | 'found'
  /** No way to the server: the finds are only what this device holds. */
  | 'held'
  | 'failed';

export interface StaffChatSearch {
  readonly text: string;
  readonly setText: (text: string) => void;
  readonly kinds: readonly ChatSearchKind[];
  readonly toggleKind: (kind: ChatSearchKind) => void;
  /** Only messages the person starred. */
  readonly starred: boolean;
  readonly toggleStarred: () => void;
  readonly stage: StaffChatSearchStage;
  readonly finds: readonly ChatMessage[];
  /** Older finds remain on the server. */
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly more: () => void;
  readonly clear: () => void;
  /** Looks among everything again, with the same words; absent where nothing narrows the search. */
  readonly clearFilters: (() => void) | undefined;
  /** The person opened a find: what they typed is kept among their recent searches. */
  readonly keep: () => void;
}

/** The server's answer to a search, or why there is none. */
export type StaffChatSearchAnswer =
  | { readonly ok: true; readonly value: ChatSearchResponse }
  | { readonly ok: false; readonly reason: 'offline' | 'refused' | 'gone' | 'failed' };

export function useStaffChatSearch({
  search,
  held,
  conversationId = null,
  remember,
}: {
  /** Asks the server, which holds every message. Never rejects. */
  readonly search: (ask: ChatSearchAsk) => Promise<StaffChatSearchAnswer>;
  /** What this device holds that fits, for when the server cannot be reached. */
  readonly held: (ask: ChatSearchAsk) => readonly ChatMessage[];
  /** Search one conversation only. */
  readonly conversationId?: string | null | undefined;
  /** Keeps typed words among the person's recent searches. */
  readonly remember?: ((text: string) => void) | undefined;
}): StaffChatSearch {
  const [text, setText] = useState('');
  const [kinds, setKinds] = useState<readonly ChatSearchKind[]>([]);
  const [starred, setStarred] = useState(false);
  const [stage, setStage] = useState<StaffChatSearchStage>('idle');
  const [finds, setFinds] = useState<readonly ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // Each ask has a number; an answer to an ask that is no longer the newest is dropped.
  const asked = useRef(0);
  const heldNow = useRef(held);
  heldNow.current = held;
  const typed = text.trim();
  const asking = typed !== '' || kinds.length > 0 || starred;

  useEffect(() => {
    asked.current += 1;
    const mine = asked.current;
    setLoadingMore(false);
    if (!asking) {
      setStage('idle');
      setFinds([]);
      setHasMore(false);
      return undefined;
    }
    // The finds of the search before this one answer another question: they go at once.
    setFinds([]);
    setHasMore(false);
    setStage('searching');
    const ask = { text: typed, kinds: [...kinds], starred, conversationId, limit: PAGE };
    const timer = setTimeout(() => {
      void search(ask).then((answer) => {
        if (asked.current !== mine) return;
        if (answer.ok) {
          setFinds(answer.value.messages);
          setHasMore(answer.value.hasMore);
          setStage('found');
        } else if (answer.reason === 'offline') {
          setFinds(heldNow.current(ask));
          setHasMore(false);
          setStage('held');
        } else {
          setFinds([]);
          setHasMore(false);
          setStage('failed');
        }
      });
    }, CHAT_SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [search, typed, kinds, starred, conversationId, asking]);

  const more = useCallback(() => {
    const last = finds[finds.length - 1];
    if (stage !== 'found' || !hasMore || loadingMore || last === undefined) return;
    const mine = asked.current;
    setLoadingMore(true);
    void search({
      text: typed,
      kinds: [...kinds],
      starred,
      conversationId,
      limit: PAGE,
      before: last.seq,
    }).then((answer) => {
      if (asked.current !== mine) return;
      setLoadingMore(false);
      if (!answer.ok) return;
      setFinds((was) => [...was, ...answer.value.messages]);
      setHasMore(answer.value.hasMore);
    });
  }, [search, finds, stage, hasMore, loadingMore, typed, kinds, starred, conversationId]);

  const toggleKind = useCallback(
    (kind: ChatSearchKind) =>
      setKinds((was) => (was.includes(kind) ? was.filter((k) => k !== kind) : [...was, kind])),
    [],
  );
  const toggleStarred = useCallback(() => setStarred((was) => !was), []);
  const clearFilters = useCallback(() => {
    setKinds([]);
    setStarred(false);
  }, []);
  const clear = useCallback(() => {
    setText('');
    clearFilters();
  }, [clearFilters]);

  const keep = useCallback(() => {
    if (typed !== '') remember?.(typed);
  }, [remember, typed]);

  return {
    text,
    setText,
    kinds,
    toggleKind,
    starred,
    toggleStarred,
    stage,
    finds,
    hasMore,
    loadingMore,
    more,
    clear,
    clearFilters: kinds.length > 0 || starred ? clearFilters : undefined,
    keep,
  };
}
