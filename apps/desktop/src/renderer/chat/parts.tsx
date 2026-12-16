// What the chat's page and its dialogs both draw.
import type { ChatFace } from '@bolusi/device/models/chat/rules';
import { t } from '@bolusi/i18n';
import {
  useStaffChatPhoto,
  useStaffChatPhotoStates,
  type ThumbnailLoader,
} from '@bolusi/modules/screen-kit';
import type { ChatAttachment } from '@bolusi/schemas';
import { Avatar, PhotoFace, PhotoViewer, type PhotoLabels } from '@bolusi/ui-web';
import { clsx } from 'clsx';
import { Store, Users } from 'lucide-react';

const photoLabels = (): PhotoLabels => ({
  unavailable: t('auth.chat.photo.unavailable'),
  mismatch: t('auth.chat.photo.mismatch'),
});

const positionOf = (index: number, total: number): string =>
  t('auth.chat.photo.position', { index, total });

function PhotoOf({
  photo,
  load,
  alt,
}: {
  readonly photo: ChatAttachment;
  readonly load: ThumbnailLoader;
  readonly alt: string;
}): React.JSX.Element {
  return <PhotoFace state={useStaffChatPhoto(load, photo)} labels={photoLabels()} alt={alt} />;
}

/** How many photos a bubble draws; the last tile says how many more there are. */
const PHOTOS_SHOWN = 4;

/** A message's photos in its bubble: one large, more two by two. Each opens the viewer on itself. */
export function MessagePhotos({
  photos,
  load,
  onOpen,
}: {
  readonly photos: readonly ChatAttachment[];
  readonly load: ThumbnailLoader;
  readonly onOpen: (index: number) => void;
}): React.JSX.Element {
  const shown = photos.slice(0, PHOTOS_SHOWN);
  const more = photos.length - shown.length;
  return (
    <div
      className={clsx('grid w-72 max-w-full gap-1', photos.length === 1 ? '' : 'grid-cols-2')}
      data-testid="desktop.chat.photos"
    >
      {shown.map((photo, index) => {
        const position = positionOf(index + 1, photos.length);
        return (
          <button
            key={photo.mediaId}
            type="button"
            aria-label={`${t('auth.chat.photo.open')}: ${position}`}
            onClick={() => onOpen(index)}
            className={clsx(
              'relative cursor-zoom-in overflow-hidden rounded-md bg-surface transition-[filter] hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
              'aspect-square',
            )}
            data-testid="desktop.chat.photo"
          >
            <PhotoOf photo={photo} load={load} alt={position} />
            {more > 0 && index === shown.length - 1 ? (
              <span className="absolute inset-0 flex items-center justify-center">
                <span aria-hidden className="absolute inset-0 bg-text opacity-50" />
                <span className="relative rounded-full bg-text px-3 py-1 text-title font-bold text-surface">
                  {`+${more}`}
                </span>
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** A photo waiting over the field to go out with the next message. */
export function StagedPhoto({
  photo,
  load,
  alt,
}: {
  readonly photo: ChatAttachment;
  readonly load: ThumbnailLoader;
  readonly alt: string;
}): React.JSX.Element {
  return (
    <span className="block size-16 overflow-hidden rounded-md border border-border bg-surface-alt">
      <PhotoOf photo={photo} load={load} alt={alt} />
    </span>
  );
}

/** One message's photos, whole, one at a time. */
export function MessagePhotoViewer({
  photos,
  index,
  load,
  title,
  onIndexChange,
  onClose,
}: {
  readonly photos: readonly ChatAttachment[];
  readonly index: number;
  readonly load: ThumbnailLoader;
  /** Whose message they are from. */
  readonly title: string;
  readonly onIndexChange: (index: number) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const states = useStaffChatPhotoStates(load, photos);
  return (
    <PhotoViewer
      photos={photos.map((photo, at) => ({
        key: photo.mediaId,
        caption: title,
        group: t('auth.chat.photo.one'),
        state: states[at] ?? { kind: 'loading' },
      }))}
      index={index}
      onIndexChange={onIndexChange}
      onClose={onClose}
      labels={{
        ...photoLabels(),
        close: t('core.action.close'),
        previous: t('auth.chat.photo.previous'),
        next: t('auth.chat.photo.next'),
        download: t('auth.chat.photo.download'),
        position: positionOf,
      }}
    />
  );
}

/** A conversation's picture: the person's letters, or a mark for a store or a group. */
export function ChatFaceMark({
  face,
  name,
  size = 40,
}: {
  readonly face: ChatFace;
  readonly name: string;
  readonly size?: 32 | 40;
}): React.JSX.Element {
  if (face.kind === 'person') return <Avatar userId={face.id} name={name} size={size} />;
  const Mark = face.kind === 'store' ? Store : Users;
  return (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-info-bg text-primary"
    >
      <Mark size={size === 40 ? 20 : 16} />
    </span>
  );
}
