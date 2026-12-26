// The counter PC's Windows notifications: only for something new, only while its window is not in
// front, never in a browser or a practice, and a click opens what it is about.
import { initI18n } from '@bolusi/i18n';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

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

const NOTHING = { answer: 0, approval: 0, order: 0, booking: 0, added: 0, chat: 0 };
const bringForward = vi.fn();
let focused = false;

function setBridge(bridge: object | undefined): void {
  (window as { bolusi?: unknown }).bolusi = bridge;
}

beforeAll(() => {
  initI18n({ locale: 'id' });
});

beforeEach(() => {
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

function alerts(off = false) {
  const opened: WindowAlertKind[] = [];
  const view = renderHook(
    (waiting: typeof NOTHING) =>
      useWindowAlerts(
        waiting,
        (kind) => {
          opened.push(kind);
        },
        off,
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
