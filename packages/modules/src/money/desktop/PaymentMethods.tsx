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
  Switch,
  TextField,
  ChipGrid,
} from '@bolusi/ui-web';
import { CircleOff, Plus } from 'lucide-react';
import { useState } from 'react';

import { QueryPanel } from '../../screen-kit/desktop/index.js';
import { MoneyField } from '../../screen-kit/desktop/money-field.js';

import { MAX_ACCOUNT_NAME, MAX_AMOUNT, type PaymentAccountKind } from '../constants.js';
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
  bankHeading,
  groupsOf,
  KIND_KEY,
  methodFeeText,
  methodStores,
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
import { MoneyDialog } from './parts.js';

type Editing =
  | {
      readonly kind: 'add';
      readonly firstKind?: PaymentAccountKind | undefined;
      /** The bank account a new QRIS or card machine is added under. */
      readonly into?: string | undefined;
    }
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
  const roles = useMoneyRoles();
  const managesDrawers = useMayManageDrawers();
  const testId = 'money.desk.methods';
  const open = (next: Editing): void => {
    setNotice(null);
    setEditing(next);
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
            label={tm('money.methods.addAccount')}
            icon={Plus}
            variant="secondary"
            onClick={() => {
              setNotice(null);
              setEditing({ kind: 'add', firstKind: 'transfer' });
            }}
            data-testid={`${testId}.addBank`}
          />
        </div>
        <QueryPanel query={query} onRetry={() => setNonce((n) => n + 1)}>
          {(rows) => (
            <div className="flex flex-col gap-4" data-testid={`${testId}.list`}>
              {groupsOf(rows).map(({ bank, methods }) => {
                const into = bank?.id ?? 'none';
                const heading = bankHeading(bank, stores, openBanks(rows).length > 0);
                return (
                  <section
                    key={into}
                    aria-label={heading.title}
                    className="rounded-md border border-border bg-surface"
                    data-testid={`${testId}.bank.${into}`}
                  >
                    <div
                      className={`flex justify-between gap-4 px-4 py-3 ${heading.note === null ? 'items-center' : 'items-start'}`}
                    >
                      <div className="min-w-0">
                        <h3 className="break-words text-body font-semibold text-text">
                          {heading.title}
                        </h3>
                        {heading.note === null ? null : (
                          <p className="break-words text-small text-text-muted">{heading.note}</p>
                        )}
                      </div>
                      {bank !== null && access.mayEdit(bank) ? (
                        <Button
                          edge="end"
                          label={tm('money.methods.edit')}
                          aria-label={tm('money.methods.editLabel', { name: bank.name })}
                          variant="text"
                          size="sm"
                          onClick={() => open({ kind: 'edit', account: bank })}
                          data-testid={`${testId}.row.${bank.id}.open`}
                        />
                      ) : null}
                    </div>
                    <ul aria-label={heading.title} className="border-t border-border">
                      {methodsInOrder(methods).map((account) => (
                        <MethodRow
                          key={account.id}
                          name={account.name}
                          kind={tm(KIND_KEY[account.kind])}
                          fee={methodFeeText(account, fees)}
                          active={account.active}
                          usedAt={
                            account.central
                              ? methodStores(account, stores)
                              : tm('money.methods.thisStore')
                          }
                          onOpen={
                            access.mayEdit(account)
                              ? () => open({ kind: 'edit', account })
                              : undefined
                          }
                          testId={`${testId}.row.${account.id}`}
                        />
                      ))}
                      {bank?.active === false ? null : (
                        <li className="px-4 py-2">
                          <Button
                            edge="start"
                            label={tm('money.methods.add')}
                            icon={Plus}
                            variant="text"
                            size="sm"
                            onClick={() => open({ kind: 'add', into: bank?.id })}
                            data-testid={`${testId}.add.${into}`}
                          />
                        </li>
                      )}
                    </ul>
                  </section>
                );
              })}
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
          firstKind={editing.kind === 'add' ? editing.firstKind : undefined}
          into={editing.kind === 'add' ? editing.into : undefined}
          onDone={(saved) => {
            setNotice(saved);
            setEditing(null);
          }}
          onClose={() => setEditing(null)}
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
  /** What its bank keeps of each payment ("Biaya bank 0,7%"), or its account. */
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
  into,
  onDone,
  onClose,
}: {
  readonly account?: PaymentAccountRow | undefined;
  /** The kind a new one starts as. */
  readonly firstKind?: PaymentAccountKind | undefined;
  /** The bank account a new QRIS or card machine is added under. */
  readonly into?: string | undefined;
  readonly onDone: (notice: string) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const form = usePaymentMethodForm(account, firstKind, into);
  const testId = 'money.desk.methodForm';
  return (
    <MoneyDialog
      title={form.title}
      runner={form.runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={tm('money.methods.save')}
      onSubmit={() => form.save(onDone, onClose)}
      submitDisabled={form.keepsActive !== null}
      hint={form.keepsActive}
      size="md"
      testId={testId}
    >
      {account !== undefined || form.kind === 'transfer' ? null : (
        <div className="flex flex-col gap-2">
          <span className="question -mb-1">{tm('money.methods.kind')}</span>
          <Segmented<PaymentAccountKind>
            options={PAYING_KINDS.map((value) => ({ value, label: tm(KIND_KEY[value]) }))}
            value={form.kind}
            onChange={form.setKind}
            label={tm('money.methods.kind')}
            testId={`${testId}.kind`}
          />
        </div>
      )}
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
          caption={tm('money.methods.allStoresCaption')}
          checked={form.central}
          onChange={form.setCentral}
          testId={`${testId}.central`}
        />
      ) : null}
      {form.picksStores ? (
        <div className="flex flex-col gap-2" data-testid={`${testId}.stores`}>
          <span className="question -mb-1">{tm('money.methods.usedAt')}</span>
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
      {form.paidInto === null ? null : (
        <div className="flex flex-col gap-2">
          <span className="question -mb-1">{tm('money.methods.paidInto')}</span>
          <Segmented
            options={form.paidInto.options}
            value={form.paidInto.value}
            onChange={form.paidInto.set}
            label={tm('money.methods.paidInto')}
            testId={`${testId}.paidInto`}
          />
          {form.paidInto.moves === null ? null : (
            <p className="text-small text-text-muted" data-testid={`${testId}.paidIntoMoves`}>
              {form.paidInto.moves}
            </p>
          )}
        </div>
      )}
      {form.transfers === null ? null : (
        <Switch
          label={tm('money.methods.transfers')}
          caption={tm('money.methods.transfersCaption')}
          checked={form.transfers.on}
          onChange={form.transfers.set}
          testId={`${testId}.transfers`}
        />
      )}
      <BankSection form={form.bank} testId={`${testId}.bank`} />
      <FeeSection form={form.fee} testId={`${testId}.fee`} />
      {account === undefined ? null : (
        <Switch
          label={tm('money.methods.active')}
          caption={tm('money.methods.activeCaption')}
          checked={form.active}
          onChange={form.setActive}
          testId={`${testId}.active`}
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
        <span className="question -mb-1">{tm('money.drawers.usedBy')}</span>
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
