/**
 * "Pembulatan tunai" opened from Settings: the step this store rounds a cash sale to. Like
 * `WarrantiesRoute` it binds the runtime provider and publishes the surface's leave to the shell,
 * so a step picked but not saved asks before it is dropped.
 */
import {
  SalesRuntimeProvider,
  CashRoundingSurface,
  type SalesRuntime,
} from '@bolusi/modules/sales/screens';
import type { ReactNode } from 'react';

import type { SurfaceNav } from '../../navigation/surface.js';
import { useRouteSurfaceNav } from '../../navigation/useRouteSurfaceNav.js';

export interface CashRoundingRouteProps {
  readonly runtime: SalesRuntime;
  readonly syncChip: ReactNode;
  readonly onClose: () => void;
  readonly onRegisterSurfaceNav?: ((nav: SurfaceNav | null) => void) | undefined;
}

export function CashRoundingRoute({
  runtime,
  syncChip,
  onClose,
  onRegisterSurfaceNav,
}: CashRoundingRouteProps): React.JSX.Element {
  const { registerDiscardGuard } = useRouteSurfaceNav(onClose, onRegisterSurfaceNav);
  return (
    <SalesRuntimeProvider runtime={runtime}>
      <CashRoundingSurface
        chrome={{ syncChip, avatar: null }}
        onClose={onClose}
        onRegisterDiscardGuard={registerDiscardGuard}
      />
    </SalesRuntimeProvider>
  );
}
