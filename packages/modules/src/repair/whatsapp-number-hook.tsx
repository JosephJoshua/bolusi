// What the phone's and the PC's "Nomor WhatsApp" share while they are open: the number as the
// server has it, looked at again while it waits for its first chat, and the changes to it.
import { needsApprovalPin } from '@bolusi/core';
import { zWhatsAppKeyBody, type OwnWhatsApp, type WhatsAppNumber } from '@bolusi/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';

import { whatsAppNumber } from '../shared/whatsapp.js';
import type {
  NumberFailure,
  NumberKind,
  NumberOutcome,
  WhatsAppNumberPort,
} from './whatsapp-number.js';

/** How often a number being linked is asked about, while its page is open. */
export const NUMBER_POLL_MS = 5_000;

export type NumberState =
  | { readonly status: 'loading' }
  | { readonly status: 'failed'; readonly reason: NumberFailure }
  | {
      readonly status: 'ready';
      readonly number: WhatsAppNumber | null;
      readonly own: OwnWhatsApp | null;
    };

export type FailedAt = 'phone' | 'key' | 'page';
const NO_FAILURE: NumberControl['failure'] = { phone: null, key: null, page: null };

export interface NumberControl {
  readonly state: NumberState;
  readonly reload: () => void;
  /** The last look while it waits did not get through; what is shown may be old. */
  readonly lost: boolean;
  readonly busy: boolean;
  /** Why the last change failed, said where it was asked: its field, or the page for a button. */
  readonly failure: Readonly<Record<FailedAt, NumberFailure | null>>;
  /** Whose number is about to be linked; null until picked. */
  readonly kind: NumberKind | null;
  readonly setKind: (kind: NumberKind) => void;
  /** One's own WhatsApp, linked for other stores and picked for this one. */
  readonly own: OwnWhatsApp | null;
  readonly useOwn: () => Promise<boolean>;
  readonly phone: string;
  readonly setPhone: (phone: string) => void;
  readonly phoneTyped: boolean;
  readonly apiKey: string;
  readonly setApiKey: (key: string) => void;
  readonly keyTyped: boolean;
  /** Each resolves true once done. */
  readonly begin: () => Promise<boolean>;
  /** Asks for the texts for Dualhook, which take the approval PIN on a shared device. */
  readonly showSetup: () => Promise<boolean>;
  /** Links the number that was heard from instead. */
  readonly useOther: () => Promise<boolean>;
  readonly saveKey: () => Promise<boolean>;
  readonly unlink: () => Promise<boolean>;
}

const outcomeOf = async (call: () => Promise<NumberOutcome>): Promise<NumberOutcome> => {
  try {
    return await call();
  } catch (error) {
    return { kind: 'failed', reason: needsApprovalPin(error) ? 'needsPin' : 'unexpected' };
  }
};

export function useWhatsAppNumber(port: WhatsAppNumberPort | undefined): NumberControl {
  const [state, setState] = useState<NumberState>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(NO_FAILURE);
  const [kind, setKind] = useState<NumberKind | null>(null);
  const [phone, setPhone] = useState('');
  const [apiKey, setApiKey] = useState('');
  // The PC's idle lock hides the page: a key being typed does not wait behind it.
  useEffect(() => () => setApiKey(''), []);
  // Read at the press, so a second one before the re-render does not send it twice.
  const inFlight = useRef(false);
  const looking = useRef(false);
  const [lost, setLost] = useState(false);
  // A look that began before a change was made says nothing about after it.
  const turn = useRef(0);

  const look = useCallback(async () => {
    const mine = (turn.current += 1);
    looking.current = true;
    const said =
      port === undefined
        ? { kind: 'failed' as const, reason: 'unavailable' as const }
        : await outcomeOf(() => port.read());
    if (turn.current !== mine) return;
    looking.current = false;
    setLost(said.kind === 'failed');
    if (said.kind === 'done') {
      const { number, own } = said;
      // A look on a shared device leaves out the texts already shown here.
      setState((now) =>
        now.status === 'ready' &&
        number !== null &&
        number.id === now.number?.id &&
        number.step === 'address' &&
        number.setup === null
          ? { status: 'ready', own, number: { ...number, setup: now.number.setup } }
          : { status: 'ready', own, number },
      );
    }
    // What is already shown stays: the next look may get through.
    else
      setState((now) => (now.status === 'ready' ? now : { status: 'failed', reason: said.reason }));
  }, [port]);

  useEffect(() => {
    setState({ status: 'loading' });
    void look();
    return () => {
      turn.current += 1;
    };
  }, [look]);

  const waiting =
    state.status === 'ready' && state.number !== null && state.number.step !== 'linked';
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      // One at a time, so a slow answer is still the newest when it comes.
      if (!inFlight.current && !looking.current) void look();
    }, NUMBER_POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, look]);

  const fail = (at: FailedAt, reason: NumberFailure) => {
    setFailure({ ...NO_FAILURE, [at]: reason });
    return false;
  };
  const act = async (at: FailedAt, call: (port: WhatsAppNumberPort) => Promise<NumberOutcome>) => {
    if (inFlight.current || port === undefined) return false;
    inFlight.current = true;
    turn.current += 1;
    setBusy(true);
    setFailure(NO_FAILURE);
    const said = await outcomeOf(() => call(port));
    inFlight.current = false;
    setBusy(false);
    looking.current = false;
    if (said.kind === 'failed') {
      fail(at, said.reason);
      // It may have gone through with its answer lost, or another device was first.
      void look();
      return false;
    }
    setLost(false);
    setState({ status: 'ready', number: said.number, own: said.own });
    // One's own that other stores still use can be picked for this one again.
    if (said.number === null) {
      setKind(null);
      void look();
    }
    setPhone('');
    setApiKey('');
    return true;
  };
  const own = kind === 'mine' && state.status === 'ready' ? state.own : null;
  const personal =
    state.status === 'ready' && state.number !== null
      ? state.number.whose === 'mine'
      : kind === 'mine';
  const id = state.status === 'ready' ? state.number?.id : undefined;
  const other = state.status === 'ready' ? state.number?.otherNumber : undefined;

  return {
    state,
    reload: () => {
      setState({ status: 'loading' });
      void look();
    },
    lost,
    busy,
    failure,
    kind,
    setKind: (next) => {
      setKind(next);
      setFailure(NO_FAILURE);
    },
    own,
    useOwn: () =>
      own === null
        ? Promise.resolve(false)
        : act('page', (asked) => asked.begin(`+${own.phoneNumber}`, true)),
    phone,
    setPhone: (next) => {
      setPhone(next);
      setFailure(NO_FAILURE);
    },
    phoneTyped: phone.trim() !== '',
    apiKey,
    setApiKey: (next) => {
      setApiKey(next);
      setFailure(NO_FAILURE);
    },
    keyTyped: apiKey.trim() !== '',
    begin: () =>
      whatsAppNumber(phone) === null
        ? Promise.resolve(fail('phone', 'badNumber'))
        : act('phone', (asked) => asked.begin(phone, personal)),
    showSetup: () =>
      state.status !== 'ready' || state.number === null
        ? Promise.resolve(false)
        : act('page', (asked) => asked.begin(`+${state.number!.phoneNumber}`, personal)),
    useOther: () =>
      other === undefined || other === null
        ? Promise.resolve(false)
        : act('page', (asked) => asked.begin(`+${other}`, personal)),
    saveKey: () => {
      const typed = zWhatsAppKeyBody.safeParse({ apiKey });
      if (!typed.success || id === undefined) {
        return Promise.resolve(fail('key', 'keyRefused'));
      }
      return act('key', (asked) => asked.saveKey(id, typed.data.apiKey));
    },
    unlink: () =>
      id === undefined ? Promise.resolve(false) : act('page', (asked) => asked.unlink(id)),
  };
}
