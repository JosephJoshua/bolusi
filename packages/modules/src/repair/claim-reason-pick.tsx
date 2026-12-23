// "Mengapa HP ini kembali?": asked when a warranty claim is finished, and put right later by an owner
// or Manajer (claim-reason.ts), the same on the phone and the PC. A failed part is picked from the
// parts recorded on the earlier repair, for whoever reads the store's Barang. Each app only draws it.
import { useState } from 'react';

import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { useActionRunner } from '../screen-kit/index.js';

import type { ClaimReason, ClaimReasonKind } from './claim-reason.js';
import { REPAIR_TICKET_ENTITY } from './constants.js';
import { tn } from './i18n.js';
import { useRepairQuery, useRepairRuntime, type RepairRuntime } from './runtime.js';

/** The pick that says the failed part is not among the recorded ones. */
export const PART_NOT_LISTED = 'notListed';

interface UsedPart {
  readonly itemId: string;
  readonly name: string;
}

interface ClaimParts {
  /** What was fitted by the earlier repair and the claims on it since. */
  readonly fitted: readonly UsedPart[];
  /** What this claim took and still holds: only these can go back damaged against it. */
  readonly takenNow: readonly string[];
  /** Whether this claim already put a part into Rusak. */
  readonly inRusak: boolean;
}

const NO_PARTS: ClaimParts = { fitted: [], takenNow: [], inRusak: false };

async function readClaimParts(
  rt: RepairRuntime,
  ticketId: string,
  claimOf: string | null,
): Promise<ClaimParts> {
  const inventory = rt.inventory;
  if (claimOf === null || inventory?.hasPermission(INVENTORY_PERMISSION.read) !== true) {
    return NO_PARTS;
  }
  const usedOn = async (useId: string) =>
    (await inventory.query('partsForUse', { useKind: REPAIR_TICKET_ENTITY, useId })).rows[0];
  const original = (await rt.query('getTicket', { ticketId: claimOf })).rows[0];
  const earlier = [
    claimOf,
    ...(original?.claims ?? []).map((claim) => claim.id).filter((id) => id !== ticketId),
  ];
  const [now, ...before] = await Promise.all([ticketId, ...earlier].map(usedOn));
  const fitted = new Map<string, UsedPart>();
  for (const part of before.flatMap((used) => used?.parts ?? [])) {
    if (part.out > 0) fitted.set(part.itemId, { itemId: part.itemId, name: part.name });
  }
  return {
    fitted: [...fitted.values()].sort((a, b) => a.name.localeCompare(b.name)),
    takenNow: (now?.parts ?? []).filter((part) => part.out > 0).map((part) => part.itemId),
    inRusak: (now?.movements ?? []).some(
      (movement) => movement.kind === 'put_back' && movement.place === 'rusak',
    ),
  };
}

export interface ClaimReasonPick {
  readonly reason: ClaimReasonKind | null;
  readonly setReason: (reason: ClaimReasonKind) => void;
  /** The parts to pick from once the reason is a failed part; empty when none is asked. */
  readonly parts: readonly { readonly value: string; readonly label: string }[];
  readonly part: string | null;
  readonly setPart: (part: string) => void;
  /** Said when the failed part is not in Rusak yet though it can be put there from here. */
  readonly rusakHint: string | null;
  /** The answer once complete. */
  readonly answer: ClaimReason | null;
  /** What is still to be picked, for the button's hint; null once complete. */
  readonly missing: string | null;
  readonly dirty: boolean;
}

/** `claimOf` is the servisan claimed on; null asks nothing (an ordinary servisan). */
export function useClaimReasonPick(
  ticketId: string,
  claimOf: string | null,
  current: ClaimReason | null = null,
): ClaimReasonPick {
  const [reason, setReason] = useState<ClaimReasonKind | null>(current?.reason ?? null);
  const before = current?.reason === 'part' ? (current.part?.itemId ?? PART_NOT_LISTED) : null;
  const [picked, setPart] = useState<string | null>(before);
  const query = useRepairQuery(
    (rt) => readClaimParts(rt, ticketId, claimOf),
    `claimParts:${ticketId}:${claimOf ?? ''}`,
  );
  const read = query.status === 'ready' ? query.data : null;
  const { fitted, takenNow, inRusak } = read ?? NO_PARTS;
  // A part picked before and since put back stays on offer, so a correction never drops it.
  const kept = current?.part ?? null;
  const choices =
    kept === null || fitted.some((part) => part.itemId === kept.itemId)
      ? fitted
      : [kept, ...fitted];
  const asksPart = reason === 'part' && choices.length > 0;
  // One part fitted is the one that failed, unless the technician says otherwise.
  const part = asksPart ? (picked ?? (choices.length === 1 ? choices[0]!.itemId : null)) : null;
  const failed = choices.find((choice) => choice.itemId === part) ?? null;
  const loading = reason === 'part' && query.status === 'loading';
  const complete = reason !== null && !loading && (!asksPart || part !== null);
  const canPutBack = failed === null ? takenNow.length > 0 : takenNow.includes(failed.itemId);
  return {
    reason,
    setReason,
    parts: asksPart
      ? [
          ...choices.map((choice) => ({ value: choice.itemId, label: choice.name })),
          { value: PART_NOT_LISTED, label: tn('repair.claimReason.partNotListed') },
        ]
      : [],
    part,
    setPart,
    rusakHint:
      reason === 'part' && read !== null && !inRusak && canPutBack
        ? tn('repair.claimReason.rusakFirst')
        : null,
    answer: complete ? { reason, part: failed } : null,
    missing: complete
      ? null
      : tn(reason === null ? 'repair.hint.claimReason' : 'repair.hint.claimPart'),
    dirty: reason !== (current?.reason ?? null) || picked !== before,
  };
}

/** An owner or Manajer putting right why a finished claim came back; unchanged only closes it. */
export function useChangeClaimReason(
  facts: {
    readonly ticketId: string;
    readonly claimOf: string | null;
    readonly current: ClaimReason | null;
  },
  done: { readonly onDone: () => void; readonly onUnchanged: () => void },
) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { ticketId, claimOf, current } = facts;
  const pick = useClaimReasonPick(ticketId, claimOf, current);
  const submit = (): void => {
    const { answer } = pick;
    if (answer === null) return;
    if (
      answer.reason === current?.reason &&
      (answer.part?.itemId ?? null) === (current.part?.itemId ?? null)
    ) {
      done.onUnchanged();
      return;
    }
    void runner
      .run(() => runtime.run('changeClaimReason', { ticketId, claimReason: answer }))
      .then((result) => {
        if (result !== undefined) done.onDone();
      });
  };
  return { runner, pick, submit };
}
