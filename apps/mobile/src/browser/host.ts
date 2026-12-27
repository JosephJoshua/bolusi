// The phone's screens in a phone's browser (the web app, apps/web/src/phone): what is different
// there. The browser is one person's own, registered by signing in or by an owner's approval,
// signed out with "Keluar", and it has permissions for a site instead of an app's settings page.
// In the phone app there is no host, and every screen is the app's own.
import { createContext, useContext } from 'react';

/** What signing out, which erases the browser's copy, came to; signed out, the page starts again. */
export type BrowserSignOut = 'signedOut' | 'offline' | 'failed';

export interface BrowserHost {
  /** The name suggested when it registers, "Chrome di Android". */
  readonly name: string;
  /** Asked of an owner and waiting for the answer, or refused; null otherwise. */
  readonly request: { readonly storeName: string; readonly status: 'pending' | 'refused' } | null;
  /** Asks an owner for this browser, for someone who may not register one. */
  readonly ask: (request: {
    readonly storeId: string;
    readonly deviceName: string;
  }) => Promise<void>;
  readonly checkRequest: () => Promise<void>;
  readonly cancelRequest: () => Promise<void>;
  /** Erases it for its person to sign in again, when it still holds another store's data. */
  readonly leave: () => Promise<BrowserSignOut>;
  /** "Keluar", as the person signed in. */
  readonly signOut: () => Promise<BrowserSignOut>;
  /** Its notifications; undefined while that is not known, or where the server sends none. */
  readonly alerts: BrowserAlertsChoice | undefined;
  /** Putting Bolusi on the phone's screen as an app (`byHand`: by the person, from Safari). */
  readonly install: {
    readonly status: 'ready' | 'byHand' | 'none';
    readonly install: () => void;
  };
  /** The sound of a new chat message while Bolusi is open. */
  readonly chatSound: { readonly on: boolean; readonly set: (on: boolean) => void };
}

export interface BrowserAlertsChoice {
  readonly status: 'unsupported' | 'blocked' | 'off' | 'on';
  readonly busy: boolean;
  /** Why the last change did not go through. */
  readonly problem: 'offline' | 'failed' | null;
  /** Straight from the person's tap: the browser asks them first. */
  readonly turnOn: () => void;
  readonly turnOff: () => void;
}

const Host = createContext<BrowserHost | null>(null);

export const BrowserHostProvider = Host.Provider;

/** The browser the screens are drawn in; null in the phone app. */
export function useBrowserHost(): BrowserHost | null {
  return useContext(Host);
}
