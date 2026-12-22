// The web app's notifications (owner decision 2026-12-16): a person turns them on for their own
// browser, which then shows what the server pushes (approvals, a browser waiting, the evening
// summary, a part that came in), and a click opens the place it is about. The PC app has no bridge
// for them, so none of this shows there.
import { Banner, Button, Section } from '@bolusi/ui-web';
import { useCallback, useEffect, useRef, useState } from 'react';

import { t } from '@bolusi/i18n';

import type { WebPushKeyOutcome, WebPushSaveOutcome, WebPushSubscription } from '../core/api.js';
import type { BrowserPushBridge } from '../main/bridge.js';
import type { Client } from '../main/rpc.js';

/** The browser's notifications, where the page runs in the web app. */
export function browserPushBridge(): BrowserPushBridge | undefined {
  return (window as { bolusi?: { browserPush?: BrowserPushBridge } }).bolusi?.browserPush;
}

/**
 * `checking` until known; `unsupported` in a browser with no Web Push; `unavailable` when the
 * server sends none; `blocked` when the person blocked them in the browser; else `off` or `on`.
 */
export type BrowserAlertsStatus =
  'checking' | 'unsupported' | 'unavailable' | 'blocked' | 'off' | 'on';

export interface BrowserAlerts {
  readonly status: BrowserAlertsStatus;
  readonly busy: boolean;
  /** Why the last turn on or off did not go through; null when it did or none was tried. */
  readonly problem: 'offline' | 'failed' | null;
  /** Call straight from the person's click: the browser asks them first. */
  readonly turnOn: () => void;
  readonly turnOff: () => void;
}

/** Which device of this browser turned them on: another (a later sign-in) did not ask for them. */
const OWNER_KEY = 'bolusi.push.device';
/** The server's key as last read, so the switch shows what is true while the server is away. */
const KEY_KEY = 'bolusi.push.key';

/** The server's key, read now, else as last read; null when the server sends none. */
async function serverKey(
  client: Client,
  userId: string,
): Promise<{ readonly publicKey: string | null } | 'offline' | 'failed'> {
  const asked = await client
    .call<WebPushKeyOutcome>('push.webKey', userId)
    .catch((): WebPushKeyOutcome => ({ kind: 'failed' }));
  if (asked.kind === 'key') {
    if (asked.publicKey === null) window.localStorage.removeItem(KEY_KEY);
    else window.localStorage.setItem(KEY_KEY, asked.publicKey);
    return { publicKey: asked.publicKey };
  }
  const kept = window.localStorage.getItem(KEY_KEY);
  return kept === null ? asked.kind : { publicKey: kept };
}

/**
 * This browser's notifications for the signed-in person on device `deviceId`; undefined outside a
 * browser. A subscription still here from an earlier sign-in (signed out, blocked, forgotten) is
 * dropped, not handed to the next person.
 */
export function useBrowserAlerts(
  client: Client,
  userId: string,
  deviceId: string | null,
  bridge: BrowserPushBridge | undefined = browserPushBridge(),
): BrowserAlerts | undefined {
  const [status, setStatus] = useState<BrowserAlertsStatus>('checking');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<'offline' | 'failed' | null>(null);
  const key = useRef<string | null>(null);

  useEffect(() => {
    if (bridge === undefined || deviceId === null) return;
    if (bridge.permission() === 'unsupported') {
      setStatus('unsupported');
      return;
    }
    let live = true;
    void (async () => {
      const asked = await serverKey(client, userId);
      if (!live) return;
      if (asked === 'offline' || asked === 'failed') {
        // Never asked before and the server away: off, and turning on asks it again.
        setStatus(bridge.permission() === 'denied' ? 'blocked' : 'off');
        return;
      }
      if (asked.publicKey === null) {
        setStatus('unavailable');
        return;
      }
      key.current = asked.publicKey;
      if (bridge.permission() === 'denied') {
        setStatus('blocked');
        return;
      }
      const mine = window.localStorage.getItem(OWNER_KEY) === deviceId;
      const current = await bridge.current(asked.publicKey).catch(() => null);
      if (!live) return;
      if (current === null || !mine || bridge.permission() !== 'granted') {
        if (current !== null) await bridge.unsubscribe().catch(() => undefined);
        setStatus('off');
        return;
      }
      setStatus('on');
      // Kept fresh on the server: a browser may have renewed it since.
      void client.call<WebPushSaveOutcome>('push.saveWeb', userId, current).catch(() => undefined);
    })();
    return () => {
      live = false;
    };
  }, [bridge, client, userId, deviceId]);

  const turnOn = useCallback(() => {
    if (bridge === undefined || deviceId === null || busy) return;
    // Asked first, within the click: a browser asks the person only from one.
    const asking = bridge.askPermission();
    setBusy(true);
    setProblem(null);
    void (async () => {
      try {
        const answer = await asking;
        if (answer !== 'granted') {
          setStatus(answer === 'denied' ? 'blocked' : 'off');
          return;
        }
        const known = key.current === null ? await serverKey(client, userId) : null;
        const publicKey =
          known === null ? key.current : typeof known === 'string' ? known : known.publicKey;
        if (publicKey === 'offline' || publicKey === 'failed') {
          setProblem(publicKey);
          return;
        }
        if (publicKey === null) {
          setStatus('unavailable');
          return;
        }
        key.current = publicKey;
        const subscription: WebPushSubscription = await bridge.subscribe(publicKey);
        const saved = await client.call<WebPushSaveOutcome>('push.saveWeb', userId, subscription);
        if (saved !== 'saved') {
          await bridge.unsubscribe().catch(() => undefined);
          setProblem(saved);
          return;
        }
        window.localStorage.setItem(OWNER_KEY, deviceId);
        setStatus('on');
      } catch {
        setProblem('failed');
      } finally {
        setBusy(false);
      }
    })();
  }, [bridge, client, userId, deviceId, busy]);

  const turnOff = useCallback(() => {
    if (bridge === undefined || busy) return;
    setBusy(true);
    setProblem(null);
    void (async () => {
      try {
        const forgotten = await client.call<WebPushSaveOutcome>('push.forgetWeb', userId);
        if (forgotten !== 'saved') {
          setProblem(forgotten);
          return;
        }
        await bridge.unsubscribe().catch(() => undefined);
        window.localStorage.removeItem(OWNER_KEY);
        setStatus('off');
      } catch {
        setProblem('failed');
      } finally {
        setBusy(false);
      }
    })();
  }, [bridge, client, userId, busy]);

  return bridge === undefined ? undefined : { status, busy, problem, turnOn, turnOff };
}

/** Where a clicked notification takes the person, from the ids its push carries. */
export type PushPlace =
  | { readonly kind: 'devices' }
  | { readonly kind: 'approvals'; readonly storeId: string | null }
  | { readonly kind: 'summary'; readonly day: string }
  | { readonly kind: 'servisan'; readonly ticketId: string }
  | { readonly kind: 'reorder'; readonly storeId: string | null }
  | { readonly kind: 'messages'; readonly storeId: string | null }
  | { readonly kind: 'chat'; readonly conversationId: string };

/** The place a push's `data` names; null for one this app has no place for. */
export function pushPlace(data: unknown): PushPlace | null {
  if (typeof data !== 'object' || data === null) return null;
  const { route, params } = data as { route?: unknown; params?: unknown };
  const of = (name: string): string | null => {
    const value = (params as Record<string, unknown> | undefined)?.[name];
    return typeof value === 'string' ? value : null;
  };
  switch (route) {
    case 'devices':
      return { kind: 'devices' };
    case 'approvals':
      return { kind: 'approvals', storeId: of('storeId') };
    case 'summary': {
      const day = of('day');
      return day === null ? null : { kind: 'summary', day };
    }
    case 'servisan': {
      const ticketId = of('ticketId');
      return ticketId === null ? null : { kind: 'servisan', ticketId };
    }
    case 'reorder':
      return { kind: 'reorder', storeId: of('storeId') };
    case 'messages':
      return { kind: 'messages', storeId: of('storeId') };
    case 'chat': {
      const conversationId = of('conversationId');
      return conversationId === null ? null : { kind: 'chat', conversationId };
    }
    default:
      return null;
  }
}

/**
 * The place each clicked notification opens, numbered so the same one clicked twice opens twice;
 * null until one is clicked.
 */
export function usePushOpened(
  bridge: BrowserPushBridge | undefined = browserPushBridge(),
): readonly [{ readonly place: PushPlace; readonly nonce: number } | null, () => void] {
  const [opened, setOpened] = useState<{ place: PushPlace; nonce: number } | null>(null);
  useEffect(() => {
    if (bridge === undefined) return;
    return bridge.onOpen((data) => {
      const place = pushPlace(data);
      if (place !== null) setOpened((now) => ({ place, nonce: (now?.nonce ?? 0) + 1 }));
    });
  }, [bridge]);
  const done = useCallback(() => setOpened(null), []);
  return [opened, done];
}

const PROBLEM_KEY = {
  offline: 'auth.web.push.offline',
  failed: 'auth.web.push.failed',
} as const;

/** "Notifikasi" in Pengaturan › Browser ini: whether this browser tells its person, and the switch. */
export function BrowserAlertsSettings({
  alerts,
}: {
  readonly alerts: BrowserAlerts;
}): React.JSX.Element | null {
  if (alerts.status === 'checking' || alerts.status === 'unavailable') return null;
  const on = alerts.status === 'on';
  return (
    <Section
      title={t('auth.web.push.title')}
      testId="desktop.settings.push"
      action={
        alerts.status === 'on' || alerts.status === 'off' ? (
          <Button
            label={on ? t('auth.web.push.turnOff') : t('auth.web.push.turnOn')}
            variant="secondary"
            size="sm"
            busy={alerts.busy}
            onClick={on ? alerts.turnOff : alerts.turnOn}
            data-testid="desktop.settings.push.toggle"
          />
        ) : undefined
      }
    >
      <p className="-mt-2 text-small text-text-muted" data-testid="desktop.settings.push.status">
        {alerts.status === 'unsupported'
          ? t('auth.web.push.unsupported')
          : alerts.status === 'blocked'
            ? t('auth.web.push.blocked')
            : on
              ? t('auth.web.push.on')
              : t('auth.web.push.off')}
      </p>
      {alerts.problem === null ? null : (
        <Banner tone="danger" message={t(PROBLEM_KEY[alerts.problem])} />
      )}
    </Section>
  );
}

const OFFER_KEY = 'bolusi.push.offerDismissed';

/**
 * The offer on Perlu dicek, for someone whose browser does not tell them yet: turn them on, or
 * put it off (asked again only from Pengaturan). Null once on, blocked, put off or not possible.
 */
export function BrowserAlertsOffer({
  alerts,
}: {
  readonly alerts: BrowserAlerts | undefined;
}): React.JSX.Element | null {
  const [dismissed, setDismissed] = useState(() => window.localStorage.getItem(OFFER_KEY) === '1');
  if (alerts === undefined || alerts.status !== 'off' || dismissed) return null;
  return (
    <div className="px-6 pb-3" data-testid="desktop.push.offer">
      <Banner
        tone="info"
        message={
          alerts.problem === null ? t('auth.web.push.offer') : t(PROBLEM_KEY[alerts.problem])
        }
        action={
          <Button
            label={t('auth.web.push.turnOn')}
            variant="primary"
            size="sm"
            busy={alerts.busy}
            onClick={alerts.turnOn}
            data-testid="desktop.push.offer.turnOn"
          />
        }
        onDismiss={() => {
          window.localStorage.setItem(OFFER_KEY, '1');
          setDismissed(true);
        }}
        dismissLabel={t('auth.web.push.later')}
      />
    </div>
  );
}
