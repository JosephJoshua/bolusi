// The diagnosis hints as the intake's condition step draws them, the same on the phone and the PC:
// what this store's past servisan of the phone with a like complaint turned out to be. Read once
// the typing settles; a claim repairs what its servisan did, so it gets none.
import { formatMoney, formatNumber } from '@bolusi/i18n';

import { useSettledValue } from '../screen-kit/settled.js';

import type { IntakeDraft } from './flows.js';
import { tn } from './i18n.js';
import { NO_HINTS } from './intake-hints.js';
import type { IntakeOptionLists } from './intake-options.js';
import { optionLabel } from './labels.js';
import { useRepairQuery } from './runtime.js';

/** A complaint shorter than this is still being typed. */
const COMPLAINT_MIN = 3;

export interface IntakeHintLine {
  readonly repairType: string;
  readonly label: string;
  /** "8 servisan · biasanya Rp 450.000". */
  readonly detail: string;
  readonly picked: boolean;
}

export interface IntakeHintsView {
  /** "Dari 12 servisan Samsung A14 dengan keluhan serupa di toko ini". */
  readonly basis: string;
  readonly lines: readonly IntakeHintLine[];
}

/** The hints for the draft's phone and complaint; null while there is nothing worth showing. */
export function useIntakeHints(
  draft: IntakeDraft,
  options: Pick<IntakeOptionLists, 'repairTypes'>,
  now: () => number,
): IntakeHintsView | null {
  const brand = useSettledValue(draft.device.brand.trim());
  const model = useSettledValue(draft.device.model.trim());
  const complaint = useSettledValue(draft.complaint.trim());
  const asked = draft.claimOf === null && model !== '' && complaint.length >= COMPLAINT_MIN;
  const read = useRepairQuery(
    async (rt) =>
      asked
        ? ((await rt.query('intakeHints', { brand, model, complaint, now: now() })).rows[0] ??
          NO_HINTS)
        : NO_HINTS,
    `intakeHints:${String(asked)}\u0000${brand}\u0000${model}\u0000${complaint}`,
  );
  if (read.status !== 'ready' || !asked) return null;
  const hints = read.data;
  // Only repairs the counter can still pick: a type the owner removed is not offered again.
  const lines = hints.rows.flatMap((row): IntakeHintLine[] => {
    const option = options.repairTypes.find((one) => one.id === row.repairType);
    if (option === undefined) return [];
    const share = tn('repair.condition.hints.share', { count: formatNumber(row.count) });
    return [
      {
        repairType: row.repairType,
        label: optionLabel('repairTypes', option),
        detail:
          row.usual === null
            ? share
            : tn('repair.condition.hints.shareUsual', {
                share,
                amount: formatMoney(row.usual),
              }),
        picked: draft.repairTypes.includes(row.repairType),
      },
    ];
  });
  if (lines.length === 0) return null;
  return {
    basis: tn('repair.condition.hints.basis', {
      total: formatNumber(hints.servisan),
      phone: [brand, model].filter((part) => part !== '').join(' '),
    }),
    lines,
  };
}
