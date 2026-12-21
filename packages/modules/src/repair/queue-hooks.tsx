// The technician queue's screens, the same on the phone and the PC: "Ambil servisan berikutnya", which
// repairs each technician takes ("Keahlian teknisi"), and each technician's work in hand ("Per
// teknisi"). The state and commands live here; each app only lays them out.
import { useState } from 'react';

import { useActionRunner, useDoneNote } from '../screen-kit/index.js';
import { REPAIR_PERMISSION } from './constants.js';
import { boardFilter, lateDays } from './flows.js';
import { tn } from './i18n.js';
import { storeIntakeOptions } from './intake-options.js';
import { optionLabel } from './labels.js';
import type { TicketSummaryRow } from './queries.js';
import {
  nextForTechnician,
  technicianWork,
  type TechnicianSkills,
  type TechnicianWork,
} from './queue.js';
import { useRepairQuery, useRepairRuntime } from './runtime.js';

/** How far down the queue "Ambil servisan berikutnya" looks for work this technician takes. */
const NEXT_LOOKAHEAD = 100;

/** "Per teknisi" reads the open work a page at a time. */
const WORK_PAGE = 100;

/**
 * "Ambil servisan berikutnya": the first servisan in queue order nobody holds whose repairs this technician
 * takes, and taking it. `onTaken` opens it. Null `next` when there is none for them (or they do no
 * repairs), and the button is not shown.
 */
export function useNextTicket(onTaken: (ticketId: string) => void) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { say } = useDoneNote();
  const works = runtime.hasPermission(REPAIR_PERMISSION.work);
  const query = useRepairQuery(async (rt): Promise<TicketSummaryRow | null> => {
    if (!works) return null;
    const queue = (
      await rt.query('listTickets', {
        filter: boardFilter('unassigned', rt.userId, 0),
        sort: 'queue.asc',
        limit: NEXT_LOOKAHEAD,
      })
    ).rows;
    if (queue.length === 0) return null;
    const [types, skills] = await Promise.all([
      rt.query('ticketGrades', { ids: queue.map((row) => row.id) }),
      rt.query('technicianSkills', {}),
    ]);
    const typesOf = new Map(
      types.rows.map((row) => [row.id, row.repairTypes.map((type) => type.item)]),
    );
    return nextForTechnician(queue, (row) => typesOf.get(row.id) ?? [], rt.userId, skills.rows);
  }, 'nextTicket');
  const next = query.status === 'ready' ? query.data : null;
  const take = (): void => {
    if (next === null) return;
    void runner
      .run(() => runtime.run('claimTicket', { ticketId: next.id }))
      .then((result) => {
        if (result === undefined) return;
        say(
          tn('repair.queue.taken', { number: next.ticketNumber }),
          async () => {
            await runtime.run('undoChange', {
              ticketId: next.id,
              change: 'repair.ticket_claimed',
            });
          },
          [next.id],
        );
        onTaken(next.id);
      });
  };
  return { next, take, runner };
}

/** One technician as "Keahlian teknisi" lists them: every repair, or only those ticked. */
export interface SkillRow {
  readonly id: string;
  readonly name: string;
  /** Null: takes every repair (the store never narrowed them). */
  readonly repairTypes: readonly string[] | null;
}

/**
 * "Keahlian teknisi": which repair types each technician takes. Each technician starts at every
 * repair ("Semua servis"); turning that off lets the owner tick only the ones they take. Saved as one
 * change for the store.
 */
export function useSkillsForm(onSaved?: () => void) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { note, say } = useDoneNote();
  const [reloadNonce, setReloadNonce] = useState(0);
  const query = useRepairQuery(
    async (rt) => {
      const [people, skills, options] = await Promise.all([
        rt.technicians(),
        rt.query('technicianSkills', {}),
        rt.query('intakeOptionSettings', {}),
      ]);
      const own = new Map(skills.rows.map((row) => [row.userId, row.repairTypes]));
      return {
        technicians: people.map((person): SkillRow => ({
          id: person.id,
          name: person.name,
          repairTypes: own.get(person.id) ?? null,
        })),
        repairTypes: storeIntakeOptions(options.rows[0]!).repairTypes,
        // Kept as saved for someone no longer on the roster, so saving never drops them silently.
        others: skills.rows.filter((row) => !people.some((person) => person.id === row.userId)),
      };
    },
    `skills:${String(reloadNonce)}`,
  );
  // Only what this person changed: a sync meanwhile updates every row they did not touch.
  const [edits, setEdits] = useState<ReadonlyMap<string, readonly string[] | null>>(new Map());
  const loaded = query.status === 'ready' ? query.data : null;

  const rowOf = (row: SkillRow): SkillRow =>
    edits.has(row.id) ? { ...row, repairTypes: edits.get(row.id) ?? null } : row;
  const rows = loaded === null ? [] : loaded.technicians.map(rowOf);
  const all = (loaded?.repairTypes ?? []).map((option) => ({
    id: option.id,
    label: optionLabel('repairTypes', option),
  }));

  const edit = (row: SkillRow, repairTypes: readonly string[] | null): void => {
    say(null);
    const saved = loaded?.technicians.find((one) => one.id === row.id)?.repairTypes ?? null;
    const next = new Map(edits);
    if (sameSkills(saved, repairTypes)) next.delete(row.id);
    else next.set(row.id, repairTypes);
    setEdits(next);
  };
  /** Ticks or unticks one repair type for a technician who takes only some. */
  const toggle = (row: SkillRow, type: string): void => {
    const current = rowOf(row).repairTypes ?? [];
    edit(row, current.includes(type) ? current.filter((id) => id !== type) : [...current, type]);
  };
  /**
   * "Semua servis" on: every repair, which stays right as the list grows. Off: none ticked yet, and
   * the person ticks the ones they take.
   */
  const setTakesAll = (row: SkillRow, on: boolean): void => edit(row, on ? null : []);

  const empty = rows.find((row) => row.repairTypes !== null && row.repairTypes.length === 0);
  const save = (): void => {
    if (loaded === null || empty !== undefined) return;
    const technicians = [
      ...loaded.others,
      ...rows.flatMap((row): TechnicianSkills[] =>
        row.repairTypes === null ? [] : [{ userId: row.id, repairTypes: row.repairTypes }],
      ),
    ].map((row) => ({ userId: row.userId, repairTypes: [...row.repairTypes] }));
    void runner
      .run(() => runtime.run('setTechnicianSkills', { technicians }))
      .then((result) => {
        if (result === undefined) return;
        setEdits(new Map());
        say(tn('repair.skills.saved'));
        onSaved?.();
      });
  };
  return {
    query,
    retry: () => setReloadNonce((n) => n + 1),
    rows,
    repairTypes: all,
    changed: edits.size > 0,
    /** Whether one repair type is ticked for a technician (all are, for every repair). */
    takes: (row: SkillRow, type: string): boolean =>
      row.repairTypes === null || row.repairTypes.includes(type),
    /** Someone with no repair ticked: saving waits until they have one, or every repair. */
    empty: empty ?? null,
    toggle,
    setTakesAll,
    save,
    /** Drops every unsaved change. */
    discard: () => setEdits(new Map()),
    /** The last save's confirmation where no toast shows it. */
    notice: note,
    clearNotice: () => say(null),
    runner,
  };
}

function sameSkills(a: readonly string[] | null, b: readonly string[] | null): boolean {
  if (a === null || b === null) return a === b;
  return a.length === b.length && a.every((id) => b.includes(id));
}

/** What one technician takes, in words: "Semua servis" or the ticked types' names. */
export function skillSummary(
  row: Pick<SkillRow, 'repairTypes'>,
  options: readonly { readonly id: string; readonly label: string }[],
): string {
  if (row.repairTypes === null) return tn('repair.skills.all');
  if (row.repairTypes.length === 0) return tn('repair.skills.none');
  return options
    .filter((option) => row.repairTypes?.includes(option.id) === true)
    .map((option) => option.label)
    .join(', ');
}

/**
 * "Per teknisi": each technician's work in hand, busiest first, with how much is late and how long
 * the oldest has waited, so an owner sees who is behind. Late counts as the board does.
 */
export function useTechnicianWork(now: number, enabled: boolean) {
  return useRepairQuery(
    async (
      rt,
    ): Promise<{
      readonly technicians: readonly TechnicianWork<TicketSummaryRow>[];
      readonly unassigned: number;
      readonly lateLimit: number;
    }> => {
      if (!enabled) return { technicians: [], unassigned: 0, lateLimit: 0 };
      const [people, late] = await Promise.all([rt.technicians(), rt.query('lateDays', {})]);
      const open: TicketSummaryRow[] = [];
      for (let offset = 0; ; offset += WORK_PAGE) {
        const page = (
          await rt.query('listTickets', {
            filter: boardFilter('active', rt.userId, 0),
            sort: 'queue.asc',
            offset,
            limit: WORK_PAGE,
          })
        ).rows;
        open.push(...page);
        if (page.length < WORK_PAGE) break;
      }
      const days = late.rows[0]!.days;
      return {
        technicians: technicianWork(people, open, (ticket) => lateDays(ticket, days, now) !== null),
        unassigned: open.filter((ticket) => ticket.technicianId === null).length,
        lateLimit: days,
      };
    },
    `technicianWork:${String(enabled)}:${String(Math.floor(now / 3_600_000))}`,
  );
}
