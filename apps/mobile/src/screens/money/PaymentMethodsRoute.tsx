/**
 * Kas settings opened from Settings: the store's payment methods (`paymentMethods` route), the
 * business's categories (`moneyCategories`), the store's monthly costs (`moneyRecurring`), and the owners' equipment and loans (`moneyBooks`)
 * opened from Kas. Like `PartsRoute` it binds the runtime provider and
 * publishes the surface's back/leave to the shell, so hardware back closes an open form first and a
 * half-filled one asks before it is dropped.
 */
import {
  BooksSurface,
  MoneyCategoriesSurface,
  MoneyRuntimeProvider,
  PaymentMethodsSurface,
  RecurringCostsSurface,
  TaxPaymentSurface,
  type MoneyRuntime,
  type TaxPaymentOpen,
} from '@bolusi/modules/money/screens';
import type { ReactNode } from 'react';

import type { SurfaceNav } from '../../navigation/surface.js';
import { useRouteSurfaceNav } from '../../navigation/useRouteSurfaceNav.js';

export interface PaymentMethodsRouteProps {
  readonly page: 'paymentMethods' | 'moneyCategories' | 'moneyRecurring' | 'moneyBooks';
  /** With `moneyBooks`: the PPh payment opened from Pajak, instead of the page. */
  readonly tax?: TaxPaymentOpen | null | undefined;
  readonly runtime: MoneyRuntime;
  /** The time worn-down equipment is read at (Peralatan dan pinjaman). */
  readonly now?: (() => number) | undefined;
  readonly syncChip: ReactNode;
  readonly onClose: () => void;
  readonly onRegisterSurfaceNav?: ((nav: SurfaceNav | null) => void) | undefined;
}

export function PaymentMethodsRoute({
  page,
  runtime,
  tax = null,
  now = Date.now,
  syncChip,
  onClose,
  onRegisterSurfaceNav,
}: PaymentMethodsRouteProps): React.JSX.Element {
  const { registerDiscardGuard, registerStepBack } = useRouteSurfaceNav(
    onClose,
    onRegisterSurfaceNav,
  );

  const surface = {
    chrome: { syncChip, avatar: null },
    onClose,
    onRegisterStepBack: registerStepBack,
    onRegisterDiscardGuard: registerDiscardGuard,
  };
  return (
    <MoneyRuntimeProvider runtime={runtime}>
      {page === 'paymentMethods' ? (
        <PaymentMethodsSurface {...surface} />
      ) : page === 'moneyCategories' ? (
        <MoneyCategoriesSurface {...surface} />
      ) : page === 'moneyRecurring' ? (
        <RecurringCostsSurface {...surface} />
      ) : tax !== null ? (
        <TaxPaymentSurface {...surface} open={tax} />
      ) : (
        <BooksSurface {...surface} now={now} />
      )}
    </MoneyRuntimeProvider>
  );
}
