// A cancel or a return asked of an owner or Manajer and still waiting, or turned down: a banner
// over the dialog or the sale.
import { Banner } from '@bolusi/ui-web';

import { tsales } from '../i18n.js';
import type { SaleCancel } from '../sale-cancel.js';
import type { SaleReturn } from '../sale-return.js';

function AskStatus({
  status,
  note,
  copy,
  testId,
}: {
  readonly status: string;
  readonly note: string | null;
  readonly copy: {
    readonly waiting: string;
    readonly rejected: (note: string) => string;
    readonly rejectedNoNote: string;
  };
  readonly testId: string;
}): React.JSX.Element | null {
  if (status === 'waiting') {
    return (
      <div data-testid={testId}>
        <Banner tone="info" message={copy.waiting} />
      </div>
    );
  }
  if (status !== 'rejected') return null;
  return (
    <div data-testid={testId}>
      <Banner tone="warning" message={note === null ? copy.rejectedNoNote : copy.rejected(note)} />
    </div>
  );
}

export function CancelStatus({
  cancel,
  testId,
}: {
  readonly cancel: SaleCancel;
  readonly testId: string;
}): React.JSX.Element | null {
  return (
    <AskStatus
      status={cancel.status}
      note={cancel.note}
      copy={{
        waiting: tsales('sales.cancel.waiting'),
        rejected: (note) => tsales('sales.cancel.rejected', { note }),
        rejectedNoNote: tsales('sales.cancel.rejectedNoNote'),
      }}
      testId={testId}
    />
  );
}

export function ReturnStatus({
  sale,
  testId,
}: {
  readonly sale: SaleReturn;
  readonly testId: string;
}): React.JSX.Element | null {
  return (
    <AskStatus
      status={sale.status}
      note={sale.note}
      copy={{
        waiting: tsales('sales.return.waiting'),
        rejected: (note) => tsales('sales.return.rejected', { note }),
        rejectedNoNote: tsales('sales.return.rejectedNoNote'),
      }}
      testId={testId}
    />
  );
}
