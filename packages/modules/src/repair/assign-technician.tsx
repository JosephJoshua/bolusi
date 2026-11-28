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

import { tn } from './i18n.js';
import { useRepairQuery, useRepairRuntime } from './runtime.js';

function useTechnicianLoads() {
  const [reloadNonce, setReloadNonce] = useState(0);
  const technicians = useRepairQuery(
    async (rt) => {
      const [people, loads] = await Promise.all([
        rt.technicians(),
        rt.query('technicianLoads', {}),
      ]);
      const load = new Map(loads.rows.map((row) => [row.technicianId, row.load]));
      return people.map((tech) => ({ ...tech, load: load.get(tech.id) ?? 0 }));
    },
    `technicians:${String(reloadNonce)}`,
  );
  return { technicians, retry: () => setReloadNonce((n) => n + 1) };
}

export function useAssignTechnician(
  facts: { readonly ticketId: string; readonly currentTechnicianId: string | null },
  onDone: () => void,
) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { ticketId, currentTechnicianId } = facts;
  const { technicians, retry } = useTechnicianLoads();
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
export function useAssignMany(tickets: readonly BulkRow[], onDone: (outcome: BulkOutcome) => void) {
  const runtime = useRepairRuntime();
  const bulk = useBulkRunner();
  const { say } = useDoneNote();
  const { technicians, retry } = useTechnicianLoads();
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
