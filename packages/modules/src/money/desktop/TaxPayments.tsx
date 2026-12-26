/**
 * "Pembayaran PPh final" over Pajak's table on the PC: each finished month's tax, paid or by when,
 * with "Tandai dibayar" on the ones to pay (tax-payments.tsx).
 */
import type { TaxPayment } from '@bolusi/schemas';
import { Banner, Button } from '@bolusi/ui-web';
import { CircleCheck, TriangleAlert } from 'lucide-react';
import { useState } from 'react';

import { useDoneNote } from '../../screen-kit/index.js';
import { t } from '@bolusi/i18n';

import { keepsBooks } from '../kas.js';

import { useBooks } from '../book-forms.js';
import { tm } from '../i18n.js';
import { useMoneyRuntime } from '../runtime.js';
import { useTaxPayments, type TaxPaymentOpen } from '../tax-payments.js';

import { BookFormDialog, BookVoidDialog } from './Books.js';

const TEST_ID = 'money.desk.taxPayments';
const STATE_TEXT = { due: 'text-text-muted', late: 'text-danger', paid: 'text-success' } as const;

export function TaxPaymentList({
  payments,
  now = Date.now,
}: {
  readonly payments: readonly TaxPayment[];
  readonly now?: (() => number) | undefined;
}): React.JSX.Element | null {
  // Whether the person records payments, or only reads them.
  const records = keepsBooks(useMoneyRuntime());
  const books = useBooks();
  const { rows, more } = useTaxPayments(payments, now(), books);
  const [open, setOpen] = useState<TaxPaymentOpen | null>(null);
  const { note, say } = useDoneNote();
  const show = (next: TaxPaymentOpen): void => {
    say(null);
    setOpen(next);
  };
  const done = (saved: string): void => {
    say(saved);
    setOpen(null);
  };
  if (rows.length === 0) return null;
  return (
    <section className="flex flex-col gap-3" data-testid={TEST_ID}>
      <h2 className="text-heading font-semibold text-text">{tm('money.book.tax.title')}</h2>
      {note === null ? null : (
        <Banner
          tone="success"
          message={note}
          onDismiss={() => say(null)}
          dismissLabel={t('core.action.close')}
        />
      )}
      <ul
        aria-label={tm('money.book.tax.title')}
        className="rounded-md border border-border bg-surface"
      >
        {rows.map((row) => (
          <li
            key={row.payment.month}
            className="flex items-center gap-4 border-b border-border px-4 py-3 last:border-b-0"
            data-testid={`${TEST_ID}.${row.payment.month}`}
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-body font-semibold text-text">{row.month}</span>
              <span className={`flex items-center gap-1 text-small ${STATE_TEXT[row.state]}`}>
                {row.state === 'paid' ? (
                  <CircleCheck size={16} aria-hidden className="shrink-0" />
                ) : row.state === 'late' ? (
                  <TriangleAlert size={16} aria-hidden className="shrink-0" />
                ) : null}
                {row.status}
              </span>
            </span>
            <span className="tabular shrink-0 text-body font-semibold text-text">{row.amount}</span>
            {!records ? null : (
              <span className="flex w-40 shrink-0 justify-end">
                {row.state !== 'paid' ? (
                  <Button
                    label={tm('money.book.tax.pay')}
                    variant="secondary"
                    disabled={books === null}
                    onClick={() => show({ kind: 'pay', payment: row.payment })}
                    data-testid={`${TEST_ID}.${row.payment.month}.pay`}
                  />
                ) : row.entry === null ? null : (
                  <Button
                    label={tm('money.book.tax.cancel')}
                    variant="dangerText"
                    onClick={() => show({ kind: 'cancel', entry: row.entry! })}
                    data-testid={`${TEST_ID}.${row.payment.month}.cancel`}
                  />
                )}
              </span>
            )}
          </li>
        ))}
      </ul>
      {more === null ? null : (
        <div>
          <Button
            label={more.label}
            variant="secondary"
            onClick={more.show}
            data-testid={`${TEST_ID}.more`}
          />
        </div>
      )}
      {open === null || books === null ? null : open.kind === 'pay' ? (
        <BookFormDialog
          kind="tax_paid"
          books={books}
          tax={open.payment}
          onDone={done}
          onClose={() => setOpen(null)}
        />
      ) : (
        <BookVoidDialog entry={open.entry} onDone={done} onClose={() => setOpen(null)} />
      )}
    </section>
  );
}
