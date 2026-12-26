/**
 * What one conversation holds beside its words, for phone and PC alike: its photos and videos, its
 * files and its links, the server's newest first and a page at a time. With no way to the server
 * it is what this device holds, said as such.
 */
import type { ChatMessage, ChatSearchAsk } from '@bolusi/schemas';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { StaffChatSearchAnswer } from './staff-chat-search.js';

/** Enough to fill the tallest screen's grid at once. */
const PAGE = 30;

export type StaffChatMediaTab = 'media' | 'file' | 'link';
export type StaffChatMediaStage = 'loading' | 'found' | 'held' | 'failed';

const KINDS = {
  media: ['image', 'video'],
  file: ['file'],
  link: ['link'],
} as const satisfies Record<StaffChatMediaTab, ChatSearchAsk['kinds']>;

/** One opening of the page: a new one reads it afresh, the same one keeps what was read. */
export interface StaffChatMediaVisit {
  readonly conversationId: string;
}

export interface StaffChatMedia {
  readonly tab: StaffChatMediaTab;
  readonly setTab: (tab: StaffChatMediaTab) => void;
  readonly stage: StaffChatMediaStage;
  readonly messages: readonly ChatMessage[];
  /** Older ones remain on the server. */
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly more: () => void;
  readonly retry: () => void;
}

export function useStaffChatMedia({
  visit,
  search,
  held,
  shows,
}: {
  /** Null while the page is closed. Hold it steady: a new object reads again. */
  readonly visit: StaffChatMediaVisit | null;
  /** Asks the server. Never rejects. */
  readonly search: (ask: ChatSearchAsk) => Promise<StaffChatSearchAnswer>;
  readonly held: (ask: ChatSearchAsk) => readonly ChatMessage[];
  /** Whether the message has something to show here (words that only look like a link have not). */
  readonly shows: (message: ChatMessage, tab: StaffChatMediaTab) => boolean;
}): StaffChatMedia {
  const [tab, setTab] = useState<StaffChatMediaTab>('media');
  const [stage, setStage] = useState<StaffChatMediaStage>('loading');
  const [found, setFound] = useState<readonly ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [again, setAgain] = useState(0);
  const asked = useRef(0);
  /** How many were held when the next page was last asked for by itself. */
  const pages = useRef(0);
  const now = useRef({ held, shows });
  now.current = { held, shows };
  useEffect(() => setTab('media'), [visit]);

  const ask = useMemo(
    () =>
      visit === null
        ? null
        : { kinds: [...KINDS[tab]], conversationId: visit.conversationId, limit: PAGE },
    [tab, visit],
  );
  useEffect(() => {
    asked.current += 1;
    pages.current = 0;
    const mine = asked.current;
    setFound([]);
    setHasMore(false);
    setLoadingMore(false);
    setStage('loading');
    if (ask === null) return;
    void search(ask).then((answer) => {
      if (asked.current !== mine) return;
      if (answer.ok) {
        setFound(answer.value.messages);
        setHasMore(answer.value.hasMore && answer.value.messages.length > 0);
        setStage('found');
      } else if (answer.reason === 'offline') {
        setFound(now.current.held(ask));
        setStage('held');
      } else setStage('failed');
    });
  }, [again, ask, search]);

  const last = found[found.length - 1];
  const more = useCallback(() => {
    if (ask === null || !hasMore || loadingMore || last === undefined) return;
    const mine = asked.current;
    setLoadingMore(true);
    void search({ ...ask, before: last.seq }).then((answer) => {
      if (asked.current !== mine) return;
      setLoadingMore(false);
      if (!answer.ok) {
        // A page that did not come is asked for again as the list is next scrolled. With nothing to
        // scroll yet, the page says so and offers to try again.
        if (!found.some((one) => now.current.shows(one, tab))) setStage('failed');
        return;
      }
      setFound((was) => [...was, ...answer.value.messages]);
      setHasMore(answer.value.hasMore && answer.value.messages.length > 0);
    });
  }, [ask, found, hasMore, last, loadingMore, search, tab]);

  const messages = useMemo(() => found.filter((one) => now.current.shows(one, tab)), [found, tab]);
  const nothingYet = stage === 'found' && messages.length === 0 && hasMore;
  // A page without anything to show is not the end: the next one is read at once.
  useEffect(() => {
    if (!nothingYet || pages.current === found.length) return;
    pages.current = found.length;
    more();
  }, [found.length, more, nothingYet]);

  return {
    tab,
    setTab,
    stage: nothingYet ? 'loading' : stage,
    messages,
    hasMore: hasMore && messages.length > 0,
    loadingMore,
    more,
    retry: useCallback(() => setAgain((count) => count + 1), []),
  };
}
