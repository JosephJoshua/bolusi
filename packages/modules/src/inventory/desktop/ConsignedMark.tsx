// "Titip jual" with its icon, on a row of an item that is a supplier's goods: in Barang, at the
// counter's search, in Cek harga. One mark everywhere, so it reads the same.
import { Handshake } from 'lucide-react';

import { ti } from '../i18n.js';

export function ConsignedMark({
  testId,
}: {
  readonly testId?: string | undefined;
}): React.JSX.Element {
  return (
    <span className="flex items-center gap-1 text-small font-medium text-info" data-testid={testId}>
      <Handshake aria-hidden className="size-3.5 shrink-0" />
      {ti('inventory.consignment.label')}
    </span>
  );
}
