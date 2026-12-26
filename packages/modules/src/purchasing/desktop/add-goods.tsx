// Terima barang on the PC: finds a part the supplier sent that was never ordered on the parts list,
// or adds it to the list, for a nota line or by hand.
import { t } from '@bolusi/i18n';
import { Dialog } from '@bolusi/ui-web';
import { useState } from 'react';

import { INVENTORY_PERMISSION } from '../../inventory/constants.js';
import { PartDialog } from '../../inventory/desktop/dialogs.js';
import { PartSearch } from '../../inventory/desktop/PartSearch.js';
import { useInventoryRuntime } from '../../inventory/runtime.js';
import { tp } from '../i18n.js';
import type { Goods } from '../receive-form.js';

export function AddGoodsDialog({
  text,
  picked,
  onPick,
  onClose,
  testId,
}: {
  /** The nota's words for it; empty by hand. */
  readonly text: string;
  readonly picked: ReadonlySet<string>;
  readonly onPick: (item: Goods) => void;
  readonly onClose: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const addsParts = useInventoryRuntime().hasPermission(INVENTORY_PERMISSION.manageItems);
  const [adding, setAdding] = useState<string | null>(null);
  if (adding !== null) {
    return (
      <PartDialog
        name={adding}
        arriving
        onClose={() => setAdding(null)}
        onDone={(id, name) => onPick({ id, name })}
      />
    );
  }
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tp('purchasing.receive.addOther')}
      description={text === '' ? undefined : tp('purchasing.receive.nota.lineOnNota', { text })}
      closeLabel={t('core.action.close')}
      size="md"
      testId={testId}
    >
      <PartSearch
        owner="own"
        label={tp('purchasing.form.addPart')}
        start={text}
        picked={picked}
        onPick={onPick}
        onAddNew={addsParts ? setAdding : undefined}
        testId={`${testId}.part`}
      />
    </Dialog>
  );
}
