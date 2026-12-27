// An intake's draft, the same on the phone and the PC. It carries the servisan's id from the
// start, so a draft kept across a crash between opening the servisan and clearing the draft opens
// nothing twice: the servisan is shown instead. Photos and the ownership video a kept draft
// refers to that no longer load are dropped, so they are taken again; so is a technician who left.
import { useEffect, useRef, useState } from 'react';

import type { PaymentDeposit } from '../money/payment-entry.js';
import type { PaymentAccountRow } from '../money/queries.js';
import { useOpenFirst } from '../money/open-first.js';
import type { ActionRunner } from '../screen-kit/index.js';

import { REPAIR_PERMISSION } from './constants.js';
import {
  capturedThumbnailRef,
  emptyIntakeDraft,
  toOpenTicketInput,
  type IntakeDraft,
} from './flows.js';
import type { IntakeOptionLists } from './intake-options.js';
import { useRestoredVideoCheck } from './ownership-video.js';
import {
  useCustomerDeposit,
  useRepairDrawerHere,
  useRepairRuntime,
  useStoreHours,
} from './runtime.js';

/** `onOpenedAlready` gets the id of a kept draft's servisan that was opened before the app died. */
export function useIntakeDraft(
  restoredDraft: IntakeDraft | null | undefined,
  onOpenedAlready: (ticketId: string) => void,
) {
  const runtime = useRepairRuntime();
  const [draft, setDraft] = useState<IntakeDraft>(() => {
    const start = restoredDraft ?? emptyIntakeDraft();
    return start.ticketId === undefined ? { ...start, ticketId: runtime.newId() } : start;
  });
  const [restoredOnce] = useState(restoredDraft ?? null);
  const [photosExpired, setPhotosExpired] = useState(false);
  const [videoExpired, setVideoExpired] = useState(false);
  useRestoredVideoCheck(restoredOnce, () => {
    setDraft((d) => ({ ...d, ownershipVideo: null }));
    setVideoExpired(true);
  });

  useEffect(() => {
    if (restoredOnce === null) return;
    let live = true;
    const checks = Object.values(restoredOnce.photos).map(async (ref) => {
      if (ref === undefined) return null;
      const state = await runtime
        .loadThumbnail(capturedThumbnailRef(ref))
        .catch(() => ({ kind: 'unavailable' }) as const);
      return state.kind === 'ready' ? null : ref.mediaId;
    });
    void Promise.all(checks).then((results) => {
      const gone = new Set(results.filter((id): id is string => id !== null));
      if (!live || gone.size === 0) return;
      setDraft((d) => ({
        ...d,
        photos: Object.fromEntries(
          Object.entries(d.photos).filter(([, ref]) => ref === undefined || !gone.has(ref.mediaId)),
        ),
      }));
      setPhotosExpired(true);
    });
    return () => {
      live = false;
    };
  }, [restoredOnce, runtime]);

  // The technician a kept draft gives the work to may have left since, or the person now at the
  // screen may not give work out: the form shows nobody then, so nobody is given it.
  useEffect(() => {
    const kept = restoredOnce?.technicianId ?? null;
    if (kept === null) return;
    let live = true;
    const drop = (): void => {
      if (live) setDraft((d) => (d.technicianId === kept ? { ...d, technicianId: null } : d));
    };
    if (!runtime.hasPermission(REPAIR_PERMISSION.assign)) drop();
    else {
      void runtime.technicians().then(
        (people) => {
          if (!people.some((person) => person.id === kept)) drop();
        },
        () => undefined,
      );
    }
    return () => {
      live = false;
    };
  }, [restoredOnce, runtime]);

  const opened = useRef(onOpenedAlready);
  opened.current = onOpenedAlready;
  useEffect(() => {
    const ticketId = restoredOnce?.ticketId;
    if (ticketId === undefined) return;
    let live = true;
    // Read in a promise, so a runtime that throws on a missing servisan reads as "not opened".
    void Promise.resolve()
      .then(() => runtime.query('getTicket', { ticketId }))
      .then(
        (found) => {
          if (live && found.rows.length > 0) opened.current(ticketId);
        },
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, [restoredOnce, runtime]);

  return { draft, setDraft, photosExpired, videoExpired };
}

/** The deposit ("Titipan") of a customer who came before, which may pay the DP; null for a new one. */
export function useIntakeDeposit(draft: IntakeDraft): PaymentDeposit | null {
  return useCustomerDeposit(draft.customer.kind === 'existing' ? draft.customer.customerId : null);
}

/**
 * Opens the servisan the draft describes, dated when it is saved (`now`), under the step's own
 * runner so the save shows busy and refused where the step shows it.
 */
export function useOpenTicket(
  runner: ActionRunner,
  now: () => number,
  onOpened: (ticketId: string) => void,
) {
  const runtime = useRepairRuntime();
  // A cash DP goes into the drawer this device takes cash into.
  const drawer = useRepairDrawerHere();
  const again = useRef<() => void>(() => undefined);
  const openFirst = useOpenFirst(() => again.current());
  const hours = useStoreHours();
  const open = (
    draft: IntakeDraft,
    options: IntakeOptionLists,
    accounts: readonly PaymentAccountRow[],
    deposit: PaymentDeposit | null,
  ): void => {
    // Dated when it is saved, which counting the drawer first puts off.
    const described = () =>
      toOpenTicketInput(draft, options, now(), accounts, drawer.ref, deposit, hours);
    const { downPayment = 0, downPaymentAccount } = described();
    const byCash = downPayment > 0 && downPaymentAccount === drawer.ref;
    const save = (): void => {
      void runner
        .run(async () => {
          const input = described();
          const result = await runtime.run(
            'openTicket',
            input,
            // An intake Tanya AI filled in is saved with the AI mark.
            draft.aiTurnId === null ? undefined : { aiTurnId: draft.aiTurnId },
          );
          if (byCash) drawer.open();
          return result;
        })
        .then((opened) => {
          if (opened !== undefined) onOpened(opened.ticketId);
        });
    };
    again.current = () => open(draft, options, accounts, deposit);
    openFirst(byCash, save);
  };
  return open;
}
