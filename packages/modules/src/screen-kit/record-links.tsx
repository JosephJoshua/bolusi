// How any screen turns a name or number into the way to its record: the app provides what opens where
// (`RecordOpener`), and a screen asks for the press by the record alone.
import { createContext, useContext } from 'react';

import { recordPress, type RecordOpener } from './record-opener.js';

/** What the app opens records with, around every screen of a person's places. */
const RecordOpening = createContext<RecordOpener | undefined>(undefined);
export const RecordOpenerProvider = RecordOpening.Provider;

/** The record a name or number stands for. */
export interface NamedRecordRef {
  readonly kind: string;
  readonly id: string;
  /** When it was made, where the place that keeps it goes by date (a sale in Riwayat). */
  readonly at?: number | undefined;
}

/** What opens a named record here; undefined where its name stays plain text. */
export function useRecordPress(): (record: NamedRecordRef | null) => (() => void) | undefined {
  const opener = useContext(RecordOpening);
  return (record) =>
    record === null
      ? undefined
      : recordPress({ kind: record.kind, id: record.id }, record.at ?? 0, opener);
}
