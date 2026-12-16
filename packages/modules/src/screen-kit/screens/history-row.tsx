// "Riwayat perubahan" at the foot of a record on the phone (an item, a customer), for an owner who
// may read the log: one row that opens the log narrowed to that record.
import { t } from '@bolusi/i18n';
import { Icon, ListRow, Rows, color, size } from '@bolusi/ui';

import { useRecordHistory, type HistoryRecord } from '../record-history.js';

export function HistoryRow({
  record,
  testID,
}: {
  readonly record: HistoryRecord;
  readonly testID: string;
}): React.JSX.Element | null {
  const open = useRecordHistory();
  if (open === null) return null;
  return (
    <Rows inset>
      <ListRow
        leading={<Icon name="history" size={size.iconInline} color={color.textMuted} />}
        primaryText={t('auth.audit.title')}
        onPress={() => open(record)}
        testID={testID}
      />
    </Rows>
  );
}
