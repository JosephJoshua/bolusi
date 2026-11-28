// The receive form's rules, shared by the phone step and the PC dialog: what came of each part,
// a piece's price, the note, and filling them from a photo of the supplier's nota (docs/ai.md).
// The photo is kept on the order first, so one taken offline goes up when the device is back; the
// server reads it, the lines are matched to the order's parts here, and the form is only filled:
// the person checks the marked lines and saves, as when typing it all.
import { PLATFORM_PERMISSION } from '@bolusi/core';
import { useCallback, useEffect, useRef, useState } from 'react';

import { MAX_UNIT_COST } from '../inventory/constants.js';
import { useCapture, type ActionRunner } from '../screen-kit/index.js';
import { useReceiveOrder } from './actions.js';
import { MAX_LINE_QTY } from './constants.js';
import { tp } from './i18n.js';
import { matchNota, type NotaFill, type NotaMatch, type NotaReadOutcome } from './nota-match.js';
import { receivedTotal, receiveStart } from './order-form.js';
import { stillToCome, type OrderDetailRow } from './queries.js';
import { usePurchasingRuntime } from './runtime.js';

/** How often a kept photo is asked about while the server does not have it yet. */
export const NOTA_POLL_MS = 5_000;
/** How many times before the form says the photo will be read once the device is online. */
export const NOTA_POLLS = 24;

export type NotaScanState =
  | { readonly stage: 'idle' }
  | { readonly stage: 'reading' }
  | { readonly stage: 'read'; readonly match: NotaMatch }
  /** The server has not got the photo in the wait: it is kept on the order, to read again later. */
  | { readonly stage: 'later' }
  | { readonly stage: 'budget' | 'unavailable' | 'denied' }
  /** The model found no item lines: not a nota, or too unclear to read. */
  | { readonly stage: 'empty' };

export interface NotaScan {
  readonly state: NotaScanState;
  /** Photograph the nota, keep it on the order and read it. */
  readonly take: () => void;
  /** Ask about the same photo again, after it could not be read yet. */
  readonly again: () => void;
  /** What the read nota says of one part: its line, `missing` when it has none, null before. */
  readonly lineOf: (itemId: string) => NotaFill | 'missing' | null;
  /**
   * Take a nota line that matched no part as this missing part: the person's own pick fills the
   * part, and on saving it is kept as the supplier's words for the part.
   */
  readonly assign: (itemId: string, extra: number) => void;
}

export interface ReceiveForm {
  readonly runner: ActionRunner;
  readonly counts: Readonly<Record<string, number>>;
  readonly setCount: (itemId: string, qty: number) => void;
  /** Typed digits per part, kept apart from the count so a part set to 0 and back keeps its price. */
  readonly prices: Readonly<Record<string, string>>;
  readonly setPrice: (itemId: string, digits: string) => void;
  readonly note: string;
  readonly setNote: (note: string) => void;
  readonly total: number;
  readonly dirty: boolean;
  readonly save: () => void;
  /** Filling from the nota; null when this person or device cannot (no AI switch, no camera). */
  readonly nota: NotaScan | null;
}

export function useReceiveForm(order: OrderDetailRow, onDone: () => void): ReceiveForm {
  const runtime = usePurchasingRuntime();
  const { runner, save: saveReceipt } = useReceiveOrder(order, onDone);
  const { capture } = useCapture(runner);
  const [start] = useState(() => receiveStart(order));
  const [counts, setCounts] = useState(start);
  const [prices, setPrices] = useState<Readonly<Record<string, string>>>({});
  const [note, setNote] = useState('');
  const [scan, setScan] = useState<NotaScanState>({ stage: 'idle' });

  const { capturePhoto, readNota } = runtime;
  const offered =
    capturePhoto !== undefined &&
    readNota !== undefined &&
    runtime.hasPermission(PLATFORM_PERMISSION.aiScan);

  // One reading at a time: a newer photo, or leaving the form, stops asking about the older one.
  const reading = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const photo = useRef<string | null>(null);
  const lines = useRef(order.lines);
  lines.current = order.lines;
  const words = useRef(order.supplierWords);
  words.current = order.supplierWords;
  const stop = useCallback(() => {
    reading.current += 1;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  useEffect(() => stop, [stop]);

  // A count or price the model could not read stays as it was.
  const fillPart = useCallback((itemId: string, line: NotaFill) => {
    if (line.qty !== null) setCounts((now) => ({ ...now, [itemId]: clampQty(line.qty!) }));
    if (line.unitRp !== null && line.unitRp > 0 && line.unitRp <= MAX_UNIT_COST) {
      setPrices((now) => ({ ...now, [itemId]: String(line.unitRp) }));
    }
  }, []);

  const fill = useCallback(
    (match: NotaMatch) => {
      // A part the nota does not list did not come: it starts at 0, marked, so stock is never
      // added for what the supplier did not bill.
      setCounts((now) =>
        Object.fromEntries(
          lines.current.map((line) => [
            line.itemId,
            match.fills[line.itemId] === undefined ? 0 : (now[line.itemId] ?? 0),
          ]),
        ),
      );
      for (const [itemId, line] of Object.entries(match.fills)) fillPart(itemId, line);
    },
    [fillPart],
  );

  const read = useCallback(
    (mediaId: string) => {
      if (readNota === undefined) return;
      stop();
      const mine = reading.current;
      photo.current = mediaId;
      setScan({ stage: 'reading' });
      const ask = async (left: number): Promise<void> => {
        let outcome: NotaReadOutcome;
        try {
          outcome = await readNota(mediaId);
        } catch {
          outcome = { kind: 'notYet' };
        }
        if (reading.current !== mine) return;
        if (outcome.kind === 'notYet') {
          if (left <= 1) setScan({ stage: 'later' });
          else timer.current = setTimeout(() => void ask(left - 1), NOTA_POLL_MS);
          return;
        }
        if (outcome.kind !== 'read') {
          setScan({ stage: outcome.kind });
          return;
        }
        if (outcome.result.reading.lines.length === 0) {
          setScan({ stage: 'empty' });
          return;
        }
        const match = matchNota(lines.current, outcome.result, words.current);
        fill(match);
        setScan({ stage: 'read', match });
      };
      void ask(NOTA_POLLS);
    },
    [fill, readNota, stop],
  );

  // A photo kept since the last delivery was taken here before and not received yet (the form was
  // left while it waited): pick it up again. The server keeps each reading, so this is never
  // paid for twice.
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || !offered) return;
    resumed.current = true;
    const latest = order.notaPhotos[0];
    const lastReceipt = order.receipts[0]?.at ?? 0;
    if (latest !== undefined && latest.addedAt > lastReceipt) read(latest.mediaId);
  }, [offered, order.notaPhotos, order.receipts, read]);

  const take = (): void => {
    if (capturePhoto === undefined) return;
    void capture(() => capturePhoto({ title: tp('purchasing.receive.nota.camera') })).then(
      async (captured) => {
        if (captured === undefined || captured === null) return;
        const kept = await runner.run(() =>
          runtime.run('addNotaPhoto', { orderId: order.id, photo: captured.mediaRef }),
        );
        if (kept !== undefined) read(captured.mediaRef.mediaId);
      },
    );
  };

  const nota: NotaScan | null = offered
    ? {
        state: scan,
        take,
        again: () => {
          if (photo.current !== null) read(photo.current);
        },
        lineOf: (itemId) => {
          if (scan.stage !== 'read') return null;
          const fill = scan.match.fills[itemId];
          if (fill !== undefined) return fill;
          // A part already all in is not expected on this nota.
          const line = order.lines.find((one) => one.itemId === itemId);
          return line !== undefined && stillToCome(line) > 0 ? 'missing' : null;
        },
        assign: (itemId, extra) => {
          if (scan.stage !== 'read') return;
          const line = scan.match.extra[extra];
          if (line === undefined || scan.match.fills[itemId] !== undefined) return;
          // The person's pick is no loose match; a line read unclearly stays marked.
          const picked = line;
          setScan({
            stage: 'read',
            match: {
              ...scan.match,
              fills: { ...scan.match.fills, [itemId]: picked },
              extra: scan.match.extra.filter((_, index) => index !== extra),
            },
          });
          fillPart(itemId, picked);
        },
      }
    : null;

  return {
    runner,
    counts,
    setCount: (itemId, qty) => setCounts((now) => ({ ...now, [itemId]: qty })),
    prices,
    setPrice: (itemId, digits) => setPrices((now) => ({ ...now, [itemId]: digits })),
    note,
    setNote,
    total: receivedTotal(counts),
    dirty:
      JSON.stringify(counts) !== JSON.stringify(start) ||
      note !== '' ||
      Object.values(prices).some((digits) => digits !== ''),
    // The nota line each part was received by becomes the supplier's words for it.
    save: () =>
      saveReceipt(
        counts,
        note,
        prices,
        scan.stage === 'read'
          ? Object.entries(scan.match.fills).map(([itemId, line]) => ({ itemId, text: line.text }))
          : [],
      ),
    nota,
  };
}

function clampQty(qty: number): number {
  return Math.min(Math.max(Math.trunc(qty), 0), MAX_LINE_QTY);
}

/** What the nota block says and offers at each stage, the same on the phone and the PC. */
export interface NotaStatus {
  /** Null while nothing was asked: the block is only the button and its hint. */
  readonly text: string | null;
  readonly hint: string | null;
  /** Something stopped it or needs checking: drawn as a warning. */
  readonly problem: boolean;
  /** The one step offered: a first photo, a new one, or asking about the same one again. */
  readonly action: 'take' | 'retake' | 'again' | null;
}

export function notaStatus(state: NotaScanState): NotaStatus {
  switch (state.stage) {
    case 'idle':
      return {
        text: null,
        hint: tp('purchasing.receive.nota.takeHint'),
        problem: false,
        action: 'take',
      };
    case 'reading':
      return {
        text: tp('purchasing.receive.nota.reading'),
        hint: tp('purchasing.receive.nota.readingHint'),
        problem: false,
        action: null,
      };
    case 'read':
      return state.match.totalOff
        ? {
            text: tp('purchasing.receive.nota.totalOff'),
            hint: null,
            problem: true,
            action: 'retake',
          }
        : {
            text: tp('purchasing.receive.nota.done'),
            hint: null,
            problem: false,
            action: 'retake',
          };
    case 'later':
      return {
        text: tp('purchasing.receive.nota.later'),
        hint: null,
        problem: true,
        action: 'again',
      };
    case 'unavailable':
      return {
        text: tp('purchasing.receive.nota.unavailable'),
        hint: null,
        problem: true,
        action: 'again',
      };
    case 'budget':
      return {
        text: tp('purchasing.receive.nota.budget'),
        hint: null,
        problem: true,
        action: null,
      };
    case 'denied':
      return {
        text: tp('purchasing.receive.nota.denied'),
        hint: null,
        problem: true,
        action: null,
      };
    case 'empty':
      return {
        text: tp('purchasing.receive.nota.empty'),
        hint: null,
        problem: true,
        action: 'retake',
      };
  }
}

/** The label of a status's action. */
export function notaActionLabel(action: NonNullable<NotaStatus['action']>): string {
  return tp(`purchasing.receive.nota.${action}` as const);
}

/** What one part's row says of the read nota: the line as written, and whether to check it. */
export function notaLineNote(
  mark: NotaFill | 'missing' | null,
): { readonly text: string; readonly check: boolean } | null {
  if (mark === null) return null;
  if (mark === 'missing') return { text: tp('purchasing.receive.nota.missing'), check: true };
  return { text: tp('purchasing.receive.nota.onNota', { text: mark.text }), check: mark.doubtful };
}
