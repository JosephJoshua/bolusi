// "Servisan tanpa nota" on both apps: reading what waits, answering it, looking at a photo, and
// printing a store's counter sign. Each app only draws it.
import { staffAdminFailure, type StaffAdminFailure } from '@bolusi/core';
import type { MissedRepairItem, MissedRepairVerdict, MissedRepairs } from '@bolusi/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  useDoneNote,
  useLive,
  type DocumentPrinter,
  type PrintResult,
} from '../screen-kit/index.js';
import { tn } from './i18n.js';
import { missedFailureText, missedHeadline, type MissedRepairControls } from './missed-repairs.js';
import { reportSign, type SignStore } from './report-sign.js';

export type MissedState =
  | { readonly status: 'loading' }
  | { readonly status: 'failed'; readonly reason: StaffAdminFailure }
  | { readonly status: 'ready'; readonly missed: MissedRepairs };

export interface MissedForm {
  readonly state: MissedState;
  readonly reload: () => void;
  /** The item whose answer is on its way; the others wait for it. */
  readonly deciding: string | null;
  readonly decide: (item: MissedRepairItem, verdict: MissedRepairVerdict) => void;
  readonly reopen: (item: MissedRepairItem) => void;
  /** Why the last answer or photo did not come through. */
  readonly problem: string | null;
  readonly clearProblem: () => void;
  /** The photo on show, as a data URI once it arrives. */
  readonly photo: { readonly item: MissedRepairItem; readonly uri: string | null } | null;
  readonly openPhoto: (item: MissedRepairItem) => void;
  readonly closePhoto: () => void;
}

export function useMissedRepairs(controls: MissedRepairControls): MissedForm {
  const [state, setState] = useState<MissedState>({ status: 'loading' });
  const [deciding, setDeciding] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [photo, setPhoto] = useState<MissedForm['photo']>(null);
  const { say } = useDoneNote();
  const live = useLive();
  const latest = useRef(controls);
  latest.current = controls;

  const read = useCallback(async (): Promise<void> => {
    try {
      const missed = await latest.current.read();
      if (live.current) setState({ status: 'ready', missed });
    } catch (error: unknown) {
      if (!live.current) return;
      const reason = staffAdminFailure(error);
      // What was read before stays when only a later read fails.
      setState((was) => (was.status === 'ready' ? was : { status: 'failed', reason }));
    }
  }, [live]);
  useEffect(() => void read(), [read]);

  const answer = async (
    item: MissedRepairItem,
    verdict: MissedRepairVerdict | null,
  ): Promise<void> => {
    await latest.current.decide(item.id, verdict);
    await read();
  };
  const run = (item: MissedRepairItem, verdict: MissedRepairVerdict | null): void => {
    if (deciding !== null) return;
    setDeciding(item.id);
    setProblem(null);
    say(null);
    void answer(item, verdict)
      .then(
        () =>
          verdict === null
            ? say(tn('repair.missed.reopened'))
            : say(tn(`repair.missed.answered.${verdict}`), () => answer(item, null)),
        (error: unknown) => setProblem(missedFailureText(staffAdminFailure(error))),
      )
      .finally(() => setDeciding(null));
  };

  const asked = useRef<string | null>(null);
  return {
    state,
    reload: () => {
      setState({ status: 'loading' });
      void read();
    },
    deciding,
    decide: run,
    reopen: (item) => run(item, null),
    problem,
    clearProblem: () => setProblem(null),
    photo,
    openPhoto: (item) => {
      asked.current = item.id;
      setProblem(null);
      setPhoto({ item, uri: null });
      const still = (): boolean => live.current && asked.current === item.id;
      void latest.current.photo(item.id).then(
        (jpeg) => {
          if (still()) setPhoto({ item, uri: `data:image/jpeg;base64,${jpeg}` });
        },
        (error: unknown) => {
          if (!still()) return;
          const reason = staffAdminFailure(error);
          setPhoto(null);
          setProblem(
            reason === 'offline' ? missedFailureText(reason) : tn('repair.missed.photo.failed'),
          );
        },
      );
    },
    closePhoto: () => {
      asked.current = null;
      setPhoto(null);
    },
  };
}

/**
 * Ringkasan's card of it, read once `controls` is there. Empty while there is nothing to look at and
 * when it cannot be read: the page says why, and the cards beside it have their own banner.
 */
export function useMissedHeadline(controls: MissedRepairControls | null): {
  readonly lines: readonly string[];
  readonly reload: () => void;
} {
  const [lines, setLines] = useState<readonly string[]>([]);
  const live = useLive();
  const latest = useRef(controls);
  latest.current = controls;
  const offered = controls !== null;
  const reload = useCallback(() => {
    if (!offered) return;
    void latest.current?.read().then(
      (missed) => {
        if (live.current) setLines(missedHeadline(missed));
      },
      () => undefined,
    );
  }, [offered, live]);
  useEffect(reload, [reload]);
  return { lines: offered ? lines : [], reload };
}

export interface SignForm {
  readonly busy: 'print' | 'pdf' | 'replace' | null;
  readonly problem: string | null;
  readonly print: () => void;
  readonly pdf: () => void;
  readonly replace: () => void;
}

/** One store's sign: its code is asked of the server as it is printed. */
export function useReportSign(
  controls: MissedRepairControls,
  store: SignStore,
  printer: DocumentPrinter,
  site: string,
): SignForm {
  const [busy, setBusy] = useState<SignForm['busy']>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { say } = useDoneNote();
  const live = useLive();

  const make = (how: 'print' | 'pdf', done: string | null): void => {
    if (busy !== null) return;
    setBusy(how);
    setProblem(null);
    say(null);
    const out = (code: string): Promise<PrintResult> => {
      const build = (): ReturnType<typeof reportSign> => reportSign(store, site, code);
      return how === 'print' ? printer.print(build) : printer.pdf.make(build);
    };
    void controls
      .link(store.id, false)
      .then(
        (code) =>
          out(code).then(
            (result) => {
              if (result.kind === 'problem') setProblem(result.message);
              else if (result.kind === 'done' && done !== null) say(done);
            },
            () => setProblem(tn('repair.missed.sign.failed')),
          ),
        (error: unknown) => setProblem(missedFailureText(staffAdminFailure(error))),
      )
      .finally(() => {
        if (live.current) setBusy(null);
      });
  };
  return {
    busy,
    problem,
    print: () => make('print', tn('repair.missed.sign.printed')),
    pdf: () => make('pdf', printer.pdf.goes === 'saved' ? tn('repair.missed.sign.saved') : null),
    replace: () => {
      if (busy !== null) return;
      setBusy('replace');
      setProblem(null);
      say(null);
      void controls
        .link(store.id, true)
        .then(
          () => say(tn('repair.missed.sign.replaced')),
          (error: unknown) => setProblem(missedFailureText(staffAdminFailure(error))),
        )
        .finally(() => {
          if (live.current) setBusy(null);
        });
    },
  };
}
