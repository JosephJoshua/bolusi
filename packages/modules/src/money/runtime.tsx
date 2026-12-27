// The Kas screens' runtime port, the same pattern as repair: screens (phone, later the PC) read and
// write the ledger through the module's typed port and stay live as money syncs in.
import type { ReactNode } from 'react';

import type { ModulePort } from '@bolusi/core';

import {
  createRuntimeContext,
  useLiveQuery,
  type LiveSource,
  type QueryState,
  type ThumbnailLoader,
} from '../screen-kit/index.js';
import type { PhotoCapture } from '../screen-kit/media.js';

import type { ApprovalsPort } from '../approvals/runtime.js';

import type { DrawerChoice, DrawerChoiceStorage } from './drawer-choice.js';
import type { MoneyParty, PartyEntry } from './kas.js';
import type { MoneyModule } from './manifest.js';
import type { QrisPort } from './qris.js';
import type { ReceiptReader } from './receipt-scan.js';
import type { SpendCheck } from './spend-check.js';
import type { LateDevicesRead } from './late-devices.js';
import type { StatementElsewhere } from './statement-elsewhere.js';

/** What "Jadikan kasbon" records: the deposit, who owes it, and its amount and bank account. */
export interface KasbonFromDeposit {
  readonly depositId: string;
  readonly userId: string;
  readonly amount: number;
  readonly account: string;
  readonly reason: string;
}

/** A store of the business, by name. */
export interface MoneyStore {
  readonly id: string;
  readonly name: string;
  readonly closed?: boolean | undefined;
}

/** A role a drawer can be limited to, named as the staff list names it ("Kasir"). */
export interface MoneyRole {
  readonly id: string;
  readonly name: string;
}

/** The ledger's port, and the business's stores a central payment method may be given to. */
export interface MoneyPort extends ModulePort<MoneyModule> {
  /** Every store of the business, as this device last heard; this store alone before then. */
  stores(): Promise<readonly MoneyStore[]>;
  /** The roles a drawer can be limited to; owners use every drawer, so their roles are left out. */
  roles(): Promise<readonly MoneyRole[]>;
  /** The first store month (`2026-11`) the books take records in; null when never heard. */
  readonly booksOpenFrom?: (() => Promise<string | null>) | undefined;
  /** The cash drawer this device takes cash into (drawers.tsx). */
  readonly drawerChoice: DrawerChoice;
  /** QRIS through Xendit; absent on a device that cannot reach the server (a demo). */
  readonly qris?: QrisPort;
  /**
   * The server reading a store cost's receipt photo, with the categories it may suggest
   * (`POST /v1/ai/read/receipt`); absent where the device cannot ask it.
   */
  readonly readReceipt?: ReceiptReader;
  /**
   * What spending an amount would do to the forecast (`POST /v1/ai/ahead/spend`), for those who may
   * read it; absent for anyone else, and where the device cannot ask.
   */
  readonly checkSpend?: SpendCheck | undefined;
  /**
   * What this store's other devices and the other stores using an account recorded into it
   * (`POST /v1/ai/statement/elsewhere`); absent where the device cannot ask.
   */
  readonly statementElsewhere?: StatementElsewhere | undefined;
  /**
   * This store's other devices whose cash sales may not be here yet, asked as the drawer is counted
   * (`GET /v1/ai/cash/late-devices`); absent where the device cannot ask.
   */
  readonly lateDevices?: LateDevicesRead | undefined;
  /**
   * Where this device keeps which bank account each QRIS is paid into, for matching a statement
   * (statement-check.tsx); absent, it is asked every time.
   */
  readonly statementQris?: DrawerChoiceStorage | undefined;
}

export interface MoneyRuntime extends MoneyPort, LiveSource {
  /** Approval requests: a cancel this person may not make is asked of an owner instead. */
  readonly approvals: ApprovalsPort;
  /** Opens the drawer wired to this device's receipt printer, where that is turned on; never rejects. */
  readonly openDrawer: () => Promise<void>;
  /** The camera, for a store cost's receipt. */
  readonly capturePhoto: PhotoCapture;
  /** A receipt photo, hash-checked, for the form and the history. */
  readonly loadThumbnail: ThumbnailLoader;
  /**
   * The device's file picker, for a statement downloaded from the bank; the file, or null when the
   * person backs out. Absent where the platform has none; the PC uses the browser's own.
   */
  readonly pickStatement?:
    | (() => Promise<{ readonly name: string; readonly bytes: Uint8Array | null } | null>)
    | undefined;
  /** A colleague's name for "counted by"; null for someone this device does not know. */
  nameOf(userId: string): string | null;
  /**
   * "Jadikan kasbon": a deposit found missing made a kasbon for whoever deposited it, through pay
   * (its `kasbonFromDeposit`). Absent on a build with no pay, where only the loss is offered.
   */
  readonly kasbonFromDeposit?: ((input: KasbonFromDeposit) => Promise<unknown>) | undefined;
  /** Whether a deposit may become that person's kasbon: never an owner's, whom Gaji does not pay. */
  readonly takesKasbon?: ((userId: string) => boolean) | undefined;
  /**
   * The customer each document is for, by document id, from the module that owns it (a servisan's
   * customer). Documents it cannot name are left out, and the lists show only their label.
   */
  customersOf(
    documents: readonly { readonly kind: string; readonly id: string }[],
  ): Promise<ReadonlyMap<string, string>>;
  /**
   * Who each record's money came from or went to, by the record's id: a customer, a supplier, a
   * Gudang, a colleague's kasbon or pay, an outside technician. Left out where this person may not
   * read the record that says so, and the line then stays as Kas knows it.
   */
  partiesOf(entries: readonly PartyEntry[]): Promise<ReadonlyMap<string, MoneyParty>>;
}

const MoneyRuntimeContext = createRuntimeContext<MoneyRuntime>('money');

export function MoneyRuntimeProvider({
  runtime,
  children,
}: {
  readonly runtime: MoneyRuntime;
  readonly children: ReactNode;
}): React.JSX.Element {
  return <MoneyRuntimeContext.Provider runtime={runtime}>{children}</MoneyRuntimeContext.Provider>;
}

export const useMoneyRuntime = MoneyRuntimeContext.useRuntime;

/** A money read kept live across local and pulled changes (04 §7). */
export function useMoneyQuery<TData>(
  run: (runtime: MoneyRuntime) => Promise<TData>,
  key: string,
): QueryState<TData> {
  return useLiveQuery(useMoneyRuntime(), run, key);
}
