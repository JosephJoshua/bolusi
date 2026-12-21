// "Riwayat perubahan" beside a record's close button on the PC, for an owner who may read the log.
import { t } from '@bolusi/i18n';
import { IconButton } from '@bolusi/ui-web';
import { History } from 'lucide-react';

import { useRecordHistory, type HistoryRecord } from '../record-history.js';

export function HistoryButton({
  record,
  testId,
}: {
  readonly record: HistoryRecord;
  readonly testId: string;
}): React.JSX.Element | null {
  const open = useRecordHistory();
  if (open === null) return null;
  return (
    <IconButton
      icon={History}
      label={t('auth.audit.title')}
      onClick={() => open(record)}
      className="shrink-0"
      data-testid={testId}
    />
  );
}
