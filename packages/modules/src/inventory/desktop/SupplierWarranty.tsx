// "Garansi supplier" on a part's pane: the part's own warranty days, which win over its supplier's,
// for whoever buys. The row shows them with its change at the edge; the dialog changes them.
import { Button, TextField } from '@bolusi/ui-web';

import {
  ITEM_WARRANTY_MAX,
  useItemWarranty,
  useItemWarrantyForm,
} from '../../purchasing/claims/item-warranty.js';
import { TaskDialog } from '../../screen-kit/desktop/index.js';
import { ti } from '../i18n.js';
import { discardCopy } from './dialogs.js';

/** Drawn only for whoever buys (`useSetsItemWarranty`): the read is theirs alone. */
export function SupplierWarrantyRow({
  itemId,
  editable,
  onEdit,
}: {
  readonly itemId: string;
  readonly editable: boolean;
  /** Opens the dialog with the days as they are now. */
  readonly onEdit: (days: number | null) => void;
}): React.JSX.Element | null {
  const query = useItemWarranty(itemId);
  if (query.status !== 'ready') return null;
  const days = query.data;
  const testId = 'inventory.desk.part.supplierWarranty';
  return (
    <div className="flex items-start justify-between gap-3" data-testid={testId}>
      <div className="min-w-0">
        <p className="tabular text-body text-text">
          {days === null
            ? ti('inventory.supplierWarranty.follows')
            : ti('inventory.supplierWarranty.days', { count: days })}
        </p>
        <p className="text-small text-text-muted">{ti('inventory.supplierWarranty.label')}</p>
      </div>
      {editable ? (
        <Button
          label={ti('inventory.supplierWarranty.edit')}
          variant="text"
          onClick={() => onEdit(days)}
          data-testid={`${testId}.edit`}
        />
      ) : null}
    </div>
  );
}

export function SupplierWarrantyDialog({
  itemId,
  name,
  days,
  onClose,
  onDone,
}: {
  readonly itemId: string;
  readonly name: string;
  readonly days: number | null;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useItemWarrantyForm(itemId, days, onDone);
  const testId = 'inventory.desk.supplierWarranty';
  return (
    <TaskDialog
      title={ti('inventory.supplierWarranty.label')}
      description={name}
      runner={form.runner}
      dirty={form.text !== (days === null ? '' : String(days))}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.supplierWarranty.save')}
      onSubmit={form.save}
      submitDisabled={form.invalid}
      size="sm"
      testId={testId}
    >
      <TextField
        label={ti('inventory.supplierWarranty.label')}
        hint={ti('inventory.supplierWarranty.hint')}
        value={form.text}
        onChange={(event) => form.setText(event.target.value)}
        inputMode="numeric"
        placeholder={ti('inventory.supplierWarranty.follows')}
        suffix={ti('inventory.supplierWarranty.unit')}
        autoFocus
        error={
          form.invalid
            ? ti('inventory.supplierWarranty.tooLong', { max: ITEM_WARRANTY_MAX })
            : undefined
        }
        data-testid={`${testId}.value`}
      />
    </TaskDialog>
  );
}
