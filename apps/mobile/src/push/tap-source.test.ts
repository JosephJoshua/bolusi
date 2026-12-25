// Taps are handed over once, and a notification shows over the open app unless it says nothing new.
import { afterEach, describe, expect, test, vi } from 'vitest';

import { createPushRouter, setConversationInFront, showsInFront } from './tap-source.js';

const tap = (identifier: string) => ({
  notification: { request: { identifier, content: { data: { route: identifier } } } },
});

/** Android's side: the last tap stays until it is cleared. */
function device(launchedBy: ReturnType<typeof tap> | null = null) {
  let last = launchedBy;
  let listener: ((response: ReturnType<typeof tap>) => void) | null = null;
  return {
    addNotificationResponseReceivedListener(next: typeof listener) {
      listener = next;
      return { remove: () => (listener = null) };
    },
    getLastNotificationResponse: () => last,
    clearLastNotificationResponse: () => {
      last = null;
    },
    tap(identifier: string) {
      last = tap(identifier);
      listener?.(last);
    },
  };
}

describe('taps', () => {
  test('the tap that opened the app is handed over once, not again at the next opening', async () => {
    const native = device(tap('a'));
    expect(await createPushRouter(native).getInitialResponse()).toEqual({ data: { route: 'a' } });
    expect(await createPushRouter(native).getInitialResponse()).toBeNull();
  });

  test('a tap while the app runs is not the first tap of its next opening', async () => {
    const native = device();
    const handler = vi.fn();
    createPushRouter(native).subscribeToResponses(handler);
    native.tap('b');
    expect(handler).toHaveBeenCalledExactlyOnceWith({ data: { route: 'b' } });
    expect(await createPushRouter(native).getInitialResponse()).toBeNull();
  });

  test('the same tap told both ways opens its place once', async () => {
    const native = device(tap('c'));
    const router = createPushRouter(native);
    const handler = vi.fn();
    router.subscribeToResponses(handler);
    expect(await router.getInitialResponse()).not.toBeNull();
    native.tap('c');
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('a notification while the app is in front', () => {
  afterEach(() => setConversationInFront(null));

  test('shows, unless it is a sync wake or the conversation on screen', () => {
    const chat = { category: 'chat', route: 'chat', params: { conversationId: 'k1' } };
    expect(showsInFront({ category: 'part', route: 'servisan', params: {} })).toBe(true);
    expect(showsInFront({ category: 'sync' })).toBe(false);
    expect(showsInFront(undefined)).toBe(false);
    expect(showsInFront(chat)).toBe(true);
    setConversationInFront('k1');
    expect(showsInFront(chat)).toBe(false);
    setConversationInFront('k2');
    expect(showsInFront(chat)).toBe(true);
  });
});
