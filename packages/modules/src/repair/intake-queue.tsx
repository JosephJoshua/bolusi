// The queue's part of intake, the same on the phone and the PC: whether the customer waits in the
// store, and the technician the counter gives the work to, with the one who suits it best shown
// first (queue.ts). Nothing is given out unless the counter picks someone (Joseph 2026-12-16).
import { useMemo } from 'react';

import { useTechnicianChoices } from './assign-technician.js';
import { chosenRepairTypes, type IntakeDraft } from './flows.js';
import type { IntakeOptionLists } from './intake-options.js';
import { REPAIR_PERMISSION } from './constants.js';
import type { TechnicianChoice } from './queue.js';
import { tn } from './i18n.js';
import { useRepairRuntime } from './runtime.js';

/** The value the technician choice reads for "nobody yet": left for a technician to take. */
export const NO_TECHNICIAN = '';

export interface IntakeQueue {
  /** This person may give the work to someone (the counter); otherwise the choice is not shown. */
  readonly assigns: boolean;
  /** The store's technicians, best first; empty while loading or when there are none. */
  readonly choices: readonly TechnicianChoice[];
  /** The one shown first, for the line under the choice; null when nobody suits it best. */
  readonly suggested: TechnicianChoice | null;
  /** The picked technician's id, or `NO_TECHNICIAN`. */
  readonly technician: string;
  readonly pickTechnician: (id: string) => void;
  readonly setWaiting: (waiting: boolean) => void;
  /** The choices as the picker names them, "Pilih nanti" first; the suggested one says so. */
  readonly options: readonly { readonly value: string; readonly label: string }[];
}

export function useIntakeQueue(
  draft: IntakeDraft,
  options: IntakeOptionLists,
  update: (patch: Partial<IntakeDraft>) => void,
  now: number,
): IntakeQueue {
  const runtime = useRepairRuntime();
  const assigns = runtime.hasPermission(REPAIR_PERMISSION.assign);
  // A claim repairs what its servisan did, so anyone may take it.
  const types = useMemo(
    () =>
      draft.claimOf === null
        ? chosenRepairTypes(draft, options.repairTypes).map(({ id }) => id)
        : [],
    [draft, options.repairTypes],
  );
  const { technicians } = useTechnicianChoices(types, now);
  const choices = technicians.status === 'ready' && assigns ? technicians.data : [];
  // Someone who left the roster since the draft was saved is no longer offered.
  const technician =
    draft.technicianId !== null && choices.some((choice) => choice.id === draft.technicianId)
      ? draft.technicianId
      : NO_TECHNICIAN;
  return {
    assigns: assigns && choices.length > 0,
    choices,
    suggested: choices.find((choice) => choice.suggested) ?? null,
    technician,
    pickTechnician: (id) => update({ technicianId: id === NO_TECHNICIAN ? null : id }),
    setWaiting: (waiting) => update({ waiting }),
    options: [
      { value: NO_TECHNICIAN, label: tn('repair.intake.technicianLater') },
      ...choices.map((choice) => ({
        value: choice.id,
        label: choice.suggested ? `${choice.name} · ${tn('repair.assign.suggested')}` : choice.name,
      })),
    ],
  };
}
