/**
 * Metode pembayaran in the PC's Settings: the phone's list and form (money/screens/PaymentMethods)
 * as a settings page and a dialog, over the same form state and save (`usePaymentMethodForm`).
 * Cash is always there; a method is switched off rather than deleted, and its kind never changes.
 * The store's cash drawers come first, each with the roles that use it (`useDrawerForm`).
 */
import { useDoneNote } from '../../screen-kit/index.js';
import { t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  Chip,
  Segmented,
  SettingsPanel,
  StatePanel,
  Switch,
  TextField,
  ChipGrid,
} from '@bolusi/ui-web';
import { CircleOff, CreditCard, Plus } from 'lucide-react';
import { useState } from 'react';

import { QueryPanel } from '../../screen-kit/desktop/index.js';
import { MoneyField } from '../../screen-kit/desktop/money-field.js';

import {
  MAX_ACCOUNT_NAME,
  MAX_AMOUNT,
  PAYMENT_ACCOUNT_KINDS,
  type PaymentAccountKind,
} from '../constants.js';
import {
  drawersInOrder,
  drawerUsers,
  useDrawerForm,
  useMayManageDrawers,
  useMoneyRoles,
} from '../drawer-settings.js';
import { drawerLabel } from '../drawers.js';
import { useMethodFees } from '../fee-form.js';
import { tm } from '../i18n.js';
import {
  KIND_KEY,
  methodFeeText,
  methodStores,
  methodsInOrder,
  useMethodAccess,
  useMoneyStores,
  usePaymentMethodForm,
} from '../methods.js';
import { useXenditMethods } from '../qris-hooks.js';
import type { DrawerRow, PaymentAccountRow } from '../queries.js';
import { useMoneyQuery, useMoneyRuntime } from '../runtime.js';

import { BankSection } from './BankSection.js';
import { FeeSection } from './FeeSection.js';
import { MoneyDialog } from './parts.js';
import { QrisConnectSection } from './QrisConnect.js';

type Editing =
  | { readonly kind: 'add' }
  | { readonly kind: 'edit'; readonly account: PaymentAccountRow }
  | { readonly kind: 'drawer'; readonly drawer?: DrawerRow | undefined };

const GRID =
  'grid w-full grid-cols-[minmax(150px,4fr)_minmax(190px,5fr)_minmax(130px,4fr)_minmax(104px,auto)] items-center gap-x-4 px-4 py-3 text-left';

export function PaymentMethodsSettings(): React.JSX.Element {
  const access = useMethodAccess();
  const stores = useMoneyStores();
  const [nonce, setNonce] = useState(0);
  const [editing, setEditing] = useState<Editing | null>(null);
  const { note: notice, say: setNotice } = useDoneNote();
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
  const xendit = useXenditMethods(useMoneyRuntime().qris, nonce);
  const roles = useMoneyRoles();
  const managesDrawers = useMayManageDrawers();
  const testId = 'money.desk.methods';
  // Xendit is connected from the dialog without saving it, so the list asks again.
  const closeMethod = (): void => {
    setEditing(null);
    setNonce((n) => n + 1);
  };

  return (
    <SettingsPanel title={tm('money.methods.title')} testId={testId}>
      {notice === null ? null : (
        <Banner
          tone="success"
          message={notice}
          onDismiss={() => setNotice(null)}
          dismissLabel={t('core.action.close')}
        />
      )}
      <section className="flex flex-col gap-3" data-testid={`${testId}.drawers`}>
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-heading font-semibold text-text">{tm('money.drawers.title')}</h2>
          {managesDrawers ? (
            <Button
              label={tm('money.drawers.add')}
              icon={Plus}
              variant="secondary"
              onClick={() => {
                setNotice(null);
                setEditing({ kind: 'drawer' });
              }}
              data-testid={`${testId}.addDrawer`}
            />
          ) : null}
        </div>
        <QueryPanel query={drawers} onRetry={() => setNonce((n) => n + 1)}>
          {(rows) => (
            <div className="rounded-md border border-border bg-surface">
              <div
                aria-hidden
                className="grid grid-cols-[minmax(150px,4fr)_minmax(190px,5fr)_minmax(130px,4fr)_minmax(104px,auto)] gap-x-4 border-b border-border px-4 py-2 text-small font-semibold text-text-muted"
              >
                {/* Every drawer is cash: its name takes the kind's column, so the columns still
                    line up with the methods table under it. */}
                <span className="col-span-2">{tm('money.methods.name')}</span>
                <span>{tm('money.drawers.usedBy')}</span>
                <span />
              </div>
              <ul aria-label={tm('money.drawers.title')}>
                {drawersInOrder(rows).map((drawer) => (
                  <MethodRow
                    key={drawer.ref}
                    name={drawerLabel(drawer)}
                    active={drawer.active}
                    usedAt={drawerUsers(drawer, roles)}
                    onOpen={
                      managesDrawers
                        ? () => {
                            setNotice(null);
                            setEditing({ kind: 'drawer', drawer });
                          }
                        : undefined
                    }
                    testId={`${testId}.drawer.${drawer.ref}`}
                  />
                ))}
              </ul>
            </div>
          )}
        </QueryPanel>
      </section>
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-heading font-semibold text-text">{tm('money.methods.listTitle')}</h2>
          <Button
            label={tm('money.methods.add')}
            icon={Plus}
            variant="secondary"
            onClick={() => {
              setNotice(null);
              setEditing({ kind: 'add' });
            }}
            data-testid={`${testId}.add`}
          />
        </div>
        <QueryPanel query={query} onRetry={() => setNonce((n) => n + 1)}>
          {(rows) => (
            <div
              className="rounded-md border border-border bg-surface"
              data-testid={`${testId}.list`}
            >
              <div
                aria-hidden
                className="grid grid-cols-[minmax(150px,4fr)_minmax(190px,5fr)_minmax(130px,4fr)_minmax(104px,auto)] gap-x-4 border-b border-border px-4 py-2 text-small font-semibold text-text-muted"
              >
                <span>{tm('money.methods.name')}</span>
                <span>{tm('money.methods.kind')}</span>
                <span>{tm('money.methods.usedAt')}</span>
                <span />
              </div>
              <ul aria-label={tm('money.methods.title')}>
                {methodsInOrder(rows).map((account) => (
                  <MethodRow
                    key={account.id}
                    name={account.name}
                    kind={tm(KIND_KEY[account.kind])}
                    fee={methodFeeText(account, fees, xendit)}
                    active={account.active}
                    usedAt={
                      account.central
                        ? methodStores(account, stores)
                        : tm('money.methods.thisStore')
                    }
                    onOpen={
                      access.mayEdit(account)
                        ? () => {
                            setNotice(null);
                            setEditing({ kind: 'edit', account });
                          }
                        : undefined
                    }
                    testId={`${testId}.row.${account.id}`}
                  />
                ))}
              </ul>
              {rows.length === 0 ? (
                <StatePanel
                  icon={CreditCard}
                  title={tm('money.methods.none')}
                  hint={tm('money.methods.noneHint')}
                  testId={`${testId}.empty`}
                />
              ) : null}
            </div>
          )}
        </QueryPanel>
      </section>
      {editing?.kind === 'drawer' ? (
        <DrawerDialog
          key={editing.drawer?.ref ?? 'new'}
          drawer={editing.drawer}
          onDone={(saved) => {
            setNotice(saved);
            setEditing(null);
          }}
          onClose={() => setEditing(null)}
        />
      ) : editing === null ? null : (
        <MethodDialog
          key={editing.kind === 'edit' ? editing.account.id : 'new'}
          account={editing.kind === 'edit' ? editing.account : undefined}
          onDone={(saved) => {
            setNotice(saved);
            closeMethod();
          }}
          onClose={closeMethod}
        />
      )}
    </SettingsPanel>
  );
}

function MethodRow({
  name,
  kind,
  fee = null,
  active,
  usedAt,
  onOpen,
  testId,
}: {
  readonly name: string;
  /** Absent for a drawer, which is always cash: the name takes its column. */
  readonly kind?: string | undefined;
  /** What its bank keeps of each payment ("Biaya bank 0,7%"), or that its QR is Xendit's. */
  readonly fee?: string | null | undefined;
  readonly active: boolean;
  readonly usedAt: string;
  readonly onOpen?: (() => void) | undefined;
  readonly testId: string;
}): React.JSX.Element {
  const cells = (
    <>
      <span
        className={[
          'min-w-0 break-words text-body font-semibold',
          active ? 'text-text' : 'text-text-muted',
          kind === undefined ? 'col-span-2' : '',
        ].join(' ')}
      >
        {name}
      </span>
      {kind === undefined ? null : (
        <span className="flex min-w-0 flex-col text-body text-text-muted">
          {kind}
          {fee === null ? null : <span className="text-balance break-words text-small">{fee}</span>}
        </span>
      )}
      <span className="min-w-0 break-words text-body text-text-muted">{usedAt}</span>
      <span className="flex justify-end">
        {active ? null : <Chip label={tm('money.methods.inactive')} icon={CircleOff} />}
      </span>
    </>
  );
  return (
    <li className="border-b border-border last:border-b-0" data-testid={testId}>
      {onOpen === undefined ? (
        <div className={GRID}>{cells}</div>
      ) : (
        <button
          type="button"
          onClick={onOpen}
          className={`${GRID} cursor-pointer hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none`}
          data-testid={`${testId}.open`}
        >
          {cells}
        </button>
      )}
    </li>
  );
}

export function MethodDialog({
  account,
  firstKind,
  onDone,
  onClose,
}: {
  readonly account?: PaymentAccountRow | undefined;
  /** The kind a new one starts as. */
  readonly firstKind?: PaymentAccountKind | undefined;
  readonly onDone: (notice: string) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const form = usePaymentMethodForm(account, firstKind);
  const { xendit } = form;
  const testId = 'money.desk.methodForm';
  return (
    <MoneyDialog
      title={form.title}
      runner={form.runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={form.saveLabel}
      onSubmit={() => form.save(onDone, onClose)}
      size="md"
      testId={testId}
    >
      <div className="flex flex-col gap-2">
        <span className="text-small font-semibold text-text">{tm('money.methods.kind')}</span>
        {account === undefined ? (
          <Segmented
            options={PAYMENT_ACCOUNT_KINDS.map((value) => ({ value, label: tm(KIND_KEY[value]) }))}
            value={form.kind}
            onChange={form.setKind}
            label={tm('money.methods.kind')}
            testId={`${testId}.kind`}
          />
        ) : (
          <span className="text-body font-semibold text-text" data-testid={`${testId}.kind`}>
            {tm(KIND_KEY[form.kind])}
          </span>
        )}
      </div>
      <TextField
        label={tm('money.methods.name')}
        placeholder={form.example}
        value={form.name}
        onChange={(event) => form.setName(event.target.value)}
        maxLength={MAX_ACCOUNT_NAME}
        error={form.nameError}
        autoComplete="off"
        data-testid={`${testId}.name`}
      />
      {form.choosesCentral ? (
        <Switch
          label={tm('money.methods.allStores')}
          checked={form.central}
          onChange={form.setCentral}
          testId={`${testId}.central`}
        />
      ) : null}
      {form.picksStores ? (
        <div className="flex flex-col gap-2" data-testid={`${testId}.stores`}>
          <span className="text-small font-semibold text-text">{tm('money.methods.usedAt')}</span>
          <Segmented
            options={[
              { value: 'all', label: tm('money.methods.central') },
              { value: 'some', label: tm('money.methods.someStores') },
            ]}
            value={form.everyStore ? 'all' : 'some'}
            onChange={(value) => form.setEveryStore(value === 'all')}
            label={tm('money.methods.usedAt')}
            testId={`${testId}.scope`}
          />
          {form.everyStore ? null : (
            <>
              <ChipGrid
                label={tm('money.methods.someStores')}
                options={form.stores.map((store) => ({ value: store.id, label: store.name }))}
                isSelected={(id) => form.picked.includes(id)}
                onToggle={form.togglePicked}
                testIdOf={(id) => `${testId}.store.${id}`}
              />
              {form.tried && form.noStore ? (
                // As a field's own error reads (TextField).
                <p
                  role="alert"
                  className="text-small text-danger"
                  data-testid={`${testId}.storeError`}
                >
                  {tm('money.methods.storeRequired')}
                </p>
              ) : null}
            </>
          )}
        </div>
      ) : null}
      <BankSection form={form.bank} testId={`${testId}.bank`} />
      <FeeSection
        form={form.fee}
        xendit={xendit !== null && xendit.connection !== null}
        testId={`${testId}.fee`}
      />
      {account === undefined ? null : (
        <Switch
          label={tm('money.methods.active')}
          caption={tm('money.methods.activeCaption')}
          checked={form.active}
          onChange={form.setActive}
          testId={`${testId}.active`}
        />
      )}
      {xendit === null ? null : (
        <QrisConnectSection
          control={xendit}
          name={account?.name ?? ''}
          incomplete={form.keyIncomplete}
          testId={`${testId}.qris`}
        />
      )}
    </MoneyDialog>
  );
}

function DrawerDialog({
  drawer,
  onDone,
  onClose,
}: {
  readonly drawer: DrawerRow | undefined;
  readonly onDone: (notice: string) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const form = useDrawerForm(drawer);
  const testId = 'money.desk.drawerForm';
  return (
    <MoneyDialog
      title={tm(drawer === undefined ? 'money.drawers.addTitle' : 'money.drawers.editTitle')}
      runner={form.runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={tm('money.methods.save')}
      onSubmit={() => form.save(onDone, onClose)}
      submitDisabled={form.holdsCash !== null}
      hint={form.holdsCash}
      size="md"
      testId={testId}
    >
      <TextField
        label={tm('money.methods.name')}
        placeholder={tm('money.drawers.namePlaceholder')}
        value={form.name}
        onChange={(event) => form.setName(event.target.value)}
        maxLength={MAX_ACCOUNT_NAME}
        error={form.nameError ?? undefined}
        autoComplete="off"
        data-testid={`${testId}.name`}
      />
      <div className="flex flex-col gap-2" data-testid={`${testId}.users`}>
        <span className="text-small font-semibold text-text">{tm('money.drawers.usedBy')}</span>
        <Segmented
          options={[
            { value: 'all', label: tm('money.drawers.everyone') },
            { value: 'some', label: tm('money.drawers.someRoles') },
          ]}
          value={form.everyone ? 'all' : 'some'}
          onChange={(value) => form.setEveryone(value === 'all')}
          label={tm('money.drawers.usedBy')}
          testId={`${testId}.scope`}
        />
        {form.everyone ? null : (
          <>
            <ChipGrid
              label={tm('money.drawers.someRoles')}
              options={form.roles.map((role) => ({ value: role.id, label: role.name }))}
              isSelected={(id) => form.picked.includes(id)}
              onToggle={form.togglePicked}
              testIdOf={(id) => `${testId}.role.${id}`}
            />
            {form.tried && form.noRole ? (
              // As a field's own error reads (TextField).
              <p
                role="alert"
                className="text-small text-danger"
                data-testid={`${testId}.roleError`}
              >
                {tm('money.drawers.roleRequired')}
              </p>
            ) : null}
          </>
        )}
      </div>
      <MoneyField
        label={tm('money.drawers.cashOutLimit')}
        hint={tm('money.drawers.cashOutLimitHint')}
        value={form.cashOutLimit}
        onChange={form.setCashOutLimit}
        max={MAX_AMOUNT}
        prefix={tm('money.pay.currency')}
        error={form.tried && form.limitMissing ? tm('money.drawers.limitRequired') : undefined}
        data-testid={`${testId}.cashOutLimit`}
      />
      {drawer === undefined || !form.switchable ? null : (
        <Switch
          label={tm('money.methods.active')}
          caption={tm('money.drawers.activeCaption')}
          checked={form.active}
          onChange={form.setActive}
          testId={`${testId}.active`}
        />
      )}
    </MoneyDialog>
  );
}
