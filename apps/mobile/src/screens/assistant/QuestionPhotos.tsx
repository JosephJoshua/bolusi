/**
 * The photos of a question to Tanya AI on the phone: waiting over the field, in the question's
 * bubble, and whole in the viewer.
 */
import { t } from '@bolusi/i18n';
import {
  useQuestionPhoto,
  type ChatPhotos,
  type ChatPhotoSource,
  type QuestionPhoto,
} from '@bolusi/modules/screen-kit';
import { ThumbnailView } from '@bolusi/modules/repair/screens';
import {
  Icon,
  type IconName,
  ListRow,
  PhotoViewer,
  Sheet,
  Text,
  color,
  radius,
  size,
  space,
  touch,
  type,
} from '@bolusi/ui';
import { ASK_PHOTOS_MAX } from '@bolusi/schemas';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';

const STAGED = 72;
/** Wide enough to make out a nota beside the question, narrow enough for any phone. */
const ONE = 136;
const SEVERAL = 96;
/** The mark that takes one out: small on the photo, with room around it for a finger. */
const CROSS = 24;
const CROSS_ICON = 16;
/** The rest of a full target reaches outward, so a tap on the photo's middle opens it. */
const REMOVE = 40;

const openLabel = (index: number, total: number): string =>
  `${t('auth.chat.photo.open')}, ${t('auth.chat.photo.position', { index: index + 1, total })}`;

function Photo({
  photo,
  full = false,
  testID,
}: {
  readonly photo: QuestionPhoto;
  readonly full?: boolean;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <ThumbnailView state={useQuestionPhoto(photo)} full={full} fromTop={!full} testID={testID} />
  );
}

/** The photos going with the next question: each opens whole, or is left out. */
export function StagedPhotos({
  photos,
  onOpen,
}: {
  readonly photos: ChatPhotos;
  readonly onOpen: (index: number) => void;
}): React.JSX.Element | null {
  return (
    <>
      {photos.staged.length === 0 && !photos.reading ? null : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.staged}
          keyboardShouldPersistTaps="handled"
          testID="assistant-staged"
        >
          {photos.staged.map((photo, index) => (
            <View key={photo.key} style={styles.stagedTile}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={openLabel(index, photos.staged.length)}
                onPress={() => onOpen(index)}
                testID={`assistant-staged-open-${String(index)}`}
              >
                <Photo photo={photo} testID={`assistant-staged-${String(index)}`} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('auth.chat.photo.remove')}
                onPress={() => photos.remove(photo.key)}
                style={styles.stagedRemove}
                hitSlop={{ top: touch.min - REMOVE, right: touch.min - REMOVE }}
                testID={`assistant-staged-remove-${String(index)}`}
              >
                <View style={styles.stagedCross}>
                  <Icon name="close" size={CROSS_ICON} color={color.onPrimary} />
                </View>
              </Pressable>
            </View>
          ))}
          {photos.reading ? (
            <View
              style={[styles.stagedTile, styles.reading]}
              accessibilityLabel={t('auth.assistant.photo.reading')}
              testID="assistant-staged-reading"
            >
              <ActivityIndicator size="small" color={color.primary} />
            </View>
          ) : null}
        </ScrollView>
      )}
      {photos.staged.length === ASK_PHOTOS_MAX ? (
        <Text style={styles.most}>{t('auth.assistant.photo.most', { count: ASK_PHOTOS_MAX })}</Text>
      ) : null}
      {photos.failed ? (
        <Text
          style={styles.failed}
          accessibilityLiveRegion="polite"
          testID="assistant-photo-failed"
        >
          {t('auth.chat.photo.failed')}
        </Text>
      ) : null}
    </>
  );
}

/** A question's photos in its bubble; each opens whole. */
export function AskedPhotos({
  photos,
  onOpen,
}: {
  readonly photos: readonly QuestionPhoto[];
  readonly onOpen: (index: number) => void;
}): React.JSX.Element | null {
  if (photos.length === 0) return null;
  const width = photos.length === 1 ? ONE : SEVERAL;
  return (
    <View style={styles.asked} testID="assistant-asked-photos">
      {photos.map((photo, index) => (
        <Pressable
          key={photo.key}
          accessibilityRole="button"
          accessibilityLabel={openLabel(index, photos.length)}
          onPress={() => onOpen(index)}
          style={({ pressed }) => [{ width }, pressed ? styles.pressed : null]}
          testID={`assistant-asked-photo-${String(index)}`}
        >
          <Photo photo={photo} testID={`assistant-asked-photo-${String(index)}.photo`} />
        </Pressable>
      ))}
    </View>
  );
}

/** The photos being looked at, whole. */
export interface PhotosOpen {
  readonly photos: readonly QuestionPhoto[];
  readonly index: number;
}

export function AskedPhotoViewer({
  open,
  onClose,
}: {
  readonly open: PhotosOpen;
  readonly onClose: () => void;
}): React.JSX.Element {
  return (
    <PhotoViewer
      photos={open.photos.map(({ key }) => ({ key, label: t('auth.chat.photo.one') }))}
      initialIndex={open.index}
      renderImage={(index) => {
        const photo = open.photos[index];
        return photo === undefined ? null : (
          <Photo photo={photo} full testID={`assistant-viewer-${String(index)}`} />
        );
      }}
      onClose={onClose}
      labels={{
        close: t('core.action.close'),
        share: t('core.action.close'),
        position: (index, total) => t('auth.chat.photo.position', { index, total }),
        shareFailed: '',
      }}
      testID="assistant-viewer"
    />
  );
}

const SOURCE: Record<ChatPhotoSource, { icon: IconName; label: () => string }> = {
  camera: { icon: 'camera', label: () => t('auth.chat.photo.camera') },
  file: { icon: 'photos', label: () => t('auth.chat.photo.gallery') },
};

/** Where the photo comes from, asked where there is a choice. */
export function PhotoSourceSheet({
  sources,
  onPick,
  onClose,
}: {
  readonly sources: readonly ChatPhotoSource[];
  readonly onPick: (source: ChatPhotoSource) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  return (
    <Sheet
      title={t('auth.chat.photo.add')}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      testID="assistant-photo-sources"
    >
      <View style={styles.sources}>
        {sources.map((source) => (
          <ListRow
            key={source}
            primaryText={SOURCE[source].label()}
            leading={<Icon name={SOURCE[source].icon} size={size.iconInline} color={color.text} />}
            onPress={() => onPick(source)}
            testID={`assistant-photo-source-${source}`}
          />
        ))}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  staged: { gap: space.lg, paddingTop: space.sm, paddingRight: space.sm },
  stagedTile: { width: STAGED, height: STAGED },
  stagedRemove: {
    position: 'absolute',
    top: -space.sm,
    right: -space.md,
    width: REMOVE,
    height: REMOVE,
    alignItems: 'flex-end',
  },
  stagedCross: {
    width: CROSS,
    height: CROSS,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    backgroundColor: color.text,
  },
  most: { ...type.bodySm, color: color.textMuted },
  reading: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    backgroundColor: color.surfaceAlt,
  },
  failed: { ...type.bodySm, color: color.danger },
  asked: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: space.xs,
  },
  pressed: { opacity: 0.8 },
  sources: { marginHorizontal: -space.md },
});
