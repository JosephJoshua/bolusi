// Taking photos, signatures and video on a store phone instead of this PC. The first time, the
// counter shows a QR the phone scans with its camera; after that the phone stays paired, and every
// photo, signature or clip the counter asks for appears on it by itself until the pairing ends. Both go
// through the server (the offline core talks to it), so the PC and the phone need the internet.
import type { PhotoShot } from '@bolusi/modules/screen-kit';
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

type ReadyLink = Extract<PhoneLink, { readonly state: 'ready' }>;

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
    retrying: t('core.handoff.page.retrying'),
    allTaken: t('core.handoff.page.allTaken'),
    keepOpen: t('core.handoff.page.keepOpen'),
    onPc: t('core.handoff.page.onPc'),
    tooLate: t('core.handoff.page.tooLate'),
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

/** Photos asked of the phone together, which it sends as they are taken. */
export interface PhoneSeries {
  /** What the phone still owes, in the order asked. */
  readonly left: () => readonly PhotoShot[];
  readonly onPhoto: (key: string, bytes: Uint8Array<ArrayBuffer>) => void;
  /** The phone cannot be asked any more: what it owes comes only if a new code is scanned. */
  readonly onLost: () => void;
}

/**
 * The pairing with a phone, kept for as long as the counter app is open: one QR for every photo
 * and signature after it. `take` asks the paired phone for one step and resolves with what it
 * sends, or null when the step is withdrawn. `takeAll` asks for several photos, which keep coming in
 * while the counter goes on, also around a `take`.
 */
export class PhoneLinkStore {
  private link: PhoneLink = { state: 'none' };
  private step: {
    readonly ask: HandoffAsk;
    seq: number | null;
    readonly resolve: (result: HandoffResult | null) => void;
  } | null = null;
  /** The pairing photos still come over, while a step that could not be asked says so. */
  private under: ReadyLink | null = null;
  private series: { readonly of: PhoneSeries; seq: number | null } | null = null;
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
    const link = this.under ?? this.link;
    return link.state === 'ready' && link.paired;
  }

  /** Asks the phone for one photo, signature or clip, pairing first when there is no phone yet. */
  take(ask: HandoffAsk): Promise<HandoffResult | null> {
    this.withdraw();
    return new Promise((resolve) => {
      this.step = { ask, seq: null, resolve };
      void this.ensureLink().then(() => this.askPhone());
    });
  }

  /** Asks the phone for several photos, until all have come or `withdrawAll`. */
  takeAll(series: PhoneSeries): void {
    this.withdrawAll();
    this.series = { of: series, seq: null };
    void this.ensureLink().then(() => this.askPhone());
  }

  /** The counter no longer waits for the photos the phone still owes. */
  withdrawAll(): void {
    const series = this.series;
    this.series = null;
    const link = this.under ?? this.link;
    if (series !== null && series.seq !== null && 'id' in link) {
      void this.handoff.withdraw(link.id, series.seq);
    }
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
    const old = this.under ?? this.link;
    if ('id' in old) void this.handoff.unpair(old.id);
    this.set({ state: 'none' });
    this.unask();
    void this.ensureLink().then(() => this.askPhone());
  }

  /** Ends the pairing; the counter app is closing. */
  close(): void {
    this.withdraw();
    this.withdrawAll();
    const link = this.under ?? this.link;
    if ('id' in link) void this.handoff.unpair(link.id);
    this.set({ state: 'none' });
    this.stopEvents?.();
    this.stopEvents = null;
  }

  /** What is open is no longer asked of any phone. */
  private unask(): void {
    if (this.step !== null) this.step.seq = null;
    if (this.series !== null) this.series.seq = null;
  }

  private set(link: PhoneLink): void {
    if (link.state !== 'problem') this.under = null;
    this.link = link;
    for (const listener of this.listeners) listener();
  }

  private async ensureLink(): Promise<void> {
    if (this.under !== null) this.set(this.under);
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

  /** Asks for what is not asked yet: a series first, so that a step asked with it comes over it. */
  private askPhone(): Promise<void> {
    return (this.asking = this.asking.then(async () => {
      const { series } = this;
      if (series !== null) {
        const shots = series.of.left().map(({ key, title }) => ({ id: key, title }));
        const ask = { kind: 'photo' as const, title: shots[0]?.title ?? '', shots };
        if (shots.length > 0) await this.askFor(series, ask, () => this.series === series);
      }
      const { step } = this;
      if (step !== null) await this.askFor(step, step.ask, () => this.step === step);
    }));
  }

  private asking: Promise<void> = Promise.resolve();

  private async askFor(
    step: { seq: number | null },
    ask: HandoffAsk,
    open: () => boolean,
  ): Promise<void> {
    const link = this.link;
    if (!open() || step.seq !== null || link.state !== 'ready') return;
    let seq: number | null;
    try {
      seq = await this.handoff.ask(link.id, ask);
    } catch {
      if (!open()) return;
      // The server is out of reach: say so; "try again" pairs afresh. Photos on their way from the
      // phone still come over the pairing there is.
      if (this.series !== null && this.series.seq !== null) this.under = link;
      this.set({ state: 'problem', problem: 'offline' });
      if (step === this.series) {
        // The server may have heard it all the same: the phone must not take photos nobody awaits.
        void this.handoff.unpair(link.id);
        this.series.of.onLost();
      }
      return;
    }
    if (this.link.state !== 'ready' || this.link.id !== link.id) return;
    if (!open()) {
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
    const link = this.under ?? this.link;
    if (link.state !== 'ready' || event.id !== link.id) return;
    if (this.under !== null) {
      if (event.type === 'cut') {
        this.under = { ...link, cut: true };
        return;
      }
      // The line is back: so is the pairing, for the step that could not be asked too.
      this.set(link);
      void this.askPhone();
    }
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
      const waiting = this.step !== null || this.series !== null;
      this.set(waiting ? { state: 'problem', problem: 'expired' } : { state: 'none' });
      this.unask();
      this.series?.of.onLost();
      return;
    }
    if (event.type === 'photo' && event.shot !== undefined) {
      if (this.series?.seq === event.seq) {
        this.series.of.onPhoto(event.shot, new Uint8Array(event.bytes));
      }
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
  onNewCode,
  onClose,
  series,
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
  readonly onNewCode: () => void;
  readonly onClose: () => void;
  /** Several photos at once: how many have come. Closing lets the phone carry on with the rest. */
  readonly series?: { readonly done: number; readonly total: number } | undefined;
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
      aside={offline ? undefined : other}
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
          </>
        ) : paired ? (
          <>
            <Button
              label={t('core.handoff.newCode')}
              variant="text"
              onClick={onNewCode}
              data-testid="desktop.handoff.newCode"
            />
            {series === undefined ? null : (
              <Button
                label={t('core.handoff.goOn')}
                variant="primary"
                onClick={onClose}
                autoFocus
                data-testid="desktop.handoff.goOn"
              />
            )}
          </>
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
                {series === undefined || series.total === 1
                  ? t('core.handoff.waitingSend')
                  : t('core.handoff.arrived', { done: series.done, total: series.total })}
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
