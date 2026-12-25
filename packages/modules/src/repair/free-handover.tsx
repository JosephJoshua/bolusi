// "Serah terima gratis": a repaired phone at Rp 0 goes home only with an owner, so the counter asks
// one, with why, and hands it over once approved (a permit, read at handover by the rules). The
// same on the phone and the PC; each app only draws it.
import { useState } from 'react';

import { APPROVAL_PERMISSION } from '../approvals/constants.js';
import { REPAIR_APPROVAL_KIND } from './constants.js';
import { payLaterAccess, type PayLaterAccess } from './flows.js';
import { tn, type RepairKey } from './i18n.js';
import { readApprovals, useRepairQuery, useRepairRuntime } from './runtime.js';

export interface FreeHandover {
  /** Whether it was approved, waits on an answer, may be asked, or cannot be. */
  readonly access: PayLaterAccess;
  readonly reason: string;
  readonly setReason: (reason: string) => void;
  /** Asks an owner, with the reason typed. */
  readonly ask: () => Promise<unknown>;
}

/** The asking part of a free handover, read live so an answer shows as it lands. */
export function useFreeHandover(ticketId: string): FreeHandover {
  const runtime = useRepairRuntime();
  const [reason, setReason] = useState('');
  const requests = useRepairQuery(
    async (rt) =>
      (await readApprovals(rt, Date.now(), ticketId)).filter(
        (row) => row.kind === REPAIR_APPROVAL_KIND.freeHandover,
      ),
    `freeHandover:${ticketId}`,
  );
  return {
    // Nobody here may do it themselves: it is asked, as Bayar nanti is past one's limit.
    access: payLaterAccess({
      holds: false,
      limit: null,
      canAsk: runtime.approvals.hasPermission(APPROVAL_PERMISSION.use),
      due: 0,
      requests: requests.status === 'ready' ? requests.data : [],
    }),
    reason,
    setReason,
    ask: () =>
      runtime.approvals.run('requestApproval', {
        kind: REPAIR_APPROVAL_KIND.freeHandover,
        input: { ticketId },
        reason: reason.trim(),
      }),
  };
}

/**
 * What the free handover part says beside its reason: who approved it, or an earlier no. Whether to
 * ask or wait is the footer's one line (`freeHandoverHintKey`), so it is not said twice.
 */
export function freeHandoverLines(
  access: PayLaterAccess,
): readonly { readonly id: string; readonly text: string }[] {
  if (access.kind === 'permitted') {
    return [
      { id: 'permitted', text: tn('repair.handover.payLaterPermitted', { name: access.by ?? '' }) },
    ];
  }
  if (access.kind !== 'ask' || access.rejected === null) return [];
  const { rejected } = access;
  const name = rejected.decidedByName ?? '';
  return [
    {
      id: 'rejected',
      text:
        rejected.note === null
          ? tn('repair.handover.payLaterRejected', { name })
          : tn('repair.handover.payLaterRejectedNote', { name, note: rejected.note }),
    },
  ];
}

/** What a free handover still waits on, for the footer: a reason, the asking, or the answer. */
export function freeHandoverHintKey(free: Pick<FreeHandover, 'access' | 'reason'>): RepairKey {
  if (free.access.kind === 'waiting') return 'repair.hint.freeWaiting';
  if (free.access.kind === 'ask') {
    return free.reason.trim() === '' ? 'repair.hint.freeAsk' : 'repair.hint.freeAskNow';
  }
  return 'repair.hint.handoverFree';
}
