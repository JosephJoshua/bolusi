/**
 * "Garansi" opened from Settings: each item category's warranty days. Like `PriceCategoriesRoute`
 * it binds the runtime provider and publishes the surface's leave to the shell, so changed days
 * ask before they are dropped.
 */
import {
  SalesRuntimeProvider,
  WarrantiesSurface,
  type SalesRuntime,
} from '@bolusi/modules/sales/screens';
import type { ReactNode } from 'react';

import type { SurfaceNav } from '../../navigation/surface.js';
import { useRouteSurfaceNav } from '../../navigation/useRouteSurfaceNav.js';

export interface WarrantiesRouteProps {
  readonly runtime: SalesRuntime;
  readonly syncChip: ReactNode;
  readonly onClose: () => void;
  readonly onRegisterSurfaceNav?: ((nav: SurfaceNav | null) => void) | undefined;
}

export function WarrantiesRoute({
  runtime,
  syncChip,
  onClose,
  onRegisterSurfaceNav,
}: WarrantiesRouteProps): React.JSX.Element {
  const { registerDiscardGuard } = useRouteSurfaceNav(onClose, onRegisterSurfaceNav);
  return (
    <SalesRuntimeProvider runtime={runtime}>
      <WarrantiesSurface
        chrome={{ syncChip, avatar: null }}
        onClose={onClose}
        onRegisterDiscardGuard={registerDiscardGuard}
      />
    </SalesRuntimeProvider>
  );
}
