// What the preload hands the counter page as `window.bolusi`: a few narrow calls into the main
// process, nothing that reaches Node itself. Types only, shared by the preload and the renderer.

/** A browser's Web Push subscription, as `PushSubscription.toJSON()` gives it (base64url keys). */
export interface WebPushSubscription {
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
}

export interface PrinterInfo {
  /** The Windows printer name, which jobs are sent to. */
  readonly name: string;
  readonly displayName: string;
}

/**
 * None chosen yet, the chosen one is gone (unplugged, renamed), Windows refused the job, or the job
 * still waits in the Windows queue (printer off, out of paper, slow) and prints once it can.
 */
export type PrintProblem = 'noPrinter' | 'printerMissing' | 'failed' | 'waiting';

export type PrintResult =
  { readonly ok: true } | { readonly ok: false; readonly problem: PrintProblem };

export interface PrinterSettings {
  /** null until someone picks one in Settings. */
  readonly printer: string | null;
  /** The paper as last saved, unchecked: the page validates it. */
  readonly paper: unknown;
  /** The barcode label printer (a Gudang's), apart from the slips'; null until picked. */
  readonly labelPrinter: string | null;
  /** The thermal receipt printer for sales, apart from the slips'; null until picked. */
  readonly receiptPrinter: string | null;
  readonly receiptWidth: 58 | 80;
  /** Cash paid by or given back to a customer opens the drawer wired to the receipt printer. */
  readonly opensDrawer: boolean;
  /** A sale's receipt prints by itself once it is saved. */
  readonly receiptPrintsAlone: boolean;
}

export interface PrintersBridge {
  list(): Promise<readonly PrinterInfo[]>;
  settings(): Promise<PrinterSettings>;
  choose(printer: string | null): Promise<void>;
  setPaper(paper: { readonly widthMm: number; readonly heightMm: number }): Promise<void>;
  /** ESC/P bytes as one RAW job on the chosen printer. */
  printRaw(bytes: Uint8Array, jobName: string): Promise<PrintResult>;
  /** An HTML page on the chosen printer, without a dialog. */
  printPage(
    html: string,
    paper: { readonly widthMm: number; readonly heightMm: number },
  ): Promise<PrintResult>;
  /** The same page as a PDF, for the window to save; no printer is needed. */
  pagePdf(
    html: string,
    paper: { readonly widthMm: number; readonly heightMm: number },
  ): Promise<Uint8Array>;
  chooseLabel(printer: string | null): Promise<void>;
  /** TSPL bytes as one RAW job on the label printer. */
  printLabels(bytes: Uint8Array, jobName: string): Promise<PrintResult>;
  chooseReceipt(printer: string | null): Promise<void>;
  setReceiptWidth(width: 58 | 80): Promise<void>;
  setOpensDrawer(on: boolean): Promise<void>;
  setReceiptPrintsAlone(on: boolean): Promise<void>;
  /** ESC/POS bytes as one RAW job on the receipt printer. */
  printReceipt(bytes: Uint8Array, jobName: string): Promise<PrintResult>;
  /**
   * The cash drawer's pulse on the receipt printer. One the printer does not take at once is taken
   * off the queue, so the drawer never opens by itself later.
   */
  pulseDrawer(bytes: Uint8Array, jobName: string): Promise<PrintResult>;
}

export type UpdateState =
  | { readonly kind: 'none' }
  | { readonly kind: 'downloading' }
  | { readonly kind: 'ready'; readonly version: string };

/** What asking for a new version found: none, one on its way or on disk, or no answer. */
export type UpdateCheck = 'none' | 'found' | 'failed';

export interface UpdatesBridge {
  /** The installed version, as Settings shows it. */
  version(): Promise<string>;
  state(): Promise<UpdateState>;
  /** Calls back on every change; returns the unsubscribe. */
  onChange(listener: (state: UpdateState) => void): () => void;
  /** Ask for a new version now; one that is there downloads by itself. */
  check(): Promise<UpdateCheck>;
  /** Restart into the downloaded version. */
  install(): Promise<void>;
  /** A dialog is open on the counter, so a quiet-time update must wait. */
  busy(busy: boolean): void;
}

/** The window around the page, as far as the title bar needs it. */
export interface WindowBridge {
  /** F11 hides Windows' caption buttons, so the bar stops leaving room for them. */
  fullscreen(): Promise<boolean>;
  /** Calls back on every change; returns the unsubscribe. */
  onFullscreenChange(listener: (fullscreen: boolean) => void): () => void;
  /** Put the window back in front, from behind other programs or the taskbar. */
  bringForward(): void;
}

/** Whether the app opens by itself when someone signs in to Windows. */
export interface StartupBridge {
  /** Null where the system has no such setting (a build run from source, not on Windows). */
  get(): Promise<boolean | null>;
  set(open: boolean): Promise<void>;
}

/** A camera or microphone as Chromium lists it; the label finds it again under a new id. */
export interface MediaInputChoice {
  readonly deviceId: string;
  readonly label: string;
}

export interface MediaChoices {
  /** Null: the first one Windows lists. */
  readonly camera: MediaInputChoice | null;
  readonly microphone: MediaInputChoice | null;
}

/** The camera and microphone this PC's photos and videos use. */
export interface MediaBridge {
  choices(): Promise<MediaChoices>;
  choose(kind: 'camera' | 'microphone', choice: MediaInputChoice | null): Promise<void>;
}

/** What became of a sent file handed to this PC. */
export type SentFileOutcome = 'opened' | 'saved' | 'cancelled' | 'noApp' | 'failed';

/** A file sent in the chat, handed to the program that opens it or to a place the person picks. */
export interface SentFilesBridge {
  /** Opens a copy in the PC's own program for its kind. */
  open(name: string, bytes: Uint8Array): Promise<SentFileOutcome>;
  /** Asks where to save it, in Windows' own window. */
  saveAs(name: string, bytes: Uint8Array): Promise<SentFileOutcome>;
  /** The person locked or left: the opened copies are deleted. */
  clear(): Promise<void>;
}

export interface DesktopBridge {
  readonly printers: PrintersBridge;
  readonly media: MediaBridge;
  readonly updates: UpdatesBridge;
  readonly window: WindowBridge;
  readonly startup: StartupBridge;
  readonly core: CoreBridge;
  /** The web app has none: a browser downloads. */
  readonly sentFiles?: SentFilesBridge;
  /** A browser's notifications: the web app gives its window this; the PC app has none. */
  readonly browserPush?: BrowserPushBridge;
  /** Putting the web app on the computer or phone as an app; the PC app has none. */
  readonly browserInstall?: BrowserInstallBridge;
}

/**
 * `ready`: the browser can install it when asked. `byHand`: an iPhone or iPad, where only the person
 * can, from Safari's own menu. `none`: installed already, or this browser cannot.
 */
export type BrowserInstallStatus = 'ready' | 'byHand' | 'none';

export interface BrowserInstallBridge {
  readonly status: () => BrowserInstallStatus;
  readonly subscribe: (listener: () => void) => () => void;
  /** Call straight from the person's click: the browser asks them. */
  readonly install: () => void;
}

/** What a browser lets the app do about notifications, or that it has no push at all. */
export type BrowserPushPermission = 'unsupported' | 'denied' | 'default' | 'granted';

/** A browser's Web Push (apps/web bridge.ts and its service worker). */
export interface BrowserPushBridge {
  readonly permission: () => BrowserPushPermission;
  /** Asks the person to allow notifications; call it straight from their click. */
  readonly askPermission: () => Promise<BrowserPushPermission>;
  /** This browser's subscription now; null without one, or one made with another key. */
  readonly current: (publicKey: string) => Promise<WebPushSubscription | null>;
  /** Subscribes with the server's key, replacing one made with another key. */
  readonly subscribe: (publicKey: string) => Promise<WebPushSubscription>;
  readonly unsubscribe: () => Promise<void>;
  /**
   * The place a clicked notification is about (its `data`): the one that opened the app, then each
   * clicked while it is open.
   */
  readonly onOpen: (listener: (data: unknown) => void) => () => void;
}

/** The offline core's door: ask main for a port to it (on every page load, so a reload reconnects). */
export interface CoreBridge {
  connect(): void;
}

/** Main's answer, posted to the page's own window with the port attached. */
export const CORE_PORT_MESSAGE = 'bolusi:core-port';

/**
 * `live`: a port to the core is attached; `demo`: run the seeded demo; `unavailable`: the core is
 * down; `otherTab`: the web app is already open in another tab, which holds the browser's data;
 * `noStorage`: the browser keeps no private storage for the web app (old, or a private window).
 */
export type CorePortMode = 'live' | 'demo' | 'unavailable' | 'otherTab' | 'noStorage';
