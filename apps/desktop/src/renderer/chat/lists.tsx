// What the list of chats on the PC offers beside its rows (product-scope.md, "Internal chat"): the
// day of one chat to go to, and the way back from only the unread ones.
import { dayTroubleText } from '@bolusi/device/models/chat/day';
import { formatDay, t } from '@bolusi/i18n';
import type { StaffChatDay } from '@bolusi/modules/screen-kit';
import { Button, DayPicker, Spinner } from '@bolusi/ui-web';

const TEST_ID = 'desktop.chat';

/** "Lihat pesan pada tanggal…" in the search of one chat: a day opens the chat at its first message. */
export function DaySearch({
  day,
  since,
  now,
}: {
  readonly day: StaffChatDay;
  /** When the conversation was made: no day before it has a message. */
  readonly since: number;
  readonly now: number;
}): React.JSX.Element {
  const { asking, trouble } = day;
  const choose = t('auth.chat.date.open');
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <DayPicker
          label={choose}
          value={asking ?? trouble?.day ?? null}
          onChange={day.choose}
          min={since}
          max={now}
          now={now}
          say={(at) => formatDay(at, now)}
          labels={{
            choose,
            previous: t('core.datePicker.previous'),
            next: t('core.datePicker.next'),
          }}
          className="flex-1 border border-border"
          testId={`${TEST_ID}.day`}
        />
        {asking === null ? null : <Spinner />}
      </div>
      {trouble === null ? null : (
        <p role="status" className="text-small text-text" data-testid={`${TEST_ID}.dayTrouble`}>
          {dayTroubleText(trouble, now)}
        </p>
      )}
    </div>
  );
}

/** Under the unread chats, or in their place when there are none: back to all of them. */
export function UnreadEnd({
  none,
  onAll,
}: {
  readonly none: boolean;
  readonly onAll: () => void;
}): React.JSX.Element {
  return (
    <li className="flex flex-col items-center gap-2 px-2 py-3" data-testid={`${TEST_ID}.unreadEnd`}>
      {none ? (
        <p className="pt-3 text-center text-body text-text-muted">
          {t('auth.chat.onlyUnread.none')}
        </p>
      ) : null}
      <Button
        label={t('auth.chat.onlyUnread.all')}
        variant={none ? 'secondary' : 'text'}
        size="sm"
        onClick={onAll}
        data-testid={`${TEST_ID}.unreadAll`}
      />
    </li>
  );
}
