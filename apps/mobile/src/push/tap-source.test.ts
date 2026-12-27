// Taps are handed over once, and a notification shows over the open app unless it says nothing new.
import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  ACTION,
  actionOf,
  createPushRouter,
  setConversationInFront,
  showsInFront,
  ticksInFront,
} from './tap-source.js';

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
    press(response: ReturnType<typeof tap>) {
      listener?.(response);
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

test('an action under a message is no tap: it opens nothing', () => {
  const native = device();
  const handler = vi.fn();
  createPushRouter(native).subscribeToResponses(handler);
  const pressed = { ...tap('d'), actionIdentifier: ACTION.reply, userText: 'Siap' };
  expect(actionOf(pressed)).toEqual({ action: ACTION.reply, text: 'Siap', data: { route: 'd' } });
  native.press(pressed);
  expect(handler).not.toHaveBeenCalled();
  expect(
    actionOf({ ...tap('e'), actionIdentifier: 'expo.modules.notifications.actions.DEFAULT' }),
  ).toBeNull();
});

describe('a notification while the app is in front', () => {
  afterEach(() => setConversationInFront(null));

  test('shows, unless it is a sync wake or the conversation on screen', () => {
    const chat = { category: 'chat', route: 'chat', params: { conversationId: 'k1' } };
    expect(showsInFront({ category: 'part', route: 'servisan', params: {} })).toBe(true);
    expect(showsInFront({ category: 'sync' })).toBe(false);
    expect(showsInFront(undefined)).toBe(false);
    expect(showsInFront(chat)).toBe(true);
    expect(ticksInFront(chat)).toBe(false);
    setConversationInFront('k1');
    expect(showsInFront(chat)).toBe(false);
    expect(ticksInFront(chat)).toBe(true);
    expect(showsInFront({ category: 'chatWake', params: { conversationId: 'k2' } })).toBe(false);
    setConversationInFront('k2');
    expect(showsInFront(chat)).toBe(true);
  });
});
