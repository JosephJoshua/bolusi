// What `expo-notifications` tells the app, over the few calls it needs: the taps, and whether to show
// a notification that arrives while the app is in front. index.ts binds the native module.
import type { PushResponse, PushRouterPort } from './router.js';

interface NativeResponse {
  readonly notification: {
    readonly request: {
      readonly identifier: string;
      readonly content: { readonly data?: unknown };
    };
  };
}

interface NativeTaps {
  addNotificationResponseReceivedListener(listener: (response: NativeResponse) => void): {
    remove(): void;
  };
  getLastNotificationResponse(): NativeResponse | null;
  clearLastNotificationResponse(): void;
}

/**
 * Each tap once. Android keeps the last one and hands it over again when the app is next opened, so
 * it is cleared as it is read; the tap that starts the app may also arrive on the listener.
 */
export function createPushRouter(native: NativeTaps): PushRouterPort {
  let handled: string | null = null;
  const take = (response: NativeResponse): PushResponse | null => {
    native.clearLastNotificationResponse();
    const { identifier, content } = response.notification.request;
    if (identifier === handled) return null;
    handled = identifier;
    return { data: content.data };
  };
  return {
    subscribeToResponses(handler) {
      const subscription = native.addNotificationResponseReceivedListener((response) => {
        const tap = take(response);
        if (tap !== null) handler(tap);
      });
      return () => subscription.remove();
    },
    // Async, so a build without the native call rejects here rather than throwing into boot.
    async getInitialResponse() {
      const last = native.getLastNotificationResponse();
      return last === null ? null : take(last);
    },
  };
}

let conversationInFront: string | null = null;

/** Chat tells which conversation is on screen; null once none is. */
export function setConversationInFront(id: string | null): void {
  conversationInFront = id;
}

/** Whether a notification shows while the app is in front: a sync wake and the open chat do not. */
export function showsInFront(data: unknown): boolean {
  const { category, params } = (data ?? {}) as {
    readonly category?: unknown;
    readonly params?: { readonly conversationId?: unknown } | null;
  };
  if (category === 'sync' || category === undefined) return false;
  return category !== 'chat' || params?.conversationId !== conversationInFront;
}
