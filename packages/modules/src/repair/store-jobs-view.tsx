// A repair by another of the business's stores ("Servis di luar"), the same on the phone and the PC:
// the stores a phone can go to, the phones on their way here and the intake each starts, and what
// either store reads of where the phone and its bill stand.
import { FuzzyIndex, NO_SYNONYMS } from '@bolusi/core';
import { formatDayTimeInText, keepCodeWhole } from '@bolusi/i18n';
import { useEffect, useState } from 'react';

import { emptyIntakeDraft, type IntakeDraft } from './flows.js';
import { tn } from './i18n.js';
import { useRepairQuery, useRepairRuntime } from './runtime.js';
import { decodeScreenLock } from './screen-lock.js';
import type { StoreJobRow } from './store-jobs.js';

export interface ShopName {
  readonly id: string;
  readonly name: string;
  /** It has closed, and takes no more phones. */
  readonly closed?: boolean | undefined;
}

/** The business's other shops, which take servisan; empty until read, or where none is known. */
export function useOtherShops(): readonly ShopName[] {
  const runtime = useRepairRuntime();
  const [stores, setStores] = useState<readonly ShopName[]>([]);
  useEffect(() => {
    let live = true;
    void (runtime.inventory?.otherStores?.() ?? Promise.resolve([]))
      .then((rows) => {
        if (live) setStores(rows.filter((store) => (store.kind ?? 'store') === 'store'));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [runtime]);
  return stores;
}

/** This store's own repair a phone on its way here comes back from, while its warranty runs. */
function claimed(job: StoreJobRow, now: number): StoreJobRow['claimOf'] {
  return job.claimOf !== null && now <= job.claimOf.warrantyUntil ? job.claimOf : null;
}

/**
 * The intake of a phone another store sent: that store as the customer, the phone as it told it. One
 * this store repaired for it before comes in as a claim on that servisan, free as any claim.
 */
export function storeJobIntakeDraft(job: StoreJobRow, storeName: string, now: number): IntakeDraft {
  const claimOf = claimed(job, now);
  // A claim is opened for the customer of the servisan it claims on: that store, as recorded then.
  const customerId = claimOf?.customerId ?? job.customerId;
  const empty = emptyIntakeDraft();
  const lock = job.devicePasscode === null ? null : decodeScreenLock(job.devicePasscode);
  return {
    ...empty,
    customer:
      customerId === null
        ? { kind: 'new', name: storeName, phone: '' }
        : { kind: 'existing', customerId, name: storeName, phone: '' },
    device: {
      ...empty.device,
      brand: job.deviceBrand,
      model: job.deviceModel,
      color: job.deviceColor,
      imei: job.deviceImei ?? '',
      // As a correction reads it: a lock saved before lock kinds is plain text.
      lockKind: lock === null ? 'none' : lock.kind === 'unknown' ? 'password' : lock.kind,
      passcode: lock?.value ?? '',
    },
    complaint: job.complaint,
    intakeNotes: job.note,
    storeJob: { id: job.id, fromStoreId: job.fromStoreId },
    ...(claimOf === null
      ? {}
      : {
          lines: [
            { kind: 'labour' as const, description: tn('repair.warrantyClaim.line'), amount: 0 },
          ],
          claimOf: { ...claimOf, imei: (job.deviceImei ?? '').trim() },
        }),
  };
}

/** What the intake is called: whose phone it takes in when another store sent it. */
export function intakeTitle(draft: IntakeDraft): string {
  if (draft.storeJob !== null) return tn('repair.storeJob.from', { name: draft.customer.name });
  return tn(draft.claimOf === null ? 'repair.action.newIntake' : 'repair.warrantyClaim.title');
}

/** One phone on its way here from another store. */
export interface IncomingPhone {
  readonly id: string;
  readonly from: string;
  readonly device: string;
  readonly lines: readonly string[];
  readonly intake: IntakeDraft;
}

/** How many phones on their way here the board shows before "Lihat semua". */
const SHOWN = 2;

/** The jobs a search finds, best first: by that store's number, the phone, its problem or the store. */
function jobsFound(
  jobs: readonly StoreJobRow[],
  nameOf: (job: StoreJobRow) => string,
  search: string,
): readonly StoreJobRow[] {
  const index = new FuzzyIndex(
    jobs.map((job) => ({
      id: job.id,
      text: [nameOf(job), job.deviceBrand, job.deviceModel, job.complaint],
      phones: [],
      numbers: [job.deviceImei],
      codes: [job.ticketNumber],
      rank: -job.sentAt,
    })),
  );
  return index
    .search(search, jobs.length, NO_SYNONYMS)
    .map((hit) => jobs.find((job) => job.id === hit.id)!);
}

/** Phones other stores sent here that nobody took in yet, and how to open the rest of them. */
export interface IncomingPhonesShown {
  readonly phones: readonly IncomingPhone[];
  /** Opens the rest; null when all of them show. */
  readonly more: { readonly label: string; readonly show: () => void } | null;
}

/** The phones other stores sent here; with `search`, those it finds. Null shows none. */
export function useIncomingPhones(search: string | null): IncomingPhonesShown {
  const shops = useOtherShops();
  const [all, setAll] = useState(false);
  const off = search === null;
  const query = useRepairQuery(
    async (rt) => (off ? [] : (await rt.query('storeJobs', {})).rows),
    `storeJobs:${String(off)}`,
  );
  const nameOf = (job: StoreJobRow): string =>
    shops.find((store) => store.id === job.fromStoreId)?.name ?? tn('repair.storeJob.otherStore');
  const now = Date.now();
  const waiting = query.status === 'ready' ? query.data : [];
  const jobs = search === null || search === '' ? waiting : jobsFound(waiting, nameOf, search);
  const phones = jobs.map((job): IncomingPhone => {
    const name = nameOf(job);
    const claim = claimed(job, now);
    return {
      id: job.id,
      from: tn('repair.storeJob.from', { name }),
      device: [job.deviceBrand, job.deviceModel].filter((s) => s !== '').join(' '),
      lines: [
        ...(claim === null
          ? []
          : [tn('repair.storeJob.claimOf', { number: keepCodeWhole(claim.ticketNumber) })]),
        job.complaint,
        `${keepCodeWhole(job.ticketNumber)} · ${tn('repair.outside.since', {
          time: formatDayTimeInText(job.sentAt),
        })}`,
      ],
      intake: storeJobIntakeDraft(job, name, now),
    };
  });
  return {
    phones: all ? phones : phones.slice(0, SHOWN),
    more:
      all || phones.length <= SHOWN
        ? null
        : { label: tn('repair.storeJob.all', { count: phones.length }), show: () => setAll(true) },
  };
}
