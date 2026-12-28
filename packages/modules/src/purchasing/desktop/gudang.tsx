// What the store owes a Gudang on the counter PC: a line above the bills, and the pane it opens,
// with what came in at harga kirim, the payments, and Bayar ke Gudang. The figures and forms are
// the phone's (gudang/account.tsx, pay.tsx).
import { formatDayInText, formatMoney, keepCodeWhole, t } from '@bolusi/i18n';
import { Banner, Button, IconButton, Section, StatePanel } from '@bolusi/ui-web';
import { Handshake, SearchX, Warehouse, X, type LucideIcon } from 'lucide-react';
import { useState } from 'react';

import { useDoneNote } from '../../screen-kit/index.js';
import { QueryPanel } from '../../screen-kit/desktop/index.js';
import type { ConsignmentDebtRow } from '../consignment/queries.js';
import { PURCHASING_PERMISSION } from '../constants.js';
import { tp, type PurchasingKey } from '../i18n.js';
import {
  gudangPaymentWhen,
  gudangKirimanWhen,
  gudangStandingLead,
  gudangStandingText,
  useGudangAccount,
  type GudangStanding,
} from '../gudang/account.js';
import type { GudangPaymentRow } from '../gudang/queries.js';
import { usePurchasingRuntime, type GudangChoice } from '../runtime.js';
import { GudangPayDialog, VoidGudangPaymentDialog } from './payments.js';
import { paymentCancellable } from '../payments/queries.js';

/** Each Gudang's account as one line above the bills table; a click opens it beside the list. */
export function GudangLines({
  gudangs,
  openId,
  onOpen,
  testId,
}: {
  readonly gudangs: readonly GudangStanding[];
  readonly openId: string | null;
  readonly onOpen: (gudang: GudangChoice) => void;
  readonly testId: string;
}): React.JSX.Element | null {
  if (gudangs.length === 0) return null;
  return (
    <ul className="border-b border-border" data-testid={`${testId}.gudangs`}>
      {gudangs.map(({ gudang, account }) => (
        <li key={gudang.id}>
          <AccountLine
            icon={Warehouse}
            title={tp('purchasing.gudang.title', { name: gudang.name })}
            standing={gudangStandingText(account)}
            owing={account.owed > 0}
            open={openId === gudang.id}
            label={tp('purchasing.gudang.openLabel', { name: gudang.name })}
            onOpen={() => onOpen(gudang)}
            testId={`${testId}.gudang.${gudang.id}`}
          />
        </li>
      ))}
    </ul>
  );
}

/** Whom the store still owes for Titip jual, which has no bill: a line each, opening the supplier. */
export function ConsignmentDebtLines({
  debts,
  onOpen,
  testId,
}: {
  readonly debts: readonly ConsignmentDebtRow[];
  readonly onOpen: (supplierId: string) => void;
  readonly testId: string;
}): React.JSX.Element | null {
  if (debts.length === 0) return null;
  return (
    <ul className="border-b border-border" data-testid={`${testId}.titip`}>
      {debts.map((debt) => (
        <li key={debt.supplierId}>
          <AccountLine
            icon={Handshake}
            title={tp('purchasing.consignment.debt', { supplier: debt.supplierName })}
            standing={tp('purchasing.consignment.owedLine', { amount: formatMoney(debt.owed) })}
            owing
            open={false}
            label={tp('purchasing.consignment.openDebt', {
              supplier: debt.supplierName,
              amount: formatMoney(debt.owed),
            })}
            onOpen={() => onOpen(debt.supplierId)}
            testId={`${testId}.titip.${debt.supplierId}`}
          />
        </li>
      ))}
    </ul>
  );
}

/** What the store owes someone outside its bills: whose account, and how it stands. */
function AccountLine({
  icon: Icon,
  title,
  standing,
  owing,
  open,
  label,
  onOpen,
  testId,
}: {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly standing: string;
  readonly owing: boolean;
  /** Open beside the list. */
  readonly open: boolean;
  readonly label: string;
  readonly onOpen: () => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={label}
      aria-pressed={open}
      className={`flex w-full items-center gap-3 px-6 py-3 text-left ${
        open ? 'bg-info-bg' : 'hover:bg-surface-alt'
      }`}
      data-testid={testId}
    >
      <Icon aria-hidden className="size-5 shrink-0 text-text-muted" />
      <span className="min-w-0 flex-1 text-body font-semibold text-text">{title}</span>
      <span
        className={`tabular shrink-0 text-body ${
          owing ? 'font-semibold text-text' : 'text-text-muted'
        }`}
      >
        {standing}
      </span>
    </button>
  );
}

/** One Gudang's account beside the bills. */
export function GudangPane({
  gudang,
  onClose,
}: {
  readonly gudang: GudangChoice;
  readonly onClose: () => void;
}): React.JSX.Element {
  const runtime = usePurchasingRuntime();
  const pays = runtime.hasPermission(PURCHASING_PERMISSION.paySuppliers);
  const [nonce, setNonce] = useState(0);
  const [task, setTask] = useState<
    | { readonly kind: 'none' | 'pay' }
    | { readonly kind: 'void'; readonly payment: GudangPaymentRow }
  >({ kind: 'none' });
  const { note: done, say } = useDoneNote<PurchasingKey>((key) => tp(key));
  const query = useGudangAccount(gudang.id, nonce);
  const account = query.status === 'ready' ? query.data : undefined;
  const testId = 'purchasing.desk.gudang';
  return (
    <section
      aria-label={tp('purchasing.gudang.title', { name: gudang.name })}
      data-testid={testId}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col border-l border-border bg-surface focus:outline-none"
    >
      <QueryPanel query={query} onRetry={() => setNonce((n) => n + 1)}>
        {(row) =>
          row === undefined ? (
            <StatePanel
              icon={SearchX}
              title={t('core.errors.ENTITY_NOT_FOUND')}
              action={<Button label={t('core.action.close')} onClick={onClose} />}
              testId={`${testId}.missing`}
            />
          ) : (
            <>
              <header className="flex flex-col gap-4 border-b border-border px-6 pb-4 pt-4">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <h2 className="text-heading font-semibold text-text">{gudang.name}</h2>
                    {gudangStandingLead(row).label === null ? null : (
                      <p className="mt-2 text-small text-text-muted">
                        {gudangStandingLead(row).label}
                      </p>
                    )}
                    <p
                      className="tabular text-title font-bold text-text"
                      data-testid={`${testId}.standing`}
                    >
                      {gudangStandingLead(row).figure}
                    </p>
                  </div>
                  <IconButton
                    icon={X}
                    label={tp('purchasing.desk.close')}
                    className="-mr-2 shrink-0"
                    onClick={onClose}
                    data-testid={`${testId}.close`}
                  />
                </div>
                {pays ? (
                  <div className="flex justify-end">
                    <Button
                      label={tp('purchasing.gudang.pay')}
                      variant={row.owed > 0 ? 'primary' : 'secondary'}
                      onClick={() => {
                        say(null);
                        setTask({ kind: 'pay' });
                      }}
                      data-testid={`${testId}.pay`}
                    />
                  </div>
                ) : null}
              </header>
              <div className="min-h-0 flex-1 scroll-pane-6">
                <div className="flex flex-col gap-8 pb-10 pt-4">
                  {done === null ? null : (
                    <Banner
                      tone="success"
                      message={tp(done)}
                      onDismiss={() => say(null)}
                      dismissLabel={t('core.action.close')}
                    />
                  )}
                  {row.unpriced === 0 ? null : (
                    <Banner
                      tone="info"
                      message={tp('purchasing.gudang.unpriced', { count: row.unpriced })}
                    />
                  )}
                  <dl className="flex flex-col gap-1" data-testid={`${testId}.totals`}>
                    <Total label={tp('purchasing.gudang.received')} value={row.received} />
                    {row.returned === 0 ? null : (
                      <Total label={tp('purchasing.gudang.returned')} value={-row.returned} />
                    )}
                    <Total label={tp('purchasing.gudang.paid')} value={-row.paid} />
                  </dl>
                  {row.payments.length === 0 ? null : (
                    <Section title={tp('purchasing.gudang.payments')} testId={`${testId}.payments`}>
                      <ul>
                        {row.payments.map((payment) => {
                          const cancelled = payment.voidedAt !== null;
                          return (
                            <li
                              key={payment.id}
                              className="flex items-baseline gap-4 border-b border-border py-2 last:border-b-0"
                              data-testid={`${testId}.payment.${payment.id}`}
                            >
                              <span className="flex min-w-0 flex-1 flex-col">
                                <span className="text-body text-text">
                                  {gudangPaymentWhen(payment)}
                                </span>
                                {payment.reference === null ? null : (
                                  <span className="text-small text-text-muted">
                                    {payment.reference}
                                  </span>
                                )}
                                {cancelled ? (
                                  <span className="text-small text-text-muted">
                                    {tp('purchasing.pay.voided', {
                                      reason: payment.voidReason ?? '',
                                    })}
                                  </span>
                                ) : null}
                              </span>
                              {paymentCancellable(payment) && pays ? (
                                <Button
                                  label={tp('purchasing.pay.void')}
                                  aria-label={tp('purchasing.pay.voidLabel', {
                                    amount: formatMoney(payment.amount),
                                    date: formatDayInText(payment.createdAt),
                                  })}
                                  variant="dangerText"
                                  onClick={() => {
                                    say(null);
                                    setTask({ kind: 'void', payment });
                                  }}
                                  data-testid={`${testId}.payment.${payment.id}.void`}
                                />
                              ) : null}
                              <span
                                className={
                                  cancelled
                                    ? 'tabular shrink-0 text-body text-text-muted line-through'
                                    : 'tabular shrink-0 text-body text-text'
                                }
                              >
                                {formatMoney(payment.amount)}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </Section>
                  )}
                  <Section title={tp('purchasing.gudang.arrivals')} testId={`${testId}.arrivals`}>
                    {row.arrivals.length === 0 ? (
                      <p className="text-body text-text-muted">
                        {tp('purchasing.gudang.noArrivals')}
                      </p>
                    ) : (
                      <ul>
                        {row.arrivals.map((arrival) => (
                          <li
                            key={arrival.arrivalId}
                            className="flex items-baseline gap-4 border-b border-border py-2 last:border-b-0"
                            data-testid={`${testId}.arrival.${arrival.arrivalId}`}
                          >
                            <span className="flex min-w-0 flex-1 flex-col">
                              <span className="text-body text-text">
                                {keepCodeWhole(arrival.transferNumber)}
                              </span>
                              <span className="text-small text-text-muted">
                                {gudangKirimanWhen(arrival)}
                              </span>
                              {arrival.unpriced === 0 ? null : (
                                <span className="text-small text-warning">
                                  {tp('purchasing.gudang.unpricedLine', {
                                    count: arrival.unpriced,
                                  })}
                                </span>
                              )}
                            </span>
                            <span className="tabular shrink-0 text-body text-text">
                              {formatMoney(arrival.amount)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Section>
                </div>
              </div>
            </>
          )
        }
      </QueryPanel>
      {account === undefined ? null : task.kind === 'pay' ? (
        <GudangPayDialog
          gudang={gudang}
          account={account}
          onClose={() => setTask({ kind: 'none' })}
          onDone={() => {
            setTask({ kind: 'none' });
            say('purchasing.done.paid');
          }}
        />
      ) : task.kind === 'void' ? (
        <VoidGudangPaymentDialog
          gudang={gudang}
          payment={task.payment}
          onClose={() => setTask({ kind: 'none' })}
          onDone={() => {
            setTask({ kind: 'none' });
            say('purchasing.done.paymentVoided');
          }}
        />
      ) : null}
    </section>
  );
}

function Total({
  label,
  value,
}: {
  readonly label: string;
  readonly value: number;
}): React.JSX.Element {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-body text-text-muted">{label}</dt>
      <dd className="tabular text-body text-text">{formatMoney(value)}</dd>
    </div>
  );
}
