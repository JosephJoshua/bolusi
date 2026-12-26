// The browser's notifications for the back office (owner decision 2026-12-16): its service worker
// (sw.js) shows what the server pushes, and this subscribes the browser with the server's
// key. A notification's click opens the app with `?open=` or, when it is already open, posts to it.
import type { BrowserPushBridge, BrowserPushPermission } from '@desktop/main/bridge.js';
import type { WebPushSubscription } from '@desktop/core/api.js';
import { minesChatSound } from '@desktop/renderer/chat-sound.js';

/** The worker's address beside the app's page, so its scope is the app's own path (/app/). */
const WORKER = `${import.meta.env.BASE_URL}sw.js`;
const OPEN_MESSAGE = 'bolusi.push.open';
/**
 * The worker asks whether the chat a push is about is on screen (ChatPage marks the open one), and
 * whether this page answers for its sound.
 */
const SHOWING_MESSAGE = 'bolusi.push.showing';

function chatShown(data: unknown): boolean {
  const id = (data as { params?: { conversationId?: unknown } } | null)?.params?.conversationId;
  if (typeof id !== 'string') return false;
  const open = document.querySelector<HTMLElement>('[data-conversation]');
  return open?.dataset['conversation'] === id;
}

function supported(): boolean {
  return (
    window.isSecureContext &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

function keyBytes(publicKey: string): Uint8Array<ArrayBuffer> {
  const base64 = publicKey.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function sameKey(subscription: PushSubscription, publicKey: string): boolean {
  const key = subscription.options.applicationServerKey;
  if (key === null) return false;
  const want = keyBytes(publicKey);
  const have = new Uint8Array(key);
  return have.length === want.length && have.every((byte, i) => byte === want[i]);
}

function asSubscription(subscription: PushSubscription): WebPushSubscription {
  const json = subscription.toJSON();
  return {
    endpoint: subscription.endpoint,
    p256dh: json.keys?.['p256dh'] ?? '',
    auth: json.keys?.['auth'] ?? '',
  };
}

function permission(): BrowserPushPermission {
  return supported() ? Notification.permission : 'unsupported';
}

/** The place a notification opened the app on, taken from the address once. */
function takeOpened(): unknown {
  const url = new URL(window.location.href);
  const opened = url.searchParams.get('open');
  if (opened === null) return undefined;
  url.searchParams.delete('open');
  window.history.replaceState(window.history.state, '', url.href);
  try {
    return JSON.parse(opened) as unknown;
  } catch {
    return undefined;
  }
}

/** The bridge's notifications; undefined where the browser has no Web Push (or no https). */
export function browserPush(): BrowserPushBridge | undefined {
  if (!supported()) return undefined;
  let pending = takeOpened();
  const listeners = new Set<(data: unknown) => void>();
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
    const message = event.data as { type?: unknown; data?: unknown } | null;
    if (message?.type === SHOWING_MESSAGE) {
      event.ports[0]?.postMessage({ shown: chatShown(message.data), sounds: minesChatSound() });
      return;
    }
    if (message?.type !== OPEN_MESSAGE) return;
    if (listeners.size === 0) pending = message.data;
    for (const listener of listeners) listener(message.data);
  });
  const registration = (): Promise<ServiceWorkerRegistration> =>
    navigator.serviceWorker.register(WORKER, { scope: import.meta.env.BASE_URL });

  return {
    permission,
    askPermission: async () => (await Notification.requestPermission()) as BrowserPushPermission,
    async current(publicKey) {
      const found = await navigator.serviceWorker.getRegistration(import.meta.env.BASE_URL);
      const subscription = await found?.pushManager.getSubscription();
      return subscription === null ||
        subscription === undefined ||
        !sameKey(subscription, publicKey)
        ? null
        : asSubscription(subscription);
    },
    async subscribe(publicKey) {
      const worker = await registration();
      const had = await worker.pushManager.getSubscription();
      if (had !== null && !sameKey(had, publicKey)) await had.unsubscribe();
      const subscription = await worker.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(publicKey),
      });
      return asSubscription(subscription);
    },
    async unsubscribe() {
      const found = await navigator.serviceWorker.getRegistration(import.meta.env.BASE_URL);
      const subscription = await found?.pushManager.getSubscription();
      await subscription?.unsubscribe();
    },
    onOpen(listener) {
      listeners.add(listener);
      if (pending !== undefined) {
        const data = pending;
        pending = undefined;
        queueMicrotask(() => listener(data));
      }
      return () => listeners.delete(listener);
    },
  };
}
