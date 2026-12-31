/**
 * Metode pembayaran: the QRIS, EDC and bank accounts a store takes payments through (owner decision,
 * 2026-10-28). Cash is always there. A store owner adds the store's own; the business owner may add
 * one every store uses. A method is switched off rather than deleted, so its past payments keep
 * their name, and its kind never changes once payments may have gone through it. The store's cash
 * drawers are listed first: an owner adds one and sets which roles use it (drawer-settings.tsx).
 */
import { useDoneNote } from '../../screen-kit/index.js';
import {
  Button,
  Icon,
  ListRow,
  SegmentedControl,
  SwitchRow,
  TextInput,
  color,
  size,
  space,
  type,
  Text,
  TextButton,
  Rows,
} from '@bolusi/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { DiscardGuard, StepBack } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import {
  FlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';

import { MAX_ACCOUNT_NAME, MAX_AMOUNT, type PaymentAccountKind } from '../constants.js';
import { AmountField } from './KasSteps.js';
import {
  drawerSummary,
  drawersInOrder,
  useDrawerForm,
  useMayManageDrawers,
  useMoneyRoles,
} from '../drawer-settings.js';
import { drawerLabel } from '../drawers.js';
import { useMethodFees } from '../fee-form.js';
import { tm } from '../i18n.js';
import {
  bankHeading,
  groupsOf,
  KIND_KEY,
  methodSummary,
  methodsInOrder,
  PAYING_KINDS,
  useMethodAccess,
  useMoneyStores,
  usePaymentMethodForm,
} from '../methods.js';
import { openBanks } from '../paid-into.js';
import type { DrawerRow, PaymentAccountRow } from '../queries.js';
import { useMoneyQuery } from '../runtime.js';

import { BankSection } from './BankSection.js';
import { FeeSection } from './FeeSection.js';

type MethodsView =
  | { readonly kind: 'list' }
  | ({ readonly kind: 'form' } & MethodOpened)
  | { readonly kind: 'drawer'; readonly drawer?: DrawerRow | undefined };

/** What the form opens on: a method to edit, or what to add. */
interface MethodOpened {
  readonly account?: PaymentAccountRow | undefined;
  readonly firstKind?: PaymentAccountKind | undefined;
  /** The bank account a new QRIS or card machine is added under. */
  readonly into?: string | undefined;
}

export interface PaymentMethodsSurfaceProps {
  readonly chrome: ScreenChrome;
  readonly onClose: () => void;
  /** Back inside the surface: closes the form first. */
  readonly onRegisterStepBack?: ((back: StepBack | null) => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

export function PaymentMethodsSurface({
  chrome,
  onClose,
  onRegisterStepBack,
  onRegisterDiscardGuard,
}: PaymentMethodsSurfaceProps): React.JSX.Element {
  const [view, setView] = useState<MethodsView>({ kind: 'list' });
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

  const done = (saved: string): void => {
    setNotice(saved);
    setView({ kind: 'list' });
  };
  if (view.kind === 'drawer') {
    return (
      <DrawerForm
        chrome={chrome}
        drawer={view.drawer}
        onDone={done}
        onCancel={() => setView({ kind: 'list' })}
        onRegisterDiscardGuard={registerGuard}
      />
    );
  }
  if (view.kind === 'form') {
    return (
      <PaymentMethodForm
        chrome={chrome}
        account={view.account}
        firstKind={view.firstKind}
        into={view.into}
        onDone={done}
        onCancel={() => setView({ kind: 'list' })}
        onRegisterDiscardGuard={registerGuard}
      />
    );
  }
  return (
    <PaymentMethodList
      chrome={chrome}
      onBack={onClose}
      onOpen={(opened) => {
        setNotice(null);
        setView({ kind: 'form', ...opened });
      }}
      onDrawer={(drawer) => {
        setNotice(null);
        setView({ kind: 'drawer', drawer });
      }}
      notice={notice}
      onClearNotice={() => setNotice(null)}
    />
  );
}

// ── the list ───────────────────────────────────────────────────────────────────────────────────

export interface PaymentMethodListProps {
  readonly chrome: ScreenChrome;
  readonly onBack: () => void;
  readonly onOpen: (opened: MethodOpened) => void;
  /** Open a drawer's settings, or with none add one. */
  readonly onDrawer: (drawer?: DrawerRow) => void;
  readonly notice?: string | null | undefined;
  readonly onClearNotice?: (() => void) | undefined;
  readonly testID?: string | undefined;
}

export function PaymentMethodList({
  chrome,
  onBack,
  onOpen,
  onDrawer,
  notice,
  onClearNotice,
  testID = 'money.methods',
}: PaymentMethodListProps): React.JSX.Element {
  const access = useMethodAccess();
  const stores = useMoneyStores();
  const [nonce, setNonce] = useState(0);
  const query = useMoneyQuery<readonly PaymentAccountRow[]>(
    async (rt) =>
      (await rt.query('paymentAccounts', { includeInactive: true, everyStore: access.central }))
        .rows,
    `methods:${String(nonce)}`,
  );
  const drawers = useMoneyQuery<readonly DrawerRow[]>(
    async (rt) => (await rt.query('drawers', { includeInactive: true })).rows,
    `drawers:${String(nonce)}`,
  );
  const fees = useMethodFees(nonce);
  const roles = useMoneyRoles();
  const managesDrawers = useMayManageDrawers();
  const drawerRows = drawers.status === 'ready' ? drawersInOrder(drawers.data) : [];
  return (
    <FlowScreen
      chrome={chrome}
      title={tm('money.methods.title')}
      dirty={false}
      onBack={onBack}
      notice={notice}
      onClearNotice={onClearNotice}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <QueryView
        query={query}
        onBack={onBack}
        onRetry={() => setNonce((n) => n + 1)}
        testID={testID}
      >
        {(rows) => (
          <View>
            {/* Cash is always there: the store's drawers, each used by the roles it names. */}
            <Section
              first
              title={tm('money.drawers.title')}
              action={
                managesDrawers ? (
                  <TextButton
                    label={tm('money.drawers.add')}
                    icon="add"
                    onPress={() => onDrawer()}
                    testID={`${testID}.addDrawer`}
                  />
                ) : undefined
              }
              testID={`${testID}.drawers`}
            >
              <View style={styles.list}>
                <Rows>
                  {drawerRows.map((drawer) => (
                    <ListRow
                      key={drawer.ref}
                      primaryText={drawerLabel(drawer)}
                      secondaryText={drawerSummary(drawer, roles)}
                      onPress={managesDrawers ? () => onDrawer(drawer) : undefined}
                      testID={`${testID}.drawer.${drawer.ref}`}
                    />
                  ))}
                </Rows>
              </View>
            </Section>
            {groupsOf(rows).map(({ bank, methods }) => {
              const into = bank?.id ?? 'none';
              return (
                <Section
                  key={into}
                  {...bankHeading(bank, stores, openBanks(rows).length > 0)}
                  action={
                    bank !== null && access.mayEdit(bank) ? (
                      <TextButton
                        label={tm('money.methods.edit')}
                        accessibilityLabel={tm('money.methods.editLabel', { name: bank.name })}
                        onPress={() => onOpen({ account: bank })}
                        testID={`${testID}.row.${bank.id}`}
                      />
                    ) : undefined
                  }
                  testID={`${testID}.bank.${into}`}
                >
                  <View style={styles.list}>
                    <Rows>
                      {methodsInOrder(methods).map((account) => (
                        <ListRow
                          key={account.id}
                          primaryText={account.name}
                          secondaryText={methodSummary(account, stores, fees)}
                          onPress={access.mayEdit(account) ? () => onOpen({ account }) : undefined}
                          testID={`${testID}.row.${account.id}`}
                        />
                      ))}
                    </Rows>
                  </View>
                  {bank?.active === false ? null : (
                    <View style={styles.add}>
                      <TextButton
                        label={tm('money.methods.add')}
                        icon="add"
                        onPress={() => onOpen({ into: bank?.id })}
                        testID={`${testID}.add.${into}`}
                      />
                    </View>
                  )}
                </Section>
              );
            })}
            <View style={styles.addBank}>
              <Button
                label={tm('money.methods.addAccount')}
                variant="secondary"
                onPress={() => onOpen({ firstKind: 'transfer' })}
                testID={`${testID}.addBank`}
              />
            </View>
          </View>
        )}
      </QueryView>
    </FlowScreen>
  );
}

// ── add or edit one ────────────────────────────────────────────────────────────────────────────

export interface PaymentMethodFormProps {
  readonly chrome: ScreenChrome;
  /** The method being edited; absent to add one. */
  readonly account?: PaymentAccountRow | undefined;
  /** The kind a new one starts as. */
  readonly firstKind?: PaymentAccountKind | undefined;
  /** The bank account a new QRIS or card machine is added under. */
  readonly into?: string | undefined;
  /** Saved, with the notice the list shows. */
  readonly onDone: (notice: string) => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function PaymentMethodForm({
  chrome,
  account,
  firstKind,
  into,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'money.methodForm',
}: PaymentMethodFormProps): React.JSX.Element {
  const form = usePaymentMethodForm(account, firstKind, into);
  const { runner, kind, name, active, central, everyStore, picked, stores: storeList } = form;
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
      title={form.title}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      primaryLabel={tm('money.methods.save')}
      onPrimary={() => form.save(onDone, onCancel)}
      primaryDisabled={form.keepsActive !== null}
      primaryHint={form.keepsActive ?? undefined}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <View style={styles.groups}>
        {account !== undefined || kind === 'transfer' ? null : (
          <View>
            <Text style={styles.label}>{tm('money.methods.kind')}</Text>
            <SegmentedControl
              options={PAYING_KINDS.map((value) => ({
                value,
                label: tm(KIND_KEY[value]),
              }))}
              value={kind}
              onChange={form.setKind}
              testID={`${testID}.kind`}
            />
          </View>
        )}
        <TextInput
          label={tm('money.methods.name')}
          placeholder={form.example}
          value={name}
          onChangeText={form.setName}
          maxLength={MAX_ACCOUNT_NAME}
          errorMessage={form.nameError}
          testID={`${testID}.name`}
        />
        {form.choosesCentral ? (
          <SwitchRow
            label={tm('money.methods.allStores')}
            caption={tm('money.methods.allStoresCaption')}
            value={central}
            onValueChange={form.setCentral}
            testID={`${testID}.central`}
          />
        ) : null}
        {form.picksStores ? (
          <View testID={`${testID}.stores`}>
            <Text style={styles.label}>{tm('money.methods.usedAt')}</Text>
            <SegmentedControl
              options={[
                { value: 'all', label: tm('money.methods.central') },
                { value: 'some', label: tm('money.methods.someStores') },
              ]}
              value={everyStore ? 'all' : 'some'}
              onChange={(value) => form.setEveryStore(value === 'all')}
              testID={`${testID}.scope`}
            />
            {everyStore ? null : (
              <View style={styles.storeRows}>
                <Rows>
                  {storeList.map((store) => (
                    <ListRow
                      key={store.id}
                      primaryText={store.name}
                      checked={picked.includes(store.id)}
                      onPress={() => form.togglePicked(store.id)}
                      testID={`${testID}.store.${store.id}`}
                    />
                  ))}
                </Rows>
                {form.tried && form.noStore ? (
                  <View style={styles.errorRow} testID={`${testID}.storeError`}>
                    <Icon name="warning" size={size.iconChip} color={color.danger} />
                    <Text style={styles.error}>{tm('money.methods.storeRequired')}</Text>
                  </View>
                ) : null}
              </View>
            )}
          </View>
        ) : null}
        {form.paidInto === null ? null : (
          <View>
            <Text style={styles.label}>{tm('money.methods.paidInto')}</Text>
            <SegmentedControl
              options={form.paidInto.options}
              value={form.paidInto.value}
              onChange={form.paidInto.set}
              testID={`${testID}.paidInto`}
            />
            {form.paidInto.moves === null ? null : (
              <Text style={styles.hint} testID={`${testID}.paidIntoMoves`}>
                {form.paidInto.moves}
              </Text>
            )}
          </View>
        )}
        {form.transfers === null ? null : (
          <SwitchRow
            label={tm('money.methods.transfers')}
            caption={tm('money.methods.transfersCaption')}
            value={form.transfers.on}
            onValueChange={form.transfers.set}
            testID={`${testID}.transfers`}
          />
        )}
        <BankSection form={form.bank} testID={`${testID}.bank`} />
        <FeeSection form={form.fee} testID={`${testID}.fee`} />
        {account === undefined ? null : (
          <SwitchRow
            label={tm('money.methods.active')}
            caption={tm('money.methods.activeCaption')}
            value={active}
            onValueChange={form.setActive}
            testID={`${testID}.active`}
          />
        )}
      </View>
    </FlowScreen>
  );
}

// ── add or edit a drawer ───────────────────────────────────────────────────────────────────────

export interface DrawerFormProps {
  readonly chrome: ScreenChrome;
  /** The drawer being edited; absent to add one. */
  readonly drawer?: DrawerRow | undefined;
  /** Saved, with the notice the list shows. */
  readonly onDone: (notice: string) => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function DrawerForm({
  chrome,
  drawer,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'money.drawerForm',
}: DrawerFormProps): React.JSX.Element {
  const form = useDrawerForm(drawer);
  const { runner, name, everyone, picked, roles } = form;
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
      title={tm(drawer === undefined ? 'money.drawers.addTitle' : 'money.drawers.editTitle')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      primaryLabel={tm('money.methods.save')}
      onPrimary={() => form.save(onDone, onCancel)}
      primaryDisabled={form.holdsCash !== null}
      primaryHint={form.holdsCash ?? undefined}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <View style={styles.groups}>
        <TextInput
          label={tm('money.methods.name')}
          placeholder={tm('money.drawers.namePlaceholder')}
          value={name}
          onChangeText={form.setName}
          maxLength={MAX_ACCOUNT_NAME}
          errorMessage={form.nameError ?? undefined}
          testID={`${testID}.name`}
        />
        <View testID={`${testID}.users`}>
          <Text style={styles.label}>{tm('money.drawers.usedBy')}</Text>
          <SegmentedControl
            options={[
              { value: 'all', label: tm('money.drawers.everyone') },
              { value: 'some', label: tm('money.drawers.someRoles') },
            ]}
            value={everyone ? 'all' : 'some'}
            onChange={(value) => form.setEveryone(value === 'all')}
            testID={`${testID}.scope`}
          />
          {everyone ? null : (
            <View style={styles.storeRows}>
              <Rows>
                {roles.map((role) => (
                  <ListRow
                    key={role.id}
                    primaryText={role.name}
                    checked={picked.includes(role.id)}
                    onPress={() => form.togglePicked(role.id)}
                    testID={`${testID}.role.${role.id}`}
                  />
                ))}
              </Rows>
              {form.tried && form.noRole ? (
                <View style={styles.errorRow} testID={`${testID}.roleError`}>
                  <Icon name="warning" size={size.iconChip} color={color.danger} />
                  <Text style={styles.error}>{tm('money.drawers.roleRequired')}</Text>
                </View>
              ) : null}
            </View>
          )}
        </View>
        <View>
          <AmountField
            label={tm('money.drawers.cashOutLimit')}
            digits={form.cashOutLimit === null ? '' : String(form.cashOutLimit)}
            onChange={(digits) =>
              form.setCashOutLimit(digits === '' ? null : Math.min(Number(digits), MAX_AMOUNT))
            }
            errorMessage={
              form.tried && form.limitMissing ? tm('money.drawers.limitRequired') : undefined
            }
            testID={`${testID}.cashOutLimit`}
          />
          <Text style={styles.hint}>{tm('money.drawers.cashOutLimitHint')}</Text>
        </View>
        {drawer === undefined || !form.switchable ? null : (
          <SwitchRow
            label={tm('money.methods.active')}
            caption={tm('money.drawers.activeCaption')}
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
  // The text, not the hit box, lines up with the rows above.
  add: { alignItems: 'flex-start', marginLeft: -space.sm },
  addBank: { marginTop: space['2xl'] },
  groups: { gap: space.lg },
  hint: { ...type.bodySm, color: color.textMuted, marginTop: space.sm },
  label: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
  storeRows: { marginTop: space.sm, marginHorizontal: -space.lg },
  // As a field's own error reads (TextInput).
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: space.xs,
    marginHorizontal: space.lg,
  },
  error: { ...type.bodySm, color: color.danger, marginLeft: space.xs, flex: 1 },
});
