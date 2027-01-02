// Taking photos, signatures and video on a store phone instead of this PC. The first time, the
// counter shows a QR the phone scans with its camera; after that the phone stays paired, and every
// photo, signature or clip the counter asks for appears on it by itself until the pairing ends. Both go
// through the server (the offline core talks to it), so the PC and the phone need the internet.
import { t, type TranslationKey } from '@bolusi/i18n';
import type { HandoffAsk, HandoffKind, HandoffPageLabels, VideoMime } from '@bolusi/schemas';
import { Banner, Button, Dialog, QrCode, Spinner, type DrawnSignature } from '@bolusi/ui-web';
import { clsx } from 'clsx';
import { RefreshCw, Smartphone } from 'lucide-react';

import { CORE_EVENTS, type HandoffEvent, type HandoffOpened } from '../core/api.js';
import type { CoreClient } from './core-client.js';
import { connectToCore, hasCoreBridge } from './core-client.js';

/** The core's side of the phone handoff (core/handoff.ts), as the window calls it. */
export interface HandoffBridge {
  /** Whether there is a server to pair through (not in the seeded demo). */
  available(): Promise<boolean>;
  /** A new QR for a phone to pair with; any earlier pairing ends. */
  pair(labels: HandoffPageLabels): Promise<HandoffOpened>;
  /** Puts one step in front of the paired phone; null when the pairing has ended. */
  ask(id: string, ask: HandoffAsk): Promise<number | null>;
  /** The counter backed out of that step. */
  withdraw(id: string, seq: number): Promise<void>;
  unpair(id: string): Promise<void>;
  /** Calls back when the phone pairs or sends, or the pairing ends. */
  onEvent(listener: (event: HandoffEvent) => void): () => void;
}

/**
 * The phone handoff over the line to the core, once it is connected; none outside the desktop app
 * (the dev server in a browser), and none with the seeded demo, which has no server.
 */
export function windowHandoff(): HandoffBridge | undefined {
  if (!hasCoreBridge()) return undefined;
  const live = connectToCore().then((core) => (core.mode === 'live' ? core.client : null));
  const withClient = async <T,>(use: (client: CoreClient) => Promise<T>, none: T): Promise<T> => {
    const client = await live;
    return client === null ? none : use(client);
  };
  return {
    available: () => live.then((client) => client !== null),
    pair: (labels) =>
      withClient((client) => client.call<HandoffOpened>('handoff.pair', labels), {
        ok: false,
        problem: 'failed',
      }),
    ask: (id, ask) =>
      withClient((client) => client.call<number | null>('handoff.ask', id, ask), null),
    withdraw: (id, seq) =>
      withClient((client) => client.call<void>('handoff.withdraw', id, seq), undefined),
    unpair: (id) => withClient((client) => client.call<void>('handoff.unpair', id), undefined),
    onEvent(listener) {
      let stop: (() => void) | null = null;
      let stopped = false;
      void live.then((client) => {
        if (client === null || stopped) return;
        stop = client.on(CORE_EVENTS.handoff, (event) => listener(event as HandoffEvent));
      });
      return () => {
        stopped = true;
        stop?.();
      };
    },
  };
}

export type PhoneLink =
  | { readonly state: 'none' | 'opening' }
  | { readonly state: 'problem'; readonly problem: 'offline' | 'failed' | 'expired' }
  | {
      readonly state: 'ready';
      readonly id: string;
      readonly urls: readonly string[];
      /** The phone has opened the page. */
      readonly paired: boolean;
      /** This PC has no line to the server right now: what the phone sends waits there. */
      readonly cut: boolean;
    };

export type HandoffResult =
  | { readonly kind: 'photo'; readonly bytes: Uint8Array<ArrayBuffer> }
  | { readonly kind: 'signature'; readonly signature: DrawnSignature }
  | { readonly kind: 'video'; readonly bytes: Uint8Array<ArrayBuffer>; readonly mime: VideoMime };

export function pageLabels(): HandoffPageLabels {
  return {
    photoHint: t('core.handoff.page.photoHint'),
    signatureHint: t('core.signature.hint'),
    take: t('core.camera.shoot'),
    retake: t('core.camera.retake'),
    clear: t('core.signature.clear'),
    send: t('core.handoff.page.send'),
    sending: t('core.handoff.page.sending'),
    preparing: t('core.handoff.page.preparing'),
    sent: t('core.handoff.page.sent'),
    waiting: t('core.handoff.page.waiting'),
    rotate: t('core.handoff.page.rotate'),
    rotateNow: t('core.handoff.page.rotateNow'),
    failed: t('core.handoff.page.failed'),
    withdrawn: t('core.handoff.page.withdrawn'),
    expired: t('core.handoff.page.expired'),
    unreadable: t('core.handoff.page.unreadable'),
    videoStart: t('media.video.start'),
    videoStop: t('media.video.stop'),
    videoRetake: t('media.video.retake'),
    videoDenied: t('core.handoff.page.videoDenied'),
    videoFailed: t('core.camera.failed'),
    retry: t('core.action.retry'),
    videoUnsupported: t('core.handoff.page.videoUnsupported'),
    videoTooLarge: t('media.video.tooLarge'),
  };
}

/**
 * The pairing with a phone, kept for as long as the counter app is open: one QR for every photo
 * and signature after it. `take` asks the paired phone for one step and resolves with what it
 * sends, or null when the step is withdrawn.
 */
export class PhoneLinkStore {
  private link: PhoneLink = { state: 'none' };
  private step: {
    readonly ask: HandoffAsk;
    seq: number | null;
    readonly resolve: (result: HandoffResult | null) => void;
  } | null = null;
  private readonly listeners = new Set<() => void>();
  private stopEvents: (() => void) | null = null;

  constructor(private readonly handoff: HandoffBridge) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    this.stopEvents ??= this.handoff.onEvent((event) => this.onEvent(event));
    return () => this.listeners.delete(listener);
  };

  readonly snapshot = (): PhoneLink => this.link;

  get paired(): boolean {
    return this.link.state === 'ready' && this.link.paired;
  }

  /** Asks the phone for one photo, signature or clip, pairing first when there is no phone yet. */
  take(ask: HandoffAsk): Promise<HandoffResult | null> {
    this.withdraw();
    return new Promise((resolve) => {
      this.step = { ask, seq: null, resolve };
      void this.ensureLink().then(() => this.askPhone());
    });
  }

  /** The counter backed out of the current step; the pairing stays for the next one. */
  withdraw(): void {
    const step = this.step;
    if (step === null) return;
    this.step = null;
    if (this.link.state === 'ready' && step.seq !== null) {
      void this.handoff.withdraw(this.link.id, step.seq);
    }
    step.resolve(null);
  }

  /** A fresh QR, for another phone or after a failure; the current step moves to it. */
  repair(): void {
    if (this.link.state === 'ready') void this.handoff.unpair(this.link.id);
    this.set({ state: 'none' });
    if (this.step !== null) this.step.seq = null;
    void this.ensureLink().then(() => this.askPhone());
  }

  /** Ends the pairing; the counter app is closing. */
  close(): void {
    this.withdraw();
    if (this.link.state === 'ready') void this.handoff.unpair(this.link.id);
    this.set({ state: 'none' });
    this.stopEvents?.();
    this.stopEvents = null;
  }

  private set(link: PhoneLink): void {
    this.link = link;
    for (const listener of this.listeners) listener();
  }

  private async ensureLink(): Promise<void> {
    if (this.link.state === 'ready' || this.link.state === 'opening') return;
    this.set({ state: 'opening' });
    try {
      const opened = await this.handoff.pair(pageLabels());
      this.set(
        opened.ok
          ? { state: 'ready', id: opened.id, urls: opened.urls, paired: false, cut: false }
          : { state: 'problem', problem: opened.problem },
      );
    } catch {
      this.set({ state: 'problem', problem: 'failed' });
    }
  }

  private async askPhone(): Promise<void> {
    const step = this.step;
    const link = this.link;
    if (step === null || step.seq !== null || link.state !== 'ready') return;
    let seq: number | null;
    try {
      seq = await this.handoff.ask(link.id, step.ask);
    } catch {
      // The server is out of reach: say so; "try again" pairs afresh.
      if (this.step === step) this.set({ state: 'problem', problem: 'offline' });
      return;
    }
    if (this.step !== step) {
      if (seq !== null) void this.handoff.withdraw(link.id, seq);
      return;
    }
    if (seq === null) {
      // The pairing ended under us: start a new one.
      this.repair();
      return;
    }
    step.seq = seq;
  }

  private onEvent(event: HandoffEvent): void {
    const link = this.link;
    if (link.state !== 'ready' || event.id !== link.id) return;
    if (event.type !== 'photo' && event.type !== 'signature' && event.type !== 'video') {
      if (event.type === 'cut' || event.type === 'back') {
        this.set({ ...link, cut: event.type === 'cut' });
        return;
      }
      if (event.type === 'paired') {
        this.set({ ...link, paired: true });
        return;
      }
      // Expired: a step still open waits on a new code.
      this.set(this.step === null ? { state: 'none' } : { state: 'problem', problem: 'expired' });
      if (this.step !== null) this.step.seq = null;
      return;
    }
    const step = this.step;
    if (step === null || step.seq !== event.seq || step.ask.kind !== event.type) return;
    this.step = null;
    if (event.type === 'signature') {
      step.resolve({
        kind: 'signature',
        signature: {
          strokes: event.strokes.map((stroke) => stroke.map(({ x, y }) => ({ x, y }))),
          pad: event.pad,
        },
      });
    } else {
      const bytes = new Uint8Array(event.bytes);
      step.resolve(
        event.type === 'photo'
          ? { kind: 'photo', bytes }
          : { kind: 'video', bytes, mime: event.mime },
      );
    }
  }
}

const ON_PHONE: Readonly<Record<HandoffKind, TranslationKey>> = {
  photo: 'core.handoff.photoOnPhone',
  signature: 'core.handoff.signOnPhone',
  video: 'core.handoff.videoOnPhone',
};

export function PhoneHandoffDialog({
  open,
  link,
  kind,
  title,
  backLabel,
  onBack,
  instead,
  also,
  onNewCode,
  onClose,
}: {
  readonly open: boolean;
  readonly link: PhoneLink;
  readonly kind: HandoffKind;
  readonly title: string;
  /** Back to the webcam or the on-screen pad, when this PC has one. */
  readonly backLabel: string | null;
  readonly onBack: () => void;
  /** Another way to do the step, where this PC cannot do it itself; `lead` when it is the one left. */
  readonly instead: (lead: boolean) => React.ReactNode;
  /** Another way beside it, such as a photo of signed paper. */
  readonly also?: React.ReactNode;
  readonly onNewCode: () => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const url = link.state === 'ready' ? link.urls[0] : undefined;
  const paired = link.state === 'ready' && link.paired;
  const cut = link.state === 'ready' && link.cut;
  // Without internet the phone cannot take the step: what this PC can do itself leads.
  const offline = link.state === 'problem' && link.problem === 'offline';
  const other =
    backLabel === null ? (
      instead(offline)
    ) : (
      <Button
        label={backLabel}
        variant={offline ? 'primary' : 'text'}
        {...(offline ? {} : { edge: 'start' as const })}
        onClick={onBack}
        data-testid="desktop.handoff.back"
      />
    );
  return (
    <Dialog
      open={open}
      onRequestClose={onClose}
      title={title}
      description={url === undefined || paired ? undefined : t('core.handoff.scanHint')}
      banner={cut ? <Banner tone="warning" message={t('core.handoff.cut')} /> : undefined}
      closeLabel={t('core.action.close')}
      testId="desktop.handoff"
      aside={
        offline ? undefined : (
          <>
            {other}
            {also}
          </>
        )
      }
      footer={
        offline ? (
          <>
            <Button
              label={t('core.action.retry')}
              icon={RefreshCw}
              onClick={onNewCode}
              data-testid="desktop.handoff.retry"
            />
            {other}
            {also}
          </>
        ) : paired ? (
          <Button
            label={t('core.handoff.newCode')}
            variant="text"
            onClick={onNewCode}
            data-testid="desktop.handoff.newCode"
          />
        ) : null
      }
    >
      <div
        className={clsx(
          'flex flex-col items-center justify-center gap-4 text-center',
          link.state !== 'problem' && 'min-h-[280px]',
        )}
      >
        {link.state === 'opening' || link.state === 'none' ? <Spinner size={24} /> : null}
        {paired ? (
          <div className="flex flex-col items-center gap-3" data-testid="desktop.handoff.onPhone">
            <Smartphone size={40} aria-hidden className="text-primary" />
            <p className="text-heading font-semibold text-text">{t(ON_PHONE[kind])}</p>
            {cut ? null : (
              <p
                role="status"
                className="flex items-center gap-2 text-body text-text-muted"
                data-testid="desktop.handoff.status"
              >
                <Spinner />
                {t('core.handoff.waitingSend')}
              </p>
            )}
          </div>
        ) : null}
        {!paired && url !== undefined ? (
          <>
            <QrCode value={url} label={t('core.handoff.qrLabel')} testId="desktop.handoff.qr" />
            <p className="text-small text-text-muted">
              {t('core.handoff.orOpen')}{' '}
              <span className="select-all font-mono text-text" data-testid="desktop.handoff.url">
                {url}
              </span>
            </p>
            {cut ? null : (
              <p
                role="status"
                className="flex items-center gap-2 text-body text-text"
                data-testid="desktop.handoff.status"
              >
                <Spinner />
                {t('core.handoff.waiting')}
              </p>
            )}
          </>
        ) : null}
        {link.state === 'problem' ? (
          <div
            className="flex w-full flex-col items-center gap-4"
            data-testid="desktop.handoff.problem"
          >
            <Banner
              tone={offline ? 'warning' : 'danger'}
              message={t(`core.handoff.${link.problem}`)}
              className="w-full text-start"
            />
            {offline ? null : (
              <Button
                label={t('core.action.retry')}
                icon={RefreshCw}
                onClick={onNewCode}
                data-testid="desktop.handoff.retry"
              />
            )}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
