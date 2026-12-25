// A supplier's Titip jual on the counter PC: the block on the supplier's page (what is on the
// shelf, what the pieces gone come to, the visits) and its dialogs: "Terima barang titip jual",
// "Ambil kembali" and the statement sent to the supplier. The rules and words are the phone's
// (consignment-page.tsx, consignment-message.ts).
import { whatsAppNumber } from '../../shared/whatsapp.js';
import { sendToSupplier } from './send-message.js';
import { formatMoney, t } from '@bolusi/i18n';
import { Button, Dialog, Segmented, TextArea } from '@bolusi/ui-web';
import { useEffect, useState } from 'react';

import { QtyField } from '../../inventory/desktop/fields.js';
import { DayField } from '../../screen-kit/desktop/day-field.js';
import { QueryPanel, TaskDialog } from '../../screen-kit/desktop/index.js';
import { useToastScope } from '../../screen-kit/toast.js';
import type { ConsignmentItemRow, SupplierConsignmentRow } from '../consignment/queries.js';
import { statementMessage } from '../consignment-message.js';
import {
  STATEMENT_START_KEY,
  consignmentItemFacts,
  consignmentOwedFact,
  consignmentSoldLine,
  consignmentVisitLine,
  hasConsignment,
  statementStartShown,
  statementStarts,
  useConsignmentVisit,
  useStatementPeriod,
  useSupplierConsignment,
  visitGroups,
  type ConsignmentDirection,
} from '../consignment-page.js';
import { MAX_PURCHASING_NOTE } from '../constants.js';
import { tp } from '../i18n.js';
import type { SupplierRow } from '../queries.js';
import type { PaymentRow } from '../payments/queries.js';
import { useOrderStoreName } from '../runtime.js';
import { PaymentLines } from './PaymentLines.js';
import { entryDiscardCopy } from '../../screen-kit/discard-copy.js';

/** What the block asks the supplier's page to open. */
export type ConsignmentTask =
  | {
      readonly kind: 'visit';
      readonly direction: ConsignmentDirection;
      readonly items: readonly ConsignmentItemRow[];
    }
  | { readonly kind: 'report' }
  | { readonly kind: 'pay'; readonly owed: number }
  | { readonly kind: 'voidPayment'; readonly payment: PaymentRow };

/** The supplier page's Titip jual block; nothing for a supplier who never had any. */
export function ConsignmentBlock({
  consignment,
  canMove,
  canPay,
  onTask,
  testId,
}: {
  readonly consignment: SupplierConsignmentRow | null;
  readonly canMove: boolean;
  readonly canPay: boolean;
  readonly onTask: (task: ConsignmentTask) => void;
  readonly testId: string;
}): React.JSX.Element | null {
  if (!hasConsignment(consignment)) return null;
  const { items, money, visits, payments } = consignment;
  const held = items.some((item) => item.onHand > 0 || item.rusak > 0);
  const owed = money === null ? null : consignmentOwedFact(money);
  return (
    <section data-testid={testId}>
      <h3 className="border-b border-border pb-1 text-body font-semibold text-text">
        {tp('purchasing.consignment.title')}{' '}
        <span className="font-normal text-text-muted">
          {tp('purchasing.consignment.itemCount', { count: items.length })}
        </span>
      </h3>
      {money === null || owed === null ? null : (
        <div className="flex items-center justify-between gap-3 py-2">
          <p className="text-body text-text">{owed.label}</p>
          <div className="flex items-center gap-3">
            {owed.amount === null ? null : (
              <span
                className="text-body font-semibold tabular-nums text-text"
                data-testid={`${testId}.owed`}
              >
                {formatMoney(owed.amount)}
              </span>
            )}
            {canPay && money.owed > 0 ? (
              <Button
                label={tp('purchasing.consignment.pay')}
                aria-label={tp('purchasing.consignment.payTitle')}
                variant="secondary"
                size="sm"
                onClick={() => onTask({ kind: 'pay', owed: money.owed })}
                data-testid={`${testId}.pay`}
              />
            ) : null}
          </div>
        </div>
      )}
      {/* The section's own next step leads, outlined: the page's filled button stays the only one. */}
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        {canMove ? (
          <>
            <Button
              label={tp('purchasing.consignment.receive')}
              variant="secondary"
              size="sm"
              onClick={() => onTask({ kind: 'visit', direction: 'in', items })}
              data-testid={`${testId}.receive`}
            />
            {held ? (
              <Button
                label={tp('purchasing.consignment.takeBack')}
                variant="text"
                size="sm"
                onClick={() => onTask({ kind: 'visit', direction: 'out', items })}
                data-testid={`${testId}.takeBack`}
              />
            ) : null}
          </>
        ) : null}
        {money === null ? null : (
          <Button
            label={tp('purchasing.consignment.report')}
            variant="text"
            size="sm"
            onClick={() => onTask({ kind: 'report' })}
            data-testid={`${testId}.report`}
          />
        )}
      </div>
      <ul className="divide-y divide-border border-t border-border">
        {items.map((item) => {
          const sold = consignmentSoldLine(item);
          return (
            <li key={item.itemId} className="py-2" data-testid={`${testId}.item.${item.itemId}`}>
              <p className="break-words text-body font-semibold text-text">{item.name}</p>
              <p className="tabular flex flex-wrap gap-x-4 text-small text-text-muted">
                {consignmentItemFacts(item).map((fact) => (
                  <span key={fact}>{fact}</span>
                ))}
              </p>
              {sold === null ? null : (
                <p className="flex items-start justify-between gap-3 text-small text-text">
                  <span>{sold.label}</span>
                  <span className="shrink-0 text-body font-semibold tabular-nums">
                    {sold.amount}
                  </span>
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {payments.length === 0 ? null : (
        <div className="mt-3" data-testid={`${testId}.payments`}>
          <p className="text-small text-text-muted">{tp('purchasing.pay.payments')}</p>
          <PaymentLines
            rows={payments}
            onVoid={canPay ? (payment) => onTask({ kind: 'voidPayment', payment }) : null}
            testId={`${testId}.payment`}
          />
        </div>
      )}
      {visits.length === 0 ? null : (
        <div className="mt-3" data-testid={`${testId}.visits`}>
          <p className="text-small text-text-muted">{tp('purchasing.consignment.history')}</p>
          <ul className="divide-y divide-border">
            {visits.map((visit) => {
              const line = consignmentVisitLine(visit);
              return (
                <li key={visit.id} className="py-1.5" data-testid={`${testId}.visit.${visit.id}`}>
                  <p className="text-body text-text">{line.title}</p>
                  <p className="tabular text-small text-text-muted">{line.meta}</p>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

/** "Terima barang titip jual" or "Ambil kembali": how many of each of the supplier's items. */
export function ConsignmentVisitDialog({
  supplier,
  direction,
  items,
  onClose,
  onDone,
}: {
  readonly supplier: Pick<SupplierRow, 'id' | 'name'>;
  readonly direction: ConsignmentDirection;
  readonly items: readonly ConsignmentItemRow[];
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useConsignmentVisit(direction, supplier.id, items, onDone);
  const testId = `purchasing.desk.consignment.${direction}`;
  return (
    <TaskDialog
      title={tp(
        direction === 'in'
          ? 'purchasing.consignment.receiveTitle'
          : 'purchasing.consignment.takeBackTitle',
      )}
      description={supplier.name}
      runner={form.runner}
      dirty={form.dirty}
      discard={entryDiscardCopy()}
      onClose={onClose}
      submitLabel={form.primaryLabel}
      onSubmit={form.save}
      submitDisabled={form.gap !== null}
      hint={form.gap}
      size="md"
      testId={testId}
    >
      {form.lines.length === 0 ? (
        <p className="py-4 text-body text-text-muted" data-testid={`${testId}.empty`}>
          {tp('purchasing.consignment.nothingHere')}
        </p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {visitGroups(form.lines).map((group, g) => (
            <li key={group.itemId} className="py-2">
              {direction === 'out' ? (
                <p className="break-words text-body font-semibold text-text">{group.name}</p>
              ) : null}
              {group.lines.map((line, i) => (
                <div
                  key={line.key}
                  className="flex items-center gap-4 py-1"
                  data-testid={`${testId}.line.${line.key}`}
                >
                  <div className="min-w-0 flex-1">
                    {direction === 'in' ? (
                      <p className="break-words text-body font-semibold text-text">{line.name}</p>
                    ) : null}
                    <p
                      className={
                        direction === 'in'
                          ? 'tabular text-small text-text-muted'
                          : 'tabular text-body text-text'
                      }
                    >
                      {line.detail}
                    </p>
                  </div>
                  <div className="shrink-0">
                    <QtyField
                      label={`${tp('purchasing.consignment.qty', { name: line.name })} (${line.detail})`}
                      labelHidden
                      value={line.qty}
                      onChange={(qty) => form.setQty(line.key, qty)}
                      min={0}
                      max={line.max}
                      autoFocus={g === 0 && i === 0}
                      testId={`${testId}.line.${line.key}.qty`}
                    />
                  </div>
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
      <TextArea
        label={tp('purchasing.consignment.note')}
        value={form.note}
        onChange={(event) => form.setNote(event.target.value)}
        maxLength={MAX_PURCHASING_NOTE}
        rows={2}
        data-testid={`${testId}.note`}
      />
    </TaskDialog>
  );
}

/** "Kirim laporan": the statement as it will be sent, counted from the day picked. */
export function ConsignmentReportDialog({
  supplier,
  onClose,
  onSaid,
}: {
  readonly supplier: Pick<SupplierRow, 'id' | 'name' | 'phone'>;
  readonly onClose: () => void;
  /** What sending did, when it has something to say ("Disalin."). */
  readonly onSaid: (message: string) => void;
}): React.JSX.Element {
  const period = useStatementPeriod();
  const [retry, setRetry] = useState(0);
  const { query } = useSupplierConsignment(supplier.id, period.since, retry);
  const [everPaid, setEverPaid] = useState<boolean | null>(null);
  const storeName = useOrderStoreName();
  const testId = 'purchasing.desk.consignment.report';
  // A screen of its own: the toast of the step before it goes, as for a task dialog.
  useToastScope(`task:${testId}`, { over: true });
  const statement = query.status === 'ready' ? query.data : null;
  const paidNow = statement === null ? null : statement.lastPaidAt !== null;
  useEffect(() => {
    if (paidNow !== null) setEverPaid(paidNow);
  }, [paidNow]);
  const shown = statementStartShown(period, statement);
  const input =
    statement === null
      ? null
      : {
          supplierName: supplier.name,
          supplierPhone: supplier.phone,
          storeName,
          today: Date.now(),
          statement,
        };
  const reachable = whatsAppNumber(supplier.phone) !== null;
  const send = (): void => {
    if (input === null) return;
    void sendToSupplier(supplier.phone, statementMessage(input)).then((said) => {
      if (said !== null) onSaid(tp(said));
    });
  };
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tp('purchasing.consignment.reportTitle')}
      description={supplier.name}
      closeLabel={t('core.action.close')}
      size="md"
      testId={testId}
      footer={
        <>
          <Button label={t('core.action.back')} onClick={onClose} data-testid={`${testId}.back`} />
          <Button
            label={tp(reachable ? 'purchasing.consignment.send' : 'purchasing.consignment.copy')}
            variant="primary"
            onClick={send}
            disabled={input === null}
            data-testid={`${testId}.send`}
          />
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div role="group" aria-label={tp('purchasing.consignment.period')}>
          <p className="mb-2 text-small font-semibold text-text">
            {tp('purchasing.consignment.period')}
          </p>
          <Segmented
            label={tp('purchasing.consignment.period')}
            options={statementStarts(everPaid === true).map((start) => ({
              value: start,
              label: tp(STATEMENT_START_KEY[start]),
            }))}
            value={shown}
            onChange={period.setStart}
            testId={`${testId}.start`}
          />
          {everPaid === false ? (
            <p className="mt-2 text-small text-text-muted" data-testid={`${testId}.neverPaid`}>
              {tp('purchasing.consignment.neverPaid')}
            </p>
          ) : null}
          {shown === 'other' ? (
            <div className="mt-2">
              <DayField
                label={tp('purchasing.consignment.dateField')}
                value={period.day}
                onChange={period.setDay}
                now={Date.now()}
                max={Date.now()}
                testId={`${testId}.date`}
              />
            </div>
          ) : null}
        </div>
        {period.since === null ? null : (
          <div>
            <p className="mb-2 text-small font-semibold text-text">
              {tp('purchasing.consignment.preview')}
            </p>
            <QueryPanel query={query} onRetry={() => setRetry((n) => n + 1)}>
              {() =>
                input === null ? null : (
                  <pre
                    className="whitespace-pre-wrap break-words rounded-md border border-border bg-surface-alt p-3 font-sans text-small text-text"
                    data-testid={`${testId}.message`}
                  >
                    {statementMessage(input)}
                  </pre>
                )
              }
            </QueryPanel>
          </div>
        )}
      </div>
    </Dialog>
  );
}
