/** Small pieces the chat screens share: a conversation's face, and a message's tick. */
import type { ChatFace } from '@bolusi/device/models/chat/rules';
import type { ChatTick } from '@bolusi/device/models/chat/view';
import { t } from '@bolusi/i18n';
import { useStaffChatPhoto, type ThumbnailLoader } from '@bolusi/modules/screen-kit';
import { ThumbnailView } from '@bolusi/modules/repair/screens';
import type { ChatAttachment } from '@bolusi/schemas';
import {
  Avatar,
  Icon,
  Text,
  color,
  radius,
  size,
  space,
  type,
  useFontScale,
  type IconName,
} from '@bolusi/ui';
import { Pressable, StyleSheet, View } from 'react-native';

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
          tick === 'read' ? color.primary : tick === 'refused' ? color.danger : color.textMuted
        }
      />
    </View>
  );
}

/** One photo of a message, as far as this device has it. */
export function ChatPhoto({
  photo,
  load,
  full = false,
  testID,
}: {
  readonly photo: ChatAttachment;
  readonly load: ThumbnailLoader;
  /** The whole photo, uncropped, filling its parent (the viewer). */
  readonly full?: boolean;
  readonly testID: string;
}): React.JSX.Element {
  return <ThumbnailView state={useStaffChatPhoto(load, photo)} full={full} testID={testID} />;
}

/** How many photos a bubble draws; the last tile says how many more there are. */
const PHOTOS_SHOWN = 4;

/** A message's photos in its bubble: one large, more two by two. Each opens the viewer on itself. */
export function ChatPhotoGrid({
  photos,
  load,
  onOpen,
  onLongPress,
  testID,
}: {
  readonly photos: readonly ChatAttachment[];
  readonly load: ThumbnailLoader;
  readonly onOpen: (index: number) => void;
  readonly onLongPress?: (() => void) | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const shown = photos.slice(0, PHOTOS_SHOWN);
  const more = photos.length - shown.length;
  return (
    <View style={styles.grid} testID={testID}>
      {shown.map((photo, index) => (
        <Pressable
          key={photo.mediaId}
          accessibilityRole="button"
          accessibilityLabel={`${t('auth.chat.photo.open')}, ${t('auth.chat.photo.position', {
            index: index + 1,
            total: photos.length,
          })}`}
          onPress={() => onOpen(index)}
          onLongPress={onLongPress}
          style={({ pressed }) => [
            photos.length === 1 ? styles.tileOne : styles.tile,
            pressed ? styles.tilePressed : null,
          ]}
          testID={`${testID}.${index}`}
        >
          <ChatPhoto photo={photo} load={load} testID={`${testID}.${index}.photo`} />
          {more > 0 && index === shown.length - 1 ? (
            <View style={styles.more}>
              <Text style={styles.moreText}>{`+${more}`}</Text>
            </View>
          ) : null}
        </Pressable>
      ))}
    </View>
  );
}

/** The width a bubble with photos takes: wide enough to see a nota, narrow enough for any phone. */
export const CHAT_PHOTO_WIDTH = 240;
const TILE_GAP = space.xs;

const styles = StyleSheet.create({
  grid: { width: CHAT_PHOTO_WIDTH, flexDirection: 'row', flexWrap: 'wrap', gap: TILE_GAP },
  tileOne: { width: CHAT_PHOTO_WIDTH },
  tile: { width: (CHAT_PHOTO_WIDTH - TILE_GAP) / 2 },
  tilePressed: { opacity: 0.8 },
  more: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: radius.md,
    backgroundColor: color.overlay,
    opacity: 0.7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreText: { ...type.title, color: color.onPrimary },
  store: {
    width: size.avatarRow,
    height: size.avatarRow,
    borderRadius: radius.full,
    backgroundColor: color.infoBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
