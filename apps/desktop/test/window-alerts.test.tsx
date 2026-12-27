// The counter PC's Windows notifications: only for something new, only while its window is not in
// front, never in a browser or a practice, and a click opens what it is about.
import { initI18n, t } from '@bolusi/i18n';
import { REACHED_WORDS, type Reached } from '@bolusi/modules/reached';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { minesChatSound } from '../src/renderer/chat-sound.js';
import { useWindowAlerts, type WindowAlertKind } from '../src/renderer/window-alerts.js';

class FakeNotification {
  static shown: FakeNotification[] = [];
  onclick: (() => void) | null = null;
  close = vi.fn();
  constructor(
    readonly title: string,
    readonly options: NotificationOptions,
  ) {
    FakeNotification.shown.push(this);
  }
}

const NOTHING = { answer: 0, approval: 0, order: 0, booking: 0, added: 0, reached: 0, chat: 0 };
const NEWS: readonly Reached[] = (['assigned', 'goodsSent'] as const).map((kind) => ({
  kind,
  id: kind,
  storeId: 's',
  userId: null,
  permission: 'p',
  by: 'x',
  at: 1,
}));
const bringForward = vi.fn();
let focused = false;

function setBridge(bridge: object | undefined): void {
  (window as { bolusi?: unknown }).bolusi = bridge;
}

beforeAll(() => {
  initI18n({ locale: 'id' });
});

beforeEach(() => {
  played.length = 0;
  window.localStorage.clear();
  vi.stubGlobal(
    'Audio',
    class {
      volume = 1;
      play() {
        played.push(this.volume);
        return Promise.resolve();
      }
    },
  );
  FakeNotification.shown = [];
  focused = false;
  bringForward.mockClear();
  vi.stubGlobal('Notification', FakeNotification);
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
  setBridge({ window: { bringForward } });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setBridge(undefined);
});

const played: number[] = [];

function alerts(off = false, chatShown = false) {
  const opened: (WindowAlertKind | Reached)[] = [];
  const view = renderHook(
    (waiting: typeof NOTHING) =>
      useWindowAlerts(
        waiting,
        (kind) => {
          opened.push(kind);
        },
        off,
        chatShown,
        NEWS,
      ),
    { initialProps: NOTHING },
  );
  return { opened, now: (next: Partial<typeof NOTHING>) => view.rerender({ ...NOTHING, ...next }) };
}

describe('Windows notifications', () => {
  it('says what came in while the window was behind, and a click opens it', () => {
    const { opened, now } = alerts();
    now({ chat: 2 });
    expect(FakeNotification.shown.map((note) => note.title)).toEqual(['Pesan baru di Chat']);
    expect(FakeNotification.shown[0]!.options.tag).toBe('bolusi.chat');
    act(() => FakeNotification.shown[0]!.onclick?.());
    expect(bringForward).toHaveBeenCalledOnce();
    expect(opened).toEqual(['chat']);
  });

  it('says the person was added to a group, and a click opens it', () => {
    const { opened, now } = alerts();
    now({ added: 1 });
    expect(FakeNotification.shown.map((note) => note.title)).toEqual(['Anda ditambahkan ke grup']);
    act(() => FakeNotification.shown[0]!.onclick?.());
    expect(opened).toEqual(['added']);
  });

  it('says each kind of work that reached them, and a click opens its own', () => {
    const { opened, now } = alerts();
    now({ reached: 1 });
    expect(FakeNotification.shown.map((note) => note.title)).toEqual([
      t(REACHED_WORDS.assigned.title),
      t(REACHED_WORDS.goodsSent.title),
    ]);
    act(() => FakeNotification.shown[1]!.onclick?.());
    expect(opened).toEqual([NEWS[1]]);
  });

  it('says a request of theirs was answered', () => {
    const { opened, now } = alerts();
    now({ answer: 1 });
    expect(FakeNotification.shown.map((note) => note.title)).toEqual([
      'Permintaan Anda sudah dijawab',
    ]);
    act(() => FakeNotification.shown[0]!.onclick?.());
    expect(opened).toEqual(['answer']);
  });

  it('is quiet when the count falls or stays, and speaks again when it grows', () => {
    const { now } = alerts();
    now({ approval: 2 });
    now({ approval: 2, chat: 0 });
    now({ approval: 1 });
    expect(FakeNotification.shown).toHaveLength(1);
    now({ approval: 2 });
    expect(FakeNotification.shown).toHaveLength(2);
  });

  it('is quiet while someone works in the window, and does not repeat it once they leave', () => {
    const { now } = alerts();
    focused = true;
    now({ order: 1 });
    focused = false;
    now({ order: 1, booking: 1 });
    expect(FakeNotification.shown.map((note) => note.options.tag)).toEqual(['bolusi.booking']);
  });

  it('is quiet in a practice, and in a browser, where the server sends them', () => {
    alerts(true).now({ chat: 1 });
    setBridge({ window: { bringForward }, browserPush: {} });
    alerts().now({ chat: 1 });
    expect(FakeNotification.shown).toHaveLength(0);
  });
});

describe("Chat's own sound", () => {
  it('is quiet about what waited before the person signed in, and sounds for the next', () => {
    const view = renderHook(
      (chat: number | null) => useWindowAlerts({ ...NOTHING, chat }, () => undefined, false),
      { initialProps: null as number | null },
    );
    view.rerender(3);
    expect(played).toEqual([]);
    expect(FakeNotification.shown).toEqual([]);
    view.rerender(4);
    expect(played).toEqual([1]);
    expect(FakeNotification.shown).toHaveLength(1);
  });

  it('is this page’s to play only with someone signed in and their chats here', () => {
    expect(minesChatSound()).toBe(false);
    const view = renderHook(
      (chat: number | null) => useWindowAlerts({ ...NOTHING, chat }, () => undefined, false),
      { initialProps: null as number | null },
    );
    expect(minesChatSound()).toBe(false);
    view.rerender(0);
    expect(minesChatSound()).toBe(true);
    // Nobody clicked in the page yet: the browser would refuse it, so the notification sounds.
    vi.stubGlobal('navigator', { userActivation: { hasBeenActive: false } });
    expect(minesChatSound()).toBe(false);
    // Turned off here, nothing is to sound.
    window.localStorage.setItem('bolusi.chat.soundOff', '1');
    expect(minesChatSound()).toBe(true);
    vi.unstubAllGlobals();
    view.unmount();
    expect(minesChatSound()).toBe(false);
  });

  it('sounds for each new message, softer with the window in front, and Windows adds none', () => {
    const { now } = alerts();
    now({ chat: 1 });
    expect(FakeNotification.shown[0]!.options.silent).toBe(true);
    now({ chat: 2 });
    expect(played).toEqual([1, 1]);
    focused = true;
    now({ chat: 3 });
    expect(played).toHaveLength(3);
    expect(played[2]).toBeLessThan(1);
    now({ chat: 0 });
    now({ order: 1 });
    expect(played).toHaveLength(3);
  });

  it('is silent with Chat open in front, turned off, or practising', () => {
    focused = true;
    alerts(false, true).now({ chat: 1 });
    focused = false;
    alerts(true).now({ chat: 1 });
    window.localStorage.setItem('bolusi.chat.soundOff', '1');
    alerts().now({ chat: 1 });
    expect(played).toEqual([]);
  });

  it('also sounds in a browser, whose notification comes from the server', () => {
    setBridge(undefined);
    alerts().now({ chat: 1 });
    expect(played).toEqual([1]);
    expect(FakeNotification.shown).toEqual([]);
  });
});
