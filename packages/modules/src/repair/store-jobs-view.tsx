// A repair by another of the business's stores ("Servis di luar"), the same on the phone and the PC:
// the stores a phone can go to, the phones on their way here and the intake each starts, and what
// either store reads of where the phone and its bill stand.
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

/** The intake of a phone another store sent: that store as the customer, the phone as it told it. */
export function storeJobIntakeDraft(job: StoreJobRow, storeName: string): IntakeDraft {
  const empty = emptyIntakeDraft();
  const lock = job.devicePasscode === null ? null : decodeScreenLock(job.devicePasscode);
  return {
    ...empty,
    customer:
      job.customerId === null
        ? { kind: 'new', name: storeName, phone: '' }
        : { kind: 'existing', customerId: job.customerId, name: storeName, phone: '' },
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

/** The phones other stores sent here that nobody took in yet. */
export function useIncomingPhones() {
  const shops = useOtherShops();
  const [all, setAll] = useState(false);
  const query = useRepairQuery(async (rt) => (await rt.query('storeJobs', {})).rows, 'storeJobs');
  const jobs = query.status === 'ready' ? query.data : [];
  const phones = jobs.map((job): IncomingPhone => {
    const name =
      shops.find((store) => store.id === job.fromStoreId)?.name ?? tn('repair.storeJob.otherStore');
    return {
      id: job.id,
      from: tn('repair.storeJob.from', { name }),
      device: [job.deviceBrand, job.deviceModel].filter((s) => s !== '').join(' '),
      lines: [
        job.complaint,
        `${keepCodeWhole(job.ticketNumber)} · ${tn('repair.outside.since', {
          time: formatDayTimeInText(job.sentAt),
        })}`,
      ],
      intake: storeJobIntakeDraft(job, name),
    };
  });
  return {
    phones: all ? phones : phones.slice(0, SHOWN),
    /** Opens the rest; null when all of them show. */
    more:
      all || phones.length <= SHOWN
        ? null
        : { label: tn('repair.storeJob.all', { count: phones.length }), show: () => setAll(true) },
  };
}
