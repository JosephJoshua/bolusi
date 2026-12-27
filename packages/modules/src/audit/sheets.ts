// "Riwayat perubahan" as an Excel sheet ("Unduh Excel"), the same from the phone, the PC and the web:
// each line as the list reads it.
import { t } from '@bolusi/i18n';
import type { AuditEntry } from '@bolusi/schemas';

import type { Sheet } from '../screen-kit/sheet.js';
import {
  auditChanges,
  auditFlags,
  auditTitle,
  madeOn,
  partFact,
  refusalText,
  subjectText,
} from './lines.js';

/** At most this many lines go into one file. */
export const AUDIT_SHEET_MAX = 5000;

export function auditSheet(title: string): Sheet<AuditEntry> {
  return {
    title,
    columns: [
      { kind: 'time', header: t('auth.audit.col.time'), value: (entry) => entry.at },
      { kind: 'text', header: t('auth.audit.col.person'), value: (entry) => entry.userName },
      { kind: 'text', header: t('auth.audit.col.change'), value: (entry) => auditTitle(entry) },
      { kind: 'text', header: t('auth.audit.col.record'), value: (entry) => subjectText(entry) },
      { kind: 'rp', header: t('auth.audit.detail.amount'), value: (entry) => entry.amount },
      {
        kind: 'text',
        header: t('auth.audit.col.details'),
        value: (entry) =>
          [
            ...(entry.part === null ? [] : [partFact(entry.part)]),
            ...auditChanges(entry).map((change) =>
              t('auth.audit.detail.changed', {
                field: change.label,
                before: change.before,
                after: change.after,
              }),
            ),
            ...(entry.note === null ? [] : [entry.note]),
            ...(refusalText(entry) === null ? [] : [refusalText(entry)!]),
            ...auditFlags(entry).map((flag) => flag.label),
          ].join(' · ') || null,
      },
      { kind: 'text', header: t('auth.audit.col.store'), value: (entry) => entry.storeName },
      { kind: 'text', header: t('auth.audit.col.device'), value: (entry) => madeOn(entry) },
      {
        kind: 'time',
        header: t('auth.audit.detail.received'),
        value: (entry) => entry.receivedAt,
      },
    ],
  };
}
