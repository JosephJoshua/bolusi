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
  missing = false,
  testId,
}: {
  readonly value: RusakCause | null;
  readonly onChange: (cause: RusakCause) => void;
  /** A save was tried with no cause picked: say so under the tiles. */
  readonly missing?: boolean | undefined;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1">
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
      {missing ? (
        <p role="alert" className="text-small text-danger" data-testid={`${testId}.missing`}>
          {ti('inventory.rusak.causeHint')}
        </p>
      ) : null}
    </div>
  );
}
