/**
 * "Paket" opened from Settings: a few items sold together at one price, for the whole business.
 * Like `PriceCategoriesRoute` it binds the runtime providers (Barang, for picking a paket's items)
 * and publishes the surface's back and leave to the shell, so an edit not saved asks first.
 */
import { InventoryRuntimeProvider, type InventoryRuntime } from '@bolusi/modules/inventory/screens';
import {
  PaketsSurface,
  SalesRuntimeProvider,
  type SalesRuntime,
} from '@bolusi/modules/sales/screens';
import type { ReactNode } from 'react';

import type { SurfaceNav } from '../../navigation/surface.js';
import { useRouteSurfaceNav } from '../../navigation/useRouteSurfaceNav.js';

export interface PaketsRouteProps {
  readonly runtime: SalesRuntime;
  readonly inventory: InventoryRuntime;
  readonly syncChip: ReactNode;
  readonly onClose: () => void;
  readonly onRegisterSurfaceNav?: ((nav: SurfaceNav | null) => void) | undefined;
}

export function PaketsRoute({
  runtime,
  inventory,
  syncChip,
  onClose,
  onRegisterSurfaceNav,
}: PaketsRouteProps): React.JSX.Element {
  const { registerDiscardGuard, registerStepBack } = useRouteSurfaceNav(
    onClose,
    onRegisterSurfaceNav,
  );
  return (
    <InventoryRuntimeProvider runtime={inventory}>
      <SalesRuntimeProvider runtime={runtime}>
        <PaketsSurface
          chrome={{ syncChip, avatar: null }}
          onClose={onClose}
          onRegisterStepBack={registerStepBack}
          onRegisterDiscardGuard={registerDiscardGuard}
        />
      </SalesRuntimeProvider>
    </InventoryRuntimeProvider>
  );
}
