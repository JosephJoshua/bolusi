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
  readonly report: (field: string, unread: boolean) => void;
}

const Context = createContext<UnreadFieldsValue | null>(null);

/** Around everything one save covers: its fields and the button. */
export function UnreadFields({ children }: { readonly children: ReactNode }): React.JSX.Element {
  const [fields, setFields] = useState<ReadonlySet<string>>(new Set());
  const report = useCallback((field: string, unread: boolean): void => {
    setFields((now) => {
      if (now.has(field) === unread) return now;
      const next = new Set(now);
      if (unread) next.add(field);
      else next.delete(field);
      return next;
    });
  }, []);
  const unread = fields.size > 0;
  const value = useMemo(() => ({ unread, report }), [unread, report]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

function useUnreadFields(): UnreadFieldsValue {
  const value = useContext(Context);
  if (value === null) {
    throw new Error('an amount field or its save button is outside UnreadFields (screen-kit).');
  }
  return value;
}

/** Whether a field here holds text that cannot be read: the save waits, and the field says why. */
export function useHasUnread(): boolean {
  return useUnreadFields().unread;
}

/** Tells the form around a field whether the field's text can be read. */
export function useReportUnread(unread: boolean): void {
  const field = useId();
  const { report } = useUnreadFields();
  // Before the next key can be handled: Ctrl+Enter right after the text must find the save held back.
  useLayoutEffect(() => {
    report(field, unread);
    return () => report(field, false);
  }, [report, field, unread]);
}
