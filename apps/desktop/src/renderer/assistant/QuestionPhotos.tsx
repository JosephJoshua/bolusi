// The photos of a question to Tanya AI on the PC: waiting over the field, beside the question, and
// whole in the viewer.
import { t } from '@bolusi/i18n';
import {
  useQuestionPhoto,
  type ChatPhotos,
  type ChatPhotoSource,
  type QuestionPhoto,
  type ThumbnailState,
} from '@bolusi/modules/screen-kit';
import {
  IconButton,
  Menu,
  PhotoFace,
  PhotoViewer,
  Spinner,
  type PhotoLabels,
} from '@bolusi/ui-web';
import { ASK_PHOTOS_MAX } from '@bolusi/schemas';
import { clsx } from 'clsx';
import { Camera, ImagePlus, X, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';

const TEST_ID = 'desktop.assistant';

const labels = (): PhotoLabels => ({
  unavailable: t('auth.chat.photo.unavailable'),
  mismatch: t('auth.chat.photo.mismatch'),
});

const positionOf = (index: number, total: number): string =>
  t('auth.chat.photo.position', { index, total });

const openLabel = (index: number, total: number): string =>
  `${t('auth.chat.photo.open')}: ${positionOf(index + 1, total)}`;

/** A photo that opens whole. */
const OPENS =
  'cursor-zoom-in overflow-hidden rounded-md border border-border bg-surface-alt transition-[filter] hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

function Photo({
  photo,
  alt,
}: {
  readonly photo: QuestionPhoto;
  readonly alt: string;
}): React.JSX.Element {
  return <PhotoFace state={useQuestionPhoto(photo)} labels={labels()} alt={alt} fromTop />;
}

const SOURCE: Record<ChatPhotoSource, { icon: LucideIcon; label: () => string }> = {
  camera: { icon: Camera, label: () => t('auth.chat.photo.camera') },
  file: { icon: ImagePlus, label: () => t('auth.chat.photo.computer') },
};

/** The button before the field that adds a photo; null where none can be added now. */
export function AddPhoto({
  photos,
  onAdded,
}: {
  readonly photos: ChatPhotos;
  /** Back to the field, to say what is asked of it. */
  readonly onAdded: () => void;
}): React.JSX.Element | null {
  const [only, ...others] = photos.sources;
  if (only === undefined) return null;
  const add = (source: ChatPhotoSource): void => {
    photos.add(source);
    onAdded();
  };
  const label = t('auth.chat.photo.add');
  const button = (
    <IconButton
      icon={ImagePlus}
      label={label}
      {...(others.length === 0 ? { onClick: () => add(only) } : {})}
      data-testid={`${TEST_ID}.photo.add`}
    />
  );
  return others.length === 0 ? (
    button
  ) : (
    <Menu
      align="start"
      tooltip={{ label, side: 'top' }}
      trigger={button}
      items={photos.sources.map((source) => ({
        key: source,
        label: SOURCE[source].label(),
        icon: SOURCE[source].icon,
        onSelect: () => add(source),
      }))}
    />
  );
}

/** The photos going with the next question, each with a way to leave it out. */
export function StagedPhotos({
  photos,
}: {
  readonly photos: ChatPhotos;
}): React.JSX.Element | null {
  const [viewing, setViewing] = useState<number | null>(null);
  return (
    <>
      {photos.staged.length === 0 && !photos.reading ? null : (
        <ul className="flex flex-wrap gap-4 pt-2" data-testid={`${TEST_ID}.staged`}>
          {photos.staged.map((photo, index) => (
            <li key={photo.key} className="relative">
              <button
                type="button"
                aria-label={openLabel(index, photos.staged.length)}
                onClick={() => setViewing(index)}
                className={clsx(OPENS, 'block size-16')}
                data-testid={`${TEST_ID}.staged.open`}
              >
                <Photo photo={photo} alt={positionOf(index + 1, photos.staged.length)} />
              </button>
              <button
                type="button"
                aria-label={t('auth.chat.photo.remove')}
                onClick={() => photos.remove(photo.key)}
                className="absolute -right-2 -top-2 flex size-6 cursor-pointer items-center justify-center rounded-full bg-text text-surface transition-[filter] hover:brightness-125 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                data-testid={`${TEST_ID}.staged.remove`}
              >
                <X size={14} aria-hidden />
              </button>
            </li>
          ))}
          {photos.reading ? (
            <li
              className="flex size-16 items-center justify-center rounded-md border border-border bg-surface-alt"
              role="status"
              aria-label={t('auth.assistant.photo.reading')}
            >
              <Spinner size={16} />
            </li>
          ) : null}
        </ul>
      )}
      {photos.staged.length === ASK_PHOTOS_MAX ? (
        <p className="text-small text-text-muted">
          {t('auth.assistant.photo.most', { count: ASK_PHOTOS_MAX })}
        </p>
      ) : null}
      {viewing === null || photos.staged[viewing] === undefined ? null : (
        <Viewer
          photos={photos.staged}
          index={viewing}
          onIndexChange={setViewing}
          onClose={() => setViewing(null)}
        />
      )}
      {photos.failed ? (
        <p className="text-small text-danger" role="status" data-testid={`${TEST_ID}.photo.failed`}>
          {t('auth.chat.photo.failed')}
        </p>
      ) : null}
    </>
  );
}

/** A question's photos over its words; each opens whole. */
export function AskedPhotos({
  photos,
}: {
  readonly photos: readonly QuestionPhoto[];
}): React.JSX.Element | null {
  const [viewing, setViewing] = useState<number | null>(null);
  if (photos.length === 0) return null;
  return (
    <div
      className="flex max-w-[85%] flex-wrap justify-end gap-1 self-end"
      data-testid={`${TEST_ID}.askedPhotos`}
    >
      {photos.map((photo, index) => {
        const position = positionOf(index + 1, photos.length);
        return (
          <button
            key={photo.key}
            type="button"
            aria-label={openLabel(index, photos.length)}
            onClick={() => setViewing(index)}
            className={clsx(OPENS, 'size-32')}
            data-testid={`${TEST_ID}.askedPhoto`}
          >
            <Photo photo={photo} alt={position} />
          </button>
        );
      })}
      {viewing === null ? null : (
        <Viewer
          photos={photos}
          index={viewing}
          onIndexChange={setViewing}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  );
}

function Viewer({
  photos,
  index,
  onIndexChange,
  onClose,
}: {
  readonly photos: readonly QuestionPhoto[];
  readonly index: number;
  readonly onIndexChange: (index: number) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const [states, setStates] = useState<Readonly<Record<string, ThumbnailState>>>({});
  useEffect(() => {
    let active = true;
    for (const { key, load } of photos) {
      const put = (state: ThumbnailState): void => {
        if (active) setStates((was) => ({ ...was, [key]: state }));
      };
      load().then(put, () => put({ kind: 'unavailable' }));
    }
    return () => {
      active = false;
    };
  }, [photos]);
  return (
    <PhotoViewer
      photos={photos.map(({ key }) => ({
        key,
        caption: t('auth.assistant.title'),
        group: t('auth.chat.photo.one'),
        state: states[key] ?? { kind: 'loading' },
      }))}
      index={index}
      onIndexChange={onIndexChange}
      onClose={onClose}
      labels={{
        ...labels(),
        close: t('core.action.close'),
        previous: t('auth.chat.photo.previous'),
        next: t('auth.chat.photo.next'),
        download: t('auth.chat.photo.download'),
        position: positionOf,
      }}
    />
  );
}
