// A cancel asked of an owner or Manajer and still waiting, or turned down: a banner over the
// dialog or the sale.
import { Banner } from '@bolusi/ui-web';

import { tsales } from '../i18n.js';
import type { SaleCancel } from '../sale-cancel.js';

export function CancelStatus({
  cancel,
  testId,
}: {
  readonly cancel: SaleCancel;
  readonly testId: string;
}): React.JSX.Element | null {
  if (cancel.status === 'waiting') {
    return (
      <div data-testid={testId}>
        <Banner tone="info" message={tsales('sales.cancel.waiting')} />
      </div>
    );
  }
  if (cancel.status !== 'rejected') return null;
  return (
    <div data-testid={testId}>
      <Banner
        tone="warning"
        message={
          cancel.note === null
            ? tsales('sales.cancel.rejectedNoNote')
            : tsales('sales.cancel.rejected', { note: cancel.note })
        }
      />
    </div>
  );
}
