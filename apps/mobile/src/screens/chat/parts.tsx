/** Small pieces the chat screens share: a conversation's face, and a message's tick. */
import type { ChatFace } from '@bolusi/device/models/chat/rules';
import type { ChatTick } from '@bolusi/device/models/chat/view';
import { Avatar, Icon, color, radius, size, useFontScale, type IconName } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

/** A person's or a group's letters on their own colour; a store's is the storefront. */
export function ChatFaceView({
  face,
  testID,
}: {
  readonly face: ChatFace;
  readonly testID?: string;
}): React.JSX.Element {
  if (face.kind !== 'person') {
    return (
      <View style={styles.store} testID={testID}>
        <Icon
          name={face.kind === 'store' ? 'store' : 'staff'}
          size={size.iconInline}
          color={color.primary}
        />
      </View>
    );
  }
  return <Avatar userId={face.id} initials={face.initials} size="row" testID={testID} />;
}

const TICK_ICON: Record<ChatTick, IconName> = {
  waiting: 'pending',
  uploading: 'pending',
  lost: 'rejected',
  sent: 'check',
  read: 'read',
  refused: 'rejected',
};

/** How far the person's own message got. Drawn beside words or a time, never alone as colour. */
export function TickIcon({
  tick,
  label,
}: {
  readonly tick: ChatTick;
  readonly label: string;
}): React.JSX.Element {
  // The mark grows with the words beside it.
  const scale = Math.min(useFontScale(), 1.3);
  return (
    <View accessible accessibilityLabel={label} testID={`chat-tick-${tick}`}>
      <Icon
        name={TICK_ICON[tick]}
        size={Math.round(size.iconChip * scale)}
        color={
          tick === 'read'
            ? color.primary
            : tick === 'refused' || tick === 'lost'
              ? color.danger
              : color.textMuted
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  store: {
    width: size.avatarRow,
    height: size.avatarRow,
    borderRadius: radius.full,
    backgroundColor: color.infoBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
