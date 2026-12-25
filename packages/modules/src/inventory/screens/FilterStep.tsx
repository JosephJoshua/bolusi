/**
 * FilterStep — narrow the items list beyond its category chips: by stock, by the values of the
 * category's fields (Kualitas: Original), and by tags. The choices are the values items actually
 * carry, most used first, so a filter never offers something that finds nothing. The phones a
 * part fits are left to search, which already matches them typo and all.
 */
import { ChoiceChips, SegmentedControl, Text, TextButton, color, space, type } from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { SortChoice } from '../../screen-kit/screens/list-tools.js';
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
    ...(categories.status === 'ready' ? categories.data : []).map((category) => ({
      id: category.id,
      label: category.name,
    })),
    { id: NO_CATEGORY, label: ti('inventory.list.noCategory') },
  ];
  const categoryLabel = categoryOptions.find((option) => option.id === draft.categoryId)?.label;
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
        <ChoiceChips
          label={ti('inventory.filterStep.category')}
          labelAction={
            onManageCategories === undefined ? undefined : (
              <TextButton
                label={ti('inventory.list.manageCategories')}
                icon="settings"
                edge="end"
                onPress={onManageCategories}
                testID={`${testID}.categories`}
              />
            )
          }
          options={categoryOptions.map((option) => option.label)}
          value={categoryLabel === undefined ? [] : [categoryLabel]}
          onChange={(picked) => {
            const id = categoryOptions.find((option) => option.label === picked[0])?.id ?? null;
            // Field values belong to a category's fields, so they go with it.
            setDraft((current) => ({ ...current, categoryId: id, values: {} }));
          }}
          wrap
          testID={`${testID}.category`}
        />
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
            size="compact"
            testID={`${testID}.stock`}
          />
        </View>
        <View>
          <Text style={styles.label}>{ti('inventory.filterStep.owner')}</Text>
          <SegmentedControl
            options={[
              { value: ALL_OWNERS, label: ti('inventory.filter.allGoods') },
              ...GOODS_OWNERS.map((value) => ({ value, label: ti(GOODS_OWNER_KEY[value]) })),
            ]}
            value={draft.owner ?? ALL_OWNERS}
            onChange={(owner) =>
              setDraft((current) => ({ ...current, owner: owner === ALL_OWNERS ? null : owner }))
            }
            size="compact"
            testID={`${testID}.owner`}
          />
        </View>
        {fields.map(({ field, values: inUse }) => (
          <ChoiceChips
            key={field.id}
            label={field.label}
            options={inUse}
            value={draft.values[field.id] ?? []}
            onChange={(values) =>
              setDraft((current) => ({
                ...current,
                values: { ...current.values, [field.id]: values },
              }))
            }
            multiple
            wrap
            testID={`${testID}.field.${field.id}`}
          />
        ))}
        {tags.length === 0 ? null : (
          <ChoiceChips
            label={ti('inventory.filterStep.tags')}
            options={tags}
            value={draft.tags}
            onChange={(next) => setDraft((current) => ({ ...current, tags: next }))}
            multiple
            wrap
            testID={`${testID}.tags`}
          />
        )}
      </View>
    </FlowScreen>
  );
}

/** The "Pemilik" choice that narrows nothing. */
const ALL_OWNERS = 'all' as const;

const styles = StyleSheet.create({
  groups: { gap: space.lg },
  label: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
});
