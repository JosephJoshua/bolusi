// Giving servisan to a technician, the same on the phone and the PC: each technician with how
// many repairs they already hold, so the counter can spread the work. One servisan at a time from
// its page, or many ticked on the board, each its own server-checked change. Each app only draws
// the list.
import { useState } from 'react';

import {
  useActionRunner,
  useBulkRunner,
  useDoneNote,
  type BulkOutcome,
  type BulkRow,
} from '../screen-kit/index.js';

import { PAY_PERMISSION } from '../pay/constants.js';
import { tn } from './i18n.js';
import { presentFrom, rankTechnicians } from './queue.js';
import { useRepairQuery, useRepairRuntime, type RepairRuntime } from './runtime.js';

/** How often the picker reads again who is at work. */
const PRESENCE_REFRESH_MS = 5 * 60_000;

/**
 * The store's technicians for a servisan with these repair types, best first (queue.ts
 * `rankTechnicians`): who takes them, who is at work today, who holds the least. Also read by intake.
 */
export function useTechnicianChoices(repairTypes: readonly string[], now: number) {
  const [reloadNonce, setReloadNonce] = useState(0);
  const types = repairTypes.join(',');
  const technicians = useRepairQuery(
    async (rt) => {
      const [people, loads, skills, present] = await Promise.all([
        rt.technicians(),
        rt.query('technicianLoads', {}),
        rt.query('technicianSkills', {}),
        presentToday(rt, now),
      ]);
      return rankTechnicians({
        technicians: people,
        loads: new Map(loads.rows.map((row) => [row.technicianId, row.load])),
        skills: skills.rows,
        present,
        repairTypes,
      });
    },
    // Read again every few minutes, so someone who just clocked in shows as at work.
    `technicians:${types}:${String(Math.floor(now / PRESENCE_REFRESH_MS))}:${String(reloadNonce)}`,
  );
  return { technicians, retry: () => setReloadNonce((n) => n + 1) };
}

/**
 * Who is clocked in at the store now; null where this build has no pay, the person may not read
 * clocks, or the store does not use Absen.
 */
async function presentToday(rt: RepairRuntime, now: number): Promise<ReadonlySet<string> | null> {
  const pay = rt.pay;
  if (pay === undefined || !pay.hasPermission(PAY_PERMISSION.clock)) return null;
  const today = (await pay.query('attendanceToday', { at: now })).rows[0];
  if (today === undefined) return null;
  return presentFrom(today.clocks, today.setting.startMinutes !== null);
}

export function useAssignTechnician(
  facts: {
    readonly ticketId: string;
    readonly currentTechnicianId: string | null;
    readonly repairTypes: readonly string[];
    /** The screen's clock: who is at work today. */
    readonly now: number;
  },
  onDone: () => void,
) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { ticketId, currentTechnicianId, repairTypes } = facts;
  const { technicians, retry } = useTechnicianChoices(repairTypes, facts.now);
  const assign = (technicianId: string): void => {
    if (technicianId === currentTechnicianId) return;
    void runner
      .run(() => runtime.run('assignTechnician', { ticketId, technicianId }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return { runner, technicians, retry, assign };
}

/**
 * The ticked servisan to one technician. Says how many went to whom, with Batalkan for them all;
 * the ones the server refused stay ticked with why, and `onDone` gets what happened.
 */
export function useAssignMany(
  tickets: readonly BulkRow[],
  now: number,
  onDone: (outcome: BulkOutcome) => void,
) {
  const runtime = useRepairRuntime();
  const bulk = useBulkRunner();
  const { say } = useDoneNote();
  // Each ticked servisan may need other repairs, so the list ranks by who is in and their load.
  const { technicians, retry } = useTechnicianChoices([], now);
  /** Batalkan: each servisan back the way it was; says the first that could not be. */
  const undoEach = async (done: readonly string[]): Promise<void> => {
    let failure: unknown = undefined;
    for (const ticketId of done) {
      try {
        await runtime.run('undoChange', { ticketId, change: 'repair.technician_assigned' });
      } catch (error) {
        failure ??= error;
      }
    }
    if (failure !== undefined) throw failure;
  };
  const assign = (technician: { readonly id: string; readonly name: string }): void => {
    void bulk
      .run(tickets, (ticketId) =>
        runtime.run('assignTechnician', { ticketId, technicianId: technician.id }),
      )
      .then((outcome) => {
        if (outcome === null) return;
        const { done } = outcome;
        if (done.length > 0) {
          say(
            tn('repair.bulk.assigned', { count: done.length, name: technician.name }),
            () => undoEach(done),
            done,
          );
        }
        onDone(outcome);
      });
  };
  return { bulk, technicians, retry, assign };
}
