// The pay screens' runtime port (04 §7), as purchasing's: screens read and write through the
// module's commands and queries, which the platform binds over the composed runtime. Kasbon and pay
// leave through Kas, so the store's payment accounts come from the money port beside it.
import type { ElsewhereDays } from './attendance-days.js';
import type { ReactNode } from 'react';

import type { ModulePort } from '@bolusi/core';
import type { StaffAway } from '@bolusi/schemas';

import type { ApprovalsPort } from '../approvals/runtime.js';
import type { ConflictsPort } from '../money/count-changes.js';
import type { MoneyPort } from '../money/runtime.js';
import {
  createRuntimeContext,
  type DocumentPrinter,
  useLiveQuery,
  type LiveSource,
  type LocationAccess,
  type PhotoCapture,
  type QueryState,
  type ThumbnailLoader,
} from '../screen-kit/index.js';

import type { PayModule } from './manifest.js';
import type { OwnPayResult } from './queries.js';

export type { OwnPayResult };

/** Someone who works at this store, by name. */
export interface PayPerson {
  readonly id: string;
  readonly name: string;
  /** When they did not work at this store. */
  readonly away?: readonly StaffAway[] | undefined;
  /** When Absensi asks nothing of them here, as they worked at another store too. */
  readonly excused?: readonly StaffAway[] | undefined;
}

/** The pay module's port as the platform binds it, with the store's staff. */
export interface PayPort extends ModulePort<PayModule> {
  /** Active colleagues who are paid here (they hold `pay.own`), by name. */
  staff(): Promise<readonly PayPerson[]>;
  /**
   * People no longer active, by name: Gaji lists those who worked here while something is still
   * owed or they left recently (pay leavers.ts).
   */
  formerStaff(): Promise<readonly PayPerson[]>;
  /**
   * "Gaji saya": the signed-in person's own statement, read from the server (no device holds a
   * colleague's pay for them). Absent where the device has no server to ask.
   */
  readonly own?: ((at: number) => Promise<OwnPayResult>) | undefined;
  /**
   * The days of a month this store's people came in or had leave at another store, read from the
   * server (no device holds another store's clocks); null when it could not be. Absent where the
   * device has no server to ask.
   */
  readonly elsewhereDays: ((month: string) => Promise<ElsewhereDays | null>) | undefined;
}

export interface PayRuntime extends PayPort, LiveSource {
  /** The store's drawer and bank accounts, which kasbon and pay leave from. */
  readonly money: MoneyPort;
  /** A kasbon above a Manajer's limit is asked of an owner. */
  readonly approvals: ApprovalsPort;
  /** A colleague's name ("given by"); null for someone this device does not know. */
  nameOf(userId: string): string | null;
  /** The photo of whoever clocks in or out ("Absen"). */
  readonly capturePhoto: PhotoCapture;
  /** The photos of each clock, in the late list and Perlu dicek. */
  readonly loadThumbnail: ThumbnailLoader;
  /** Asked for at "Absen"; absent on a device with no location (a PC): clocks carry none. */
  readonly location?: LocationAccess | undefined;
  /** The clocks the server flagged, which Absensi marks checked; absent where nobody checks. */
  readonly conflicts?: ConflictsPort | undefined;
  /** This device's page printer, for "Slip gaji"; null where it makes no paper. */
  readonly documents: DocumentPrinter | null;
  /** A PC the store shares, whose saved files everyone can open: pay slips are printed only. */
  readonly sharedFiles?: boolean | undefined;
  /** Another store open for a visit: its money is given and taken there. */
  readonly visiting?: boolean | undefined;
}

const PayRuntimeContext = createRuntimeContext<PayRuntime>('pay');

export function PayRuntimeProvider({
  runtime,
  children,
}: {
  readonly runtime: PayRuntime;
  readonly children: ReactNode;
}): React.JSX.Element {
  return <PayRuntimeContext.Provider runtime={runtime}>{children}</PayRuntimeContext.Provider>;
}

export const usePayRuntime = PayRuntimeContext.useRuntime;

/** A pay read kept live across local and pulled changes (04 §7). */
export function usePayQuery<TData>(
  run: (runtime: PayRuntime) => Promise<TData>,
  key: string,
): QueryState<TData> {
  return useLiveQuery(usePayRuntime(), run, key);
}
