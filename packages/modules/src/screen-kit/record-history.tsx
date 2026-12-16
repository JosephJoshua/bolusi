// "Riwayat perubahan" for one record (a servisan, an item, a customer, a colleague): the app gives
// the screens a way to open the change log narrowed to that record, only for an owner who may read
// it and only where a server can be asked. A screen without it offers nothing.
import { createContext, useContext, type ReactNode } from 'react';

/** The record the log is narrowed to, and the name its title says. */
export interface HistoryRecord {
  readonly id: string;
  readonly name: string;
}

export type OpenRecordHistory = (record: HistoryRecord) => void;

const RecordHistory = createContext<OpenRecordHistory | null>(null);

export function RecordHistoryProvider({
  open,
  children,
}: {
  /** Null where the person may not read the log here. */
  readonly open: OpenRecordHistory | null;
  readonly children: ReactNode;
}): React.JSX.Element {
  return <RecordHistory.Provider value={open}>{children}</RecordHistory.Provider>;
}

/** How to open a record's change history; null where it is not offered. */
export function useRecordHistory(): OpenRecordHistory | null {
  return useContext(RecordHistory);
}
