// A list's filter step as a step of its place: while it is open, the place hears how to close it,
// so hardware back closes the step instead of leaving the list, and the tabs give way under it.
import { useCallback, useEffect, useState } from 'react';

/** Reports a list's open filter step to its place: the way to close it, or null when closed. */
export type OnFilterStep = (close: (() => void) | null) => void;

/**
 * Whether a list's filter step is open. While it is, the place hears how to close it, so hardware
 * back closes the step instead of leaving the list, and the place hides its tabs under the step.
 */
export function useFilterStep(onStep: OnFilterStep | undefined): {
  readonly open: boolean;
  readonly show: () => void;
  readonly close: () => void;
} {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    onStep?.(open ? close : null);
  }, [open, close, onStep]);
  useEffect(() => () => onStep?.(null), [onStep]);
  return { open, show: () => setOpen(true), close };
}

/** The place's side of `useFilterStep`: the open step's close, kept as state. */
export function useListFilterStep(): {
  readonly close: (() => void) | null;
  readonly onStep: OnFilterStep;
} {
  const [close, setClose] = useState<(() => void) | null>(null);
  const onStep = useCallback<OnFilterStep>((next) => setClose(() => next), []);
  return { close, onStep };
}

/** What a list is narrowed to: the words typed and the choices picked on its filter step. */
export interface ListNarrowing {
  readonly text: string;
  readonly setText: (text: string) => void;
  readonly picked: Readonly<Record<string, readonly string[]>>;
  readonly setPicked: (picked: Readonly<Record<string, readonly string[]>>) => void;
}

/**
 * A list's narrowing, kept by the surface around it: on a phone the list gives way to the record
 * opened from it, and must still be narrowed when that closes.
 */
export function useListNarrowing(): ListNarrowing {
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<ListNarrowing['picked']>({});
  return { text, setText, picked, setPicked };
}
