/**
 * A message's photos on the phone: one tile, the grid in a bubble. Apart from `parts.tsx` so the
 * screens that draw no photo do not carry the photo components.
 */
import { t } from '@bolusi/i18n';
import {
  useStaffChatHand,
  useStaffChatPhoto,
  type StaffChatHandoff,
  type ThumbnailLoader,
} from '@bolusi/modules/screen-kit';
import { ThumbnailView } from '@bolusi/modules/repair/screens';
import type { ChatPhoto as ChatPhotoItem } from '@bolusi/schemas';
import { PhotoViewer, Text, color, radius, space, type } from '@bolusi/ui';
import { Pressable, StyleSheet, View } from 'react-native';

import { ChatHandRow } from './hand.js';

/** One photo of a message, as far as this device has it. */
export function ChatPhoto({
  photo,
  load,
  full = false,
  arriving = false,
  lost = false,
  lostSaid = false,
  testID,
}: {
  readonly photo: ChatPhotoItem;
  readonly load: ThumbnailLoader;
  /** The whole photo, uncropped, filling its parent (the viewer). */
  readonly full?: boolean;
  /** The device that sent it is still uploading it. */
  readonly arriving?: boolean;
  /** It never will be there: that device stopped trying. */
  readonly lost?: boolean;
  /** The place it is in says itself that it is lost. */
  readonly lostSaid?: boolean;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <ThumbnailView
      state={useStaffChatPhoto(load, photo, arriving)}
      full={full}
      lost={lost}
      words={
        lost && lostSaid
          ? undefined
          : {
              unavailable: t(lost ? 'auth.chat.photo.lost' : 'auth.chat.photo.unavailable'),
              mismatch: t('auth.chat.photo.mismatch'),
            }
      }
      testID={testID}
    />
  );
}

/** How many photos a bubble draws; the last tile says how many more there are. */
const PHOTOS_SHOWN = 4;

/** A message's photos in its bubble: one large, more two by two. Each opens the viewer on itself. */
export function ChatPhotoGrid({
  photos,
  arriving,
  lost,
  load,
  onOpen,
  onLongPress,
  testID,
}: {
  readonly photos: readonly ChatPhotoItem[];
  /** Those the device that sent them is still uploading. */
  readonly arriving: readonly string[];
  /** Those of them that never will be there. */
  readonly lost: readonly string[];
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
          <ChatPhoto
            photo={photo}
            load={load}
            arriving={arriving.includes(photo.mediaId)}
            lost={lost.includes(photo.mediaId)}
            lostSaid
            testID={`${testID}.${index}.photo`}
          />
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

/** The photos of one message, full screen: swiped through, and kept or handed on. */
export function ChatPhotoViewer({
  photos,
  initialIndex,
  from,
  load,
  handoff,
  onClose,
}: {
  readonly photos: readonly ChatPhotoItem[];
  readonly initialIndex: number;
  /** Whose message they are from. */
  readonly from: string;
  readonly load: ThumbnailLoader;
  readonly handoff: StaffChatHandoff | undefined;
  readonly onClose: () => void;
}): React.JSX.Element {
  return (
    <PhotoViewer
      photos={photos.map((photo) => ({ key: photo.mediaId, label: from }))}
      initialIndex={initialIndex}
      renderImage={(index) => {
        const photo = photos[index];
        return photo === undefined ? null : (
          <ChatPhoto photo={photo} load={load} full testID={`chat-viewer-${index}`} />
        );
      }}
      onClose={onClose}
      footer={(index) => {
        const photo = photos[index];
        return photo === undefined ? null : (
          <ViewerHand key={photo.mediaId} handoff={handoff} photo={photo} load={load} />
        );
      }}
      labels={{
        close: t('core.action.close'),
        share: t('auth.chat.media.share'),
        position: (index, total) => t('auth.chat.photo.position', { index, total }),
        shareFailed: t('auth.chat.media.shareFailed'),
      }}
      testID="chat-viewer"
    />
  );
}

/** Nothing is offered for a photo that is not here yet, or is not the one that was sent. */
function ViewerHand({
  handoff,
  photo,
  load,
}: {
  readonly handoff: StaffChatHandoff | undefined;
  readonly photo: ChatPhotoItem;
  readonly load: ThumbnailLoader;
}): React.JSX.Element | null {
  const hand = useStaffChatHand(handoff, photo);
  return useStaffChatPhoto(load, photo).kind === 'ready' ? (
    <ChatHandRow hand={hand} onDark testID="chat-viewer-hand" />
  ) : null;
}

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
});
