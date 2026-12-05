/**
 * Kategori harga on the phone: the business's price categories and each one's default bon limit,
 * which the main owner keeps for every store. The form and its rules are shared with the PC
 * (category-settings.tsx). Umum leads and stays; removing another asks first, since its customers
 * buy at Umum again once the list is saved.
 */
import { t } from '@bolusi/i18n';
import { ConfirmSheet, TextButton, TextInput, color, space } from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useDoneNote, type DiscardGuard } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { FlowScreen, QueryView, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { acceptsRupiahText, groupedRupiah } from '../../shared/rupiah.js';

import {
  usePriceCategories,
  usePriceCategoriesForm,
  type CategoryDraft,
} from '../category-settings.js';
import { MAX_BON_LIMIT, MAX_CATEGORY_NAME } from '../constants.js';
import { tsales } from '../i18n.js';
import type { PriceCategoryRow } from '../queries.js';

export interface PriceCategoriesSurfaceProps {
  readonly chrome: ScreenChrome;
  readonly onClose: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

export function PriceCategoriesSurface({
  chrome,
  onClose,
  onRegisterDiscardGuard,
}: PriceCategoriesSurfaceProps): React.JSX.Element {
  const [retry, setRetry] = useState(0);
  const saved = usePriceCategories(retry);
  const testID = 'sales.categories';
  if (saved.status !== 'ready') {
    return (
      <FlowScreen
        chrome={chrome}
        title={tsales('sales.categories.title')}
        onBack={onClose}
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
          {() => null}
        </QueryView>
      </FlowScreen>
    );
  }
  return (
    <CategoriesForm
      chrome={chrome}
      saved={saved.data}
      onClose={onClose}
      onRegisterDiscardGuard={onRegisterDiscardGuard}
    />
  );
}

function CategoriesForm({
  chrome,
  saved,
  onClose,
  onRegisterDiscardGuard,
}: {
  readonly chrome: ScreenChrome;
  readonly saved: readonly PriceCategoryRow[];
  readonly onClose: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}): React.JSX.Element {
  const form = usePriceCategoriesForm(saved);
  const { note: notice, say } = useDoneNote();
  const [removing, setRemoving] = useState<CategoryDraft | null>(null);
  const testID = 'sales.categories';
  const discard = useDiscardConfirm({
    dirty: form.dirty,
    copy: {
      title: tsales('sales.discard.title'),
      message: tsales('sales.discard.message'),
      confirm: tsales('sales.discard.confirm'),
      keep: tsales('sales.discard.keep'),
    },
    onRegisterDiscardGuard,
    testID,
  });

  const overlay =
    removing === null ? (
      discard.overlay
    ) : (
      <ConfirmSheet
        title={tsales('sales.categories.removeTitle', { name: removing.name.trim() })}
        message={tsales('sales.categories.removeMessage')}
        confirmLabel={tsales('sales.categories.removeConfirm')}
        tone="destructive"
        onConfirm={() => {
          form.remove(removing.key);
          setRemoving(null);
        }}
        cancelLabel={t('core.action.cancel')}
        onCancel={() => setRemoving(null)}
        testID={`${testID}.removeConfirm`}
      />
    );

  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.categories.title')}
      help={tsales('sales.categories.intro')}
      onBack={() => discard.requestLeave(onClose)}
      overlay={overlay}
      notice={notice}
      onClearNotice={() => say(null)}
      primaryLabel={tsales('sales.categories.save')}
      onPrimary={() => form.save(say, () => say(null))}
      primaryDisabled={!form.dirty}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      {form.rows.map((row, index) => {
        const problems = form.problems.get(row.key);
        const name = row.name.trim();
        return (
          <View
            key={row.key}
            style={index === 0 ? styles.row : [styles.row, styles.divided]}
            testID={`${testID}.row.${row.key}`}
          >
            <TextInput
              label={tsales('sales.categories.name')}
              labelAction={
                row.isUmum ? undefined : (
                  <TextButton
                    label={tsales('sales.categories.remove')}
                    accessibilityLabel={
                      name === '' ? undefined : tsales('sales.categories.removeNamed', { name })
                    }
                    tone="danger"
                    edge="end"
                    onPress={() => {
                      say(null);
                      if (form.isSaved(row.key)) setRemoving(row);
                      else form.remove(row.key);
                    }}
                    testID={`${testID}.row.${row.key}.remove`}
                  />
                )
              }
              placeholder={tsales('sales.categories.namePlaceholder')}
              value={row.name}
              onChangeText={(next) => {
                say(null);
                form.setName(row.key, next);
              }}
              maxLength={MAX_CATEGORY_NAME}
              errorMessage={problems?.name ?? undefined}
              testID={`${testID}.row.${row.key}.name`}
            />
            <TextInput
              label={tsales('sales.categories.bon')}
              placeholder={tsales('sales.categories.bonPlaceholder')}
              prefix={tsales('sales.amount.currency')}
              value={groupedRupiah(row.bonDigits)}
              onChangeText={(text) => {
                if (!acceptsRupiahText(text, MAX_BON_LIMIT)) return;
                say(null);
                form.setBon(row.key, text);
              }}
              keyboardType="number-pad"
              selectTextOnFocus
              errorMessage={problems?.bon ?? undefined}
              testID={`${testID}.row.${row.key}.bon`}
            />
          </View>
        );
      })}
      {form.canAdd ? (
        <View style={styles.add}>
          <TextButton
            label={tsales('sales.categories.add')}
            icon="add"
            edge="start"
            onPress={() => {
              say(null);
              form.add();
            }}
            testID={`${testID}.add`}
          />
        </View>
      ) : null}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  row: { gap: space.md },
  divided: {
    marginTop: space.lg,
    paddingTop: space.lg,
    borderTopWidth: 1,
    borderTopColor: color.border,
  },
  add: { marginTop: space.xl, alignItems: 'flex-start' },
});
