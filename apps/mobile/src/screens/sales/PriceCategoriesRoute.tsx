/**
 * "Kategori harga" opened from Settings: the business's price categories and their bon limits. Like
 * `PaymentMethodsRoute` it binds the runtime provider and publishes the surface's back/leave to the
 * shell, so a half-filled list asks before it is dropped.
 */
import {
  PriceCategoriesSurface,
  SalesRuntimeProvider,
  type SalesRuntime,
} from '@bolusi/modules/sales/screens';
import type { ReactNode } from 'react';

import type { SurfaceNav } from '../../navigation/surface.js';
import { useRouteSurfaceNav } from '../../navigation/useRouteSurfaceNav.js';

export interface PriceCategoriesRouteProps {
  readonly runtime: SalesRuntime;
  readonly syncChip: ReactNode;
  readonly onClose: () => void;
  readonly onRegisterSurfaceNav?: ((nav: SurfaceNav | null) => void) | undefined;
}

export function PriceCategoriesRoute({
  runtime,
  syncChip,
  onClose,
  onRegisterSurfaceNav,
}: PriceCategoriesRouteProps): React.JSX.Element {
  const { registerDiscardGuard, registerStepBack } = useRouteSurfaceNav(
    onClose,
    onRegisterSurfaceNav,
  );
  return (
    <SalesRuntimeProvider runtime={runtime}>
      <PriceCategoriesSurface
        chrome={{ syncChip, avatar: null }}
        onClose={onClose}
        onRegisterStepBack={registerStepBack}
        onRegisterDiscardGuard={registerDiscardGuard}
      />
    </SalesRuntimeProvider>
  );
}
