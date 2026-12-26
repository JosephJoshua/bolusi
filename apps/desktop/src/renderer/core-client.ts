// The window's line to the offline core. It asks main (through the preload) for a port, and speaks
// the shared rpc over it. Errors come back as the core's own classes, so `DomainError` and
// `RuleRefusal` checks in the screens work as they do on the phone, where everything is one process.
import {
  ApprovalPinError,
  DomainError,
  isDomainErrorCode,
  PasswordChangeError,
  WebLoginError,
  RuleRefusal,
  StaffAdminError,
  type ApprovalPinFailure,
  type DomainErrorDetails,
  type StaffAdminFailure,
} from '@bolusi/core';
import { getLocale, setLocale } from '@bolusi/i18n';
import { QRIS_FAILURES, QrisError, type QrisFailure } from '@bolusi/modules/money';

import { CORE_EVENTS, type CoreMethod, type CoreState, type RepairChange } from '../core/api.js';
import { markFresh } from '@bolusi/ui-web';
import { CORE_PORT_MESSAGE, type CorePortMode, type DesktopBridge } from '../main/bridge.js';
import { connect, RemoteError, type Channel, type Client, type WireError } from '../main/rpc.js';

/** The core's line, which knows the core's own calls. */
export type CoreClient = Client<CoreMethod>;

export type CoreConnection =
  | { readonly mode: 'live'; readonly client: CoreClient }
  | { readonly mode: 'demo' }
  | { readonly mode: 'unavailable' }
  | { readonly mode: 'otherTab' }
  | { readonly mode: 'noStorage' };

// Every failure, so a new one crosses the window boundary as itself (the type refuses a gap).
const STAFF_FAILURES = Object.keys({
  offline: true,
  denied: true,
  lastOwner: true,
  rateLimited: true,
  needsApprovalPin: true,
  unexpected: true,
} satisfies Record<StaffAdminFailure, true>) as readonly StaffAdminFailure[];

const APPROVAL_FAILURES: readonly ApprovalPinFailure[] = [
  ...STAFF_FAILURES,
  ...Object.keys({ wrongProof: true, weakPin: true } satisfies Record<
    Exclude<ApprovalPinFailure, StaffAdminFailure>,
    true
  >),
] as readonly ApprovalPinFailure[];

/** Rebuild the error the core threw, as its own class when it is a domain, staff or QRIS error. */
export function reviveCoreError(wire: WireError): Error {
  const { code, details, refusal, reason } = wire.fields;
  // A refused staff change says why, so "Karyawan" can tell offline from a refusal.
  if (wire.name === 'StaffAdminError') {
    return new StaffAdminError(
      STAFF_FAILURES.includes(reason as StaffAdminFailure)
        ? (reason as StaffAdminFailure)
        : 'unexpected',
    );
  }
  // A refused approval PIN says whether the proof was wrong or the PIN itself unusable.
  if (wire.name === 'ApprovalPinError') {
    return new ApprovalPinError(
      APPROVAL_FAILURES.includes(reason as ApprovalPinFailure)
        ? (reason as ApprovalPinFailure)
        : 'unexpected',
    );
  }
  // A refused password change says whether the current password was wrong.
  if (wire.name === 'PasswordChangeError') {
    return new PasswordChangeError(
      reason === 'wrongPassword'
        ? reason
        : STAFF_FAILURES.includes(reason as StaffAdminFailure)
          ? (reason as StaffAdminFailure)
          : 'unexpected',
    );
  }
  // A refused web sign-in says whether the account name is someone else's.
  if (wire.name === 'WebLoginError') {
    return new WebLoginError(
      reason === 'loginTaken'
        ? reason
        : STAFF_FAILURES.includes(reason as StaffAdminFailure)
          ? (reason as StaffAdminFailure)
          : 'unexpected',
    );
  }
  // So the QR and Xendit's settings can say offline, refused or Xendit down.
  if (wire.name === 'QrisError') {
    return new QrisError(
      QRIS_FAILURES.includes(reason as QrisFailure) ? (reason as QrisFailure) : 'unexpected',
    );
  }
  if (wire.name !== 'DomainError' || typeof code !== 'string' || !isDomainErrorCode(code)) {
    return new RemoteError(wire);
  }
  const plain =
    typeof details === 'object' && details !== null ? (details as DomainErrorDetails) : undefined;
  // A refusal's details already carry the reason; the class puts it back the same way.
  if (typeof refusal === 'string') return new RuleRefusal(code, refusal, plain, wire.message);
  return new DomainError(code, plain, wire.message);
}

function portChannel(port: MessagePort): Channel {
  return {
    send: (message) => port.postMessage(message),
    listen(onMessage) {
      const handler = (event: MessageEvent): void => onMessage(event.data);
      port.addEventListener('message', handler);
      port.start();
      return () => port.removeEventListener('message', handler);
    },
  };
}

function bridge(): DesktopBridge['core'] | undefined {
  return (window as { bolusi?: Partial<DesktopBridge> }).bolusi?.core;
}

/** Whether this window runs inside the desktop app; without it the window shows the seeded demo. */
export function hasCoreBridge(): boolean {
  return bridge() !== undefined;
}

let connection: Promise<CoreConnection> | null = null;
let latest: CoreState | null = null;

/** The last state the core sent, for a view that starts listening after it arrived. */
export function latestCoreState(): CoreState | null {
  return latest;
}

/**
 * The window speaks the PC's language, which the core holds. It switches before the state that
 * carries it renders, so every word on that render is already in the new language.
 */
export function followLocale(state: CoreState | null): void {
  if (state !== null && state.locale !== getLocale()) setLocale(state.locale);
}

/**
 * Connect to the core, once per page load (a reload gets a fresh port from main). Outside the
 * desktop app (the dev server in a browser) there is no bridge, and the window runs the seeded demo.
 */
export function connectToCore(): Promise<CoreConnection> {
  connection ??= requestPort();
  return connection;
}

function requestPort(): Promise<CoreConnection> {
  const core = bridge();
  if (core === undefined) return Promise.resolve({ mode: 'demo' });
  return new Promise((resolve) => {
    const onMessage = (event: MessageEvent): void => {
      // Only the preload, posting to this very window, hands over the port; a message from the
      // print frame or anywhere else is ignored.
      if (event.source !== window) return;
      const data = event.data as { type?: unknown; mode?: CorePortMode } | null;
      if (data?.type !== CORE_PORT_MESSAGE) return;
      window.removeEventListener('message', onMessage);
      const [port] = event.ports;
      if (data.mode === 'live' && port !== undefined) {
        const client = connect(portChannel(port), reviveCoreError);
        client.on(CORE_EVENTS.state, (state) => {
          latest = state as CoreState;
        });
        // What a colleague just changed on another device glows once wherever it shows.
        client.on(CORE_EVENTS.repairChanged, (change) => {
          for (const id of (change as RepairChange | null)?.freshIds ?? []) markFresh(id);
        });
        resolve({ mode: 'live', client });
      } else {
        resolve({
          mode:
            data.mode === 'demo' || data.mode === 'otherTab' || data.mode === 'noStorage'
              ? data.mode
              : 'unavailable',
        });
      }
    };
    window.addEventListener('message', onMessage);
    core.connect();
  });
}
