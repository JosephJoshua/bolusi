import { useChat, type ChatTurn } from '@bolusi/modules/screen-kit';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

interface Answer {
  readonly text: string;
}

const kept = (question: string): readonly ChatTurn<Answer>[] => [
  {
    key: question,
    question,
    photos: [],
    files: [],
    outcome: { text: 'jawaban lama' },
    offered: false,
    stopped: false,
    hidden: false,
    helpful: null,
    reminded: null,
    step: null,
    written: '',
  },
];

/** Runs it inside React's `act` and gives back what it returned. */
function during<T>(run: () => T): T {
  const results: T[] = [];
  act(() => {
    results.push(run());
  });
  return results[0] as T;
}

function chat() {
  const answers: ((answer: Answer) => void)[] = [];
  const askedIn: (string | undefined)[] = [];
  const hook = renderHook(() =>
    useChat<Answer>({
      ask: (_question, conversationId) => {
        askedIn.push(conversationId);
        return new Promise((resolve) => answers.push(resolve));
      },
      newId: () => `id-${String(askedIn.length)}`,
      keptOf: () => ({ conversationId: 'baru', turnId: 'giliran' }),
      rate: () => Promise.resolve(),
      maxLength: 500,
      photoQuestion: 'Tolong jelaskan foto ini.',
      fileQuestion: '',
    }),
  );
  return { hook, answers, askedIn, now: () => hook.result.current };
}

describe('a kept conversation opening while the person goes on', () => {
  it('never takes away a question asked before it was read', async () => {
    const { answers, askedIn, now } = chat();
    const old = during(() => now().opening());
    act(() => now().ask('Omzet kemarin?'));
    act(() => old.show('lama', kept('Pertanyaan lama')));
    expect(old.wanted()).toBe(false);
    expect(now().turns.map((turn) => turn.question)).toEqual(['Omzet kemarin?']);
    expect(askedIn).toEqual([undefined]);
    await act(async () => {
      answers[0]?.({ text: 'Rp 1' });
      await Promise.resolve();
    });
    expect(now().turns[0]?.outcome).toEqual({ text: 'Rp 1' });
    expect(now().conversationId).toBe('baru');
  });

  it('a new conversation leaves the last question to the history, and is asked in by itself', async () => {
    const { hook, answers, askedIn, now } = chat();
    act(() => now().ask('Omzet kemarin?'));
    await act(async () => {
      answers[0]?.({ text: 'Rp 1' });
      await Promise.resolve();
    });
    act(() => now().ask('Laba kemarin?'));
    // As the reminders do: both in one tap.
    act(() => {
      now().reset();
      now().ask('Kas sekarang?');
    });
    expect(askedIn).toEqual([undefined, 'baru', undefined]);
    await act(async () => {
      answers[1]?.({ text: 'Rp 2' });
      await Promise.resolve();
    });
    expect(now().turns.map((turn) => [turn.question, turn.outcome])).toEqual([
      ['Kas sekarang?', null],
    ]);
    expect(now().asking).toBe(true);
    hook.unmount();
  });

  it('opened while its question is answered, that question stands once', async () => {
    const { answers, now } = chat();
    act(() => now().ask('Omzet kemarin?'));
    await act(async () => {
      answers[0]?.({ text: 'Rp 1' });
      await Promise.resolve();
    });
    act(() => now().ask('Laba kemarin?'));
    // Read before the answer was kept: it goes on under what was read.
    const before = during(() => now().opening());
    act(() => before.show('baru', kept('Omzet kemarin?')));
    expect(now().turns.map((turn) => turn.question)).toEqual(['Omzet kemarin?', 'Laba kemarin?']);
    expect(now().asking).toBe(true);
    // Read after it: the one the server kept is shown.
    const after = during(() => now().opening());
    act(() => after.show('baru', kept('id-1')));
    expect(now().turns.map((turn) => turn.key)).toEqual(['id-1']);
    expect(now().asking).toBe(false);
  });

  it('keeps what is being typed, and the last one opened is the one shown', () => {
    const { now } = chat();
    const first = during(() => now().opening());
    const second = during(() => now().opening());
    act(() => now().setQuestion('Berapa stok'));
    act(() => second.show('kedua', kept('Kedua')));
    act(() => first.show('pertama', kept('Pertama')));
    expect(now().conversationId).toBe('kedua');
    expect(now().turns.map((turn) => turn.question)).toEqual(['Kedua']);
    expect(now().question).toBe('Berapa stok');
  });
});
