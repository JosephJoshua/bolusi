// A Tanya AI conversation on any screen (docs/ai.md, "Conversations"): the questions asked in it,
// each with what came back, the one being typed, and the person's history of earlier ones, all
// kept on the server only. One question at a time; a stopped question, or one from a conversation
// the person has left, never lands. Phone and PC draw this state; the rules live here once.
import { useCallback, useRef, useState } from 'react';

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
}

/** Where a turn was kept on the server, read from its outcome; null when it was not kept. */
export interface ChatKept {
  readonly conversationId: string;
  readonly turnId: string;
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
  /** Continues a kept conversation, with its turns as they were answered. */
  readonly load: (conversationId: string, turns: readonly ChatTurn<O>[]) => void;
  /** Thumbs up or down on a kept answer; pressing the same again takes nothing back. */
  readonly rate: (key: string, helpful: boolean) => void;
}

export function useChat<O>({
  ask,
  keptOf,
  rate,
  maxLength,
}: {
  readonly ask: (question: string, conversationId?: string) => Promise<O>;
  readonly keptOf: (outcome: O) => ChatKept | null;
  readonly rate: (conversationId: string, turnId: string, helpful: boolean) => Promise<unknown>;
  readonly maxLength: number;
}): ChatState<O> {
  const [question, setText] = useState('');
  const [turns, setTurns] = useState<readonly ChatTurn<O>[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const live = useLive();
  // Bumped by stop, reset and load: an answer asked under an older one is dropped.
  const generation = useRef(0);
  const keys = useRef(0);

  const setQuestion = useCallback((text: string) => setText(text.slice(0, maxLength)), [maxLength]);

  const askNow = useCallback(
    (text: string) => {
      const trimmed = text.trim().slice(0, maxLength);
      if (asking || trimmed === '') return;
      const asked = generation.current;
      keys.current += 1;
      const key = `asked:${String(keys.current)}`;
      setTurns((now) => [
        ...now,
        { key, question: trimmed, outcome: null, stopped: false, hidden: false, helpful: null },
      ]);
      setText('');
      setAsking(true);
      void ask(trimmed, conversationId ?? undefined).then((outcome) => {
        if (!live.current || generation.current !== asked) return;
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
    setTurns((now) =>
      now.map((turn) => (turn.outcome === null ? { ...turn, stopped: true } : turn)),
    );
    setAsking(false);
  }, [asking]);

  const reset = useCallback(() => {
    generation.current += 1;
    setTurns([]);
    setConversationId(null);
    setAsking(false);
    setText('');
  }, []);

  const load = useCallback((id: string, kept: readonly ChatTurn<O>[]) => {
    generation.current += 1;
    setTurns(kept);
    setConversationId(id);
    setAsking(false);
    setText('');
  }, []);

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
    load,
    rate: rateTurn,
  };
}

export type ChatHistoryState<C, F extends string> =
  | { readonly kind: 'closed' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'listed'; readonly conversations: readonly C[] }
  | { readonly kind: F };

export interface ChatHistory<C, F extends string> {
  readonly state: ChatHistoryState<C, F>;
  /** Lists them afresh from the server. */
  readonly open: () => void;
  readonly close: () => void;
  /** Takes one off at once; if the server refuses, the list is read again. */
  readonly remove: (id: string) => void;
}

/** The person's earlier conversations, read from the server each time the history opens. */
export function useChatHistory<C extends { readonly id: string }, F extends string>(
  list: () => Promise<
    { readonly kind: 'listed'; readonly conversations: readonly C[] } | { readonly kind: F }
  >,
  remove: (id: string) => Promise<'removed' | F>,
): ChatHistory<C, F> {
  const [state, setState] = useState<ChatHistoryState<C, F>>({ kind: 'closed' });
  const live = useLive();
  // A list asked for before the history closed never reopens it.
  const opened = useRef(0);
  const open = useCallback(() => {
    opened.current += 1;
    const asked = opened.current;
    // A list already shown stays while it is read again.
    setState((now) => ('conversations' in now ? now : { kind: 'loading' }));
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
        'conversations' in now
          ? { kind: 'listed', conversations: now.conversations.filter((one) => one.id !== id) }
          : now,
      );
      void remove(id).then((outcome) => {
        if (live.current && outcome !== 'removed') open();
      });
    },
  };
}
