import { useState } from 'react';

import { amountOf, editAmount } from './amount-text.js';
import { digitsText } from './payment-entry.js';

/** An amount field's text and its edits, for a form that keeps the amount as digits. */
export function useAmountText(
  digits: string,
  onChange: (digits: string) => void,
): { readonly value: string; readonly onChangeText: (text: string) => void } {
  const [kept, setKept] = useState<string | null>(null);
  // Once the form holds another amount than the kept text stands for, the form's shows.
  const value = kept !== null && amountOf(kept).digits === digits ? kept : digitsText(digits);
  return {
    value,
    onChangeText: (text) => {
      const typed = editAmount(value, digits, text);
      if (typed === null) return;
      setKept(typed.keep);
      onChange(typed.digits);
    },
  };
}
