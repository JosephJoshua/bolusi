/**
 * Peralatan dan pinjaman: the owners' equipment, loans and starting bank balances, for Neraca and
 * Laba rugi (books.ts). Opened from Settings. A list per kind, each entry's detail with what it does
 * to the books, and a step per form; an entry is cancelled, never edited. The lists and forms are
 * shared with the PC (book-forms.tsx).
 */
import { t } from '@bolusi/i18n';
import type { TaxPayment } from '@bolusi/schemas';
import {
  EmptyState,
  Fact,
  FactGrid,
  ListRow,
  LoadingState,
  Rows,
  SegmentedControl,
  space,
  Text,
  TextButton,
  TextInput,
  color,
  numeric,
  type,
  useViewport,
} from '@bolusi/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useDoneNote, type DiscardGuard, type StepBack } from '../../screen-kit/index.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { FlowScreen, Section, type ScreenChrome } from '../../screen-kit/screens/views.js';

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
  type LoanDueFields,
} from '../book-forms.js';
import type { BookKind } from '../books.js';
import { MAX_DOCUMENT_LABEL } from '../constants.js';
import { tm } from '../i18n.js';
import { DayField } from '../../screen-kit/screens/day-field.js';
import { AmountField } from './KasSteps.js';

/** Past this font scale a row's figure moves under its text. */
const STACK_SCALE = 1.15;

type BooksView =
  | { readonly kind: 'list' }
  | { readonly kind: 'detail'; readonly id: string }
  | { readonly kind: 'form'; readonly entry: BookKind; readonly loanId?: string | undefined }
  | { readonly kind: 'due'; readonly id: string }
  | { readonly kind: 'void'; readonly id: string; readonly back: BooksView };

export interface BooksSurfaceProps {
  readonly chrome: ScreenChrome;
  readonly onClose: () => void;
  /** The time worn-down equipment is read at. */
  readonly now: () => number;
  readonly onRegisterStepBack?: ((back: StepBack | null) => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

export function BooksSurface({
  chrome,
  onClose,
  now,
  onRegisterStepBack,
  onRegisterDiscardGuard,
}: BooksSurfaceProps): React.JSX.Element {
  const books = useBooks();
  const fontScale = useViewport().textScale;
  const [view, setView] = useState<BooksView>({ kind: 'list' });
  const { note: notice, say: setNotice } = useDoneNote();
  const guardRef = useRef<DiscardGuard | null>(null);
  const registerGuard = useCallback(
    (guard: DiscardGuard | null): void => {
      guardRef.current = guard;
      onRegisterDiscardGuard?.(guard);
    },
    [onRegisterDiscardGuard],
  );
  const parentOf = (current: BooksView): BooksView =>
    current.kind === 'void'
      ? current.back
      : current.kind === 'due'
        ? { kind: 'detail', id: current.id }
        : current.kind === 'form' && current.loanId !== undefined
          ? { kind: 'detail', id: current.loanId }
          : { kind: 'list' };

  const back = useCallback((): boolean => {
    if (view.kind === 'list') return false;
    const to = parentOf(view);
    const guard = guardRef.current;
    if (guard === null) setView(to);
    else guard(() => setView(to));
    return true;
  }, [view]);

  useEffect(() => {
    onRegisterStepBack?.(back);
    return () => onRegisterStepBack?.(null);
  }, [back, onRegisterStepBack]);

  const testID = 'money.books';
  if (books === null) {
    return (
      <FlowScreen
        chrome={chrome}
        title={tm('money.book.title')}
        dirty={false}
        onBack={onClose}
        busy={false}
        errorCode={null}
        onClearError={() => undefined}
        testID={testID}
      >
        <LoadingState testID={`${testID}.loading`} />
      </FlowScreen>
    );
  }
  const done = (to: BooksView) => (saved: string) => {
    setNotice(saved);
    setView(to);
  };
  const entryOf = (id: string) => books.entries.find((entry) => entry.id === id);

  if (view.kind === 'form') {
    const loan = view.loanId === undefined ? undefined : entryOf(view.loanId);
    return (
      <BookFormStep
        chrome={chrome}
        kind={view.entry}
        books={books}
        loan={loan}
        onDone={done(parentOf(view))}
        onCancel={() => setView(parentOf(view))}
        onRegisterDiscardGuard={registerGuard}
      />
    );
  }
  if (view.kind === 'due') {
    const loan = entryOf(view.id);
    if (loan !== undefined) {
      return (
        <LoanDueStep
          chrome={chrome}
          loan={loan}
          onDone={done(parentOf(view))}
          onCancel={() => setView(parentOf(view))}
          onRegisterDiscardGuard={registerGuard}
        />
      );
    }
  }
  if (view.kind === 'void') {
    const entry = entryOf(view.id);
    if (entry !== undefined) {
      return (
        <BookVoidStep
          chrome={chrome}
          entry={entry}
          onDone={done(entry.kind === 'loan_paid' ? view.back : { kind: 'list' })}
          onCancel={() => setView(view.back)}
        />
      );
    }
  }
  if (view.kind === 'detail') {
    const entry = entryOf(view.id);
    if (entry !== undefined) {
      return (
        <BookDetail
          chrome={chrome}
          entry={entry}
          books={books}
          now={now()}
          notice={notice}
          onClearNotice={() => setNotice(null)}
          onBack={() => setView({ kind: 'list' })}
          onPay={() => {
            setNotice(null);
            setView({ kind: 'form', entry: 'loan_paid', loanId: entry.id });
          }}
          onDue={() => {
            setNotice(null);
            setView({ kind: 'due', id: entry.id });
          }}
          onVoid={(id) => {
            setNotice(null);
            setView({ kind: 'void', id, back: view });
          }}
        />
      );
    }
  }
  const sections = bookSections(books.entries, books.banks, now());
  // At a large font the figure takes the row's full width under the text, the same on every row.
  const stacked = fontScale > STACK_SCALE;
  return (
    <FlowScreen
      chrome={chrome}
      title={tm('money.book.title')}
      dirty={false}
      onBack={onClose}
      notice={notice}
      onClearNotice={() => setNotice(null)}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      {sections.map((section, index) => (
        <Section
          key={section.id}
          first={index === 0}
          title={section.title}
          action={
            section.add === null ? undefined : (
              <TextButton
                label={section.addLabel}
                onPress={() => {
                  setNotice(null);
                  setView({ kind: 'form', entry: section.add! });
                }}
                testID={`${testID}.${section.id}.add`}
              />
            )
          }
          testID={`${testID}.${section.id}`}
        >
          {section.rows.length === 0 ? (
            <Text style={styles.empty}>{section.empty}</Text>
          ) : (
            <View style={styles.list}>
              <Rows>
                {section.rows.map((row) => (
                  <ListRow
                    key={row.entry.id}
                    primaryText={row.title}
                    secondaryText={row.facts}
                    {...(stacked
                      ? {
                          below: (
                            <Text style={styles.figureLabel}>
                              {row.figureLabel} <Text style={styles.figureValue}>{row.figure}</Text>
                            </Text>
                          ),
                        }
                      : {
                          amountTrails: true,
                          trailing: (
                            <View style={styles.figure}>
                              <Text style={styles.figureValue}>{row.figure}</Text>
                              <Text style={styles.figureLabel}>{row.figureLabel}</Text>
                            </View>
                          ),
                        })}
                    onPress={() => {
                      setNotice(null);
                      setView({ kind: 'detail', id: row.entry.id });
                    }}
                    testID={`${testID}.row.${row.entry.id}`}
                  />
                ))}
              </Rows>
            </View>
          )}
        </Section>
      ))}
    </FlowScreen>
  );
}

function BookDetail({
  chrome,
  entry,
  books,
  now,
  notice,
  onClearNotice,
  onBack,
  onPay,
  onDue,
  onVoid,
}: {
  readonly chrome: ScreenChrome;
  readonly entry: BookEntryRow;
  readonly books: NonNullable<ReturnType<typeof useBooks>>;
  readonly now: number;
  readonly notice: string | null;
  readonly onClearNotice: () => void;
  readonly onBack: () => void;
  readonly onPay: () => void;
  readonly onDue: () => void;
  readonly onVoid: (id: string) => void;
}): React.JSX.Element {
  const testID = 'money.bookDetail';
  const loan = entry.kind === 'loan_received';
  const payments = loan ? loanPayments(books.entries, entry.id) : [];
  const live = payments.filter((payment) => payment.entry.voidedAt === null);
  const title = entry.name ?? sourceLabel(entry.account, books.banks);
  const headline = bookHeadline(entry, now);
  const voidLabel = bookVoidLabel(entry, books.entries);
  return (
    <FlowScreen
      chrome={chrome}
      title={title}
      dirty={false}
      onBack={onBack}
      notice={notice}
      onClearNotice={onClearNotice}
      {...(loan && (entry.owed ?? 0) > 0
        ? { primaryLabel: tm('money.book.pay'), onPrimary: onPay }
        : {})}
      busy={false}
      errorCode={null}
      onClearError={() => undefined}
      testID={testID}
    >
      <View style={styles.headline} testID={`${testID}.headline`}>
        <Text style={styles.headlineLabel}>{headline.label}</Text>
        <Text style={styles.headlineValue}>{headline.value}</Text>
      </View>
      <FactGrid>
        {bookFacts(entry, books, now).map((fact, index) => (
          <Fact
            key={fact.label}
            label={fact.label}
            value={fact.value}
            testID={`${testID}.fact.${index}`}
          />
        ))}
      </FactGrid>
      {loan && (entry.owed ?? 0) > 0 ? (
        <View style={styles.dueRow}>
          <TextButton
            label={tm(entry.due === null ? 'money.book.due.set' : 'money.book.due.change')}
            edge="start"
            onPress={onDue}
            testID={`${testID}.due`}
          />
        </View>
      ) : null}
      {loan ? (
        <Section title={tm('money.book.payments')} testID={`${testID}.payments`}>
          {live.length === 0 ? (
            <Text style={styles.empty}>{tm('money.book.noPayments')}</Text>
          ) : (
            <View style={styles.list}>
              <Rows>
                {live.map((payment) => (
                  <ListRow
                    key={payment.entry.id}
                    primaryText={payment.date}
                    secondaryText={payment.split ?? undefined}
                    trailing={<Text style={styles.figureValue}>{payment.total}</Text>}
                    amountTrails={payment.split != null}
                    onPress={() => onVoid(payment.entry.id)}
                    testID={`${testID}.payment.${payment.entry.id}`}
                  />
                ))}
              </Rows>
            </View>
          )}
        </Section>
      ) : null}
      {voidLabel === null ? null : (
        <View style={styles.voidRow}>
          <TextButton
            label={voidLabel}
            tone="danger"
            onPress={() => onVoid(entry.id)}
            testID={`${testID}.void`}
          />
        </View>
      )}
    </FlowScreen>
  );
}

export function BookFormStep({
  chrome,
  kind,
  books,
  loan,
  tax,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
}: {
  readonly chrome: ScreenChrome;
  readonly kind: BookKind;
  readonly books: NonNullable<ReturnType<typeof useBooks>>;
  readonly loan?: BookEntryRow | undefined;
  /** The month a tax payment is for, with what Bolusi counts. */
  readonly tax?: TaxPayment | undefined;
  readonly onDone: (notice: string) => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard: (guard: DiscardGuard | null) => void;
}): React.JSX.Element {
  const form = useBookForm(kind, books, { loan, tax });
  const testID = 'money.bookForm';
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
  // Another device recorded the last one while this step was open: nothing to fill in here.
  if (form.noBank !== null) {
    return (
      <FlowScreen
        chrome={chrome}
        title={form.title}
        dirty={false}
        onBack={onCancel}
        primaryLabel={t('core.action.back')}
        onPrimary={onCancel}
        busy={false}
        errorCode={null}
        onClearError={() => undefined}
        testID={testID}
      >
        <EmptyState title={form.noBank} testID={`${testID}.noBank`} />
      </FlowScreen>
    );
  }
  return (
    <FlowScreen
      chrome={chrome}
      title={form.title}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      primaryLabel={form.saveLabel}
      onPrimary={() => form.save(onDone)}
      question={form.summary}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <View style={styles.groups}>
        {form.named ? (
          <TextInput
            label={form.nameLabel}
            placeholder={tm(
              kind === 'loan_received'
                ? 'money.book.name.loanExample'
                : 'money.book.name.equipmentExample',
            )}
            value={form.name}
            onChangeText={form.setName}
            maxLength={MAX_DOCUMENT_LABEL}
            errorMessage={form.nameError ?? undefined}
            testID={`${testID}.name`}
          />
        ) : null}
        {form.sources.length === 0 ? null : (
          <View>
            <Text style={styles.label}>{form.sourceLabel}</Text>
            {/* The same control as every other "Dibayar dari" in Kas and Gaji, and as the PC. */}
            <SegmentedControl
              options={form.sources}
              value={form.source ?? ''}
              onChange={form.setSource}
              testID={`${testID}.source`}
            />
            {form.sourceError === null ? null : (
              <Text style={styles.error}>{form.sourceError}</Text>
            )}
          </View>
        )}
        {form.day === null ? null : (
          <DayField
            label={tm('money.late.day')}
            value={form.day.value}
            onChange={form.day.set}
            now={form.day.now}
            min={form.day.min}
            max={form.day.now}
            testID={`${testID}.day`}
          />
        )}
        <AmountField
          label={form.amountLabel}
          digits={form.amount}
          onChange={form.setAmount}
          errorMessage={form.amountError ?? undefined}
          testID={`${testID}.amount`}
        />
        {form.interest === null ? null : (
          <AmountField
            label={tm('money.book.amount.interest')}
            digits={form.interest}
            onChange={form.setInterest}
            testID={`${testID}.interest`}
          />
        )}
        {form.due === null ? null : <LoanDueInputs due={form.due} optional testID={testID} />}
        {form.months === null ? null : (
          <TextInput
            label={form.monthsLabel}
            value={form.months}
            onChangeText={(text) => form.setMonths(text.replace(/\D/g, '').slice(0, 3))}
            keyboardType="number-pad"
            errorMessage={form.monthsError ?? undefined}
            testID={`${testID}.months`}
          />
        )}
      </View>
    </FlowScreen>
  );
}

/** The instalment's amount and the day it is due; `optional` says they may stay empty. */
function LoanDueInputs({
  due,
  optional = false,
  testID,
}: {
  readonly due: LoanDueFields;
  readonly optional?: boolean;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <>
      <AmountField
        label={tm(optional ? 'money.book.due.amountOptional' : 'money.book.due.amount')}
        digits={due.amount}
        onChange={due.setAmount}
        errorMessage={due.amountError ?? undefined}
        testID={`${testID}.installment`}
      />
      {optional && due.amount === '' ? null : (
        <TextInput
          label={tm('money.book.due.day')}
          placeholder={tm('money.book.due.dayExample')}
          value={due.day}
          onChangeText={due.setDay}
          keyboardType="number-pad"
          errorMessage={due.dayError ?? undefined}
          testID={`${testID}.dueDay`}
        />
      )}
    </>
  );
}

function LoanDueStep({
  chrome,
  loan,
  onDone,
  onCancel,
  onRegisterDiscardGuard,
}: {
  readonly chrome: ScreenChrome;
  readonly loan: BookEntryRow;
  readonly onDone: (notice: string) => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard: (guard: DiscardGuard | null) => void;
}): React.JSX.Element {
  const form = useLoanDueForm(loan);
  const testID = 'money.loanDue';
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
      primaryLabel={tm('money.book.due.save')}
      onPrimary={() => form.save(onDone)}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <View style={styles.groups}>
        <Text style={styles.empty}>{tm('money.book.due.explain')}</Text>
        <LoanDueInputs due={form.due} testID={testID} />
        {form.remove === null ? null : (
          <TextButton
            label={tm('money.book.due.remove')}
            tone="danger"
            edge="start"
            onPress={() => form.remove?.(onDone)}
            testID={`${testID}.remove`}
          />
        )}
      </View>
    </FlowScreen>
  );
}

export function BookVoidStep({
  chrome,
  entry,
  onDone,
  onCancel,
}: {
  readonly chrome: ScreenChrome;
  readonly entry: BookEntryRow;
  readonly onDone: (notice: string) => void;
  readonly onCancel: () => void;
}): React.JSX.Element {
  const form = useBookVoid(entry);
  const testID = 'money.bookVoid';
  const label = bookVoidLabel(entry, []) ?? '';
  return (
    <FlowScreen
      chrome={chrome}
      title={label}
      dirty={form.reason.trim() !== ''}
      onBack={onCancel}
      primaryLabel={label}
      primaryVariant="destructive"
      onPrimary={() => form.save(onDone)}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <View style={styles.groups}>
        <Text style={styles.body}>{bookVoidExplain(entry)}</Text>
        <TextInput
          label={tm('money.book.voidReason')}
          value={form.reason}
          onChangeText={form.setReason}
          maxLength={form.maxReason}
          errorMessage={form.reasonError ?? undefined}
          testID={`${testID}.reason`}
        />
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  list: { marginHorizontal: -space.lg },
  groups: { gap: space.lg },
  empty: { ...type.bodySm, color: color.textMuted },
  figure: { alignItems: 'flex-end' },
  figureValue: { ...type.bodySm, ...numeric, fontWeight: '600', color: color.text },
  figureLabel: { ...type.caption, color: color.textMuted },
  label: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
  error: { ...type.caption, color: color.danger, marginTop: space.xs },
  body: { ...type.body, color: color.text },
  dueRow: { marginTop: space.md, alignItems: 'flex-start' },
  voidRow: { marginTop: space['2xl'], alignItems: 'center' },
  headline: { marginBottom: space.lg },
  headlineLabel: { ...type.caption, color: color.textMuted },
  headlineValue: { ...type.title, ...numeric, color: color.text },
});
