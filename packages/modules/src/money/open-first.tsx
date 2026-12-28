// "Kas belum dibuka": asked before the day's first cash goes into the drawer, on the phone and the
// PC alike. Whoever takes it counts the drawer there and then, or goes on without: the cash that
// moves then says the day was not opened, so it is not asked again. The app wraps its own places in
// one `OpenFirstProvider`; a step that takes money asks through `useOpenFirst`.
import { createContext, useContext, useRef, useState, type ReactNode } from 'react';

import { MONEY_PERMISSION } from './constants.js';
import { asksToOpen } from './drawer-shift.js';
import { useCashDrawer } from './drawers.js';
import { dayStart } from './kas.js';
import type { CashDrawer } from './queries.js';
import { useMoneyQuery, useMoneyRuntime } from './runtime.js';

/** Whether the drawer waits to be opened; `answered` runs once it is counted or that is put off. */
type AskToOpen = (answered: () => void) => boolean;

const AskToOpenContext = createContext<AskToOpen>(() => false);

/**
 * For a step that takes money: `submit` is its own save button. Runs `save` at once where nothing
 * is to be asked; else the button is pressed again once the ask is answered, so what is saved is
 * the step as it stands then, not as it was before the drawer was counted.
 */
export function useOpenFirst(submit: () => void): (takesCash: boolean, save: () => void) => void {
  const ask = useContext(AskToOpenContext);
  const latest = useRef(submit);
  latest.current = submit;
  const answered = useRef(false);
  return (takesCash, save) => {
    const waits =
      takesCash &&
      !answered.current &&
      ask(() => {
        answered.current = true;
        try {
          latest.current();
        } finally {
          answered.current = false;
        }
      });
    if (!waits) save();
  };
}

export interface OpenFirstAsk {
  /** `ask` offers the count, `count` is counting; null while nothing waits. */
  readonly step: 'ask' | 'count' | null;
  readonly count: () => void;
  /** Counted, or put off: the payment is saved. */
  readonly go: () => void;
  /** Backed out: the payment stays as it was typed, not saved. */
  readonly leave: () => void;
}

/** Holds the payment while the drawer is asked about; each app draws the ask from `children`. */
export function OpenFirstGate({
  enabled,
  now,
  children,
}: {
  /** Off where the drawer is not worked on: another store open, or the practice. */
  readonly enabled: boolean;
  readonly now: () => number;
  readonly children: (ask: OpenFirstAsk) => ReactNode;
}): React.JSX.Element {
  const runtime = useMoneyRuntime();
  const { current } = useCashDrawer();
  const watched =
    enabled && current !== null && runtime.hasPermission(MONEY_PERMISSION.countCash)
      ? current.ref
      : null;
  // Once a day needs no ask it never does again, so the drawer is read only until then. What was
  // read then stays, and asks again by itself on the first cash after midnight.
  const past = useRef<{
    readonly day: number;
    readonly ref: string;
    readonly read: CashDrawer;
  } | null>(null);
  const drawer = useMoneyQuery(
    async (rt): Promise<CashDrawer | null> => {
      const day = dayStart(now());
      if (watched === null) return null;
      if (past.current?.day === day && past.current.ref === watched) return past.current.read;
      const read = (await rt.query('cashDrawer', { drawer: watched, counts: 1 })).rows[0] ?? null;
      if (read !== null && !asksToOpen(read, now())) {
        past.current = { day, ref: watched, read };
      }
      return read;
    },
    `openFirst:${String(watched)}`,
  );
  const [step, setStep] = useState<OpenFirstAsk['step']>(null);
  const held = useRef<(() => void) | null>(null);
  const ask: AskToOpen = (answered) => {
    // A drawer that is still loading or cannot be read never stands between a customer and paying.
    if (watched === null || drawer.status !== 'ready' || drawer.data === null) return false;
    if (!asksToOpen(drawer.data, now())) return false;
    held.current = answered;
    setStep('ask');
    return true;
  };
  const done = (): (() => void) | null => {
    const answered = held.current;
    held.current = null;
    setStep(null);
    return answered;
  };
  return (
    <AskToOpenContext.Provider value={ask}>
      {children({
        step,
        count: () => setStep('count'),
        go: () => done()?.(),
        leave: () => void done(),
      })}
    </AskToOpenContext.Provider>
  );
}
