// "Tanya AI" on any screen (docs/ai.md): the question being typed, the one asked, and what came
// back. One question at a time; asking again replaces the answer, and an answer that arrives after
// the screen is gone is dropped. Phone and PC draw this state; the rules live here once.
import { useCallback, useEffect, useRef, useState } from 'react';

export interface AskState<O> {
  readonly question: string;
  readonly setQuestion: (text: string) => void;
  /** Something to ask and nothing being asked. */
  readonly canAsk: boolean;
  /** The question being answered now; null when idle. */
  readonly asking: string | null;
  /** The last question asked and what came back. */
  readonly asked: { readonly question: string; readonly outcome: O } | null;
  readonly submit: () => void;
}

export function useAsk<O>(ask: (question: string) => Promise<O>, maxLength: number): AskState<O> {
  const [question, setText] = useState('');
  const [asking, setAsking] = useState<string | null>(null);
  const [asked, setAsked] = useState<{ question: string; outcome: O } | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const trimmed = question.trim();
  const canAsk = asking === null && trimmed !== '';
  const setQuestion = useCallback((text: string) => setText(text.slice(0, maxLength)), [maxLength]);
  const submit = useCallback(() => {
    if (!canAsk) return;
    setAsking(trimmed);
    void ask(trimmed).then((outcome) => {
      if (!live.current) return;
      setAsked({ question: trimmed, outcome });
      setAsking(null);
    });
  }, [ask, canAsk, trimmed]);
  return { question, setQuestion, canAsk, asking, asked, submit };
}
