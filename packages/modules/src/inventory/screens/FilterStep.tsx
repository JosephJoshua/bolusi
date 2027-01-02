/**
 * FilterStep — narrow the items list beyond its category chips: by stock, by the values of the
 * category's fields (Kualitas: Original), and by tags. The choices are the values items actually
 * carry, most used first, so a filter never offers something that finds nothing. The phones a
 * part fits are left to search, which already matches them typo and all.
 */
import { InlineAction, SegmentedControl, Text, TextButton, color, space, type } from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { FacetChips, SortChoice } from '../../screen-kit/screens/list-tools.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { ti } from '../i18n.js';
import {
  NO_FILTER,
  PHONE_SORTS,
  SORT_KEY,
  GOODS_OWNERS,
  GOODS_OWNER_KEY,
  STOCK_VIEW_KEY,
  stockViews,
  useFilterChoices,
  type ListFilter,
} from '../list-filter.js';
import { NO_CATEGORY, type CategoryRow } from '../queries.js';
import { useInventoryQuery, useInventoryRuntime } from '../runtime.js';

export interface FilterStepProps {
  readonly chrome: ScreenChrome;
  readonly filter: ListFilter;
  readonly onApply: (filter: ListFilter) => void;
  readonly onCancel: () => void;
  /** Set up the categories the list is narrowed by; for whoever may. */
  readonly onManageCategories?: (() => void) | undefined;
  readonly testID?: string | undefined;
}

export function FilterStep({
  chrome,
  filter,
  onApply,
  onCancel,
  onManageCategories,
  testID = 'inventory.filterStep',
}: FilterStepProps): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const [draft, setDraft] = useState<ListFilter>(filter);
  // The fields offered are the picked category's, so they follow the draft's category.
  const { fields, tags } = useFilterChoices(draft.categoryId);
  const categories = useInventoryQuery<readonly CategoryRow[]>(
    async (rt) => (await rt.query('listCategories', {})).rows,
    'listCategories',
  );
  const categoryOptions = [
    { value: ALL, label: ti('inventory.list.allCategories') },
    ...(categories.status === 'ready' ? categories.data : []).map((category) => ({
      value: category.id,
      label: category.name,
    })),
    { value: NO_CATEGORY, label: ti('inventory.list.noCategory') },
  ];
  const stocks = stockViews(runtime.hasPermission);
  // Only those who sort out stock below zero see its count.
  const counts = useInventoryQuery(
    async (rt) =>
      stocks.includes('belowZero')
        ? ((await rt.query('countBelowZero', {})).rows[0]?.count ?? 0)
        : 0,
    'countBelowZero',
  );
  const belowZero = counts.status === 'ready' ? counts.data : 0;

  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.filterStep.title')}
      dirty={false}
      onBack={onCancel}
      primaryLabel={ti('inventory.filterStep.show')}
      onPrimary={() => onApply(draft)}
      secondary={{
        label: ti('inventory.filterStep.clear'),
        onPress: () => onApply(NO_FILTER),
        testID: `${testID}.clear`,
      }}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <View style={styles.groups}>
        <SortChoice
          options={PHONE_SORTS.map((value) => ({ value, label: ti(SORT_KEY[value]) }))}
          value={draft.sort ?? 'name.asc'}
          onChange={(sort) => setDraft((current) => ({ ...current, sort }))}
          testID={`${testID}.sort`}
        />
        <View>
          <InlineAction
            action={
              onManageCategories === undefined ? null : (
                <TextButton
                  label={ti('inventory.list.manageCategories')}
                  icon="settings"
                  edge="end"
                  onPress={onManageCategories}
                  testID={`${testID}.categories`}
                />
              )
            }
          >
            <Text style={styles.label}>{ti('inventory.filterStep.category')}</Text>
          </InlineAction>
          <SegmentedControl
            options={categoryOptions}
            value={draft.categoryId ?? ALL}
            onChange={(id) =>
              // Field values belong to a category's fields, so they go with it.
              setDraft((current) => ({
                ...current,
                categoryId: id === ALL ? null : id,
                values: {},
              }))
            }
            size="long"
            testID={`${testID}.category`}
          />
        </View>
        <View>
          <Text style={styles.label}>{ti('inventory.filterStep.stock')}</Text>
          <SegmentedControl
            options={stocks.map((value) => ({
              value,
              label: ti(STOCK_VIEW_KEY[value]),
              ...(value === 'belowZero' && belowZero > 0 ? { count: belowZero } : {}),
            }))}
            value={draft.stock}
            onChange={(stock) => setDraft((current) => ({ ...current, stock }))}
            size="long"
            testID={`${testID}.stock`}
          />
        </View>
        <View>
          <Text style={styles.label}>{ti('inventory.filterStep.owner')}</Text>
          <SegmentedControl
            options={[
              { value: ALL, label: ti('inventory.filter.allGoods') },
              ...GOODS_OWNERS.map((value) => ({ value, label: ti(GOODS_OWNER_KEY[value]) })),
            ]}
            value={draft.owner ?? ALL}
            onChange={(owner) =>
              setDraft((current) => ({ ...current, owner: owner === ALL ? null : owner }))
            }
            testID={`${testID}.owner`}
          />
        </View>
        {fields.map(({ field, values: inUse }) => (
          <FacetChips
            key={field.id}
            label={field.label}
            options={inUse.map(asOption)}
            value={draft.values[field.id] ?? []}
            onChange={(values) =>
              setDraft((current) => ({
                ...current,
                values: { ...current.values, [field.id]: values },
              }))
            }
            testID={`${testID}.field.${field.id}`}
          />
        ))}
        {tags.length === 0 ? null : (
          <FacetChips
            label={ti('inventory.filterStep.tags')}
            options={tags.map(asOption)}
            value={draft.tags}
            onChange={(next) => setDraft((current) => ({ ...current, tags: next }))}
            testID={`${testID}.tags`}
          />
        )}
      </View>
    </FlowScreen>
  );
}

/** The choice that narrows nothing. */
const ALL = 'all' as const;

const asOption = (value: string) => ({ value, label: value });

const styles = StyleSheet.create({
  groups: { gap: space.lg },
  label: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
});
