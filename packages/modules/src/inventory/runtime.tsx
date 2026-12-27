// The inventory screens' runtime port (04 §7), as repair's: screens read and write through the
// module's commands and queries, which the platform binds over the composed runtime.
import type { ReactNode } from 'react';

import type { ModulePort } from '@bolusi/core';
import type { StoreKind } from '@bolusi/schemas';

import type { InventoryModule } from './manifest.js';
import type { PhoneModelOption } from './model-option.js';
import type { StockElsewhereOutcome } from './elsewhere.js';
import type { OpnameApprovals } from './opname/approval-state.js';
import type { CountSheetReadOutcome } from './opname/sheet-scan.js';
import type { PhotoCapture, ThumbnailLoader } from '../screen-kit/index.js';
import {
  createRuntimeContext,
  useLiveQuery,
  type LiveSource,
  type QueryState,
} from '../screen-kit/index.js';

export type { PhoneModelOption };

/** A file the person picked: its name and its bytes. */
export interface PickedFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

/**
 * Why a label job did not print: no label printer chosen, the chosen one is gone, it failed, or it
 * still waits in the PC's print queue and comes out once the printer is ready.
 */
export type LabelPrintProblem = 'noPrinter' | 'printerMissing' | 'failed' | 'waiting';

/**
 * Where barcode labels print: the PC's label printer, a 40 × 30 mm thermal roll apart from the
 * printer slips go to; or, in a browser and on a phone, A4 sheets of the same labels through the print
 * dialog.
 */
export type LabelPrinter = LabelRollPrinter | LabelSheetPrinter;

/** The PC's thermal label printer. */
export interface LabelRollPrinter {
  readonly kind: 'roll';
  /** The printers Windows knows, by name. */
  readonly list: () => Promise<readonly { readonly name: string; readonly label: string }[]>;
  /** The one labels go to; null until someone picks one. */
  readonly chosen: () => Promise<string | null>;
  readonly choose: (name: string | null) => Promise<void>;
  /** A TSPL job (barcode-label.ts `labelsTspl`) sent as it is. */
  readonly print: (
    tspl: string,
    jobName: string,
  ) => Promise<{ readonly ok: true } | { readonly ok: false; readonly problem: LabelPrintProblem }>;
}

/**
 * A browser's or a phone's printing: A4 sheets of labels (barcode-label.ts `labelSheetHtml`) to its
 * print dialog.
 */
export interface LabelSheetPrinter {
  readonly kind: 'sheet';
  /**
   * Opens the print dialog on the page; resolves once it is up or done. `cancelled`: closed without
   * printing, where the system says so; `stuck`: the dialog never came up.
   */
  readonly print: (html: string) => Promise<'opened' | 'cancelled' | 'stuck'>;
}

export type InventoryRuntime = ModulePort<InventoryModule> &
  LiveSource & {
    /**
     * Search the phone catalog (repair's, the same as at intake). Absent where no catalog is
     * reachable; the screens then take typed models only.
     */
    readonly searchModels?:
      ((text: string, limit: number) => Promise<readonly PhoneModelOption[]>) | undefined;
    /**
     * Read a barcode or QR code with the camera: what it says, or null when the person backs out.
     * Absent where there is no camera to scan with (a counter PC types codes with a USB scanner).
     */
    readonly scanCode?: (() => Promise<string | null>) | undefined;
    /**
     * The business's other stores, by name, as the device last heard of them: where a transfer can
     * go and where one came from. Absent where none are known; the transfer screens then name none.
     */
    readonly otherStores?:
      | (() => Promise<
          readonly {
            readonly id: string;
            readonly name: string;
            /** A shop when left out. */
            readonly kind?: StoreKind | undefined;
            readonly closed?: boolean | undefined;
          }[]
        >)
      | undefined;
    /**
     * What kind of store this device works in (a shop or a Gudang), as the device last heard.
     * Absent: a shop.
     */
    readonly storeKind?: (() => Promise<StoreKind>) | undefined;
    /**
     * Where barcode labels print from here. Absent: no labels are printed here.
     */
    readonly labelPrinter?: LabelPrinter | undefined;
    /**
     * How many of these parts every store of the business holds now, read live from the server as
     * the person (Stok di toko lain). Absent where the device cannot ask (a demo without one).
     */
    readonly stockElsewhere?:
      ((itemIds: readonly string[]) => Promise<StockElsewhereOutcome>) | undefined;
    /** The camera, for a photo of a filled count sheet. Absent where there is none. */
    readonly capturePhoto?: PhotoCapture | undefined;
    /** The server's count-sheet reader for this person; absent where AI reading is off. */
    readonly readCountSheet?: ((mediaId: string) => Promise<CountSheetReadOutcome>) | undefined;
    /**
     * The system file picker, for an Excel workbook or CSV (the Olsera import, the sheet of debts
     * from before Bolusi, a bank statement): the file, or null when the person backs out. Absent where the platform
     * has none; the PC page uses a browser file input. `purpose` only picks the preview's made-up
     * file.
     */
    readonly pickSpreadsheet?:
      ((purpose?: 'olsera' | 'opening' | 'statement') => Promise<PickedFile | null>) | undefined;
    /**
     * The approvals of these opnames the server has not accepted, by opname id: waiting for its
     * check, or this person's own that it refused. Absent where nothing is sent (a demo).
     */
    readonly opnameApprovals?:
      ((opnameIds: readonly string[]) => Promise<OpnameApprovals>) | undefined;
    /** Shows a photo just taken here, beside what was read from it. */
    readonly loadPhoto?: ThumbnailLoader | undefined;
    /**
     * The clock "the last 30 days" of a part's use is counted back from. Absent: this device's
     * own (a demo sets its seeded day).
     */
    readonly now?: (() => number) | undefined;
  };

const InventoryRuntimeContext = createRuntimeContext<InventoryRuntime>('inventory');

export function InventoryRuntimeProvider({
  runtime,
  children,
}: {
  readonly runtime: InventoryRuntime;
  readonly children: ReactNode;
}): React.JSX.Element {
  return (
    <InventoryRuntimeContext.Provider runtime={runtime}>
      {children}
    </InventoryRuntimeContext.Provider>
  );
}

export const useInventoryRuntime = InventoryRuntimeContext.useRuntime;

/** An inventory read kept live across local and pulled changes (04 §7). */
export function useInventoryQuery<TData>(
  run: (runtime: InventoryRuntime) => Promise<TData>,
  key: string,
): QueryState<TData> {
  return useLiveQuery(useInventoryRuntime(), run, key);
}
