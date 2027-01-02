/**
 * Kategori harga on the phone: the business's price categories, one row each with its bon limit,
 * which the main owner keeps for every store. A row opens its own step to rename it, change its
 * limit or remove it; each is saved at once (category-settings.tsx, shared with the PC). Under them,
 * how far under Umum each other category buys, by item category (PriceRulesStep).
 */
import { t } from '@bolusi/i18n';
import {
  ConfirmSheet,
  ListRow,
  Text,
  Rows,
  TextButton,
  TextInput,
  color,
  numeric,
  space,
  type,
} from '@bolusi/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useDoneNote, type DiscardGuard, type StepBack } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import {
  FlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import { acceptsRupiahText, groupedRupiah } from '../../shared/rupiah.js';

import {
  bonLimitText,
  canAddCategory,
  categoryEffect,
  categoryName,
  usePriceCategories,
  usePriceCategoryEdit,
} from '../category-settings.js';
import { MAX_BON_LIMIT, MAX_CATEGORY_NAME } from '../constants.js';
import { tsales } from '../i18n.js';
import { managesPriceRules, rulesSummary, usePriceRules } from '../price-rules.js';
import type { PriceCategoryRow } from '../queries.js';
import { useSalesRuntime } from '../runtime.js';
import { PriceRulesStep } from './PriceRulesStep.js';

export interface PriceCategoriesSurfaceProps {
  readonly chrome: ScreenChrome;
  readonly onClose: () => void;
  readonly onRegisterStepBack?: ((back: StepBack | null) => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

type CategoriesView =
  | { readonly kind: 'list' }
  | { readonly kind: 'edit'; readonly row: PriceCategoryRow | null }
  | { readonly kind: 'rules'; readonly row: PriceCategoryRow };

export function PriceCategoriesSurface({
  chrome,
  onClose,
  onRegisterStepBack,
  onRegisterDiscardGuard,
}: PriceCategoriesSurfaceProps): React.JSX.Element {
  const [retry, setRetry] = useState(0);
  const saved = usePriceCategories(retry);
  const rules = usePriceRules(retry);
  const setsRules = managesPriceRules(useSalesRuntime());
  const [view, setView] = useState<CategoriesView>({ kind: 'list' });
  const { note: notice, say: setNotice } = useDoneNote();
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

  const testID = 'sales.categories';
  if (saved.status === 'ready' && view.kind === 'edit') {
    return (
      <CategoryStep
        chrome={chrome}
        saved={saved.data}
        row={view.row}
        onDone={(said) => {
          setNotice(said);
          setView({ kind: 'list' });
        }}
        onCancel={() => setView({ kind: 'list' })}
        onRegisterDiscardGuard={registerGuard}
      />
    );
  }
  if (rules.status === 'ready' && view.kind === 'rules') {
    return (
      <PriceRulesStep
        chrome={chrome}
        category={view.row}
        rows={rules.data}
        onDone={(said) => {
          setNotice(said);
          setView({ kind: 'list' });
        }}
        onCancel={() => setView({ kind: 'list' })}
        onRegisterDiscardGuard={registerGuard}
      />
    );
  }
  const open = (row: PriceCategoryRow | null): void => {
    setNotice(null);
    setView({ kind: 'edit', row });
  };
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.categories.title')}
      help={tsales('sales.categories.intro')}
      dirty={false}
      onBack={onClose}
      notice={notice}
      onClearNotice={() => setNotice(null)}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <QueryView
        query={saved}
        onBack={onClose}
        onRetry={() => setRetry((n) => n + 1)}
        testID={`${testID}.query`}
      >
        {(rows) => (
          <>
            <Section
              first
              title={tsales('sales.categories.list')}
              action={
                canAddCategory(rows) ? (
                  <TextButton
                    label={tsales('sales.categories.add')}
                    icon="add"
                    onPress={() => open(null)}
                    testID={`${testID}.add`}
                  />
                ) : undefined
              }
            >
              <View style={styles.list}>
                <Rows>
                  {rows.map((row) => (
                    <ListRow
                      key={row.id}
                      primaryText={categoryName(row)}
                      secondaryText={categoryEffect(row) ?? undefined}
                      amountTrails={categoryEffect(row) !== null}
                      trailing={
                        <View style={styles.limit}>
                          <Text
                            style={row.bonLimit === 0 ? styles.noBon : styles.bon}
                            testID={`${testID}.row.${row.id}.bon`}
                          >
                            {bonLimitText(row.bonLimit)}
                          </Text>
                          {row.bonLimit === 0 ? null : (
                            <Text style={styles.limitLabel}>{tsales('sales.categories.bon')}</Text>
                          )}
                        </View>
                      }
                      onPress={() => open(row)}
                      testID={`${testID}.row.${row.id}`}
                    />
                  ))}
                </Rows>
              </View>
            </Section>
            {setsRules && rows.length > 1 && rules.status === 'ready' && rules.data.length > 0 ? (
              <Section title={tsales('sales.rules.section')} note={tsales('sales.rules.note')}>
                <View style={styles.list}>
                  <Rows>
                    {rows
                      .filter((row) => !row.isUmum)
                      .map((row) => {
                        const rule = rulesSummary(rules.data, row.id);
                        return (
                          <ListRow
                            key={row.id}
                            primaryText={categoryName(row)}
                            item
                            secondaryText={rule?.reach}
                            trailing={
                              <Text style={rule === null ? styles.noBon : styles.bon}>
                                {rule?.value ?? tsales('sales.rules.none')}
                              </Text>
                            }
                            onPress={() => {
                              setNotice(null);
                              setView({ kind: 'rules', row });
                            }}
                            testID={`${testID}.rules.${row.id}`}
                          />
                        );
                      })}
                  </Rows>
                </View>
              </Section>
            ) : null}
          </>
        )}
      </QueryView>
    </FlowScreen>
  );
}

function CategoryStep({
  chrome,
  saved,
  row,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
}: {
  readonly chrome: ScreenChrome;
  readonly saved: readonly PriceCategoryRow[];
  readonly row: PriceCategoryRow | null;
  readonly onDone: (notice: string) => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard: (guard: DiscardGuard | null) => void;
}): React.JSX.Element {
  const edit = usePriceCategoryEdit(saved, row);
  const [removing, setRemoving] = useState(false);
  const testID = 'sales.categories.edit';
  const discard = useDiscardConfirm({
    dirty: edit.dirty,
    copy: {
      title: tsales('sales.discard.title'),
      message: tsales('sales.discard.message'),
      confirm: tsales('sales.discard.confirm'),
      keep: tsales('sales.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });
  const name = row === null ? '' : categoryName(row);
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales(row === null ? 'sales.categories.addTitle' : 'sales.categories.editTitle')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      overlay={
        removing ? (
          <ConfirmSheet
            title={tsales('sales.categories.removeTitle', { name })}
            message={tsales('sales.categories.removeMessage')}
            confirmLabel={tsales('sales.categories.removeConfirm')}
            tone="destructive"
            onConfirm={() => {
              setRemoving(false);
              edit.remove(onDone);
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setRemoving(false)}
            testID={`${testID}.removeConfirm`}
          />
        ) : (
          discard.overlay
        )
      }
      primaryLabel={tsales('sales.categories.save')}
      onPrimary={() => edit.save(onDone, onCancel)}
      busy={edit.runner.busy}
      errorCode={edit.runner.errorCode}
      onClearError={edit.runner.clearError}
      testID={testID}
    >
      <View style={styles.fields}>
        <TextInput
          label={tsales('sales.categories.name')}
          placeholder={tsales('sales.categories.namePlaceholder')}
          value={edit.draft.name}
          onChangeText={edit.setName}
          maxLength={MAX_CATEGORY_NAME}
          errorMessage={edit.problems?.name ?? undefined}
          testID={`${testID}.name`}
        />
        <TextInput
          label={tsales('sales.categories.bon')}
          placeholder={tsales('sales.categories.bonPlaceholder')}
          prefix={tsales('sales.amount.currency')}
          value={groupedRupiah(edit.draft.bonDigits)}
          onChangeText={(text) => {
            if (acceptsRupiahText(text, MAX_BON_LIMIT)) edit.setBon(text);
          }}
          keyboardType="number-pad"
          selectTextOnFocus
          errorMessage={edit.problems?.bon ?? undefined}
          testID={`${testID}.bon`}
        />
        <Text style={styles.hint}>{tsales('sales.categories.bonHint')}</Text>
        {Number(edit.draft.bonDigits || '0') > 0 ? (
          <>
            <TextInput
              label={tsales('sales.categories.bonDays')}
              suffix={tsales('sales.categories.bonDaysUnit')}
              value={edit.draft.daysDigits}
              onChangeText={edit.setDays}
              keyboardType="number-pad"
              selectTextOnFocus
              errorMessage={edit.problems?.days ?? undefined}
              testID={`${testID}.days`}
            />
            <Text style={styles.hint}>{tsales('sales.categories.bonDaysHint')}</Text>
          </>
        ) : null}
        {edit.canRemove ? (
          // A row of its own, red and apart at the end, as every destructive start on the phone.
          <View style={[styles.list, styles.removeRow]}>
            <Rows>
              <ListRow
                primaryText={tsales('sales.categories.removeNamed')}
                danger
                onPress={edit.runner.busy ? undefined : () => setRemoving(true)}
                testID={`${testID}.remove`}
              />
            </Rows>
          </View>
        ) : null}
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  list: { marginHorizontal: -space.lg },
  fields: { gap: space.lg },
  removeRow: { marginTop: space.xl },
  hint: { ...type.caption, color: color.textMuted, marginTop: -space.sm },
  bon: { ...type.bodySm, fontWeight: '600', color: color.text, ...numeric },
  limit: { alignItems: 'flex-end' },
  limitLabel: { ...type.caption, color: color.textMuted },
  noBon: { ...type.bodySm, color: color.textMuted },
});
