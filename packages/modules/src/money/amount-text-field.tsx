import { useEffect, useState } from 'react';

import { useReportUnread } from '../screen-kit/unread-fields.js';
import { amountOf, editAmount } from './amount-text.js';
import { tm } from './i18n.js';
import { digitsText } from './payment-entry.js';

/** How long typing rests before a text is called unclear: "1.5" is also the start of "1.5jt". */
const PAUSE_MS = 1000;

/**
 * An amount field's text and its edits, for a form that keeps the amount as digits. A text that
 * cannot be read leaves the form without an amount, so it holds the form's save back
 * (`UnreadFields`) and `unclear` says so under the field.
 */
export function useAmountText(
  digits: string,
  onChange: (digits: string) => void,
): {
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  readonly unclear: string | undefined;
} {
  const [kept, setKept] = useState<string | null>(null);
  const [rested, setRested] = useState<string | null>(null);
  // Once the form holds another amount than the kept text stands for, the form's shows.
  const value = kept !== null && amountOf(kept).digits === digits ? kept : digitsText(digits);
  const unread = digits === '' && value !== '';
  useReportUnread(unread);
  useEffect(() => {
    if (!unread) return;
    const timer = setTimeout(() => setRested(value), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [unread, value]);
  return {
    value,
    onChangeText: (text) => {
      const typed = editAmount(value, digits, text);
      if (typed === null) return;
      setKept(typed.keep);
      onChange(typed.digits);
    },
    unclear: unread && rested === value ? tm('money.pay.unclear') : undefined,
  };
}
