// A Tanya AI conversation on any screen (docs/ai.md, "Conversations"): the questions asked in it,
// each with what came back, the one being typed, and the person's history of earlier ones, all
// kept on the server only. One question at a time; a stopped question, or one from a conversation
// the person has left, never lands. Phone and PC draw this state; the rules live here once.
import type { AskStep } from '@bolusi/schemas';
import { useCallback, useMemo, useRef, useState } from 'react';

import { useLive } from './charts.js';

/** One question and what came back: null while it is being answered or once stopped. */
export interface ChatTurn<O> {
  readonly key: string;
  readonly question: string;
  readonly outcome: O | null;
  readonly stopped: boolean;
  /** Not shown again: the person may no longer read a figure it was worded from. */
  readonly hidden: boolean;
  /** The person's thumbs up (true) or down (false), if given. */
  readonly helpful: boolean | null;
  /** While it is answered: what the assistant is doing now; null before it says. */
  readonly step: AskStep | null;
  /** While it is answered: the answer written so far ('' before the first word). */
  readonly written: string;
}

/** How the screen follows a question being answered. */
export interface ChatFollow {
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
  /** Something typed and nothing being asked. */
  readonly canAsk: boolean;
  /** A question is being answered now. */
  readonly asking: boolean;
  readonly turns: readonly ChatTurn<O>[];
  /** The conversation the next question follows on in; null for a new one. */
  readonly conversationId: string | null;
  /** Asks what is typed. */
  readonly submit: () => void;
  /** Asks a suggested question as it is (a follow-up, an example, a choice of a question back). */
  readonly ask: (question: string) => void;
  /** Stops waiting for the answer being asked; it never lands. */
  readonly stop: () => void;
  /** Starts a new conversation. */
  readonly reset: () => void;
  /** Starts opening a kept conversation, to show once it has been read. */
  readonly opening: () => ChatOpening<O>;
  /** Thumbs up or down on a kept answer; pressing the same again takes nothing back. */
  readonly rate: (key: string, helpful: boolean) => void;
}

export function useChat<O>({
  ask,
  keptOf,
  rate,
  maxLength,
}: {
  readonly ask: (
    question: string,
    conversationId: string | undefined,
    follow: ChatFollow,
  ) => Promise<O>;
  readonly keptOf: (outcome: O) => ChatKept | null;
  readonly rate: (conversationId: string, turnId: string, helpful: boolean) => Promise<unknown>;
  readonly maxLength: number;
}): ChatState<O> {
  const [question, setText] = useState('');
  const [turns, setTurns] = useState<readonly ChatTurn<O>[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const live = useLive();
  // Bumped by asking, stop, reset and opening: what was started under an older one is dropped.
  const generation = useRef(0);
  const keys = useRef(0);
  // The question being answered, to stop on the server too.
  const pending = useRef<AbortController | null>(null);

  const setQuestion = useCallback((text: string) => setText(text.slice(0, maxLength)), [maxLength]);

  const askNow = useCallback(
    (text: string) => {
      const trimmed = text.trim().slice(0, maxLength);
      if (asking || trimmed === '') return;
      generation.current += 1;
      const asked = generation.current;
      keys.current += 1;
      const key = `asked:${String(keys.current)}`;
      setTurns((now) => [
        ...now,
        {
          key,
          question: trimmed,
          outcome: null,
          stopped: false,
          hidden: false,
          helpful: null,
          step: null,
          written: '',
        },
      ]);
      setText('');
      setAsking(true);
      const abort = new AbortController();
      pending.current = abort;
      const current = () => live.current && generation.current === asked;
      const update = (change: Partial<Pick<ChatTurn<O>, 'step' | 'written'>>) => {
        if (!current()) return;
        setTurns((now) => now.map((turn) => (turn.key === key ? { ...turn, ...change } : turn)));
      };
      void ask(trimmed, conversationId ?? undefined, {
        signal: abort.signal,
        onStep: (step) => update({ step }),
        onText: (written) => update({ written }),
      }).then((outcome) => {
        if (pending.current === abort) pending.current = null;
        if (!current()) return;
        const kept = keptOf(outcome);
        if (kept !== null) setConversationId(kept.conversationId);
        setTurns((now) =>
          now.map((turn) =>
            turn.key === key ? { ...turn, key: kept?.turnId ?? key, outcome } : turn,
          ),
        );
        setAsking(false);
      });
    },
    [ask, asking, conversationId, keptOf, live, maxLength],
  );

  const stop = useCallback(() => {
    if (!asking) return;
    generation.current += 1;
    pending.current?.abort();
    pending.current = null;
    setTurns((now) =>
      now.map((turn) => (turn.outcome === null ? { ...turn, stopped: true } : turn)),
    );
    setAsking(false);
  }, [asking]);

  const reset = useCallback(() => {
    generation.current += 1;
    pending.current?.abort();
    pending.current = null;
    setTurns([]);
    setConversationId(null);
    setAsking(false);
    setText('');
  }, []);

  const opening = useCallback(() => {
    generation.current += 1;
    const opened = generation.current;
    pending.current?.abort();
    pending.current = null;
    setAsking(false);
    setTurns((now) =>
      now.map((turn) => (turn.outcome === null ? { ...turn, stopped: true } : turn)),
    );
    const wanted = () => live.current && generation.current === opened;
    return {
      wanted,
      show: (id: string, kept: readonly ChatTurn<O>[]) => {
        if (!wanted()) return;
        setTurns(kept);
        setConversationId(id);
      },
    };
  }, [live]);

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
    canAsk: !asking && question.trim() !== '',
    asking,
    turns,
    conversationId,
    submit: () => askNow(question),
    ask: askNow,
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
}

/** What the server keeps for the person (their earlier conversations), read each time it opens. */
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
  return {
    state,
    open,
    close,
    remove: (id) => {
      setState((now) =>
        'items' in now ? { kind: 'listed', items: now.items.filter((one) => one.id !== id) } : now,
      );
      void remove(id).then((outcome) => {
        if (live.current && outcome !== 'removed') open();
      });
    },
  };
}

export interface ChatMemories<M, F extends string> {
  /** Everything remembered, once opened: without what was forgotten here. */
  readonly list: Pick<KeptList<M, F>, 'state' | 'open' | 'close'>;
  readonly forget: (id: string) => void;
  /** Forgotten here, in the list or on the answer that kept it. */
  readonly forgotten: (id: string) => boolean;
  /** Whether forgetting it did not work: it is still remembered. */
  readonly failed: (id: string) => boolean;
}

/**
 * What Tanya AI remembers for the person (docs/ai.md, "What it remembers"). Forgetting shows at
 * once, on the answer and in the list; one the server refuses comes back and says so.
 */
export function useMemories<M extends { readonly id: string }, F extends string>(
  read: () => Promise<
    { readonly kind: 'listed'; readonly items: readonly M[] } | { readonly kind: F }
  >,
  remove: (id: string) => Promise<'removed' | F>,
): ChatMemories<M, F> {
  const { state, open, close } = useKeptList<M, F>(read, remove);
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [failures, setFailures] = useState<ReadonlySet<string>>(new Set());
  const live = useLive();
  const forget = (id: string): void => {
    setGone((now) => new Set(now).add(id));
    setFailures((now) => new Set([...now].filter((one) => one !== id)));
    void remove(id).then((outcome) => {
      if (outcome === 'removed' || !live.current) return;
      setGone((now) => new Set([...now].filter((one) => one !== id)));
      setFailures((now) => new Set(now).add(id));
    });
  };
  return {
    list: {
      state:
        'items' in state
          ? { kind: 'listed', items: state.items.filter((one) => !gone.has(one.id)) }
          : state,
      open,
      close,
    },
    forget,
    forgotten: (id) => gone.has(id),
    failed: (id) => failures.has(id),
  };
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
