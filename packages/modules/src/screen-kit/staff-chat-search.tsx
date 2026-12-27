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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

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
  /** No way to the server, for a search whose messages no device holds. */
  | 'offline'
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

/** The finds of one search, page by page. */
export interface StaffChatFinds<M> {
  readonly stage: StaffChatSearchStage;
  readonly finds: readonly M[];
  /** Older finds remain on the server. */
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly more: () => void;
}

/**
 * Asks the server for what fits `ask`, a moment after it last changed, and for the older finds as
 * they are wanted. `ask` is the same object until the question changes; null asks nothing.
 */
export function useStaffChatFinds<A extends object, M extends { readonly seq: number }>({
  ask,
  search,
  held,
}: {
  readonly ask: A | null;
  /** Never rejects. */
  readonly search: (ask: A & { readonly limit: number; readonly before?: number }) => Promise<
    | {
        readonly ok: true;
        readonly value: { readonly messages: readonly M[]; readonly hasMore: boolean };
      }
    | { readonly ok: false; readonly reason: 'offline' | 'refused' | 'gone' | 'failed' }
  >;
  /** What this device holds that fits; absent where nothing is held. */
  readonly held?: ((ask: A) => readonly M[]) | undefined;
}): StaffChatFinds<M> {
  const [stage, setStage] = useState<StaffChatSearchStage>('idle');
  const [finds, setFinds] = useState<readonly M[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // Each ask has a number; an answer to an ask that is no longer the newest is dropped.
  const asked = useRef(0);
  const heldNow = useRef(held);
  heldNow.current = held;

  useEffect(() => {
    asked.current += 1;
    const mine = asked.current;
    setLoadingMore(false);
    // The finds of the search before this one answer another question: they go at once.
    setFinds([]);
    setHasMore(false);
    if (ask === null) {
      setStage('idle');
      return undefined;
    }
    setStage('searching');
    const timer = setTimeout(() => {
      void search({ ...ask, limit: PAGE }).then((answer) => {
        if (asked.current !== mine) return;
        if (answer.ok) {
          setFinds(answer.value.messages);
          setHasMore(answer.value.hasMore);
          setStage('found');
        } else if (answer.reason === 'offline') {
          setFinds(heldNow.current?.(ask) ?? []);
          setStage(heldNow.current === undefined ? 'offline' : 'held');
        } else setStage('failed');
      });
    }, CHAT_SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [search, ask]);

  const more = useCallback(() => {
    const last = finds[finds.length - 1];
    if (ask === null || stage !== 'found' || !hasMore || loadingMore || last === undefined) return;
    const mine = asked.current;
    setLoadingMore(true);
    void search({ ...ask, limit: PAGE, before: last.seq }).then((answer) => {
      if (asked.current !== mine) return;
      setLoadingMore(false);
      if (!answer.ok) return;
      setFinds((was) => [...was, ...answer.value.messages]);
      setHasMore(answer.value.hasMore);
    });
  }, [search, ask, finds, stage, hasMore, loadingMore]);

  return { stage, finds, hasMore, loadingMore, more };
}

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
  const typed = text.trim();
  const ask = useMemo(
    () =>
      typed === '' && kinds.length === 0 && !starred
        ? null
        : { text: typed, kinds: [...kinds], starred, conversationId },
    [typed, kinds, starred, conversationId],
  );
  const { stage, finds, hasMore, loadingMore, more } = useStaffChatFinds({ ask, search, held });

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
