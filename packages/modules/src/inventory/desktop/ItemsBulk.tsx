// The PC's steps for many ticked items: which category to move them to (asking first when some
// would lose details there), and a yes before archiving them.
import { t } from '@bolusi/i18n';
import { Button, ChoiceList, ConfirmDialog, Dialog } from '@bolusi/ui-web';

import type { BulkRow } from '../../screen-kit/index.js';
import { QueryPanel } from '../../screen-kit/desktop/index.js';
import { ti } from '../i18n.js';
import type { useItemsBulk } from '../item-bulk.js';

type ItemsBulk = ReturnType<typeof useItemsBulk>;

const NONE = '';

export function MoveItemsDialog({
  many,
  items,
  onClose,
}: {
  readonly many: ItemsBulk;
  readonly items: readonly BulkRow[];
  readonly onClose: () => void;
}): React.JSX.Element {
  const { losing } = many;
  const count = items.length;
  if (losing !== null) {
    return (
      <ConfirmDialog
        open
        title={ti('inventory.many.moveAsk', {
          count,
          name: losing.target?.name ?? ti('inventory.list.noCategory'),
        })}
        message={ti('inventory.many.losing', {
          count: losing.count,
          name: losing.target?.name ?? ti('inventory.list.noCategory'),
        })}
        confirmLabel={ti('inventory.many.moveConfirm')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={many.confirmMove}
        onCancel={many.cancelMove}
        testId="inventory.desk.many.losing"
      />
    );
  }
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={ti('inventory.many.moveTitle', { count })}
      closeLabel={t('core.action.close')}
      size="sm"
      footer={<Button label={t('core.action.back')} onClick={onClose} />}
      testId="inventory.desk.many.move"
    >
      <QueryPanel query={many.categories} onRetry={many.retryCategories}>
        {(categories) => (
          <ChoiceList
            options={[
              ...categories.map((category) => ({ value: category.id, label: category.name })),
              { value: NONE, label: ti('inventory.list.noCategory') },
            ]}
            value={null}
            onChange={(value) => {
              const target = categories.find((category) => category.id === value) ?? null;
              many.pickMove(items, target);
              // A move that loses nothing runs at once; one that does stays open to ask.
            }}
            label={ti('inventory.many.moveTitle', { count })}
            testId="inventory.desk.many.move.list"
          />
        )}
      </QueryPanel>
    </Dialog>
  );
}

export function ArchiveItemsDialog({
  many,
  items,
  message,
  onClose,
}: {
  readonly many: ItemsBulk;
  readonly items: readonly BulkRow[];
  /** What the question says of them (`archiveManyMessage`). */
  readonly message: string;
  readonly onClose: () => void;
}): React.JSX.Element {
  return (
    <ConfirmDialog
      open
      title={ti('inventory.many.archiveTitle', { count: items.length })}
      message={message}
      confirmLabel={ti('inventory.action.archive')}
      cancelLabel={t('core.action.back')}
      closeLabel={t('core.action.close')}
      destructive
      onConfirm={() => {
        many.setArchived(items, true);
        onClose();
      }}
      onCancel={onClose}
      testId="inventory.desk.many.archive"
    />
  );
}
