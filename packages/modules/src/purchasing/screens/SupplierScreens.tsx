/**
 * SupplierForm — add or change one of the business's suppliers (one list for every store): a name
 * and the WhatsApp number orders are sent to. A supplier taken off the list keeps its orders; it is
 * just not offered for new ones.
 */
import { t } from '@bolusi/i18n';
import { ConfirmSheet, TextButton, TextInput, space } from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { PickStep } from '../../screen-kit/screens/pick.js';
import { FlowScreen, QueryView, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { useSupplierForm } from '../actions.js';
import { MAX_WARRANTY_DAYS } from '../claims/claimable.js';
import { MAX_PURCHASING_NOTE, MAX_SUPPLIER_NAME, MAX_SUPPLIER_PHONE } from '../constants.js';
import { tp } from '../i18n.js';
import { supplierOptions } from '../order-form.js';
import type { SupplierRow } from '../queries.js';
import { usePurchasingQuery } from '../runtime.js';

export interface SupplierFormProps {
  readonly chrome: ScreenChrome;
  readonly supplier?: SupplierRow | undefined;
  /** Gets what happened in words: saved, archived or back in use. */
  readonly onDone: (supplierId: string, notice: string, archived: boolean) => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

export function SupplierForm({
  chrome,
  supplier,
  onDone,
  onCancel,
  testID = 'purchasing.supplierForm',
}: SupplierFormProps): React.JSX.Element {
  const {
    runner,
    name,
    setName,
    nameTaken,
    phone,
    setPhone,
    note,
    setNote,
    details,
    warranty,
    changed,
    save,
    archiveCopy,
  } = useSupplierForm(supplier, onDone);
  const unchanged = supplier !== undefined && !changed;
  const [confirmArchive, setConfirmArchive] = useState(false);

  return (
    <FlowScreen
      chrome={chrome}
      title={tp(
        supplier === undefined ? 'purchasing.supplier.add' : 'purchasing.supplier.editTitle',
      )}
      dirty={changed}
      onBack={onCancel}
      primaryLabel={tp('purchasing.supplier.save')}
      onPrimary={() => save(supplier?.archived ?? false)}
      primaryDisabled={details.name === '' || unchanged || warranty?.invalid === true}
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
            cancelLabel={t('core.action.back')}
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
          errorMessage={nameTaken}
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
        {warranty === null ? null : (
          <TextInput
            label={tp('purchasing.supplier.warranty')}
            value={warranty.text}
            onChangeText={warranty.setText}
            keyboardType="number-pad"
            placeholder={tp('purchasing.supplier.warrantyNone')}
            errorMessage={
              warranty.invalid
                ? tp('purchasing.supplier.warrantyTooLong', { max: MAX_WARRANTY_DAYS })
                : undefined
            }
            testID={`${testID}.warranty`}
          />
        )}
        <TextInput
          label={tp('purchasing.supplier.note')}
          value={note}
          onChangeText={setNote}
          multiline
          maxLength={MAX_PURCHASING_NOTE}
          testID={`${testID}.note`}
        />
      </View>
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
  fields: { gap: space.lg },
  // Apart and centred at the end, as every destructive step on a record (design guide).
  archive: { marginTop: space['2xl'], alignItems: 'center' },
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
      dirty={false}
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
