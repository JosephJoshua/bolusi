/**
 * "Paket" on the phone: a few items sold together at one price, kept by the main owner for the
 * whole business. A row opens its own step to change it or take it off the list; "Tambah barang"
 * picks an item from Barang. The rules and the save live in `usePaketForm` (paket-settings.tsx,
 * shared with the PC).
 */
import { formatMoney, formatNumber, t } from '@bolusi/i18n';
import {
  ConfirmSheet,
  ListRow,
  Rows,
  Text,
  TextButton,
  TextInput,
  color,
  numeric,
  space,
  type,
} from '@bolusi/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ti } from '../../inventory/i18n.js';
import { PickPartStep } from '../../inventory/screens/PickPartStep.js';
import { useDoneNote, type DiscardGuard, type StepBack } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { QuantityStepper } from '../../screen-kit/screens/quantity-stepper.js';
import {
  FlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import { acceptsRupiahText, parseRupiah } from '../../shared/rupiah.js';

import { MAX_SALE_QTY, MAX_SELL_PRICE } from '../constants.js';
import { tsales } from '../i18n.js';
import { MAX_PAKET_ITEMS, MAX_PAKET_NAME } from '../paket.js';
import { paketItemsText, usePaketForm, usePaketList } from '../paket-settings.js';
import type { PaketRow } from '../queries.js';

export interface PaketsSurfaceProps {
  readonly chrome: ScreenChrome;
  readonly onClose: () => void;
  readonly onRegisterStepBack?: ((back: StepBack | null) => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

type PaketsView =
  | { readonly kind: 'list' }
  | { readonly kind: 'edit'; readonly row: PaketRow | null; readonly key: number };

export function PaketsSurface({
  chrome,
  onClose,
  onRegisterStepBack,
  onRegisterDiscardGuard,
}: PaketsSurfaceProps): React.JSX.Element {
  const [retry, setRetry] = useState(0);
  const list = usePaketList(retry);
  const [view, setView] = useState<PaketsView>({ kind: 'list' });
  const { note, say } = useDoneNote();
  const guardRef = useRef<DiscardGuard | null>(null);
  // The form's own back (its item pick goes back to the form first).
  const formBack = useRef<(() => boolean) | null>(null);
  const registerGuard = useCallback(
    (guard: DiscardGuard | null): void => {
      guardRef.current = guard;
      onRegisterDiscardGuard?.(guard);
    },
    [onRegisterDiscardGuard],
  );
  const back = useCallback((): boolean => {
    if (view.kind === 'list') return false;
    if (formBack.current?.() === true) return true;
    const guard = guardRef.current;
    if (guard === null) setView({ kind: 'list' });
    else guard(() => setView({ kind: 'list' }));
    return true;
  }, [view]);
  useEffect(() => {
    onRegisterStepBack?.(back);
    return () => onRegisterStepBack?.(null);
  }, [back, onRegisterStepBack]);

  const testID = 'sales.pakets';
  if (view.kind === 'edit') {
    return (
      <PaketStep
        key={view.key}
        chrome={chrome}
        row={view.row}
        onDone={(said) => {
          say(said);
          setView({ kind: 'list' });
        }}
        onCancel={() => setView({ kind: 'list' })}
        onRegisterDiscardGuard={registerGuard}
        onRegisterBack={(own) => {
          formBack.current = own;
        }}
      />
    );
  }
  const open = (row: PaketRow | null): void => {
    say(null);
    setView({ kind: 'edit', row, key: Date.now() });
  };
  const rowOf = (row: PaketRow): React.JSX.Element => (
    <ListRow
      key={row.id}
      primaryText={row.name}
      item
      secondaryText={paketItemsText(row.items)}
      trailing={<Text style={styles.price}>{formatMoney(row.price)}</Text>}
      amountTrails
      onPress={() => open(row)}
      testID={`${testID}.row.${row.id}`}
    />
  );
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.pakets.title')}
      help={tsales('sales.pakets.hint')}
      dirty={false}
      onBack={onClose}
      notice={note}
      onClearNotice={() => say(null)}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <QueryView
        query={list.query}
        onBack={onClose}
        onRetry={() => setRetry((n) => n + 1)}
        testID={`${testID}.query`}
      >
        {() => (
          <>
            <Section
              first
              title={tsales('sales.pakets.title')}
              action={
                <TextButton
                  label={tsales('sales.pakets.add')}
                  icon="add"
                  onPress={() => open(null)}
                  testID={`${testID}.add`}
                />
              }
            >
              {list.active.length === 0 ? (
                <Text style={styles.empty} testID={`${testID}.empty`}>
                  {tsales('sales.pakets.empty')}
                </Text>
              ) : (
                <View style={styles.bleed}>
                  <Rows>{list.active.map(rowOf)}</Rows>
                </View>
              )}
            </Section>
            {list.archived.length === 0 ? null : (
              <Section title={tsales('sales.pakets.archived')} testID={`${testID}.archivedList`}>
                <View style={styles.bleed}>
                  <Rows>{list.archived.map(rowOf)}</Rows>
                </View>
              </Section>
            )}
          </>
        )}
      </QueryView>
    </FlowScreen>
  );
}

function PaketStep({
  chrome,
  row,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  onRegisterBack,
}: {
  readonly chrome: ScreenChrome;
  readonly row: PaketRow | null;
  readonly onDone: (notice: string) => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard: (guard: DiscardGuard | null) => void;
  readonly onRegisterBack: (back: (() => boolean) | null) => void;
}): React.JSX.Element {
  const form = usePaketForm(row);
  const [picking, setPicking] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const testID = 'sales.pakets.edit';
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
  useEffect(() => {
    onRegisterBack(() => {
      if (!picking) return false;
      setPicking(false);
      return true;
    });
    return () => onRegisterBack(null);
  }, [picking, onRegisterBack]);

  if (picking) {
    return (
      <PickPartStep
        chrome={chrome}
        picked={new Set(form.items.map((item) => item.itemId))}
        title={tsales('sales.pakets.pickItem')}
        onPick={(item) => {
          form.addItem({ itemId: item.id, name: item.name, onHand: item.onHand });
          setPicking(false);
        }}
        onCancel={() => setPicking(false)}
        testID={`${testID}.pick`}
      />
    );
  }
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales(row === null ? 'sales.pakets.newTitle' : 'sales.pakets.editTitle')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      overlay={
        form.confirming !== null ? (
          <ConfirmSheet
            title={form.confirming.title}
            message={form.confirming.message}
            confirmLabel={tsales('sales.pakets.steepSave')}
            onConfirm={form.confirm}
            cancelLabel={tsales('sales.pakets.steepKeep')}
            onCancel={form.keep}
            tone="primary"
            testID={`${testID}.steepConfirm`}
          />
        ) : archiving && row !== null ? (
          <ConfirmSheet
            title={tsales('sales.pakets.archive')}
            message={row.name}
            confirmLabel={tsales('sales.pakets.archive')}
            tone="destructive"
            onConfirm={() => {
              setArchiving(false);
              form.setArchived(true, onDone);
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setArchiving(false)}
            testID={`${testID}.archiveConfirm`}
          />
        ) : (
          discard.overlay
        )
      }
      primaryLabel={tsales('sales.pakets.save')}
      onPrimary={() => form.save(onDone)}
      primaryDisabled={!form.canSave}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <View style={styles.fields}>
        <TextInput
          label={tsales('sales.pakets.name')}
          placeholder={tsales('sales.pakets.namePlaceholder')}
          value={form.name}
          onChangeText={form.setName}
          maxLength={MAX_PAKET_NAME}
          errorMessage={form.nameError ?? undefined}
          testID={`${testID}.name`}
        />
      </View>
      <Section
        title={tsales('sales.pakets.items')}
        action={
          form.full ? undefined : (
            <TextButton
              label={tsales('sales.pakets.addItem')}
              icon="add"
              onPress={() => setPicking(true)}
              testID={`${testID}.addItem`}
            />
          )
        }
        testID={`${testID}.items`}
      >
        {form.items.length === 0 ? null : (
          <Rows>
            {form.items.map((item) => (
              <View key={item.itemId} style={styles.item} testID={`${testID}.item.${item.itemId}`}>
                {/* The name whole, as everywhere a sale names an item; its price on the line under it. */}
                <View style={styles.itemTop}>
                  <Text style={styles.itemName}>{item.name}</Text>
                  {item.price === null ? null : (
                    <Text style={styles.itemPrice}>
                      {tsales('sales.checkout.each', { price: formatMoney(item.price) })}
                    </Text>
                  )}
                </View>
                <View style={styles.itemQty}>
                  <QuantityStepper
                    label={tsales('sales.pakets.qtyOf', { name: item.name })}
                    labelShown={false}
                    value={item.qty}
                    onChange={(qty) => form.setQty(item.itemId, qty)}
                    min={1}
                    max={MAX_SALE_QTY}
                    decreaseLabel={ti('inventory.stepper.decrease')}
                    increaseLabel={ti('inventory.stepper.increase')}
                    testID={`${testID}.item.${item.itemId}.qty`}
                  />
                  <TextButton
                    label={tsales('sales.pakets.remove')}
                    accessibilityLabel={`${tsales('sales.pakets.remove')} ${item.name}`}
                    tone="danger"
                    onPress={() => form.removeItem(item.itemId)}
                    edge="end"
                    testID={`${testID}.item.${item.itemId}.remove`}
                  />
                </View>
              </View>
            ))}
          </Rows>
        )}
        {form.itemsError === null ? null : (
          <Text style={styles.warning} testID={`${testID}.itemsError`}>
            {form.itemsError}
          </Text>
        )}
        {form.full ? (
          <Text style={styles.hint}>{tsales('sales.pakets.full', { max: MAX_PAKET_ITEMS })}</Text>
        ) : null}
      </Section>
      <View style={[styles.fields, styles.priceGap]}>
        <TextInput
          label={tsales('sales.pakets.price')}
          prefix={tsales('sales.amount.currency')}
          placeholder="0"
          value={form.price === null ? '' : formatNumber(form.price)}
          onChangeText={(text) => {
            if (acceptsRupiahText(text, MAX_SELL_PRICE)) {
              form.setPrice(parseRupiah(text, MAX_SELL_PRICE));
            }
          }}
          keyboardType="number-pad"
          selectTextOnFocus
          errorMessage={form.priceError ?? undefined}
          testID={`${testID}.price`}
        />
        {form.priceLine === null || form.priceError !== null ? null : (
          <Text
            style={[styles.hint, form.priceLine.tone === 'warning' ? styles.warning : null]}
            testID={`${testID}.priceLine`}
          >
            {form.priceLine.text}
          </Text>
        )}
        {form.steep === null ? null : (
          <Text style={[styles.hint, styles.warning]} testID={`${testID}.steep`}>
            {form.steep}
          </Text>
        )}
        {row === null ? null : row.archived ? (
          <View style={styles.archiveRow}>
            <TextButton
              label={tsales('sales.pakets.restore')}
              onPress={() => form.setArchived(false, onDone)}
              edge="start"
              testID={`${testID}.restore`}
            />
          </View>
        ) : (
          // A row of its own, red and apart at the end, as every destructive start on the phone.
          <View style={[styles.bleed, styles.archiveRow]}>
            <Rows>
              <ListRow
                primaryText={tsales('sales.pakets.archive')}
                danger
                onPress={form.runner.busy ? undefined : () => setArchiving(true)}
                testID={`${testID}.archive`}
              />
            </Rows>
          </View>
        )}
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  bleed: { marginHorizontal: -space.lg },
  fields: { gap: space.lg },
  archiveRow: { marginTop: space.xl },
  priceGap: { marginTop: space.xl },
  empty: { ...type.body, color: color.textMuted },
  price: { ...type.bodySm, fontWeight: '600', color: color.text, ...numeric },
  hint: { ...type.caption, color: color.textMuted, marginTop: -space.sm },
  warning: { ...type.caption, color: color.warning, fontWeight: '600', marginTop: space.sm },
  item: { paddingVertical: space.md, gap: space.sm },
  itemTop: { gap: space.xs },
  itemName: { ...type.bodySm, fontWeight: '600', color: color.text, flexShrink: 1 },
  itemPrice: { ...type.bodySm, color: color.textMuted, ...numeric },
  itemQty: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
});
