// The question being typed to Tanya AI (screen-kit/chat.tsx): what a slip of the finger leaves of it.
import { LeftAsProvider, STOP_READY_MS, useChat } from '@bolusi/modules/screen-kit';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const parts = {
  ask: () => new Promise<string>(() => undefined),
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
});
