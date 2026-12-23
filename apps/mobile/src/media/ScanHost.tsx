// The in-app code scanner: reads a barcode or QR code with the camera for the items list, the
// item form (`InventoryRuntime.scanCode`) and the IMEI field (`RepairRuntime.scanCode`). Like `SignatureHost` it holds the promise a screen awaits
// and hands the shell a surface to render while the camera looks. A scan that also takes its code
// from printed text (the IMEI under a box's barcode) can have the text in view read, on this
// device. Nothing is stored: a scan is a string handed back, so it needs no media pipeline and no
// signing identity.
import type { ScanCode, ScanRequest } from '@bolusi/modules/screen-kit';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

/** The native seams, bound where `expo-camera` is imported (`native-capture.tsx`). */
export interface ScanPlatform {
  /** Ask for the camera permission; whether it is granted. */
  ensurePermission(): Promise<boolean>;
  /**
   * The live viewfinder, calling `onCode` with each code it reads. A build that reads printed text
   * publishes its reader once the camera can take a still, and `null` when the view goes.
   */
  renderScanner(
    onCode: (code: string) => void,
    publishReader: (reader: TextReader | null) => void,
  ): ReactNode;
}

/** Reads the text in the camera's view, line by line from the top. */
export type TextReader = () => Promise<readonly string[]>;

export type ScanScreenState =
  | { readonly kind: 'permission_pending' }
  | { readonly kind: 'permission_denied' }
  | { readonly kind: 'scanning' };

/** What the shell renders while a scan runs. `null` ⇒ none is. */
export interface ScanSurface {
  readonly state: ScanScreenState;
  /** What to aim at, when the screen that asked says; the scanner's own line otherwise. */
  readonly hint: string | undefined;
  readonly preview: ReactNode;
  readonly onBack: () => void;
  /** Ask for the camera again, once it was allowed in the phone's settings. */
  readonly onRetry: () => void;
  /**
   * A code typed by hand (a worn label, a camera that will not focus): ends the scan with it, or
   * false when the screen that asked takes no such code.
   */
  readonly onTyped: (code: string) => boolean;
  /** What a refused typed code is told; the scanner's own line otherwise. */
  readonly refused: string | undefined;
  /** Typing opens the number pad. */
  readonly digits: boolean;
  /** Read the printed text in view for the code; absent when this scan or this build cannot. */
  readonly readText: (() => void) | undefined;
  /** The text is being read. */
  readonly reading: boolean;
  /** What the last text read is told when it held no code; cleared by the next read. */
  readonly textMissing: string | undefined;
  /** The text-reading button's label, from the screen that asked. */
  readonly readTextLabel: string | undefined;
}

export interface ScanHost {
  /** Resolves the code read, or `null` when the person backed out. Absent without a camera. */
  readonly scanCode: ScanCode | undefined;
  readonly surface: ScanSurface | null;
}

export function useScanHost(platform: ScanPlatform | null): ScanHost {
  const [state, setState] = useState<ScanScreenState | null>(null);
  const [hint, setHint] = useState<string | undefined>(undefined);
  const [typing, setTyping] = useState<{ refused: string | undefined; digits: boolean }>({
    refused: undefined,
    digits: false,
  });
  const pending = useRef<((code: string | null) => void) | null>(null);
  const accept = useRef<ScanRequest['accept']>(undefined);
  const [fromText, setFromText] = useState<ScanRequest['fromText']>(undefined);
  const [reader, setReader] = useState<TextReader | null>(null);
  const [reading, setReading] = useState(false);
  const [textMissing, setTextMissing] = useState(false);
  // Set at once, not on the next render, so a double tap takes one still.
  const readingNow = useRef(false);
  // Counts ended scans: a read still running when its scan ended must not touch the next one.
  const ended = useRef(0);

  const settle = useCallback((code: string | null): void => {
    const resolve = pending.current;
    if (resolve === null) return;
    pending.current = null;
    ended.current += 1;
    readingNow.current = false;
    setState(null);
    setReading(false);
    setTextMissing(false);
    resolve(code);
  }, []);

  const askCamera = useCallback((): void => {
    if (platform === null) return;
    setState({ kind: 'permission_pending' });
    void platform.ensurePermission().then(
      (granted) => {
        if (pending.current === null) return; // Backed out while the OS asked.
        setState({ kind: granted ? 'scanning' : 'permission_denied' });
      },
      () => {
        if (pending.current !== null) setState({ kind: 'permission_denied' });
      },
    );
  }, [platform]);

  const scanCode = useCallback(
    (request?: ScanRequest): Promise<string | null> => {
      if (platform === null) return Promise.reject(new Error('no camera to scan with'));
      if (pending.current !== null) return Promise.reject(new Error('a scan is already open'));
      accept.current = request?.accept;
      setFromText(request?.fromText);
      setHint(request?.hint);
      setTyping({ refused: request?.refused, digits: request?.digits ?? false });
      const opened = new Promise<string | null>((resolve) => {
        pending.current = resolve;
      });
      askCamera();
      return opened;
    },
    [platform, askCamera],
  );

  // The camera reports a code on every frame it sees one: the first the screen accepts ends the
  // scan, the rest find nothing pending. A box's other barcodes are passed over while the camera
  // looks for the one asked for.
  const onCode = useCallback(
    (code: string): void => {
      const read = code.trim();
      if (read !== '' && (accept.current?.(read) ?? true)) settle(read);
    },
    [settle],
  );

  const scanning = state?.kind === 'scanning';
  // A plain setter: the reader function itself is the state, so it is wrapped, never called here.
  const publishReader = useCallback((next: TextReader | null) => setReader(() => next), []);
  const preview = useMemo(
    () => (scanning && platform !== null ? platform.renderScanner(onCode, publishReader) : null),
    [scanning, platform, onCode, publishReader],
  );

  // One still at a time: the code in its text ends the scan, else the person is told what to aim at
  // and the camera keeps looking for a barcode meanwhile.
  const readText = useCallback((): void => {
    if (reader === null || fromText === undefined || readingNow.current) return;
    const scan = ended.current;
    const missed = (): void => {
      readingNow.current = false;
      setReading(false);
      setTextMissing(true);
    };
    readingNow.current = true;
    setReading(true);
    setTextMissing(false);
    reader().then(
      (lines) => {
        if (ended.current !== scan) return;
        const code = fromText.pick(lines);
        if (code !== undefined && (accept.current?.(code) ?? true)) settle(code);
        else missed();
      },
      () => {
        if (ended.current === scan) missed();
      },
    );
  }, [reader, fromText, settle]);

  const onTyped = useCallback(
    (code: string): boolean => {
      setTextMissing(false);
      const typed = code.trim();
      if (typed === '' || !(accept.current?.(typed) ?? true)) return false;
      settle(typed);
      return true;
    },
    [settle],
  );

  const surface = useMemo<ScanSurface | null>(
    () =>
      state === null
        ? null
        : {
            state,
            hint,
            preview,
            onBack: () => settle(null),
            onRetry: askCamera,
            onTyped,
            ...typing,
            readText: scanning && reader !== null && fromText !== undefined ? readText : undefined,
            reading,
            textMissing: textMissing ? fromText?.missing : undefined,
            readTextLabel: fromText?.label,
          },
    [
      state,
      hint,
      preview,
      settle,
      askCamera,
      onTyped,
      typing,
      scanning,
      reader,
      fromText,
      readText,
      reading,
      textMissing,
    ],
  );

  return { scanCode: platform === null ? undefined : scanCode, surface };
}
