// "Penyebab rusak": why parts going into Rusak broke, asked wherever they go in. A supplier's fault
// can be claimed back; the store's own cannot, and the tile says so before anything is saved.
import { IconChoice } from '@bolusi/ui-web';
import { Store, Truck } from 'lucide-react';

import { RUSAK_CAUSES, type RusakCause } from '../constants.js';
import { ti } from '../i18n.js';

const ICON = { supplier: Truck, store: Store } as const;

export function RusakCausePicker({
  value,
  onChange,
  testId,
}: {
  readonly value: RusakCause | null;
  readonly onChange: (cause: RusakCause) => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <IconChoice
      label={ti('inventory.rusak.causeLabel')}
      options={RUSAK_CAUSES.map((cause) => ({
        value: cause,
        icon: ICON[cause],
        label: ti(
          cause === 'supplier' ? 'inventory.rusak.causeSupplier' : 'inventory.rusak.causeStore',
        ),
        hint: ti(
          cause === 'supplier'
            ? 'inventory.rusak.causeSupplierHint'
            : 'inventory.rusak.causeStoreHint',
        ),
      }))}
      value={value}
      onChange={onChange}
      testId={testId}
    />
  );
}
