/**
 * Peralatan dan pinjaman on the PC's Kas › Uang saat ini, under where the money sits: the owners'
 * equipment, loans and starting bank balances, as the phone lists them (money/screens/Books), over the same lists and forms
 * (book-forms.tsx). An entry opens in a dialog with its details; it is cancelled, never edited.
 */
import { DayField } from '../../screen-kit/desktop/day-field.js';
import { t } from '@bolusi/i18n';
import type { TaxPayment } from '@bolusi/schemas';
import { Banner, Button, Fact, FactGrid, Section, Segmented, TextField } from '@bolusi/ui-web';
import { Plus } from 'lucide-react';
import { useState } from 'react';

import type { BookEntryRow } from '../book-entries.js';
import {
  bookFacts,
  bookHeadline,
  bookSections,
  bookVoidExplain,
  bookVoidLabel,
  loanPayments,
  sourceLabel,
  useBookForm,
  useBooks,
  useBookVoid,
  useLoanDueForm,
  type Books,
  type LoanDueFields,
} from '../book-forms.js';
import type { BookKind } from '../books.js';
import { MAX_DOCUMENT_LABEL } from '../constants.js';
import { tm } from '../i18n.js';
import { useActionRunner, useDoneNote } from '../../screen-kit/index.js';

import { AmountField, MoneyDialog } from './parts.js';

type Open =
  | { readonly kind: 'detail'; readonly id: string }
  | { readonly kind: 'form'; readonly entry: BookKind; readonly loanId?: string | undefined }
  | { readonly kind: 'due'; readonly id: string }
  | { readonly kind: 'void'; readonly id: string };

export function KasBooks({
  now = Date.now,
}: {
  /** The time worn-down equipment is read at. */
  readonly now?: (() => number) | undefined;
}): React.JSX.Element {
  const books = useBooks();
  const [open, setOpen] = useState<Open | null>(null);
  const { note: notice, say: setNotice } = useDoneNote();
  const testId = 'money.desk.books';
  const show = (next: Open | null): void => {
    setNotice(null);
    setOpen(next);
  };
  const done = (next: Open | null) => (saved: string) => {
    setNotice(saved);
    setOpen(next);
  };
  const entryOf = (id: string) => books?.entries.find((entry) => entry.id === id);
  return (
    <div className="flex flex-col gap-6" data-testid={testId}>
      {notice === null ? null : (
        <Banner
          tone="success"
          message={notice}
          onDismiss={() => setNotice(null)}
          dismissLabel={t('core.action.close')}
        />
      )}
      {books === null
        ? null
        : bookSections(books.entries, books.banks, now()).map((section) => (
            <section
              key={section.id}
              className="flex flex-col gap-3"
              data-testid={`${testId}.${section.id}`}
            >
              <div className="flex items-center justify-between gap-4">
                <h2 className="text-heading font-semibold text-text">{section.title}</h2>
                {section.add === null ? null : (
                  <Button
                    label={section.addLabel}
                    icon={Plus}
                    variant="secondary"
                    onClick={() => show({ kind: 'form', entry: section.add! })}
                    data-testid={`${testId}.${section.id}.add`}
                  />
                )}
              </div>
              {section.rows.length === 0 ? (
                <p className="text-body text-text-muted">{section.empty}</p>
              ) : (
                <ul
                  aria-label={section.title}
                  className="rounded-md border border-border bg-surface"
                >
                  {section.rows.map((row) => (
                    <li
                      key={row.entry.id}
                      className="border-b border-border last:border-b-0"
                      data-testid={`${testId}.row.${row.entry.id}`}
                    >
                      <button
                        type="button"
                        onClick={() => show({ kind: 'detail', id: row.entry.id })}
                        className="flex w-full cursor-pointer items-center justify-between gap-4 px-4 py-3 text-left hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none"
                      >
                        <span className="flex min-w-0 flex-col">
                          <span className="break-words text-body font-semibold text-text">
                            {row.title}
                          </span>
                          <span className="text-caption text-text-muted">{row.facts}</span>
                        </span>
                        <span className="flex shrink-0 flex-col items-end">
                          <span className="tabular text-body font-semibold text-text">
                            {row.figure}
                          </span>
                          <span className="text-caption text-text-muted">{row.figureLabel}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
      {books === null || open === null ? null : open.kind === 'form' ? (
        <BookFormDialog
          key={`${open.entry}:${open.loanId ?? ''}`}
          kind={open.entry}
          books={books}
          loan={open.loanId === undefined ? undefined : entryOf(open.loanId)}
          onDone={done(open.loanId === undefined ? null : { kind: 'detail', id: open.loanId })}
          onClose={() =>
            setOpen(open.loanId === undefined ? null : { kind: 'detail', id: open.loanId })
          }
        />
      ) : open.kind === 'void' ? (
        <BookVoidDialog
          entry={entryOf(open.id)!}
          onDone={(saved) => {
            const entry = entryOf(open.id);
            done(
              entry?.kind === 'loan_paid' && entry.loanId !== null
                ? { kind: 'detail', id: entry.loanId }
                : null,
            )(saved);
          }}
          onClose={() => {
            const entry = entryOf(open.id);
            setOpen(
              entry?.kind === 'loan_paid' && entry.loanId !== null
                ? { kind: 'detail', id: entry.loanId }
                : { kind: 'detail', id: open.id },
            );
          }}
        />
      ) : entryOf(open.id) === undefined ? null : open.kind === 'due' ? (
        <LoanDueDialog
          loan={entryOf(open.id)!}
          onDone={done({ kind: 'detail', id: open.id })}
          onClose={() => setOpen({ kind: 'detail', id: open.id })}
        />
      ) : (
        <DetailDialog
          entry={entryOf(open.id)!}
          books={books}
          now={now()}
          onClose={() => setOpen(null)}
          onPay={() => show({ kind: 'form', entry: 'loan_paid', loanId: open.id })}
          onDue={() => show({ kind: 'due', id: open.id })}
          onVoid={(id) => show({ kind: 'void', id })}
        />
      )}
    </div>
  );
}

function DetailDialog({
  entry,
  books,
  now,
  onClose,
  onPay,
  onDue,
  onVoid,
}: {
  readonly entry: BookEntryRow;
  readonly books: Books;
  readonly now: number;
  readonly onClose: () => void;
  readonly onPay: () => void;
  readonly onDue: () => void;
  readonly onVoid: (id: string) => void;
}): React.JSX.Element {
  const runner = useActionRunner();
  const testId = 'money.desk.bookDetail';
  const loan = entry.kind === 'loan_received';
  const payments = loan
    ? loanPayments(books.entries, entry.id).filter((payment) => payment.entry.voidedAt === null)
    : [];
  const canPay = loan && (entry.owed ?? 0) > 0;
  const headline = bookHeadline(entry, now);
  const voidLabel = bookVoidLabel(entry, books.entries);
  return (
    <MoneyDialog
      title={entry.name ?? sourceLabel(entry.account, books.banks)}
      runner={runner}
      dirty={false}
      onClose={onClose}
      submitLabel={canPay ? tm('money.book.pay') : t('core.action.close')}
      onSubmit={canPay ? onPay : onClose}
      {...(voidLabel === null
        ? {}
        : {
            remove: {
              label: voidLabel,
              onClick: () => onVoid(entry.id),
              testId: `${testId}.void`,
            },
          })}
      size="md"
      testId={testId}
    >
      <div className="flex flex-col" data-testid={`${testId}.headline`}>
        <span className="text-small text-text-muted">{headline.label}</span>
        <span className="tabular text-title font-bold text-text">{headline.value}</span>
      </div>
      <FactGrid>
        {bookFacts(entry, books, now).map((fact, index) => (
          <Fact
            key={fact.label}
            label={fact.label}
            value={fact.value}
            testId={`${testId}.fact.${index}`}
          />
        ))}
      </FactGrid>
      {canPay ? (
        <Button
          label={tm(entry.due === null ? 'money.book.due.set' : 'money.book.due.change')}
          variant="secondary"
          className="mt-3 self-start"
          onClick={onDue}
          data-testid={`${testId}.due`}
        />
      ) : null}
      {loan ? (
        <Section title={tm('money.book.payments')} className="mt-4" testId={`${testId}.payments`}>
          {payments.length === 0 ? (
            <p className="text-body text-text-muted">{tm('money.book.noPayments')}</p>
          ) : (
            <ul className="rounded-md border border-border">
              {payments.map((payment) => (
                <li
                  key={payment.entry.id}
                  className="border-b border-border px-4 py-2 last:border-b-0"
                  data-testid={`${testId}.payment.${payment.entry.id}`}
                >
                  <div className="flex items-center gap-4">
                    <span className="min-w-0 flex-1 text-body text-text">{payment.date}</span>
                    <span className="tabular text-body font-semibold text-text">
                      {payment.total}
                    </span>
                    <Button
                      label={tm('money.book.voidKind.payment')}
                      variant="dangerText"
                      onClick={() => onVoid(payment.entry.id)}
                      data-testid={`${testId}.payment.${payment.entry.id}.void`}
                    />
                  </div>
                  {payment.split === null ? null : (
                    <p className="text-caption text-text-muted">{payment.split}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>
      ) : null}
    </MoneyDialog>
  );
}

export function BookFormDialog({
  kind,
  books,
  loan,
  tax,
  onDone,
  onClose,
}: {
  readonly kind: BookKind;
  readonly books: Books;
  readonly loan?: BookEntryRow | undefined;
  /** The month a tax payment is for, with what Bolusi counts. */
  readonly tax?: TaxPayment | undefined;
  readonly onDone: (notice: string) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const form = useBookForm(kind, books, { loan, tax });
  const testId = 'money.desk.bookForm';
  // Another device recorded the last one while this dialog was open: nothing to fill in here.
  if (form.noBank !== null) {
    return (
      <MoneyDialog
        title={form.title}
        runner={form.runner}
        dirty={false}
        onClose={onClose}
        submitLabel={t('core.action.back')}
        onSubmit={onClose}
        nothingToKeep
        size="sm"
        testId={testId}
      >
        <p className="text-body text-text" data-testid={`${testId}.noBank`}>
          {form.noBank}
        </p>
      </MoneyDialog>
    );
  }
  return (
    <MoneyDialog
      title={form.title}
      runner={form.runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={form.saveLabel}
      onSubmit={() => form.save(onDone)}
      hint={form.summary ?? null}
      size="sm"
      testId={testId}
    >
      {form.named ? (
        <TextField
          label={form.nameLabel}
          placeholder={tm(
            kind === 'loan_received'
              ? 'money.book.name.loanExample'
              : 'money.book.name.equipmentExample',
          )}
          value={form.name}
          onChange={(event) => form.setName(event.target.value)}
          maxLength={MAX_DOCUMENT_LABEL}
          error={form.nameError ?? undefined}
          autoComplete="off"
          data-testid={`${testId}.name`}
        />
      ) : null}
      {form.sources.length === 0 ? null : (
        <div className="flex flex-col gap-1">
          <span className="text-small font-semibold text-text">{form.sourceLabel}</span>
          <Segmented
            label={form.sourceLabel}
            options={form.sources}
            value={form.source}
            onChange={form.setSource}
            testId={`${testId}.source`}
          />
          {form.sourceError === null ? null : (
            <span className="text-caption text-danger">{form.sourceError}</span>
          )}
        </div>
      )}
      {form.day === null ? null : (
        <DayField
          label={tm('money.late.day')}
          value={form.day.value}
          onChange={form.day.set}
          now={form.day.now}
          min={form.day.min}
          max={form.day.now}
          testId={`${testId}.day`}
        />
      )}
      <AmountField
        label={form.amountLabel}
        digits={form.amount}
        onChange={form.setAmount}
        error={form.amountError ?? undefined}
        testId={`${testId}.amount`}
      />
      {form.interest === null ? null : (
        <AmountField
          label={tm('money.book.amount.interest')}
          digits={form.interest}
          onChange={form.setInterest}
          testId={`${testId}.interest`}
        />
      )}
      {form.due === null ? null : <LoanDueInputs due={form.due} optional testId={testId} />}
      {form.months === null ? null : (
        <TextField
          label={form.monthsLabel}
          value={form.months}
          onChange={(event) => form.setMonths(event.target.value.replace(/\D/g, '').slice(0, 3))}
          inputMode="numeric"
          error={form.monthsError ?? undefined}
          data-testid={`${testId}.months`}
        />
      )}
    </MoneyDialog>
  );
}

/** The instalment's amount and the day it is due; `optional` says they may stay empty. */
function LoanDueInputs({
  due,
  optional = false,
  testId,
}: {
  readonly due: LoanDueFields;
  readonly optional?: boolean;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <>
      <AmountField
        label={tm(optional ? 'money.book.due.amountOptional' : 'money.book.due.amount')}
        digits={due.amount}
        onChange={due.setAmount}
        error={due.amountError ?? undefined}
        testId={`${testId}.installment`}
      />
      {optional && due.amount === '' ? null : (
        <TextField
          label={tm('money.book.due.day')}
          placeholder={tm('money.book.due.dayExample')}
          value={due.day}
          onChange={(event) => due.setDay(event.target.value)}
          inputMode="numeric"
          autoComplete="off"
          error={due.dayError ?? undefined}
          data-testid={`${testId}.dueDay`}
        />
      )}
    </>
  );
}

function LoanDueDialog({
  loan,
  onDone,
  onClose,
}: {
  readonly loan: BookEntryRow;
  readonly onDone: (notice: string) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const form = useLoanDueForm(loan);
  const testId = 'money.desk.loanDue';
  return (
    <MoneyDialog
      title={form.title}
      runner={form.runner}
      dirty={form.dirty}
      onClose={onClose}
      submitLabel={tm('money.book.due.save')}
      onSubmit={() => form.save(onDone)}
      {...(form.remove === null
        ? {}
        : {
            remove: {
              label: tm('money.book.due.remove'),
              onClick: () => form.remove?.(onDone),
              testId: `${testId}.remove`,
            },
          })}
      size="sm"
      testId={testId}
    >
      <p className="text-small text-text-muted">{tm('money.book.due.explain')}</p>
      <LoanDueInputs due={form.due} testId={testId} />
    </MoneyDialog>
  );
}

export function BookVoidDialog({
  entry,
  onDone,
  onClose,
}: {
  readonly entry: BookEntryRow;
  readonly onDone: (notice: string) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const form = useBookVoid(entry);
  const testId = 'money.desk.bookVoid';
  const label = bookVoidLabel(entry, []) ?? '';
  return (
    <MoneyDialog
      title={label}
      description={bookVoidExplain(entry)}
      runner={form.runner}
      dirty={form.reason !== ''}
      onClose={onClose}
      submitLabel={label}
      destructive
      onSubmit={() => form.save(onDone)}
      size="sm"
      testId={testId}
    >
      <TextField
        label={tm('money.book.voidReason')}
        value={form.reason}
        onChange={(event) => form.setReason(event.target.value)}
        maxLength={form.maxReason}
        error={form.reasonError ?? undefined}
        autoComplete="off"
        data-testid={`${testId}.reason`}
      />
    </MoneyDialog>
  );
}
