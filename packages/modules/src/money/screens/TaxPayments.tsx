/**
 * "Pembayaran PPh final" over Pajak's table on the phone: each finished month's tax, paid or by
 * when, with "Tandai dibayar" on the ones to pay; and the step a press opens, over the owners'
 * book's own forms (tax-payments.tsx, Books.tsx).
 */
import type { TaxPayment } from '@bolusi/schemas';
import {
  Button,
  Icon,
  Rows,
  Text,
  TextButton,
  color,
  numeric,
  size,
  space,
  type,
  useViewport,
} from '@bolusi/ui';
import { useCallback, useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';

import { useDoneNote, type DiscardGuard, type StepBack } from '../../screen-kit/index.js';
import { Section, type ScreenChrome } from '../../screen-kit/screens/views.js';

import { useBooks, type Books } from '../book-forms.js';
import { tm } from '../i18n.js';
import { useTaxPayments, type TaxPaymentOpen } from '../tax-payments.js';

import { BookFormStep, BookVoidStep } from './Books.js';

const TEST_ID = 'money.taxPayments';
/** Past this font scale a month's button moves under its text. */
const STACK_SCALE = 1.15;
const STATE_COLOR = { due: color.textMuted, late: color.danger, paid: color.success } as const;

interface TaxPaymentListProps {
  readonly payments: readonly TaxPayment[];
  readonly now: () => number;
  /** Absent for someone who only reads them, whose app holds no books. */
  readonly onOpen: ((open: TaxPaymentOpen) => void) | undefined;
}

export function TaxPaymentList(props: TaxPaymentListProps): React.JSX.Element | null {
  return props.onOpen === undefined ? (
    <PaymentRows {...props} books={null} />
  ) : (
    <RecordedPayments {...props} />
  );
}

function RecordedPayments(props: TaxPaymentListProps): React.JSX.Element | null {
  return <PaymentRows {...props} books={useBooks()} />;
}

function PaymentRows({
  payments,
  now,
  onOpen,
  books,
}: TaxPaymentListProps & { readonly books: Books | null }): React.JSX.Element | null {
  const { rows, more } = useTaxPayments(payments, now(), books);
  const stacked = useViewport().textScale > STACK_SCALE;
  if (rows.length === 0) return null;
  return (
    <View style={styles.list} testID={TEST_ID}>
      <Section title={tm('money.book.tax.title')} first>
        <Rows>
          {rows.map((row) => (
            <View
              key={row.payment.month}
              style={[styles.row, stacked && styles.stacked]}
              testID={`${TEST_ID}.${row.payment.month}`}
            >
              <View style={stacked ? null : styles.about}>
                <Text style={styles.month}>{row.month}</Text>
                <Text style={styles.amount}>{row.amount}</Text>
                <View style={styles.statusLine}>
                  {row.state === 'due' ? null : (
                    <Icon
                      name={row.state === 'paid' ? 'check' : 'warning'}
                      size={size.iconInline}
                      color={STATE_COLOR[row.state]}
                    />
                  )}
                  <Text style={[styles.status, { color: STATE_COLOR[row.state] }]}>
                    {row.status}
                  </Text>
                </View>
              </View>
              {onOpen === undefined ? null : row.state !== 'paid' ? (
                <Button
                  label={tm('money.book.tax.pay')}
                  variant="secondary"
                  size={stacked ? undefined : 'compact'}
                  disabled={books === null}
                  onPress={() => onOpen({ kind: 'pay', payment: row.payment })}
                  fill={stacked}
                  testID={`${TEST_ID}.${row.payment.month}.pay`}
                />
              ) : row.entry === null ? null : (
                <TextButton
                  label={tm('money.book.tax.cancel')}
                  tone="danger"
                  edge={stacked ? 'start' : 'end'}
                  onPress={() => onOpen({ kind: 'cancel', entry: row.entry! })}
                  testID={`${TEST_ID}.${row.payment.month}.cancel`}
                />
              )}
            </View>
          ))}
        </Rows>
      </Section>
      {more === null ? null : (
        <TextButton
          label={more.label}
          edge="start"
          onPress={more.show}
          testID={`${TEST_ID}.more`}
        />
      )}
    </View>
  );
}

export interface TaxPaymentSurfaceProps {
  readonly chrome: ScreenChrome;
  readonly open: TaxPaymentOpen;
  readonly onClose: () => void;
  readonly onRegisterStepBack?: ((back: StepBack | null) => void) | undefined;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
}

/** The step over Pajak: a month's payment to record, or one to cancel; it closes back there. */
export function TaxPaymentSurface({
  chrome,
  open,
  onClose,
  onRegisterStepBack,
  onRegisterDiscardGuard,
}: TaxPaymentSurfaceProps): React.JSX.Element | null {
  const books = useBooks();
  const { say } = useDoneNote();
  const guardRef = useRef<DiscardGuard | null>(null);
  const registerGuard = useCallback(
    (guard: DiscardGuard | null): void => {
      guardRef.current = guard;
      onRegisterDiscardGuard?.(guard);
    },
    [onRegisterDiscardGuard],
  );
  useEffect(() => {
    onRegisterStepBack?.(() => {
      const guard = guardRef.current;
      if (guard === null) onClose();
      else guard(onClose);
      return true;
    });
    return () => onRegisterStepBack?.(null);
  }, [onClose, onRegisterStepBack]);
  const done = (saved: string): void => {
    say(saved);
    onClose();
  };
  if (open.kind === 'cancel') {
    return <BookVoidStep chrome={chrome} entry={open.entry} onDone={done} onCancel={onClose} />;
  }
  if (books === null) return null;
  return (
    <BookFormStep
      chrome={chrome}
      kind="tax_paid"
      books={books}
      tax={open.payment}
      onDone={done}
      onCancel={onClose}
      onRegisterDiscardGuard={registerGuard}
    />
  );
}

const styles = StyleSheet.create({
  list: { gap: space.md, marginTop: space.md },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm,
  },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  about: { flex: 1 },
  month: { ...type.name, color: color.text },
  amount: { ...type.bodySm, ...numeric, color: color.text },
  statusLine: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  status: { ...type.bodySm, flexShrink: 1 },
});
