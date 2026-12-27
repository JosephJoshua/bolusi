// Installing the web app from the browser (app.webmanifest): Chrome and Edge say when they can and
// then ask the person themselves; Safari on an iPhone or iPad only has its own menu.
import type { BrowserInstallBridge } from '@desktop/main/bridge.js';

/** Chrome's own event, which TypeScript's DOM types leave out. */
interface InstallPrompt extends Event {
  readonly prompt: () => Promise<unknown>;
}

function onAppleTouch(browser: Pick<Navigator, 'userAgent' | 'maxTouchPoints'>): boolean {
  // An iPad says it is a Mac; no Mac has a touch screen.
  return (
    /iPhone|iPad|iPod/.test(browser.userAgent) ||
    (browser.userAgent.includes('Macintosh') && browser.maxTouchPoints > 1)
  );
}

export function browserInstall(page: Window = window): BrowserInstallBridge {
  const listeners = new Set<() => void>();
  let prompt: InstallPrompt | null = null;
  const set = (next: InstallPrompt | null): void => {
    prompt = next;
    for (const listener of listeners) listener();
  };
  page.addEventListener('beforeinstallprompt', (event) => {
    // Offered from Pengaturan, not by the browser over the person's work.
    event.preventDefault();
    set(event as InstallPrompt);
  });
  page.addEventListener('appinstalled', () => set(null));
  const installed = (): boolean => page.matchMedia('(display-mode: standalone)').matches;
  return {
    status: () =>
      installed()
        ? 'none'
        : prompt !== null
          ? 'ready'
          : onAppleTouch(page.navigator)
            ? 'byHand'
            : 'none',
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    install: () => {
      const asked = prompt;
      // A browser asks once with each prompt; it hands a new one when it may be asked again.
      set(null);
      asked?.prompt().catch(() => undefined);
    },
  };
}
