// "Slip gaji" from a paid month, on the phone and the PC: sent or saved as a PDF, or printed, and
// on a PC the store shares printed only. Opened
// by one link under the month, so nothing of it stands on the page until someone asks.
import { useState } from 'react';

import type { DocumentPrinter } from '../screen-kit/index.js';
import { tpay } from './i18n.js';
import { paySlipDocument } from './pay-slip.js';
import type { PayoutRow, PayStatement } from './queries.js';
import { usePayRuntime } from './runtime.js';
import { monthText, useStaffName, usePayAccountNames } from './statement-view.js';

export interface PaySlipActions {
  /** Opens the slip of a payout; undefined where this device makes no paper. */
  readonly open: ((payout: PayoutRow) => void) | undefined;
  /** The slip open now, else null. */
  readonly slip: {
    readonly title: string;
    readonly busy: boolean;
    readonly problem: string | null;
    /** "PDF disimpan di folder Unduhan.": what just worked. */
    readonly done: string | null;
    readonly hint: string;
    /** The PDF; null on a PC the store shares, where everyone could open the saved file. */
    readonly pdf: { readonly label: string; readonly make: () => void } | null;
    readonly print: () => void;
    readonly close: () => void;
  } | null;
}

export function usePaySlip(statement: PayStatement | null): PaySlipActions {
  const runtime = usePayRuntime();
  const nameOf = useStaffName();
  const accountName = usePayAccountNames();
  const [payout, setPayout] = useState<PayoutRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // A visit reads another store, whose header this device does not print.
  const documents = runtime.visiting === true ? null : runtime.documents;
  if (documents === null || statement === null) return { open: undefined, slip: null };

  const show = (row: PayoutRow | null): void => {
    setPayout(row);
    setProblem(null);
    setDone(null);
  };
  const send = (out: DocumentPrinter['print'], said: string | null): void => {
    if (payout === null || busy) return;
    setBusy(true);
    setProblem(null);
    setDone(null);
    void out((header) =>
      paySlipDocument(
        {
          payout,
          personName: nameOf(statement.userId),
          paidByName: runtime.nameOf(payout.createdBy),
          accountName: accountName(payout.account),
        },
        header,
      ),
    )
      .then(
        (result) => {
          if (result.kind === 'problem') setProblem(result.message);
          else if (result.kind === 'done') setDone(said);
        },
        () => setProblem(tpay('pay.slip.failed')),
      )
      .finally(() => setBusy(false));
  };
  const { goes } = documents.pdf;
  return {
    open: show,
    slip:
      payout === null
        ? null
        : {
            title: tpay('pay.slip.title', { month: monthText(payout.month) }),
            busy,
            problem,
            done,
            hint: tpay(runtime.sharedFiles === true ? 'pay.slip.printHint' : 'pay.slip.hint'),
            pdf:
              runtime.sharedFiles === true
                ? null
                : {
                    label: tpay(goes === 'shared' ? 'pay.slip.shared' : 'pay.slip.saved'),
                    make: () =>
                      send(
                        documents.pdf.make,
                        goes === 'saved' ? tpay('pay.slip.savedDone') : null,
                      ),
                  },
            print: () => send(documents.print, tpay('pay.slip.printed')),
            close: () => show(null),
          },
  };
}
