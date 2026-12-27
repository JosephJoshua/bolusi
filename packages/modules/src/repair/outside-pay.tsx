// What an outside technician asks for a repair, and paying it ("Servis di luar"), the same on the
// phone and the PC: the price asked for when the phone comes back or filled in later, how each job
// stands on its servisan, and the store cost in Kas that pays it.
import { formatDayInText, formatMoney, keepCodeWhole } from '@bolusi/i18n';
import { useState } from 'react';

import { MONEY_PERMISSION } from '../money/constants.js';
import type { CostPrefill } from '../money/kas.js';
import { useActionRunner } from '../screen-kit/index.js';
import { groupedRupiah } from '../shared/rupiah.js';

import { REPAIR_PERMISSION } from './constants.js';
import { parseRupiah } from './flows.js';
import { tn } from './i18n.js';
import { outsideJobStage, type OutsideJob, type OutsideJobMoney } from './outside-jobs.js';
import type { TicketDetailRow } from './queries.js';
import { useRepairQuery, useRepairRuntime } from './runtime.js';

export const OUTSIDE_PRICE_CHOICES = ['asks', 'free', 'unknown'] as const;
export type OutsidePriceChoice = (typeof OUTSIDE_PRICE_CHOICES)[number];

/** Whether they ask anything, and how much. Answered, so a price nobody knows yet is said to be. */
export function useOutsidePrice(current: number | null, canWait: boolean) {
  const [choice, setChoice] = useState<OutsidePriceChoice | null>(
    current === null ? null : current === 0 ? 'free' : 'asks',
  );
  const [text, setText] = useState(
    current === null || current === 0 ? '' : groupedRupiah(String(current)),
  );
  const typed = parseRupiah(text);
  const missing =
    choice === null
      ? tn('repair.outside.needsCost')
      : choice === 'asks' && (typed === null || typed <= 0)
        ? tn('repair.outside.needsAmount')
        : null;
  return {
    /** "Belum tahu" is offered while the phone comes back, not where the price is filled in. */
    choices: OUTSIDE_PRICE_CHOICES.filter((one) => canWait || one !== 'unknown').map((value) => ({
      value,
      label: tn(`repair.outside.cost.${value}`),
    })),
    choice,
    setChoice,
    text,
    setText,
    /** The same amount as a number, for a field that holds one. */
    amount: typed,
    setAmount: (value: number | null) =>
      setText(value === null ? '' : groupedRupiah(String(value))),
    missing,
    /** The price as recorded: 0 when free, null when not known yet. */
    price: choice === 'asks' ? typed : choice === 'free' ? 0 : null,
  };
}
export type OutsidePriceForm = ReturnType<typeof useOutsidePrice>;

/** Filling in what an outside technician asks, or putting it right. */
export function usePriceOutsideJob(ticketId: string, job: OutsideJob, onDone: () => void) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const form = useOutsidePrice(job.price, false);
  const { price } = form;
  const unchanged = price === job.price;
  const submit = (): void => {
    if (form.missing !== null || price === null) return;
    if (unchanged) {
      onDone();
      return;
    }
    void runner
      .run(() => runtime.run('priceOutsideJob', { ticketId, jobId: job.id, price }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    form,
    dirty: form.missing === null ? !unchanged : form.text !== '',
    submit,
  };
}

/** The store-cost form's starting point for what is still to pay on a job. */
export function outsidePrefill(
  job: Pick<OutsideJobMoney, 'id' | 'technician' | 'ticketNumber' | 'price' | 'paid'>,
): CostPrefill {
  return {
    amountRp: (job.price ?? 0) - job.paid,
    reason: tn('repair.outside.payReason', { name: job.technician, number: job.ticketNumber }),
    categoryId: null,
    outsideJob: job.id,
  };
}

/** How a job stands, in words; null for one still to be priced, or where money is not read. */
export function outsidePaidLine(job: {
  readonly price: number | null;
  readonly paid: number | null;
}): { readonly text: string; readonly warns: boolean } | null {
  if (job.paid === null || job.price === null || (job.price === 0 && job.paid === 0)) return null;
  switch (outsideJobStage({ price: job.price, paid: job.paid })) {
    case 'owed':
      return {
        text:
          job.paid === 0
            ? tn('repair.outside.unpaid')
            : tn('repair.outside.left', { amount: formatMoney(job.price - job.paid) }),
        warns: true,
      };
    case 'overpaid':
      return {
        text: tn('repair.outside.overpaid', { amount: formatMoney(job.paid - job.price) }),
        warns: true,
      };
    default:
      return { text: tn('repair.outside.paid'), warns: false };
  }
}

/** One outside repair on its servisan's page. */
export interface OutsideJobView {
  readonly job: OutsideJob;
  readonly value: string;
  /** Who did it and when the phone came back from them, or for a lost one, when they handed it on. */
  readonly from: string;
  readonly paid: ReturnType<typeof outsidePaidLine>;
  /** What the price's button says; null for someone who may not say it. */
  readonly priceLabel: string | null;
  /** The cost that pays the rest, for whoever records store costs; null when nothing is owed. */
  readonly pays: CostPrefill | null;
}

/** The outside repairs of a servisan, with what was paid on each for whoever reads the money. */
export function useOutsideJobs(
  ticket: Pick<TicketDetailRow, 'id' | 'ticketNumber' | 'technicianId' | 'outsideJobs'> | undefined,
): readonly OutsideJobView[] {
  const runtime = useRepairRuntime();
  const jobs = ticket?.outsideJobs ?? [];
  const reads = jobs.length > 0 && runtime.money.hasPermission(MONEY_PERMISSION.read);
  const ticketId = ticket?.id ?? '';
  const money = useRepairQuery(
    async (rt) => (reads ? (await rt.query('outsideJobs', { ticketId })).rows : []),
    `outsideJobs:${ticketId}:${String(reads)}`,
  );
  if (ticket === undefined) return [];
  const paid = new Map(
    money.status === 'ready' ? money.data.map((row) => [row.id, row.paid] as const) : [],
  );
  const says =
    runtime.hasPermission(REPAIR_PERMISSION.intake) ||
    (runtime.hasPermission(REPAIR_PERMISSION.work) &&
      (ticket.technicianId === null || ticket.technicianId === runtime.userId));
  return jobs.map((job) => {
    const known = { ...job, paid: paid.get(job.id) ?? null };
    return {
      job,
      value:
        job.price === null
          ? tn('repair.outside.unpriced')
          : job.price === 0
            ? tn('repair.outside.cost.free')
            : formatMoney(job.price),
      from: tn(job.lost ? 'repair.outside.doneThere' : 'repair.outside.doneBy', {
        name: job.technician,
        day: formatDayInText(job.backAt),
      }),
      paid: outsidePaidLine(known),
      priceLabel:
        says && !job.theirBill
          ? tn(job.price === null ? 'repair.outside.fillCost' : 'repair.outside.changeCost')
          : null,
      pays:
        job.price !== null && known.paid !== null && known.paid < job.price
          ? outsidePrefill({
              ...job,
              paid: known.paid,
              ticketNumber: keepCodeWhole(ticket.ticketNumber),
            })
          : null,
    };
  });
}
