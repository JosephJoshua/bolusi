/**
 * Kas settings opened from Settings: the store's payment methods (`paymentMethods` route) and the
 * business's categories (`moneyCategories`). Like `PartsRoute` it binds the runtime provider and
 * publishes the surface's back/leave to the shell, so hardware back closes an open form first and a
 * half-filled one asks before it is dropped.
 */
import {
  MoneyCategoriesSurface,
  MoneyRuntimeProvider,
  PaymentMethodsSurface,
  type MoneyRuntime,
} from '@bolusi/modules/money/screens';
import type { ReactNode } from 'react';

import type { SurfaceNav } from '../../navigation/surface.js';
import { useRouteSurfaceNav } from '../../navigation/useRouteSurfaceNav.js';

export interface PaymentMethodsRouteProps {
  readonly page: 'paymentMethods' | 'moneyCategories';
  readonly runtime: MoneyRuntime;
  readonly syncChip: ReactNode;
  readonly onClose: () => void;
  readonly onRegisterSurfaceNav?: ((nav: SurfaceNav | null) => void) | undefined;
}

export function PaymentMethodsRoute({
  page,
  runtime,
  syncChip,
  onClose,
  onRegisterSurfaceNav,
}: PaymentMethodsRouteProps): React.JSX.Element {
  const { registerDiscardGuard, registerStepBack } = useRouteSurfaceNav(
    onClose,
    onRegisterSurfaceNav,
  );

  const Surface = page === 'paymentMethods' ? PaymentMethodsSurface : MoneyCategoriesSurface;
  return (
    <MoneyRuntimeProvider runtime={runtime}>
      <Surface
        chrome={{ syncChip, avatar: null }}
        onClose={onClose}
        onRegisterStepBack={registerStepBack}
        onRegisterDiscardGuard={registerDiscardGuard}
      />
    </MoneyRuntimeProvider>
  );
}
