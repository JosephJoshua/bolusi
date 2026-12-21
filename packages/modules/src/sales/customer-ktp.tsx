// "Baca KTP", the same on the phone and the PC: a photo of a customer's KTP for a bon or a Titipan,
// its NIK and name read off it and checked by the person, then kept on the customer. The counter
// sees only that one is kept; owners open it again. Each app only draws it.
import { useEffect, useRef, useState } from 'react';

import { formatDayInText } from '@bolusi/i18n';
import type { MediaRef } from '@bolusi/schemas';

import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';

import { SALES_PERMISSION } from './constants.js';
import type { CustomerKtpRow, CustomerRow } from './customers.js';
import { tsales } from './i18n.js';
import { formatNik, isNik, isOtherName, MAX_KTP_NAME, NIK_LENGTH, nikDigits } from './ktp.js';
import { useSalesQuery, useSalesRuntime } from './runtime.js';

/** Who may keep a customer's KTP here, and who may open one. */
export function useKtpAccess(): { readonly keep: boolean; readonly see: boolean } {
  const runtime = useSalesRuntime();
  return {
    keep: runtime.capturePhoto !== undefined && runtime.hasPermission(SALES_PERMISSION.sell),
    see: runtime.hasPermission(SALES_PERMISSION.readKtp),
  };
}

/** Whether a KTP is kept, in words. */
export function ktpText(row: Pick<CustomerRow, 'ktpAt'>): string {
  return row.ktpAt === null
    ? tsales('sales.ktp.none')
    : tsales('sales.ktp.kept', { date: formatDayInText(row.ktpAt) });
}

/** The same beside a bon or a Titipan, which can go on without one. */
export function ktpLineText(row: Pick<CustomerRow, 'ktpAt'>): string {
  return row.ktpAt === null
    ? tsales('sales.ktp.optional')
    : `${tsales('sales.ktp.label')}: ${ktpText(row)}`;
}

export function ktpAction(row: Pick<CustomerRow, 'ktpAt'>): string {
  return tsales(row.ktpAt === null ? 'sales.ktp.read' : 'sales.ktp.replace');
}

/** The KTPs kept for a customer, the one in force first; only for who may open them. */
export function useCustomerKtps(
  customerId: string,
  retry = 0,
): QueryState<readonly CustomerKtpRow[]> {
  return useSalesQuery(
    async (rt) => (await rt.query('customerKtp', { customerId })).rows,
    `customerKtp:${customerId}:${retry}`,
  );
}

/** "Disimpan Siti, 21 Des". */
export function ktpKeptBy(row: Pick<CustomerKtpRow, 'recordedAt' | 'recordedByName'>): string {
  const date = formatDayInText(row.recordedAt);
  return row.recordedByName === null
    ? tsales('sales.ktp.kept', { date })
    : tsales('sales.ktp.keptBy', { name: row.recordedByName, date });
}

export interface KtpForm {
  readonly runner: ActionRunner;
  readonly photo: MediaRef | null;
  /** The NIK as typed or read, shown in fours. */
  readonly nik: string;
  readonly setNik: (text: string) => void;
  readonly name: string;
  readonly setName: (name: string) => void;
  /** The photo is being read; the fields wait for it. */
  readonly reading: boolean;
  /** What the reading came to and what to do now; null before there is a photo. */
  readonly note: { readonly text: string; readonly warning: boolean } | null;
  /** Under the NIK once all its digits are in and no KTP carries that number. */
  readonly nikProblem: string | null;
  /** Under the name when it looks like someone else's KTP; it may still be saved. */
  readonly nameWarning: string | null;
  /** Why it cannot be saved yet, under the button. */
  readonly hint: string | null;
  readonly dirty: boolean;
  /** Opens the camera, for the first photo or another one. */
  readonly take: () => void;
  readonly save: () => void;
}

type Reading = 'none' | 'busy' | 'read' | 'partly' | 'unread' | 'offline' | 'unavailable';

const READING_NOTE = {
  busy: 'sales.ktp.reading',
  read: 'sales.ktp.check',
  partly: 'sales.ktp.partly',
  unread: 'sales.ktp.unread',
  offline: 'sales.ktp.offline',
  unavailable: 'sales.ktp.type',
} as const satisfies Record<Exclude<Reading, 'none'>, string>;

/**
 * One KTP being kept. The camera opens at once, since that is what the person asked for; closing it
 * without a photo leaves through `onCancel`.
 */
export function useKtpForm(
  customerId: string,
  /** The customer's name; null while it loads. */
  customerName: string | null,
  { onDone, onCancel }: { readonly onDone: () => void; readonly onCancel: () => void },
): KtpForm {
  const runtime = useSalesRuntime();
  const runner = useActionRunner();
  const [photo, setPhoto] = useState<MediaRef | null>(null);
  const [nik, setNik] = useState('');
  const [name, setName] = useState('');
  const [reading, setReading] = useState<Reading>('none');
  // The photo whose reading counts: one taken over before its reading came back is ignored.
  const current = useRef<string | null>(null);

  const read = async (taken: MediaRef): Promise<void> => {
    current.current = taken.mediaId;
    setNik('');
    setName('');
    if (runtime.readKtp === undefined) {
      setReading('unavailable');
      return;
    }
    setReading('busy');
    const outcome = await runtime.readKtp(taken).catch(() => ({ kind: 'unavailable' }) as const);
    if (current.current !== taken.mediaId) return;
    if (outcome.kind !== 'read') {
      setReading(outcome.kind);
      return;
    }
    setNik(outcome.result.nik ?? '');
    setName(outcome.result.name ?? '');
    setReading(outcome.result.nik === null || outcome.result.name === null ? 'partly' : 'read');
  };
  const take = (): void => {
    void runner
      .run(async () => runtime.capturePhoto?.({ title: tsales('sales.ktp.photo') }) ?? null)
      .then((captured) => {
        // Refused (no camera, no room): the step says why and offers the camera again.
        if (captured === undefined) return;
        if (captured === null) {
          if (current.current === null) onCancel();
          return;
        }
        setPhoto(captured.mediaRef);
        void read(captured.mediaRef);
      });
  };
  const opened = useRef(false);
  const takeRef = useRef(take);
  takeRef.current = take;
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    takeRef.current();
    return () => {
      current.current = null;
    };
  }, []);

  const typedName = name.trim();
  const busy = reading === 'busy';
  const hint =
    photo === null
      ? tsales('sales.ktp.needPhoto')
      : busy
        ? null
        : !isNik(nik)
          ? tsales(nik.length === NIK_LENGTH ? 'sales.ktp.fixNik' : 'sales.ktp.needNik')
          : typedName === ''
            ? tsales('sales.ktp.needName')
            : null;
  return {
    runner,
    photo,
    nik: formatNik(nik),
    setNik: (text) => setNik(nikDigits(text)),
    name,
    setName: (text) => setName(text.slice(0, MAX_KTP_NAME)),
    reading: busy,
    note:
      reading === 'none'
        ? null
        : {
            text: tsales(READING_NOTE[reading]),
            warning: reading === 'partly' || reading === 'unread' || reading === 'offline',
          },
    nikProblem: nik.length === NIK_LENGTH && !isNik(nik) ? tsales('sales.refusal.wrongNik') : null,
    nameWarning:
      customerName !== null && isOtherName(typedName, customerName)
        ? tsales('sales.ktp.otherName')
        : null,
    hint,
    dirty: photo !== null,
    take,
    save: () => {
      if (photo === null || busy || hint !== null) return;
      void runner
        .run(() => runtime.run('keepCustomerKtp', { customerId, nik, name: typedName, photo }))
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}
