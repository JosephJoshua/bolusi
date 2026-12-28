// The question being typed to Tanya AI (screen-kit/chat.tsx): what a slip of the finger leaves of it.
import {
  LeftAsProvider,
  STOP_READY_MS,
  useChat,
  type ChatFollow,
} from '@bolusi/modules/screen-kit';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

let ids = 0;
const parts = {
  ask: () => new Promise<string>(() => undefined),
  newId: () => `id-${String((ids += 1))}`,
  keptOf: () => null,
  rate: () => Promise.resolve(),
  maxLength: 500,
  photoParts: {
    load: () => Promise.resolve({ kind: 'unavailable' as const }),
    read: () => Promise.resolve(null),
  },
  photoQuestion: 'foto?',
  fileQuestion: 'dokumen?',
};

describe('a question to Tanya AI', () => {
  it('is not stopped by the second tap of a double tap on Send', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useChat<string>(parts));
    act(() => result.current.setQuestion('Berapa kas?'));
    act(() => result.current.submit());
    act(() => result.current.stop());
    expect(result.current.asking).toBe(true);
    act(() => void vi.advanceTimersByTime(STOP_READY_MS));
    act(() => result.current.stop());
    expect(result.current.asking).toBe(false);
  });

  it('half typed is there again for the same person, and gone once sent or for somebody else', () => {
    let personId: string | null = 'u-1';
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <LeftAsProvider personId={personId}>{children}</LeftAsProvider>
    );
    // The chat inside an app that stays: closing it unmounts only the chat.
    const seen: { chat?: ReturnType<typeof useChat<string>> } = {};
    function Chat() {
      seen.chat = useChat<string>(parts);
      return null;
    }
    let open = true;
    const hook = renderHook(() => undefined, {
      wrapper: () => wrapper({ children: open ? <Chat /> : null }),
    });
    const reopen = () => {
      open = false;
      hook.rerender();
      open = true;
      hook.rerender();
      return seen.chat!.question;
    };
    act(() => seen.chat!.setQuestion('Berapa kas'));
    expect(reopen()).toBe('Berapa kas');
    // Locked, then the same person again.
    personId = null;
    hook.rerender();
    personId = 'u-1';
    expect(reopen()).toBe('Berapa kas');
    act(() => seen.chat!.submit());
    expect(reopen()).toBe('');
    act(() => seen.chat!.setQuestion('Berapa laba'));
    personId = 'u-2';
    expect(reopen()).toBe('');
  });

  describe('while the person is on another screen', () => {
    const app = ({ keeps = true } = {}) => {
      const asked: { follow: ChatFollow; answer: (outcome: string) => void }[] = [];
      const answering = {
        ...parts,
        ask: (_question: string, _in: string | undefined, follow: ChatFollow) =>
          new Promise<string>((answer) => asked.push({ follow, answer })),
        keptOf: () =>
          keeps ? { conversationId: 'c-1', turnId: `t-${String(asked.length)}` } : null,
      };
      const seen: { chat?: ReturnType<typeof useChat<string>> } = {};
      function Chat() {
        seen.chat = useChat<string>(answering);
        return null;
      }
      const at = { personId: 'u-1', open: true };
      const hook = renderHook(() => undefined, {
        wrapper: () => (
          <LeftAsProvider personId={at.personId}>{at.open ? <Chat /> : null}</LeftAsProvider>
        ),
      });
      const show = (open: boolean, personId = at.personId) => {
        Object.assign(at, { open, personId });
        hook.rerender();
      };
      const answer = (which: number, outcome: string) =>
        act(async () => {
          asked[which]!.answer(outcome);
          await Promise.resolve();
        });
      return { asked, show, answer, chat: () => seen.chat! };
    };

    it('goes on, and is there with what came before it when they are back', async () => {
      const { asked, show, answer, chat } = app();
      act(() => chat().ask('Omzet?'));
      await answer(0, 'Rp 1');
      act(() => chat().ask('Laba?'));
      show(false);
      act(() => asked[1]!.follow.onText('Laba kem'));
      expect(asked[1]!.follow.signal.aborted).toBe(false);
      show(true);
      expect(chat()).toMatchObject({ asking: true, resumed: true, conversationId: 'c-1' });
      expect(chat().turns.map((turn) => turn.question)).toEqual(['Omzet?', 'Laba?']);
      expect(chat().turns[1]!.written).toBe('Laba kem');
      act(() => asked[1]!.follow.onText('Laba kemarin'));
      expect(chat().turns[1]!.written).toBe('Laba kemarin');
      await answer(1, 'Rp 2');
      expect(chat().turns.map((turn) => turn.outcome)).toEqual(['Rp 1', 'Rp 2']);
      expect(chat().asking).toBe(false);
      // Seen, so leaving again starts afresh.
      show(false);
      show(true);
      expect(chat()).toMatchObject({ resumed: false, turns: [] });
    });

    it('answered meanwhile, it is shown once they are back, to nobody else', async () => {
      const { show, answer, chat } = app();
      act(() => chat().ask('Laba?'));
      show(false);
      await answer(0, 'Rp 2');
      show(true);
      expect(chat()).toMatchObject({ asking: false, conversationId: 'c-1' });
      expect(chat().turns).toMatchObject([{ question: 'Laba?', outcome: 'Rp 2' }]);
      act(() => chat().ask('Kas?'));
      show(false);
      show(true, 'u-2');
      expect(chat()).toMatchObject({ asking: false, resumed: false, turns: [] });
    });

    it('one that failed is asked again under its own id, a stopped one under a new one', async () => {
      const { asked, answer, chat } = app({ keeps: false });
      act(() => chat().ask('Laba?'));
      await answer(0, 'offline');
      act(() => chat().again(chat().turns[0]!.key));
      expect(asked[1]!.follow.askId).toBe(asked[0]!.follow.askId);
      await answer(1, 'offline');
      act(() => chat().ask('Laba?'));
      expect(asked[2]!.follow.askId).not.toBe(asked[0]!.follow.askId);
    });

    it('can still be stopped once they are back', () => {
      const { asked, show, chat } = app();
      act(() => chat().ask('Laba?'));
      show(false);
      show(true);
      act(() => chat().stop());
      expect(asked[0]!.follow.signal.aborted).toBe(true);
      expect(chat().turns).toMatchObject([{ stopped: true }]);
      show(false);
      show(true);
      expect(chat().turns).toEqual([]);
    });
  });
});
