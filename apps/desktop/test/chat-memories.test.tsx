import { useLearned, useMemories } from '@bolusi/modules/screen-kit';
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

const NOTES = [
  { id: 'a', text: 'Toko pusat berarti Sorong Kota.', proposed: true, fresh: true },
  { id: 'b', text: 'Jawab singkat.', proposed: false, fresh: false },
];
const KEPT = {
  memories: () => Promise.resolve({ kind: 'listed' as const, items: NOTES, learns: true }),
  forgetMemory: () => Promise.resolve('removed' as const),
  shareMemory: () => Promise.resolve('shared' as const),
  setLearning: () => Promise.resolve('saved' as const),
};

it('forgets at once, and shows a note again when the server did not forget it', async () => {
  const answers: ((outcome: 'removed' | 'offline') => void)[] = [];
  const { result } = renderHook(() =>
    useMemories<(typeof NOTES)[number], 'offline'>({
      ...KEPT,
      forgetMemory: () => new Promise((resolve) => answers.push(resolve)),
    }),
  );
  const shown = () => {
    const { state } = result.current.list;
    return state.kind === 'listed' ? state.items.map((one) => one.id) : state.kind;
  };
  // Taken back from the answer that kept it, the list stays closed.
  act(() => result.current.forget('b'));
  expect(result.current.forgotten('b')).toBe(true);
  await act(async () => {
    answers[0]?.('offline');
    await Promise.resolve();
  });
  expect([result.current.forgotten('b'), result.current.failed('b')]).toEqual([false, 'forget']);
  expect(shown()).toBe('closed');

  await act(async () => {
    result.current.list.open();
    await Promise.resolve();
  });
  expect(shown()).toEqual(['a', 'b']);
  act(() => result.current.forget('b'));
  expect([shown(), result.current.failed('b')]).toEqual([['a'], null]);
  await act(async () => {
    answers[1]?.('removed');
    await Promise.resolve();
  });
  expect(shown()).toEqual(['a']);
});

it('agrees to a note for everyone and switches learning, and says when either did not work', async () => {
  const { result } = renderHook(() =>
    useMemories<(typeof NOTES)[number], 'offline'>({
      ...KEPT,
      shareMemory: () => Promise.resolve('offline'),
      setLearning: () => Promise.resolve('offline'),
    }),
  );
  act(() => result.current.list.open());
  await waitFor(() => expect(result.current.learns).toBe(true));
  act(() => {
    result.current.share('a');
    result.current.setLearns(false);
  });
  expect([result.current.shared('a'), result.current.learns]).toEqual([true, false]);
  await waitFor(() => expect(result.current.failed('a')).toBe('share'));
  expect([result.current.shared('a'), result.current.learns, result.current.learnsFailed]).toEqual([
    false,
    true,
    true,
  ]);
});

it('says only what is newly learned as the chat opens, and settles it', async () => {
  const saw = vi.fn(() => Promise.resolve());
  const { result } = renderHook(() =>
    useLearned<(typeof NOTES)[number], 'offline'>(KEPT.memories, saw, true),
  );
  expect(result.current.loading).toBe(true);
  await waitFor(() => expect(result.current.learned.map((one) => one.id)).toEqual(['a']));
  expect(saw.mock.calls).toEqual([[['a']]]);
});
