// A form's fields that hold text the app cannot read. The frame a form is drawn in (TaskDialog,
// FlowScreen, DraftCard) holds its save back while there is one, so no form has to ask its fields.
import {
  createContext,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import type { ReactNode } from 'react';

interface UnreadFieldsValue {
  readonly unread: boolean;
  /** Why one of them cannot be read, when the field has words for it. */
  readonly why: string | null;
  readonly report: (field: string, unread: boolean, why?: string | null) => void;
}

const Context = createContext<UnreadFieldsValue | null>(null);

/** Around everything one save covers: its fields and the button. */
export function UnreadFields({ children }: { readonly children: ReactNode }): React.JSX.Element {
  const [fields, setFields] = useState<ReadonlyMap<string, string | null>>(new Map());
  const report = useCallback((field: string, unread: boolean, why: string | null = null): void => {
    setFields((now) => {
      if (now.has(field) === unread && (now.get(field) ?? null) === (unread ? why : null))
        return now;
      const next = new Map(now);
      if (unread) next.set(field, why);
      else next.delete(field);
      return next;
    });
  }, []);
  const unread = fields.size > 0;
  const why = [...fields.values()].find((said) => said !== null) ?? null;
  const value = useMemo(() => ({ unread, why, report }), [unread, why, report]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

function useUnreadFields(): UnreadFieldsValue {
  const value = useContext(Context);
  if (value === null) {
    throw new Error(
      'an amount or quantity field or its save button is outside UnreadFields (screen-kit).',
    );
  }
  return value;
}

/** Whether a field here holds text that cannot be read: the save waits, and the field says why. */
export function useHasUnread(): boolean {
  return useUnreadFields().unread;
}

/** Why the save waits, for a button far from the field; null when no field has words for it. */
export function useWhyUnread(): string | null {
  return useUnreadFields().why;
}

/** Tells the form around a field whether the field's text can be read. */
export function useReportUnread(unread: boolean, why: string | null = null): void {
  const field = useId();
  const { report } = useUnreadFields();
  // Before the next key can be handled: Ctrl+Enter right after the text must find the save held back.
  useLayoutEffect(() => {
    report(field, unread, why);
    return () => report(field, false);
  }, [report, field, unread, why]);
}
