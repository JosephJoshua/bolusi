/**
 * ClockRoute — Absen, opened from the account menu: hardware back closes a forgotten clock being
 * asked for first, and asks before what was typed there is lost.
 */
import { ClockScreen } from '@bolusi/modules/pay/screens';

import type { SurfaceNav } from '../../navigation/surface.js';
import { useRouteSurfaceNav } from '../../navigation/useRouteSurfaceNav.js';

export function ClockRoute({
  chrome,
  now,
  onClose,
  onRegisterSurfaceNav,
}: {
  readonly chrome: React.ComponentProps<typeof ClockScreen>['chrome'];
  readonly now: () => number;
  readonly onClose: () => void;
  readonly onRegisterSurfaceNav: (nav: SurfaceNav | null) => void;
}): React.JSX.Element {
  const { registerDiscardGuard, registerStepBack } = useRouteSurfaceNav(
    onClose,
    onRegisterSurfaceNav,
  );
  return (
    <ClockScreen
      chrome={chrome}
      now={now}
      onBack={onClose}
      onRegisterDiscardGuard={registerDiscardGuard}
      onRegisterStepBack={registerStepBack}
    />
  );
}
