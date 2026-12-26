// What the list of chats and the search of one offer beside the rows (product-scope.md, "Internal
// chat"): keeping a chat at the top, and the month to pick a day of one chat from.
import { dayTroubleText } from '@bolusi/device/models/chat/day';
import { formatDay, t } from '@bolusi/i18n';
import type { StaffChatDay } from '@bolusi/modules/screen-kit';
import { CHAT_TOPS_MAX } from '@bolusi/schemas';
import { Icon, ListRow, MonthCalendar, Sheet, Text, color, size, space, type } from '@bolusi/ui';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

/** "Taruh di atas" in a chat's menu; where the top is full it says so and is not pressed. */
export function TopRow({
  top,
  full,
  onTop,
}: {
  readonly top: boolean;
  /** As many chats as fit are at the top already, and this one is not among them. */
  readonly full: boolean;
  readonly onTop: (top: boolean) => void;
}): React.JSX.Element {
  return (
    <ListRow
      primaryText={t(top ? 'auth.chat.top.off' : 'auth.chat.top.on')}
      secondaryText={full ? t('auth.chat.top.full', { count: CHAT_TOPS_MAX }) : undefined}
      leading={
        <Icon
          name={top ? 'unpin' : 'pinned'}
          size={size.iconInline}
          color={full ? color.textDisabled : color.text}
        />
      }
      onPress={full ? undefined : () => onTop(!top)}
      testID="chat-row-top"
    />
  );
}

/** "Lihat pesan pada tanggal…" in the search of one chat: a day opens the chat at its first message. */
export function DaySheet({
  day,
  since,
  now,
  onClose,
}: {
  readonly day: StaffChatDay;
  readonly since: number | undefined;
  readonly now: number;
  readonly onClose: () => void;
}): React.JSX.Element {
  const { asking, trouble } = day;
  return (
    <Sheet
      title={t('core.datePicker.choose')}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      testID="chat-day-sheet"
    >
      {trouble === null ? null : (
        <Text style={styles.trouble} accessibilityLiveRegion="polite" testID="chat-day-trouble">
          {dayTroubleText(trouble, now)}
        </Text>
      )}
      <MonthCalendar
        value={asking ?? trouble?.day ?? null}
        min={since}
        max={now}
        now={now}
        say={(at) => formatDay(at, now)}
        labels={{
          choose: t('core.datePicker.choose'),
          previous: t('core.datePicker.previous'),
          next: t('core.datePicker.next'),
        }}
        onChoose={day.choose}
        testID="chat-day-month"
      />
      <View style={styles.asking}>
        {asking === null ? null : <ActivityIndicator color={color.primary} />}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  trouble: { ...type.bodySm, color: color.text, paddingBottom: space.sm },
  // Its room is kept, so the month does not move while a day is looked for.
  asking: { height: size.iconInline + space.sm, justifyContent: 'center' },
});
