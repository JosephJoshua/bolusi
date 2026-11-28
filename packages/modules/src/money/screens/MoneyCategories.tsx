/**
 * Kategori kas: the business's categories of store costs ("Biaya toko") and of other money in
 * ("Uang masuk lain"), which the main owner keeps for every store. A category is switched off
 * rather than deleted, so past records keep its name; "Lainnya" is always offered besides the list.
 * The list and form state are shared with the PC (category-settings.tsx).
 */
import {
  ListRow,
  Rows,
  SwitchRow,
  Text,
  TextButton,
  TextInput,
  color,
  space,
  type,
} from '@bolusi/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { DiscardGuard, StepBack } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { FlowScreen, Section, type ScreenChrome } from '../../screen-kit/screens/views.js';

import type { MoneyCategory } from '../categories.js';
import { categoryRows, useCategoryForm, useMoneyCategories } from '../category-settings.js';
import { CATEGORY_KINDS, MAX_CATEGORY_NAME, type CategoryKind } from '../constants.js';
import { tm } from '../i18n.js';
import type { MoneyCategoryLists } from '../queries.js';

const KIND_TITLE = {
  expense: 'money.categories.expense',
  income: 'money.categories.income',
} as const;

type CategoriesView =
  | { readonly kind: 'list' }
  | { readonly kind: 'form'; readonly list: CategoryKind; readonly item?: MoneyCategory };

export interface MoneyCategoriesSurfaceProps {
  readonly chrome: ScreenChrome;
  readonly onClose: () => void;
  /** Back inside the surface: closes the form first. */
  readonly onRegisterStepBack?: ((back: StepBack | null) => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

export function MoneyCategoriesSurface({
  chrome,
  onClose,
  onRegisterStepBack,
  onRegisterDiscardGuard,
}: MoneyCategoriesSurfaceProps): React.JSX.Element {
  const lists = useMoneyCategories();
  const [view, setView] = useState<CategoriesView>({ kind: 'list' });
  const [notice, setNotice] = useState<string | null>(null);
  const guardRef = useRef<DiscardGuard | null>(null);
  const registerGuard = useCallback(
    (guard: DiscardGuard | null): void => {
      guardRef.current = guard;
      onRegisterDiscardGuard?.(guard);
    },
    [onRegisterDiscardGuard],
  );

  const back = useCallback((): boolean => {
    if (view.kind === 'list') return false;
    const guard = guardRef.current;
    if (guard === null) setView({ kind: 'list' });
    else guard(() => setView({ kind: 'list' }));
    return true;
  }, [view]);

  useEffect(() => {
    onRegisterStepBack?.(back);
    return () => onRegisterStepBack?.(null);
  }, [back, onRegisterStepBack]);

  if (view.kind === 'form') {
    return (
      <CategoryForm
        chrome={chrome}
        kind={view.list}
        item={view.item}
        lists={lists}
        onDone={(saved) => {
          setNotice(saved);
          setView({ kind: 'list' });
        }}
        onCancel={() => setView({ kind: 'list' })}
        onRegisterDiscardGuard={registerGuard}
      />
    );
  }
  const open = (list: CategoryKind, item?: MoneyCategory): void => {
    setNotice(null);
    setView(item === undefined ? { kind: 'form', list } : { kind: 'form', list, item });
  };
  const testID = 'money.categories';
  return (
    <FlowScreen
      chrome={chrome}
      title={tm('money.categories.title')}
      onBack={onClose}
      notice={notice}
      onClearNotice={() => setNotice(null)}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      {CATEGORY_KINDS.map((kind, index) => (
        <Section
          key={kind}
          first={index === 0}
          title={tm(KIND_TITLE[kind])}
          action={
            <TextButton
              label={tm('money.categories.add')}
              onPress={() => open(kind)}
              testID={`${testID}.${kind}.add`}
            />
          }
          testID={`${testID}.${kind}`}
        >
          <View style={styles.list}>
            <Rows>
              {categoryRows(kind, lists).map(({ item, name }) => (
                <ListRow
                  key={item.id}
                  primaryText={name}
                  secondaryText={item.active ? undefined : tm('money.methods.inactive')}
                  showChevron
                  onPress={() => open(kind, item)}
                  testID={`${testID}.${kind}.row.${item.id}`}
                />
              ))}
            </Rows>
          </View>
        </Section>
      ))}
      <Text style={styles.hint}>{tm('money.categories.otherHint')}</Text>
    </FlowScreen>
  );
}

interface CategoryFormProps {
  readonly chrome: ScreenChrome;
  readonly kind: CategoryKind;
  /** The category being edited; absent to add one. */
  readonly item?: MoneyCategory | undefined;
  readonly lists: MoneyCategoryLists;
  readonly onDone: (notice: string) => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

function CategoryForm({
  chrome,
  kind,
  item,
  lists,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
}: CategoryFormProps): React.JSX.Element {
  const form = useCategoryForm(kind, item, lists);
  const testID = 'money.categoryForm';
  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: {
      title: tm('money.discard.title'),
      message: tm('money.discard.message'),
      confirm: tm('money.discard.confirm'),
      keep: tm('money.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });
  return (
    <FlowScreen
      chrome={chrome}
      title={tm(item === undefined ? 'money.categories.addTitle' : 'money.categories.editTitle')}
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      primaryLabel={tm('money.methods.save')}
      onPrimary={() => form.save(onDone, onCancel)}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <View style={styles.groups}>
        <Text style={styles.kind}>{tm(KIND_TITLE[kind])}</Text>
        <TextInput
          label={tm('money.methods.name')}
          placeholder={tm('money.categories.namePlaceholder')}
          value={form.name}
          onChangeText={form.setName}
          maxLength={MAX_CATEGORY_NAME}
          errorMessage={form.nameError ?? undefined}
          testID={`${testID}.name`}
        />
        {item === undefined ? null : (
          <SwitchRow
            label={tm('money.methods.active')}
            caption={tm('money.categories.activeCaption')}
            value={form.active}
            onValueChange={form.setActive}
            testID={`${testID}.active`}
          />
        )}
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  list: { marginHorizontal: -space.lg },
  groups: { gap: space.lg },
  kind: { ...type.caption, color: color.textMuted },
  hint: { ...type.bodySm, color: color.textMuted, marginTop: space.lg },
});
