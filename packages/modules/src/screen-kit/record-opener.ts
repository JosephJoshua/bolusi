/** A colleague, opened on their page in Gaji. */
export const PERSON_RECORD_KIND = 'pay.employee' as const;

/**
 * How a place opens a record another place keeps: a Kas line its servisan or sale, a stock movement
 * its servisan, sale or Kiriman. The host app lists the kinds it can open on this device and opens
 * them; anything else stays plain text, never a link to nowhere.
 */
export interface RecordOpener {
  readonly kinds: readonly string[];
  readonly open: (record: {
    readonly kind: string;
    readonly id: string;
    readonly at: number;
  }) => void;
}

/** Whether `kind`/`id` opens here. */
export function opensRecord(
  kind: string | null,
  id: string | null,
  opener: RecordOpener | undefined,
): opener is RecordOpener {
  return opener !== undefined && kind !== null && id !== null && opener.kinds.includes(kind);
}

/** What opens `record` here, or undefined where it stays plain text. */
export function recordPress(
  record: { readonly kind: string; readonly id: string } | null,
  at: number,
  opener: RecordOpener | undefined,
): (() => void) | undefined {
  if (record === null || !opensRecord(record.kind, record.id, opener)) return undefined;
  return () => opener.open({ ...record, at });
}
