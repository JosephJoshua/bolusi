// How a voice note is heard (screen-kit staff-chat.tsx, voice-tuning.ts, voice-held.tsx): the speed
// the device keeps, a skip along the line, the ear, and a recording heard before it is sent.
import {
  createVoiceTuning,
  useStaffChatRoom,
  useStaffChatVoice,
  voicePlaybackOf,
  type StaffChatRoomActions,
  type VoiceDeckState,
  type VoicePlay,
} from '@bolusi/modules/screen-kit';
import type { ChatVoice } from '@bolusi/schemas';
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

const NOTE: ChatVoice = {
  kind: 'audio',
  mediaId: '018f0000-0000-7000-8000-0000000000b1',
  sha256: 'a'.repeat(64),
  mime: 'audio/mp4',
  sizeBytes: 10,
  durationMs: 8_000,
};
const load = () => Promise.resolve({ kind: 'ready', uri: 'file:///note.m4a' } as const);

function deck() {
  let state: VoiceDeckState = { uri: null, playing: false, progress: 0, ended: false };
  const listeners = new Set<() => void>();
  const put = (next: Partial<VoiceDeckState>): void => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  return {
    play: vi.fn((uri: string, how?: VoicePlay) =>
      put({ uri, playing: true, progress: how?.from ?? state.progress }),
    ),
    pause: vi.fn(() => put({ playing: false })),
    state: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const store = (kept: string | null) => ({ read: () => kept, write: vi.fn() });

test('the speed is kept on the device, and changed while a note plays it is heard at once', async () => {
  const player = deck();
  const kept = store('1.5');
  const playback = voicePlaybackOf(player, createVoiceTuning({ store: kept, ear: false }));
  const { result } = renderHook(() => useStaffChatVoice(load, NOTE, playback));
  await waitFor(() => expect(result.current.speed?.rate).toBe(1.5));
  // A device without an earpiece offers none.
  expect(result.current.ear).toBeUndefined();

  // At rest the speed is only chosen.
  act(() => result.current.speed?.next());
  expect(player.play).not.toHaveBeenCalled();
  expect(kept.write).toHaveBeenLastCalledWith('2');
  act(() => result.current.press());
  await waitFor(() => expect(result.current.stage).toBe('playing'));
  expect(player.play.mock.lastCall?.[1]).toMatchObject({ rate: 2, lengthMs: 8_000 });
  act(() => result.current.speed?.next());
  expect(player.play).toHaveBeenCalledTimes(2);
  expect(player.play.mock.lastCall?.[1]).toMatchObject({ rate: 1, from: undefined });
});

test('a skip is heard at once while it plays, and waits for play while it does not', async () => {
  const player = deck();
  const playback = voicePlaybackOf(player, createVoiceTuning({ ear: true }));
  const { result } = renderHook(() => useStaffChatVoice(load, NOTE, playback));
  // Before the file was ever fetched.
  act(() => result.current.seek(0.5));
  expect(result.current.progress).toBe(0.5);
  expect(player.play).not.toHaveBeenCalled();
  act(() => result.current.press());
  await waitFor(() => expect(player.play).toHaveBeenCalledTimes(1));
  expect(player.play.mock.lastCall?.[1]).toMatchObject({ from: 0.5, ear: false });

  act(() => result.current.seek(1.4));
  expect(player.play.mock.lastCall?.[1]).toMatchObject({ from: 1 });
  act(() => result.current.ear?.set(true));
  expect(player.play.mock.lastCall?.[1]).toMatchObject({ ear: true, from: undefined });
});

const LONGEST_S = 300;

function room(keep = vi.fn(() => Promise.resolve({ ...NOTE, mime: 'audio/webm' as const }))) {
  const actions = {
    send: vi.fn(() => 'm1'),
    edit: vi.fn(),
    setDraft: vi.fn(),
    stage: vi.fn(),
    filesGone: vi.fn(() => false),
    markRead: vi.fn(),
    typing: vi.fn(),
    loadOlder: vi.fn(() => Promise.resolve('none')),
  } satisfies StaffChatRoomActions;
  const recorder = {
    start: vi.fn(() => Promise.resolve('recording' as const)),
    stop: vi.fn(() => Promise.resolve({ mimeType: 'audio/webm' as const, base64: 'AAAA' })),
    cancel: vi.fn(),
    level: () => 0,
    recordedMs: undefined as (() => number) | undefined,
  };
  const hook = renderHook(
    ({ mic }: { mic: typeof recorder | undefined }) =>
      useStaffChatRoom({
        actions,
        conversationId: '018f0000-0000-7000-8000-0000000000aa',
        draft: '',
        unread: 0,
        lastSeq: 4,
        seen: true,
        voices: { recorder: mic, keep },
      }),
    { initialProps: { mic: recorder as typeof recorder | undefined } },
  );
  return { actions, keep, hook, recorder };
}

async function record(hook: ReturnType<typeof room>['hook'], ms = 2_000): Promise<void> {
  const from = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(from);
  act(() => hook.result.current.voice.start());
  await waitFor(() => expect(hook.result.current.voice.state.kind).toBe('recording'));
  clock.mockReturnValue(from + ms);
}

test('a recording heard first is sent once, or thrown away without a trace', async () => {
  const { actions, keep, hook } = room();
  await record(hook);
  act(() => hook.result.current.listenFirst());
  await waitFor(() => expect(hook.result.current.held).not.toBeNull());
  expect(hook.result.current.held?.voice.durationMs).toBe(2_000);
  // Still in the way of leaving, and nothing has gone out or been kept.
  expect(hook.result.current.voice.busy).toBe(true);
  expect(keep).not.toHaveBeenCalled();
  act(() => hook.result.current.held?.discard());
  expect(hook.result.current.held).toBeNull();
  expect(hook.result.current.voice.busy).toBe(false);

  await record(hook);
  act(() => hook.result.current.listenFirst());
  await waitFor(() => expect(hook.result.current.held).not.toBeNull());
  act(() => {
    hook.result.current.held?.send();
    hook.result.current.held?.send();
  });
  await waitFor(() => expect(hook.result.current.held).toBeNull());
  expect(actions.send).toHaveBeenCalledTimes(1);

  // The next one, finished with Send, goes straight out.
  await record(hook);
  act(() => hook.result.current.voice.finish());
  await waitFor(() => expect(actions.send).toHaveBeenCalledTimes(2));
  expect(hook.result.current.held).toBeNull();
  vi.restoreAllMocks();
});

test('one that nobody ended is not sent: it waits to be heard, as long as was recorded', async () => {
  const { actions, hook, recorder } = room();
  // A phone call has it paused: hours go by, and nothing is recorded in them.
  recorder.recordedMs = () => 4_000;
  await record(hook, 3 * 60 * 60_000);
  await new Promise((done) => setTimeout(done, 400));
  expect(hook.result.current.voice.state).toEqual({ kind: 'recording', seconds: 4 });
  recorder.recordedMs = () => LONGEST_S * 1000;
  await waitFor(() => expect(hook.result.current.held).not.toBeNull());
  expect(actions.send).not.toHaveBeenCalled();
  act(() => hook.result.current.held?.send());
  await waitFor(() => expect(actions.send).toHaveBeenCalledTimes(1));
  vi.restoreAllMocks();
});

test('a recording that cannot be kept stays to be sent again, and a lock lets it go', async () => {
  const { actions, hook } = room(vi.fn(() => Promise.resolve(null as never)));
  await record(hook);
  act(() => hook.result.current.listenFirst());
  await waitFor(() => expect(hook.result.current.held).not.toBeNull());
  act(() => hook.result.current.held?.send());
  await waitFor(() => expect(hook.result.current.held?.notKept).toBe(true));
  expect(actions.send).not.toHaveBeenCalled();
  hook.rerender({ mic: undefined });
  await waitFor(() => expect(hook.result.current.held).toBeNull());
  vi.restoreAllMocks();
});
