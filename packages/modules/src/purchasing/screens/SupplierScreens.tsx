/**
 * SupplierList — the business's suppliers (one list for every store), and SupplierForm to add or
 * change one: a name and the WhatsApp number orders are sent to. A supplier taken off the list keeps
 * its orders; it is just not offered for new ones.
 */
import { formatMoney, formatPhone, keepNumbersWhole, t } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  Button,
  ConfirmSheet,
  ListRow,
  TextButton,
  TextInput,
  color,
  space,
  type,
  Text,
  Rows,
  SegmentedControl,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { PickStep } from '../../screen-kit/screens/pick.js';
import { FlowScreen, QueryView, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { useSupplierForm } from '../actions.js';
import { MAX_PURCHASING_NOTE, MAX_SUPPLIER_NAME, MAX_SUPPLIER_PHONE } from '../constants.js';
import { tp } from '../i18n.js';
import { supplierOptions } from '../order-form.js';
import type { SupplierRow } from '../queries.js';
import { useSupplierCredit } from '../refund.js';
import { usePurchasingQuery } from '../runtime.js';

export interface SupplierListProps {
  readonly chrome: ScreenChrome;
  readonly onBack: () => void;
  readonly onOpen: (supplier: SupplierRow) => void;
  readonly onAdd: () => void;
  readonly notice: string | null;
  readonly onClearNotice: () => void;
  readonly testID?: string | undefined;
}

export function SupplierList({
  chrome,
  onBack,
  onOpen,
  onAdd,
  notice,
  onClearNotice,
  testID = 'purchasing.suppliers',
}: SupplierListProps): React.JSX.Element {
  const [archived, setArchived] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const query = usePurchasingQuery(
    async (rt) =>
      (await rt.query('listSuppliers', { includeArchived: archived })).rows.filter(
        (row) => row.archived === archived,
      ),
    `supplierList:${String(archived)}:${String(reloadNonce)}`,
  );
  return (
    <AppShell
      scrollable
      title={tp('purchasing.supplier.listTitle')}
      titleVariant="detail"
      onBack={onBack}
      backLabel={t('core.action.back')}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      banner={
        notice === null ? undefined : (
          <Banner
            variant="info"
            message={notice}
            onPress={onClearNotice}
            testID={`${testID}.notice`}
          />
        )
      }
      bottomAction={
        <Button label={tp('purchasing.supplier.add')} onPress={onAdd} testID={`${testID}.add`} />
      }
      testID={testID}
    >
      <View style={styles.chips}>
        <SegmentedControl<'active' | 'archived'>
          size="compact"
          options={[
            { value: 'active', label: tp('purchasing.supplier.active') },
            { value: 'archived', label: tp('purchasing.supplier.archived') },
          ]}
          value={archived ? 'archived' : 'active'}
          onChange={(view) => setArchived(view === 'archived')}
          testID={`${testID}.view`}
        />
      </View>
      <QueryView
        query={query}
        onBack={onBack}
        onRetry={() => setReloadNonce((n) => n + 1)}
        testID={testID}
      >
        {(rows) =>
          rows.length === 0 ? (
            <Text style={styles.muted}>
              {tp(archived ? 'purchasing.supplier.noArchived' : 'purchasing.supplier.empty')}
            </Text>
          ) : (
            <Rows style={styles.bleed}>
              {rows.map((row) => (
                <ListRow
                  key={row.id}
                  primaryText={row.name}
                  secondaryText={
                    row.phone === null ? undefined : keepNumbersWhole(formatPhone(row.phone))
                  }
                  onPress={() => onOpen(row)}
                  showChevron
                  testID={`${testID}.row.${row.id}`}
                />
              ))}
            </Rows>
          )
        }
      </QueryView>
    </AppShell>
  );
}

export interface SupplierFormProps {
  readonly chrome: ScreenChrome;
  readonly supplier?: SupplierRow | undefined;
  /** Gets what happened in words: saved, archived or back in use. */
  readonly onDone: (supplierId: string, notice: string) => void;
  readonly onCancel: () => void;
  /** Take the store's credit with this supplier back as money; offered only where it may be. */
  readonly onRefund?: ((credit: number) => void) | undefined;
  readonly testID?: string | undefined;
}

export function SupplierForm({
  chrome,
  supplier,
  onDone,
  onCancel,
  onRefund,
  testID = 'purchasing.supplierForm',
}: SupplierFormProps): React.JSX.Element {
  const {
    runner,
    name,
    setName,
    phone,
    setPhone,
    note,
    setNote,
    details,
    changed,
    save,
    archiveCopy,
  } = useSupplierForm(supplier, onDone);
  const unchanged = supplier !== undefined && !changed;
  const credit = useSupplierCredit(supplier?.id ?? null);
  const [confirmArchive, setConfirmArchive] = useState(false);

  return (
    <FlowScreen
      chrome={chrome}
      title={tp(
        supplier === undefined ? 'purchasing.supplier.add' : 'purchasing.supplier.editTitle',
      )}
      onBack={onCancel}
      primaryLabel={tp('purchasing.supplier.save')}
      onPrimary={() => save(supplier?.archived ?? false)}
      primaryDisabled={details.name === '' || unchanged}
      primaryHint={unchanged ? undefined : tp('purchasing.supplier.nameFirst')}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      overlay={
        confirmArchive ? (
          <ConfirmSheet
            title={archiveCopy.title}
            message={archiveCopy.message}
            confirmLabel={tp('purchasing.supplier.archive')}
            onConfirm={() => {
              setConfirmArchive(false);
              save(true);
            }}
            cancelLabel={t('core.action.cancel')}
            onCancel={() => setConfirmArchive(false)}
            testID={`${testID}.archiveSheet`}
          />
        ) : null
      }
      testID={testID}
    >
      <View style={styles.fields}>
        <TextInput
          label={tp('purchasing.supplier.name')}
          value={name}
          onChangeText={setName}
          autoCapitalize="words"
          maxLength={MAX_SUPPLIER_NAME}
          testID={`${testID}.name`}
        />
        <TextInput
          label={tp('purchasing.supplier.phone')}
          value={phone}
          onChangeText={setPhone}
          keyboardType="phone-pad"
          maxLength={MAX_SUPPLIER_PHONE}
          testID={`${testID}.phone`}
        />
        <TextInput
          label={tp('purchasing.supplier.note')}
          value={note}
          onChangeText={setNote}
          multiline
          maxLength={MAX_PURCHASING_NOTE}
          testID={`${testID}.note`}
        />
      </View>
      {onRefund !== undefined && credit !== null && credit > 0 ? (
        <View style={styles.credit}>
          <Text style={styles.muted} testID={`${testID}.credit`}>
            {tp('purchasing.refund.credit', { amount: formatMoney(credit) })}
          </Text>
          <View style={styles.creditAction}>
            <TextButton
              label={tp('purchasing.refund.action')}
              onPress={() => onRefund(credit)}
              disabled={runner.busy}
              testID={`${testID}.refund`}
            />
          </View>
        </View>
      ) : null}
      {supplier === undefined ? null : (
        <View style={styles.archive}>
          <TextButton
            label={tp(
              supplier.archived ? 'purchasing.supplier.restore' : 'purchasing.supplier.archive',
            )}
            tone={supplier.archived ? 'primary' : 'danger'}
            onPress={() => {
              if (supplier.archived) save(false);
              else setConfirmArchive(true);
            }}
            disabled={runner.busy}
            testID={`${testID}.archive`}
          />
        </View>
      )}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  chips: { marginBottom: space.sm },
  muted: { ...type.bodySm, color: color.textMuted },
  bleed: { marginHorizontal: -space.lg },
  fields: { gap: space.lg },
  archive: { marginTop: space['2xl'], alignItems: 'flex-start', marginLeft: -space.sm },
  credit: { marginTop: space['2xl'] },
  creditAction: { alignItems: 'flex-start', marginLeft: -space.sm, marginTop: space.xs },
});

export interface SupplierPickStepProps {
  readonly chrome: ScreenChrome;
  readonly value: string | null;
  readonly onPick: (supplierId: string) => void;
  readonly onAdd?: (() => void) | undefined;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

/** Find the supplier of an order or a bill by name or number, when there are too many to list. */
export function SupplierPickStep({
  chrome,
  value,
  onPick,
  onAdd,
  onCancel,
  testID = 'purchasing.supplierPick',
}: SupplierPickStepProps): React.JSX.Element {
  const [reloadNonce, setReloadNonce] = useState(0);
  const query = usePurchasingQuery(
    async (rt) => (await rt.query('listSuppliers', {})).rows,
    `suppliers:${String(reloadNonce)}`,
  );
  const options = query.status === 'ready' ? supplierOptions(query.data) : [];
  return query.status === 'ready' ? (
    <PickStep
      chrome={chrome}
      title={tp('purchasing.supplier.pick')}
      options={options}
      value={value}
      onPick={onPick}
      onCancel={onCancel}
      searchHint={tp('purchasing.supplier.searchHint')}
      add={
        onAdd === undefined ? undefined : { label: tp('purchasing.supplier.add'), onPress: onAdd }
      }
      testID={testID}
    />
  ) : (
    <FlowScreen
      chrome={chrome}
      title={tp('purchasing.supplier.pick')}
      onBack={onCancel}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <QueryView
        query={query}
        onBack={onCancel}
        onRetry={() => setReloadNonce((n) => n + 1)}
        testID={testID}
      >
        {() => null}
      </QueryView>
    </FlowScreen>
  );
}
