// The notice on a servisan that holds parts in another Kualitas than its customer agreed to, and
// an owner's or Manajer's "Tandai sudah dicek", the same on the phone and the PC. Each app only
// draws it.
import { normalizeText } from '@bolusi/core';

import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import type { ActionRunner } from '../screen-kit/index.js';

import { REPAIR_PERMISSION } from './constants.js';
import { tn } from './i18n.js';
import type { RecordedRepairType } from './intake-options.js';
import { repairTypeLabel } from './labels.js';
import {
  GRADE_FIELD_LABEL,
  agreedTypes,
  gradeCheckSince,
  wrongGradeParts,
  type WrongGradePart,
} from './part-grade-check.js';
import type { TicketDetailRow } from './queries.js';
import { useRepairQuery, useRepairRuntime } from './runtime.js';

/** A part as taken, with its Kualitas when its name leaves it out: `LCD A14 (KW)`. */
export function wrongPartText(part: WrongGradePart): string {
  return normalizeText(part.name).includes(normalizeText(part.grade))
    ? part.name
    : tn('repair.repairType.withGrade', { name: part.name, grade: part.grade });
}

/** `LCD Samsung A14 KW` and the agreed `Ganti layar (Original)`, as one line each. */
export function wrongGradeLines(
  parts: readonly WrongGradePart[],
  agreed: readonly RecordedRepairType[],
): { readonly taken: string; readonly agreed: string } {
  return {
    taken: tn('repair.partGrade.taken', { parts: parts.map(wrongPartText).join(', ') }),
    agreed: tn('repair.partGrade.agreed', { types: agreed.map(repairTypeLabel).join(', ') }),
  };
}

/** `page`: the servisan page's runner, so a refusal shows where its others do, and its "done". */
export function useWrongGradeNotice(
  ticket: TicketDetailRow,
  now: () => number,
  page: { readonly runner: ActionRunner; readonly onChecked: (message: string) => void },
) {
  const runtime = useRepairRuntime();
  const { runner, onChecked } = page;
  const query = useRepairQuery(
    async (rt): Promise<WrongGradePart[]> => {
      const inventory = rt.inventory;
      if (inventory?.hasPermission(INVENTORY_PERMISSION.read) !== true) return [];
      const taken = await inventory.query('takenFieldValues', {
        useKind: 'repair_ticket',
        fieldLabel: GRADE_FIELD_LABEL,
        since: gradeCheckSince(now()),
        useId: ticket.id,
      });
      return wrongGradeParts(ticket, taken.rows);
    },
    `wrongGrades:${ticket.id}:${String(ticket.events.length)}`,
  );
  const parts = query.status === 'ready' ? query.data : [];
  const mark = (): void => {
    void runner
      .run(() => runtime.run('markPartGradesChecked', { ticketId: ticket.id }))
      .then((result) => {
        if (result !== undefined) onChecked(tn('repair.done.partGradesChecked'));
      });
  };
  return {
    /** Null while nothing is wrong (or not read yet): then nothing shows. */
    notice:
      parts.length === 0
        ? null
        : {
            title: tn('repair.partGrade.title'),
            ...wrongGradeLines(parts, agreedTypes(ticket)),
          },
    canMark: runtime.hasPermission(REPAIR_PERMISSION.warrantyException),
    mark,
  };
}
