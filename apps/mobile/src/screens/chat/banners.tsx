/** What the chat screens say over their lines: a change that was refused, and messages waiting. */
import type { ChatRefusedNotice } from '@bolusi/device/models/chat/refusals';
import { t } from '@bolusi/i18n';
import { Banner, TextButton, space } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

/** Something the person did was refused; words they wrote can be copied before the notice goes. */
export function NotDoneBanner({
  notice,
  copyText,
  onSeen,
  messageMaxHeight,
}: {
  readonly notice: ChatRefusedNotice;
  readonly copyText: ((text: string) => void) | undefined;
  readonly onSeen: (changeId: string) => void;
  /** The tallest its words may be on a short screen; absent where they all fit. */
  readonly messageMaxHeight?: number | undefined;
}): React.JSX.Element {
  const { copy } = notice;
  const seen = () => onSeen(notice.changeId);
  const copies = copy !== null && copyText !== undefined;
  if (!copies && messageMaxHeight === undefined) {
    return (
      <Banner
        variant="danger"
        message={notice.text}
        actionLabel={t('auth.chat.notDone.seen')}
        onAction={seen}
        testID="chat-not-done"
      />
    );
  }
  return (
    <Banner
      variant="danger"
      message={notice.text}
      messageMaxHeight={messageMaxHeight}
      footer={
        <View style={styles.moves}>
          {copies ? (
            <TextButton
              label={t('auth.chat.action.copy')}
              icon="copy"
              edge="start"
              onPress={() => copyText(copy)}
              testID="chat-not-done-copy"
            />
          ) : null}
          <TextButton
            label={t('auth.chat.notDone.seen')}
            edge={copies ? undefined : 'start'}
            onPress={seen}
            testID="chat-not-done-seen"
          />
        </View>
      }
      testID="chat-not-done"
    />
  );
}

/** Messages the server does not have yet, and on a shared device what sending them takes. */
export function WaitingBanner({
  count,
  shared,
}: {
  readonly count: number;
  readonly shared: boolean;
}): React.JSX.Element {
  return (
    <Banner
      variant="warning"
      message={t(shared ? 'auth.chat.keptHere' : 'auth.chat.waitingNote', { count })}
      testID="chat-waiting"
    />
  );
}

const styles = StyleSheet.create({
  moves: { flexDirection: 'row', flexWrap: 'wrap', gap: space.lg },
});
