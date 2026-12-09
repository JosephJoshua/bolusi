/**
 * SellHome — the Jual place at the shell's Jual tab: the counter sale, with the item list it reads
 * from Barang and the drawer it pays into from Kas. It stays mounted once opened, so a cart is still
 * there after a look at another place. While a step is open it publishes its back to the shell.
 */
import { InventoryRuntimeProvider, type InventoryRuntime } from '@bolusi/modules/inventory/screens';
import { MoneyRuntimeProvider, type MoneyRuntime } from '@bolusi/modules/money/screens';
import { type PlaceStep, type ReceiptPrinter, useToastScope } from '@bolusi/modules/screen-kit';
import {
  SaleSurface,
  SalesRuntimeProvider,
  tsales,
  type SaleDraftKeeping,
  type SalesRuntime,
} from '@bolusi/modules/sales/screens';
import { useCallback, useEffect, useMemo, type ReactNode } from 'react';

import type { SurfaceNav } from '../../navigation/surface.js';

export interface SellHomeProps {
  readonly sales: SalesRuntime;
  readonly inventory: InventoryRuntime;
  readonly money: MoneyRuntime;
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
  readonly onOpenSyncStatus: () => void;
  /** The phone's kept carts: the one in hand and those held. */
  readonly keeping?: SaleDraftKeeping | undefined;
  /** The phone's receipt printer; null where it prints none. */
  readonly receiptPrinter?: ReceiptPrinter | null | undefined;
  /** Published while a step is open; null on the list. */
  readonly onRegisterSurfaceNav?: ((nav: SurfaceNav | null) => void) | undefined;
}

export function SellHome({
  sales,
  inventory,
  money,
  syncChip,
  avatar,
  onOpenSyncStatus,
  onRegisterSurfaceNav,
  keeping,
  receiptPrinter = null,
}: SellHomeProps): React.JSX.Element {
  useToastScope('sell');
  const registerStep = useCallback(
    (step: PlaceStep | null) => {
      onRegisterSurfaceNav?.(
        step === null
          ? null
          : {
              handleBack: () => {
                step.back();
                return true;
              },
              // The cart stays while the place stays mounted: nothing is lost by leaving.
              requestLeave: (proceed) => proceed(),
              listBeside: step.listBeside,
            },
      );
    },
    [onRegisterSurfaceNav],
  );
  useEffect(() => () => onRegisterSurfaceNav?.(null), [onRegisterSurfaceNav]);
  const title = tsales('sales.sell.title');
  const place = useMemo(() => ({ title, onOpenSyncStatus }), [title, onOpenSyncStatus]);
  const chrome = useMemo(() => ({ syncChip, avatar }), [syncChip, avatar]);
  return (
    <MoneyRuntimeProvider runtime={money}>
      <InventoryRuntimeProvider runtime={inventory}>
        <SalesRuntimeProvider runtime={sales}>
          <SaleSurface
            chrome={chrome}
            place={place}
            onRegisterStep={registerStep}
            keeping={keeping}
            receiptPrinter={receiptPrinter}
          />
        </SalesRuntimeProvider>
      </InventoryRuntimeProvider>
    </MoneyRuntimeProvider>
  );
}
