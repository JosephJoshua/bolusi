// "Riwayat perubahan" in a record's "Lainnya" on the PC, for an owner who may read the log.
import { t } from '@bolusi/i18n';
import { History } from 'lucide-react';

import { useRecordHistory, type HistoryRecord } from '../record-history.js';
import type { MoreItem } from './more-menu.js';

/** The item for a record of this page, or none for someone who may not read its changes. */
export function useHistoryItem(testId: string): (record: HistoryRecord) => readonly MoreItem[] {
  const open = useRecordHistory();
  return (record) =>
    open === null
      ? []
      : [
          {
            key: 'changes',
            label: t('auth.audit.title'),
            icon: History,
            onSelect: () => open(record),
            testId,
          },
        ];
}
