// A Tanya AI conversation on any screen (docs/ai.md, "Conversations"): the questions asked in it,
// each with what came back, the one being typed, and the person's history of earlier ones, all
// kept on the server only. One question at a time. A question goes on while the person is on
// another screen, and is there when they come back; a stopped one never lands. Phone and PC draw
// this state; the rules live here once.
import { ASK_ATTACHED_MAX, type AskFile, type AskPhoto, type AskStep } from '@bolusi/schemas';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useLive, useLoaded } from './charts.js';
import { useHeldFor, useLeftAs } from './left-as.js';
import { useHeldFiles, usePlaces, type ChatFiles, type QuestionFile } from './chat-files.js';
import {
  useChatPhotos,
  type ChatPhotoParts,
  type ChatPhotos,
  type QuestionPhoto,
} from './chat-photos.js';

/** One question and what came back: null while it is being answered or once stopped. */
export interface ChatTurn<O> {
  readonly key: string;
  /** The id it was asked under here; absent on one opened from the server. */
  readonly askId?: string;
  readonly question: string;
  readonly photos: readonly QuestionPhoto[];
  readonly files: readonly QuestionFile[];
  /** Asked with a tap rather than written; one opened again no longer says. */
  readonly offered: boolean;
  readonly outcome: O | null;
  readonly stopped: boolean;
  /** Not shown again: the person may no longer read a figure it was worded from. */
  readonly hidden: boolean;
  /** The person's thumbs up (true) or down (false), if given. */
  readonly helpful: boolean | null;
  /** When a reminder said it by itself; null where the person asked. */
  readonly reminded: string | null;
  /** While it is answered: what the assistant is doing now; null before it says. */
  readonly step: AskStep | null;
  /** While it is answered: the answer written so far ('' before the first word). */
  readonly written: string;
}

/** The question being answered, held outside the screen so that it goes on without it. */
interface Running<O> {
  /** The turn as it was asked; `turn` is how far it is by now. */
  readonly key: string;
  readonly abort: AbortController;
  turn: ChatTurn<O>;
  /** The turns before it, and its conversation. */
  before: readonly ChatTurn<O>[];
  conversationId: string | null;
  /** Told of every change while the screen is open. */
  heard: (() => void) | null;
}

/** How the screen follows a question being answered. */
export interface ChatFollow {
  /** The question's own id: asked again under it, it is not answered twice. */
  readonly askId: string;
  /** Asked with a tap on a suggestion rather than written. */
  readonly offered: boolean;
  /** The photos sent with it. */
  readonly photos: readonly AskPhoto[];
  /** The files sent with it. */
  readonly files: readonly AskFile[];
  /** Aborted when the person stops: the answer stops being written on the server too. */
  readonly signal: AbortSignal;
  readonly onStep: (step: AskStep) => void;
  readonly onText: (soFar: string) => void;
}

/** Where a turn was kept on the server, read from its outcome; null when it was not kept. */
export interface ChatKept {
  readonly conversationId: string;
  readonly turnId: string;
}

/** A kept conversation on its way. */
export interface ChatOpening<O> {
  /** False once the person has asked something, started afresh or opened another meanwhile. */
  readonly wanted: () => boolean;
  /** Shows it with its turns as they were answered; nothing where it is no longer wanted. */
  readonly show: (conversationId: string, turns: readonly ChatTurn<O>[]) => void;
}

export interface ChatState<O> {
  readonly question: string;
  readonly setQuestion: (text: string) => void;
  readonly photos: ChatPhotos;
  readonly files: ChatFiles;
  /** The question holds the most photos and files it can. */
  readonly full: boolean;
  /** The question is as long as it may be: what was pasted or said past that is not in it. */
  readonly long: boolean;
  /** Something typed, or a photo or file to ask about, and nothing being asked. */
  readonly canAsk: boolean;
  /** A question is being answered now. */
  readonly asking: boolean;
  readonly turns: readonly ChatTurn<O>[];
  /** The conversation the next question follows on in; null for a new one. */
  readonly conversationId: string | null;
  /** Opened on a question asked before the person left the screen. */
  readonly resumed: boolean;
  /** Asks what is typed. */
  readonly submit: () => void;
  /** Asks a suggested question as it is (a follow-up, an example, a choice of a question back). */
  readonly ask: (question: string) => void;
  /** Asks a question of the conversation again as it was, with its photos and files. */
  readonly again: (key: string) => void;
  /**
   * Stops the answer being worked out; it never lands. Nothing in the first moment after
   * asking (`STOP_READY_MS`).
   */
  readonly stop: () => void;
  /** Starts a new conversation. A question being answered lands in the history. */
  readonly reset: () => void;
  /** Starts opening a kept conversation, to show once it has been read. */
  readonly opening: () => ChatOpening<O>;
  /** Thumbs up or down on a kept answer; pressing the same again takes nothing back. */
  readonly rate: (key: string, helpful: boolean) => void;
}

let askedCount = 0;

/** How long after asking a tap on Stop is still taken for a second tap on Send. */
export const STOP_READY_MS = 1000;

export function useChat<O>({
  ask,
  newId,
  keptOf,
  rate,
  maxLength,
  photoParts,
  photoQuestion,
  fileQuestion,
}: {
  readonly ask: (
    question: string,
    conversationId: string | undefined,
    follow: ChatFollow,
  ) => Promise<O>;
  /** An id for a question. */
  readonly newId: () => string;
  readonly keptOf: (outcome: O) => ChatKept | null;
  readonly rate: (conversationId: string, turnId: string, helpful: boolean) => Promise<unknown>;
  readonly maxLength: number;
  /** The device's camera and files; absent, a question carries no photo. */
  readonly photoParts?: ChatPhotoParts | undefined;
  /** What is asked of a photo sent without words. */
  readonly photoQuestion: string;
  /** And of a file. */
  readonly fileQuestion: string;
}): ChatState<O> {
  // Half typed, it waits for the person to come back from another screen.
  const [question, setText] = useLeftAs('assistant.question', '');
  const held = useHeldFor<Running<O>>('assistant.running');
  // The question being answered, which the person may have asked before they left the screen.
  const [came] = useState(held.get);
  const running = useRef(came);
  const [turns, setTurns] = useState<readonly ChatTurn<O>[]>(() =>
    came === null ? [] : [...came.before, came.turn],
  );
  const [conversationId, setConversation] = useState(came?.conversationId ?? null);
  // As it stands now, for a question asked right after a new conversation was started.
  const conversation = useRef(conversationId);
  const setConversationId = useCallback((id: string | null) => {
    conversation.current = id;
    setConversation(id);
  }, []);
  const [asking, setAsking] = useState(came !== null && came.turn.outcome === null);
  const live = useLive();
  const places = usePlaces(ASK_ATTACHED_MAX);
  const heldFiles = useHeldFiles(places);
  const photos = useChatPhotos(photoParts, places, heldFiles.held);
  const { clear: clearPhotos } = photos;
  const { take: takeFile, clear: clearFiles } = heldFiles;
  const pickFile = photoParts?.pickFile;
  const room = photos.held + heldFiles.held < ASK_ATTACHED_MAX;
  const files: ChatFiles = {
    ...heldFiles,
    add: pickFile === undefined || !room ? undefined : () => void takeFile(pickFile),
    bring: (read) => pickFile !== undefined && takeFile(read),
  };
  // Bumped by asking, stop, reset and opening: a conversation opened under an older one is dropped.
  const generation = useRef(0);
  // Stop takes the place of Send, so the second tap of a double tap on Send lands on it.
  const justAsked = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleAsked = useCallback(() => {
    if (justAsked.current !== null) clearTimeout(justAsked.current);
    justAsked.current = null;
  }, []);
  useEffect(() => settleAsked, [settleAsked]);

  /** Lets go of the question being answered: it no longer shows here. */
  const detach = useCallback(() => {
    const last = running.current;
    if (last === null) return;
    last.heard = null;
    running.current = null;
    if (held.get() === last) held.set(null);
  }, [held]);

  /** Shows how far the question being answered is, now and whenever it changes. */
  const attach = useCallback(
    (asked: Running<O>) => {
      const show = () => {
        const { key, turn } = asked;
        setTurns((now) => now.map((one) => (one.key === key ? turn : one)));
        if (turn.outcome === null) return;
        setConversationId(asked.conversationId);
        setAsking(false);
        detach();
      };
      asked.heard = show;
      show();
    },
    [detach, setConversationId],
  );
  useEffect(() => {
    if (running.current !== null) attach(running.current);
    return () => {
      if (running.current !== null) running.current.heard = null;
    };
  }, [attach]);
  useEffect(() => {
    const asked = running.current;
    if (asked !== null) asked.before = turns.filter(({ key }) => key !== asked.key);
  }, [turns]);

  const setQuestion = useCallback(
    (text: string) => setText(text.slice(0, maxLength)),
    [maxLength, setText],
  );

  const askNow = useCallback(
    (
      text: string,
      offered: boolean,
      sent: Pick<ChatTurn<O>, 'photos' | 'files'> = { photos: [], files: [] },
      askId: string = newId(),
    ) => {
      const trimmed = text.trim().slice(0, maxLength);
      if (running.current !== null || trimmed === '') return;
      generation.current += 1;
      askedCount += 1;
      const abort = new AbortController();
      const asked: Running<O> = {
        key: `asked:${String(askedCount)}`,
        abort,
        turn: {
          key: `asked:${String(askedCount)}`,
          askId,
          question: trimmed,
          photos: sent.photos,
          files: sent.files,
          offered,
          outcome: null,
          stopped: false,
          hidden: false,
          helpful: null,
          reminded: null,
          step: null,
          written: '',
        },
        before: [],
        conversationId: conversation.current,
        heard: null,
      };
      running.current = asked;
      held.set(asked);
      setTurns((now) => [...now, asked.turn]);
      setText('');
      setAsking(true);
      attach(asked);
      settleAsked();
      justAsked.current = setTimeout(settleAsked, STOP_READY_MS);
      const change = (to: Partial<ChatTurn<O>>) => {
        if (abort.signal.aborted) return;
        asked.turn = { ...asked.turn, ...to };
        asked.heard?.();
      };
      void ask(trimmed, conversation.current ?? undefined, {
        askId,
        offered,
        photos: sent.photos.flatMap(({ own }) => (own === null ? [] : [own.sent])),
        files: sent.files.flatMap((file) => (file.sent === null ? [] : [file.sent])),
        signal: abort.signal,
        onStep: (step) => change({ step }),
        onText: (written) => change({ written }),
      }).then((outcome) => {
        const kept = keptOf(outcome);
        if (kept !== null) asked.conversationId = kept.conversationId;
        change({ key: kept?.turnId ?? asked.key, outcome });
      });
    },
    [ask, attach, held, keptOf, maxLength, newId, setText, settleAsked],
  );

  const askOffered = useCallback((text: string) => askNow(text, true), [askNow]);
  const askAgain = useCallback(
    (key: string) => {
      const turn = turns.find((one) => one.key === key);
      if (turn === undefined) return;
      // One that failed may have been answered after all: under its own id that answer comes back.
      const failed = turn.outcome !== null && keptOf(turn.outcome) === null;
      askNow(turn.question, turn.offered, turn, failed ? turn.askId : undefined);
    },
    [askNow, keptOf, turns],
  );
  const staged = { photos: photos.staged, files: files.staged };
  const hasMore = staged.photos.length + staged.files.length > 0;
  const canAsk =
    !asking && !photos.reading && !files.reading && (question.trim() !== '' || hasMore);
  const submit = () => {
    if (!canAsk) return;
    const wordless = question.trim() === '';
    const about = staged.files.length > 0 ? fileQuestion : photoQuestion;
    askNow(wordless ? about : question, wordless, staged);
    clearPhotos();
    clearFiles();
  };

  const stop = useCallback(() => {
    if (!asking || justAsked.current !== null) return;
    generation.current += 1;
    running.current?.abort.abort();
    detach();
    setTurns((now) =>
      now.map((turn) => (turn.outcome === null ? { ...turn, stopped: true } : turn)),
    );
    setAsking(false);
  }, [asking, detach]);

  const reset = useCallback(() => {
    generation.current += 1;
    detach();
    setTurns([]);
    setConversationId(null);
    setAsking(false);
    setText('');
    clearPhotos();
    clearFiles();
  }, [clearFiles, clearPhotos, detach, setConversationId, setText]);

  const opening = useCallback(() => {
    generation.current += 1;
    const opened = generation.current;
    // The question being answered as it is opened may land before it shows.
    const asked = running.current;
    const wanted = () => live.current && generation.current === opened;
    return {
      wanted,
      show: (id: string, kept: readonly ChatTurn<O>[]) => {
        if (!wanted()) return;
        // Asked in it, and not among what the server had of it yet: it stands under that.
        if (
          asked !== null &&
          asked.conversationId === id &&
          !kept.some(({ key }) => key === asked.turn.askId)
        ) {
          setTurns([...kept, asked.turn]);
          setConversationId(id);
          return;
        }
        detach();
        setAsking(false);
        setTurns(kept);
        setConversationId(id);
      },
    };
  }, [detach, live, setConversationId]);

  const rateTurn = useCallback(
    (key: string, helpful: boolean) => {
      const turn = turns.find((one) => one.key === key);
      const kept = turn?.outcome === null || turn === undefined ? null : keptOf(turn.outcome);
      if (kept === null || turn?.helpful === helpful) return;
      setTurns((now) => now.map((one) => (one.key === key ? { ...one, helpful } : one)));
      void rate(kept.conversationId, kept.turnId, helpful);
    },
    [keptOf, rate, turns],
  );

  return {
    question,
    setQuestion,
    photos,
    files,
    full: photos.staged.length + files.staged.length >= ASK_ATTACHED_MAX,
    long: question.length >= maxLength,
    canAsk,
    asking,
    turns,
    conversationId,
    resumed: came !== null,
    submit,
    ask: askOffered,
    again: askAgain,
    stop,
    reset,
    opening,
    rate: rateTurn,
  };
}

export type KeptListState<C, F extends string> =
  | { readonly kind: 'closed' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'listed'; readonly items: readonly C[] }
  | { readonly kind: F };

export interface KeptList<C, F extends string> {
  readonly state: KeptListState<C, F>;
  /** Lists them afresh from the server. */
  readonly open: () => void;
  readonly close: () => void;
  /** Takes one off at once; if the server refuses, the list is read again. */
  readonly remove: (id: string) => void;
  /** Changes the list shown; nothing while none is. */
  readonly show: (change: (items: readonly C[]) => readonly C[]) => void;
}

/** The pause after the last key before a list is searched. */
export const KEPT_SEARCH_PAUSE_MS = 300;

type Page<C, F extends string> =
  | { readonly kind: 'listed'; readonly items: readonly C[]; readonly more: boolean }
  | { readonly kind: F };

export interface KeptHistory<C, F extends string> extends KeptList<C, F> {
  readonly search: string;
  readonly setSearch: (text: string) => void;
  /** The words the list shown was found by; '' for the whole list. */
  readonly searched: string;
  /** Older ones remain on the server. */
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly more: () => void;
  /** It turned out to be deleted elsewhere: off the list. */
  readonly gone: (id: string) => void;
}

/** The person's earlier conversations: every one, a page at a time, or those a search finds. */
export function useKeptHistory<C extends { readonly id: string }, F extends string>(
  page: (search: string, after: C | null) => Promise<Page<C, F>>,
  remove: (id: string) => Promise<'removed' | F>,
): KeptHistory<C, F> {
  const [search, setText] = useState('');
  const [searched, setSearched] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const live = useLive();
  const words = useRef('');
  const shown = useRef<{ readonly search: string; readonly items: readonly C[]; more: boolean }>({
    search: '',
    items: [],
    more: false,
  });
  const read = useCallback(async () => {
    const asked = words.current;
    const outcome = await page(asked, null);
    if (!live.current || !('items' in outcome) || words.current !== asked) return outcome;
    // Read again, the older pages already loaded stay below the newest one.
    const fresh = new Set(outcome.items.map((one) => one.id));
    const older =
      outcome.more && shown.current.search === asked
        ? shown.current.items.filter((one) => !fresh.has(one.id))
        : [];
    const more = older.length > 0 ? shown.current.more : outcome.more;
    setSearched(asked);
    setHasMore(more);
    shown.current = { search: asked, items: [...outcome.items, ...older], more };
    return { kind: 'listed' as const, items: shown.current.items };
  }, [live, page]);
  const list = useKeptList<C, F>(read, remove);
  const { state, open, close, show } = list;
  const items = 'items' in state ? state.items : null;
  if (items !== null && shown.current.search === searched) {
    shown.current = { ...shown.current, items };
  }
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const setSearch = useCallback(
    (text: string) => {
      setText(text);
      clearTimeout(timer.current);
      const next = text.trim();
      if (next === words.current) return;
      timer.current = setTimeout(
        () => {
          words.current = next;
          open();
        },
        next === '' ? 0 : KEPT_SEARCH_PAUSE_MS,
      );
    },
    [open],
  );
  const more = () => {
    const last = items?.[items.length - 1];
    if (last === undefined || !hasMore || loadingMore) return;
    const asked = words.current;
    setLoadingMore(true);
    void page(asked, last).then((outcome) => {
      if (!live.current) return;
      setLoadingMore(false);
      if (!('items' in outcome) || words.current !== asked) return;
      setHasMore(outcome.more);
      shown.current = { ...shown.current, more: outcome.more };
      show((now) => {
        const have = new Set(now.map((one) => one.id));
        return [...now, ...outcome.items.filter((one) => !have.has(one.id))];
      });
    });
  };
  const gone = useCallback(
    (id: string) => show((now) => now.filter((one) => one.id !== id)),
    [show],
  );
  return {
    ...list,
    close: () => {
      clearTimeout(timer.current);
      words.current = '';
      setText('');
      close();
    },
    search,
    setSearch,
    searched,
    hasMore,
    loadingMore,
    more,
    gone,
  };
}

/** What the server keeps for the person, read each time it opens. */
export function useKeptList<C extends { readonly id: string }, F extends string>(
  list: () => Promise<
    { readonly kind: 'listed'; readonly items: readonly C[] } | { readonly kind: F }
  >,
  remove: (id: string) => Promise<'removed' | F>,
): KeptList<C, F> {
  const [state, setState] = useState<KeptListState<C, F>>({ kind: 'closed' });
  const live = useLive();
  // A list asked for before it was closed never reopens it.
  const opened = useRef(0);
  const open = useCallback(() => {
    opened.current += 1;
    const asked = opened.current;
    // A list already shown stays while it is read again.
    setState((now) => ('items' in now ? now : { kind: 'loading' }));
    void list().then((outcome) => {
      if (live.current && opened.current === asked) setState(outcome);
    });
  }, [list, live]);
  const close = useCallback(() => {
    opened.current += 1;
    setState({ kind: 'closed' });
  }, []);
  const show = useCallback(
    (change: (items: readonly C[]) => readonly C[]) =>
      setState((now) => ('items' in now ? { kind: 'listed', items: change(now.items) } : now)),
    [],
  );
  return {
    state,
    open,
    close,
    show,
    remove: (id) => {
      show((now) => now.filter((one) => one.id !== id));
      void remove(id).then((outcome) => {
        if (live.current && outcome !== 'removed') open();
      });
    },
  };
}

/** What a memory needs for it to be shown, forgotten and agreed to. */
interface Remembered {
  readonly id: string;
  readonly proposed: boolean;
  readonly fresh: boolean;
}

interface MemoriesListed<M> {
  readonly kind: 'listed';
  readonly items: readonly M[];
  readonly learns: boolean;
}
type MemoriesRead<M, F extends string> = MemoriesListed<M> | { readonly kind: F };

export interface ChatMemories<M, F extends string> {
  readonly list: Pick<KeptList<M, F>, 'state' | 'open' | 'close'>;
  readonly forget: (id: string) => void;
  /** Forgotten here, in the list or on the answer that kept it. */
  readonly forgotten: (id: string) => boolean;
  /** An owner's yes to a note for everyone. */
  readonly share: (id: string) => void;
  /** Agreed to here. */
  readonly shared: (id: string) => boolean;
  /** What did not work on it, so it stands as it was. */
  readonly failed: (id: string) => 'forget' | 'share' | null;
  /** Whether it learns by itself; null until the list was read. */
  readonly learns: boolean | null;
  readonly setLearns: (learns: boolean) => void;
  readonly learnsFailed: boolean;
}

/**
 * What Tanya AI remembers for the person (docs/ai.md, "What it remembers"). Forgetting, agreeing and
 * the switch show at once, wherever the note stands; one the server refuses comes back and says so.
 */
export function useMemories<M extends Remembered, F extends string>(controls: {
  readonly memories: () => Promise<MemoriesRead<M, F>>;
  readonly forgetMemory: (id: string) => Promise<'removed' | F>;
  readonly shareMemory: (id: string) => Promise<'shared' | F>;
  readonly setLearning: (learns: boolean) => Promise<'saved' | F>;
}): ChatMemories<M, F> {
  const { memories, forgetMemory, shareMemory, setLearning } = controls;
  const live = useLive();
  const [learns, setLearns] = useState<boolean | null>(null);
  const [learnsFailed, setLearnsFailed] = useState(false);
  const switched = useRef(0);
  /** The switch as the server last had it. */
  const saved = useRef(true);
  const read = useCallback(async () => {
    const asked = switched.current;
    const outcome = await memories();
    // A switch flipped while this was read stands over what it says.
    if ('learns' in outcome && live.current && switched.current === asked) {
      setLearns(outcome.learns);
      saved.current = outcome.learns;
    }
    return outcome;
  }, [live, memories]);
  const { state, open, close } = useKeptList<M, F>(read, forgetMemory);
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [agreed, setAgreed] = useState<ReadonlySet<string>>(new Set());
  const [failures, setFailures] = useState<ReadonlyMap<string, 'forget' | 'share'>>(new Map());
  const without = (ids: ReadonlySet<string>, id: string) =>
    new Set([...ids].filter((one) => one !== id));
  const tryOn = (
    what: 'forget' | 'share',
    id: string,
    set: typeof setGone,
    done: Promise<boolean>,
  ): void => {
    set((now) => new Set(now).add(id));
    setFailures((now) => new Map([...now].filter(([one]) => one !== id)));
    void done.then((worked) => {
      if (worked || !live.current) return;
      set((now) => without(now, id));
      setFailures((now) => new Map(now).set(id, what));
    });
  };
  return {
    list: {
      state:
        'items' in state
          ? {
              kind: 'listed',
              items: state.items
                .filter((one) => !gone.has(one.id))
                .map((one) => (agreed.has(one.id) ? { ...one, proposed: false } : one)),
            }
          : state,
      open,
      close,
    },
    forget: (id) =>
      tryOn(
        'forget',
        id,
        setGone,
        forgetMemory(id).then((outcome) => outcome === 'removed'),
      ),
    forgotten: (id) => gone.has(id),
    share: (id) =>
      tryOn(
        'share',
        id,
        setAgreed,
        shareMemory(id).then((outcome) => outcome === 'shared'),
      ),
    shared: (id) => agreed.has(id),
    failed: (id) => failures.get(id) ?? null,
    learns,
    setLearns: (next) => {
      switched.current += 1;
      const attempt = switched.current;
      setLearns(next);
      setLearnsFailed(false);
      void setLearning(next).then((outcome) => {
        if (outcome === 'saved') saved.current = next;
        if (outcome === 'saved' || !live.current || switched.current !== attempt) return;
        setLearns(saved.current);
        setLearnsFailed(true);
      });
    },
    learnsFailed,
  };
}

/** The most newly learned notes said as the chat opens; the rest are said the next time. */
const LEARNED_SHOWN = 3;

/**
 * What it says it learned as the chat opens: what waits for an owner's yes until it is answered, then
 * what was learned at night, once. `shown`: whether the screen has room for it yet.
 */
export function useLearned<M extends Remembered, F extends string>(
  load: () => Promise<MemoriesRead<M, F>>,
  saw: (ids: readonly string[]) => Promise<void>,
  shown: boolean,
): { readonly loading: boolean; readonly learned: readonly M[] } {
  const { state } = useLoaded<MemoriesListed<M>, F>(load);
  const learned = useMemo(
    () =>
      'items' in state
        ? [
            ...state.items.filter((one) => one.proposed),
            ...state.items.filter((one) => one.fresh && !one.proposed),
          ].slice(0, LEARNED_SHOWN)
        : [],
    [state],
  );
  useEffect(() => {
    const fresh = learned.filter((one) => one.fresh).map((one) => one.id);
    if (shown && fresh.length > 0) void saw(fresh);
  }, [learned, saw, shown]);
  return { loading: state.kind === 'loading', learned };
}

/** The person's word on what the nightly AI look found (docs/ai.md, "Evening summary"). */
export type FindingVerdict = 'useful' | 'notIssue';

export interface FindingVerdicts {
  /** The verdict shown for a finding: the person's latest word here, else the one it came with. */
  readonly verdictOf: (key: string, given: FindingVerdict | null) => FindingVerdict | null;
  /** Whether the person's last word on it was not saved. */
  readonly failed: (key: string) => boolean;
  /** Gives a verdict, or takes it back (null): a chip tapped again clears it. */
  readonly give: (key: string, given: FindingVerdict | null, next: FindingVerdict | null) => void;
}

/**
 * Verdicts on AI findings, shown at once and saved behind; one that is not saved goes back to what
 * was there and says so. The latest word on a finding stands.
 */
export function useFindingVerdicts(
  save: (key: string, verdict: FindingVerdict | null) => Promise<'judged' | string>,
): FindingVerdicts {
  // A key present with null: the person took their word back here.
  const [verdicts, setVerdicts] = useState<ReadonlyMap<string, FindingVerdict | null>>(new Map());
  const [failures, setFailures] = useState<ReadonlySet<string>>(new Set());
  const latest = useRef(new Map<string, number>());
  const verdictOf = (key: string, given: FindingVerdict | null): FindingVerdict | null =>
    verdicts.has(key) ? (verdicts.get(key) ?? null) : given;
  const give = (key: string, given: FindingVerdict | null, next: FindingVerdict | null): void => {
    const before = verdictOf(key, given);
    const attempt = (latest.current.get(key) ?? 0) + 1;
    latest.current.set(key, attempt);
    setVerdicts((now) => new Map(now).set(key, next));
    setFailures((now) => {
      const without = new Set(now);
      without.delete(key);
      return without;
    });
    void save(key, next).then((outcome) => {
      if (outcome === 'judged' || latest.current.get(key) !== attempt) return;
      setVerdicts((now) => new Map(now).set(key, before));
      setFailures((now) => new Set(now).add(key));
    });
  };
  return { verdictOf, failed: (key) => failures.has(key), give };
}

export interface OpenAttempt {
  /** Opens it; null when there is nothing to open here. */
  readonly open: (() => void) | null;
  /** Whether the last try could not open it (it answered false). */
  readonly failed: boolean;
}

/**
 * Opening something that may not open (a drafted message into WhatsApp): the button's press, and
 * whether the last press failed so the card can say so. A press again clears the failure.
 */
export function useOpenAttempt(open: (() => void | Promise<boolean>) | null): OpenAttempt {
  const [failed, setFailed] = useState(false);
  return {
    open:
      open === null
        ? null
        : () => {
            setFailed(false);
            void Promise.resolve(open()).then(
              (opened) => setFailed(opened === false),
              () => setFailed(true),
            );
          },
    failed,
  };
}

/**
 * The conversation a person left to open a record from it: Tanya AI opened next goes on in it.
 * Kept while the app runs, for that person only.
 */
export interface LeftChat {
  readonly keep: (conversationId: string | null) => void;
  /** The conversation to go on in, once; null to start a new one. */
  readonly take: () => string | null;
}

export function useLeftChat(personId: string | null): LeftChat {
  const left = useRef<{ readonly personId: string | null; readonly id: string | null } | null>(
    null,
  );
  return useMemo(
    () => ({
      keep: (id) => {
        left.current = { personId, id };
      },
      take: () => {
        const last = left.current;
        left.current = null;
        return last === null || last.personId !== personId ? null : last.id;
      },
    }),
    [personId],
  );
}

/** What a reminder needs for it to be switched, deleted and found under its answer. */
interface Kept {
  readonly id: string;
  readonly turnId: string;
  /** The answers whose reminders this one took the place of. */
  readonly replaces: readonly string[];
  readonly active: boolean;
  readonly last: {
    readonly conversationId: string;
    readonly at: number;
    readonly unseen: boolean;
  } | null;
}

export interface ChatReminders<R, F extends string, W extends string> {
  /** The list, once it is opened; `closed` while the conversation shows. */
  readonly list: Pick<KeptList<R, F>, 'state' | 'open' | 'close'>;
  /** Told since the person last looked, latest first. */
  readonly news: readonly R[];
  /**
   * What the draft of this answer became: a reminder, or one that another took the place of; null
   * while it was not switched on. The list may still be on its way, or could not be read.
   */
  readonly of: (turnId: string) => R | 'replaced' | 'reading' | 'unread' | null;
  /** The one of this id as it is now; null while it is not known, or once it is gone. */
  readonly one: (id: string) => R | null;
  /** Reads them again: an answer changed one. */
  readonly refresh: () => void;
  /** Switches on what an answer filled in. */
  readonly start: (turnId: string) => void;
  readonly starting: (turnId: string) => boolean;
  readonly switchTo: (id: string, active: boolean) => void;
  readonly remove: (id: string) => void;
  /** Why the last change to it (by its id, or its answer's) did not stand. */
  readonly failed: (id: string) => F | W | null;
  /** The person opened this conversation: what was told in it is no longer new. */
  readonly saw: (conversationId: string) => void;
}

/**
 * What Tanya AI tells the person later (docs/ai.md, "Reminders"): read as the page opens, so a card
 * in the conversation knows whether it is on. A switch or a delete shows at once; one the server
 * refuses goes back and says why. Every change is followed by a fresh read, for its next time.
 */
export function useReminders<R extends Kept, F extends string, W extends string>(controls: {
  readonly reminders: () => Promise<
    { readonly kind: 'listed'; readonly items: readonly R[] } | { readonly kind: F }
  >;
  readonly startReminder: (turnId: string) => Promise<'started' | W | F>;
  readonly switchReminder: (id: string, active: boolean) => Promise<'switched' | W | F>;
  readonly removeReminder: (id: string) => Promise<'removed' | F>;
}): ChatReminders<R, F, W> {
  const { reminders, startReminder, switchReminder, removeReminder } = controls;
  const live = useLive();
  const [state, setState] = useState<KeptListState<R, F>>({ kind: 'loading' });
  const [shown, setShown] = useState(false);
  const [starting, setStarting] = useState<ReadonlySet<string>>(new Set());
  const [failures, setFailures] = useState<ReadonlyMap<string, F | W>>(new Map());
  // Bumped by every change and read: only the latest list, with no change on its way, is shown.
  const changes = useRef(0);
  const pending = useRef(0);
  const read = useCallback(async () => {
    changes.current += 1;
    const asked = changes.current;
    const outcome = await reminders();
    if (!live.current || changes.current !== asked || pending.current > 0) return;
    // What is listed already stands over a read that failed.
    setState((now) => ('items' in outcome || !('items' in now) ? outcome : now));
  }, [live, reminders]);
  useEffect(() => void read(), [read]);
  // What each switch is asked to be and what the server last said it is, while a change is on its way:
  // pressed again meanwhile, the last press is sent after it, so they never arrive out of turn.
  const switching = useRef(new Map<string, { wanted: boolean; stands: boolean }>());
  const show = (change: (items: readonly R[]) => readonly R[]) =>
    setState((now) => ('items' in now ? { kind: 'listed', items: change(now.items) } : now));
  /** `id` names it in `failed`; `undo` puts back what the change showed. */
  const tryOn = async (id: string, done: Promise<F | W | null>, undo: () => void) => {
    changes.current += 1;
    pending.current += 1;
    setFailures((now) => new Map([...now].filter(([one]) => one !== id)));
    const failed = await done;
    pending.current -= 1;
    if (!live.current) return;
    if (failed !== null) {
      undo();
      setFailures((now) => new Map(now).set(id, failed));
    }
    if (pending.current === 0) await read();
  };
  const items = 'items' in state ? state.items : [];
  const refresh = useCallback(() => void read(), [read]);
  return {
    one: (id) => items.find((each) => each.id === id) ?? null,
    refresh,
    list: {
      state: shown ? state : { kind: 'closed' },
      open: () => {
        setShown(true);
        setFailures(new Map());
        void read();
      },
      close: () => setShown(false),
    },
    news: items
      .filter((one) => one.last?.unseen === true)
      .sort((a, b) => (b.last?.at ?? 0) - (a.last?.at ?? 0)),
    of: (turnId) => {
      const became = items.find((one) => one.turnId === turnId);
      if (became !== undefined) return became;
      if (items.some((one) => one.replaces.includes(turnId))) return 'replaced';
      return state.kind === 'loading' ? 'reading' : 'items' in state ? null : 'unread';
    },
    start: (turnId) => {
      if (starting.has(turnId)) return;
      setStarting((now) => new Set(now).add(turnId));
      void tryOn(
        turnId,
        startReminder(turnId).then((outcome) =>
          outcome === 'started' ? null : (outcome as F | W),
        ),
        () => undefined,
      ).then(() => {
        if (live.current) {
          setStarting((now) => new Set([...now].filter((one) => one !== turnId)));
        }
      });
    },
    starting: (turnId) => starting.has(turnId),
    switchTo: (id, active) => {
      const to = (next: boolean) =>
        show((now) => now.map((one) => (one.id === id ? { ...one, active: next } : one)));
      to(active);
      const underway = switching.current.get(id);
      if (underway !== undefined) {
        underway.wanted = active;
        return;
      }
      const one = { wanted: active, stands: !active };
      switching.current.set(id, one);
      const send = async (): Promise<F | W | null> => {
        while (one.wanted !== one.stands) {
          const { wanted } = one;
          const outcome = await switchReminder(id, wanted);
          if (outcome !== 'switched') return outcome as F | W;
          one.stands = wanted;
        }
        return null;
      };
      void tryOn(
        id,
        send().finally(() => switching.current.delete(id)),
        () => to(one.stands),
      );
    },
    remove: (id) => {
      const before = items;
      show((now) => now.filter((one) => one.id !== id));
      void tryOn(
        id,
        removeReminder(id).then((outcome) => (outcome === 'removed' ? null : (outcome as F))),
        () => show((now) => before.filter((one) => one.id === id || now.includes(one))),
      );
    },
    failed: (id) => failures.get(id) ?? null,
    saw: (conversationId) => {
      const isNews = (one: R) => one.last?.conversationId === conversationId && one.last.unseen;
      // A list asked for before the conversation was opened still calls it new.
      if (state.kind === 'loading' || items.some(isNews)) void read();
      show((now) =>
        now.map((one) =>
          one.last?.conversationId === conversationId
            ? { ...one, last: { ...one.last, unseen: false } }
            : one,
        ),
      );
    },
  };
}
