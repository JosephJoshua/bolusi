// What is typed in a quantity box, on the phone's stepper and the PC's. A text that is no count up
// to the most allowed (a scanned barcode, a slipped zero) stays in the box, says why and holds the
// form's save back (`UnreadFields`), and the form keeps the count it had before the typing.
import { useRef, useState } from 'react';

import { countProblem, limitText } from './limit-text.js';
import { useReportUnread } from './unread-fields.js';

export interface CountTextOptions {
  /** Null while the box is empty or holds no count (`onInvalid`). */
  readonly value: number | null;
  readonly onChange: (value: number) => void;
  /**
   * For a count that starts empty: the form itself says what is wrong and refuses to save. Told
   * what the box holds instead of a count, `''` once emptied.
   */
  readonly onInvalid?: ((typed: string) => void) | undefined;
  readonly min: number;
  readonly max: number;
}

export interface CountText {
  readonly text: string;
  readonly onChangeText: (typed: string) => void;
  readonly onBlur: () => void;
  readonly onStep: (by: number) => void;
  /** Why the text cannot be used: the save waits for another. */
  readonly problem: string | null;
  /** The number was raised to the least allowed, until the count changes again. */
  readonly raised: string | null;
}

interface Typed {
  readonly text: string;
  /** The count the form holds while this text stands; at any other count the text is out of date. */
  readonly holds: number | null;
  readonly problem: string | null;
  readonly raised: boolean;
}

export function useCountText({
  value,
  onChange,
  onInvalid,
  min,
  max,
}: CountTextOptions): CountText {
  const [kept, setKept] = useState<Typed | null>(null);
  const typed = kept !== null && kept.holds === value ? kept : null;
  // The count before the typing: the first digits of a barcode are a count too.
  const before = useRef<number | null>(null);
  const left = useRef(true);
  const problem = typed?.problem ?? null;
  useReportUnread(problem !== null, problem);

  const hold = (next: Partial<Typed> & Pick<Typed, 'text' | 'holds'>): void =>
    setKept({ problem: null, raised: false, ...next });

  return {
    text: typed?.text ?? (value === null ? '' : String(value)),
    problem,
    raised: typed?.raised === true ? limitText(min, 'least') : null,
    onChangeText: (text) => {
      if (typed === null || left.current) before.current = value;
      left.current = false;
      const empty = text.trim() === '';
      const wrong = empty ? null : countProblem(text, max);
      if (onInvalid !== undefined && (empty || wrong !== null)) {
        hold({ text, holds: null });
        onInvalid(text.trim());
      } else if (wrong !== null) {
        const back = before.current ?? min;
        hold({ text, holds: back, problem: wrong });
        if (back !== value) onChange(back);
      } else {
        // Emptied to retype, the box stays empty until it is left; the form already has the least.
        const count = empty ? min : Math.max(min, Number(text));
        const raised = !empty && Number(text) < min;
        hold({ text: empty ? '' : String(count), holds: count, raised });
        onChange(count);
      }
    },
    onBlur: () => {
      left.current = true;
      // An emptied box shows the least it stands for.
      if (typed !== null && problem === null && value !== null && !typed.raised) setKept(null);
    },
    onStep: (by) => {
      setKept(null);
      onChange(Math.min(max, Math.max(min, (value ?? min) + by)));
    },
  };
}
