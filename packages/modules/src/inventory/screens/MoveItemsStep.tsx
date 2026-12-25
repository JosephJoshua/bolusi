// The phone's step for moving many ticked items to one category, asking first when some would lose
// details the new category has no field for.
import { t } from '@bolusi/i18n';
import { ConfirmSheet, ListRow, Rows } from '@bolusi/ui';

import { FlowScreen, QueryView, type ScreenChrome } from '../../screen-kit/screens/views.js';
import type { BulkRow } from '../../screen-kit/index.js';
import { ti } from '../i18n.js';
import type { useItemsBulk } from '../item-bulk.js';

export function MoveItemsStep({
  chrome,
  many,
  items,
  onCancel,
  testID = 'inventory.many.move',
}: {
  readonly chrome: ScreenChrome;
  readonly many: ReturnType<typeof useItemsBulk>;
  readonly items: readonly BulkRow[];
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  const { losing } = many;
  const count = items.length;
  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.many.moveTitle', { count })}
      dirty={false}
      onBack={onCancel}
      busy={many.bulk.busy}
      // A refused item is said on the list, item by item, never here.
      errorCode={null}
      onClearError={() => undefined}
      overlay={
        losing === null ? undefined : (
          <ConfirmSheet
            title={ti('inventory.many.moveAsk', {
              count,
              name: losing.target?.name ?? ti('inventory.list.noCategory'),
            })}
            message={ti('inventory.many.losing', {
              count: losing.count,
              name: losing.target?.name ?? ti('inventory.list.noCategory'),
            })}
            confirmLabel={ti('inventory.many.moveConfirm')}
            tone="destructive"
            onConfirm={many.confirmMove}
            cancelLabel={t('core.action.back')}
            onCancel={many.cancelMove}
            testID={`${testID}.losing`}
          />
        )
      }
      testID={testID}
    >
      <QueryView
        query={many.categories}
        onBack={onCancel}
        onRetry={many.retryCategories}
        testID={`${testID}.list`}
      >
        {(categories) => (
          <Rows>
            {[...categories, null].map((category) => (
              <ListRow
                key={category?.id ?? 'none'}
                primaryText={category?.name ?? ti('inventory.list.noCategory')}
                onPress={() => many.pickMove(items, category)}
                testID={`${testID}.row.${category?.id ?? 'none'}`}
              />
            ))}
          </Rows>
        )}
      </QueryView>
    </FlowScreen>
  );
}
