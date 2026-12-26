// What the chat's page and its dialogs both draw.
import type { ChatFace } from '@bolusi/device/models/chat/rules';
import type { ChatTick } from '@bolusi/device/models/chat/view';
import { t } from '@bolusi/i18n';
import { cardKindName, fileSize, voiceLength } from '@bolusi/device/models/chat/words';
import {
  useStaffChatPhoto,
  useStaffChatPhotoStates,
  useStaffChatCard,
  useStaffChatFile,
  useStaffChatVoice,
  type StaffChatCards,
  type StaffChatFiles,
  type StaffChatVoices,
  type ThumbnailLoader,
} from '@bolusi/modules/screen-kit';
import type {
  ChatCard,
  ChatDocument,
  ChatPhoto as ChatAttachment,
  ChatVideo,
  ChatVoice,
} from '@bolusi/schemas';
import { Avatar, PhotoFace, PhotoViewer, Spinner, type PhotoLabels } from '@bolusi/ui-web';
import { clsx } from 'clsx';
import {
  Check,
  CheckCheck,
  ChevronRight,
  CircleAlert,
  Clock,
  Download,
  FileText,
  Lock,
  Package,
  Pause,
  Play,
  ReceiptText,
  ShoppingBag,
  Store,
  Truck,
  User,
  Users,
  Video,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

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
  arriving = false,
}: {
  readonly photo: ChatAttachment;
  readonly load: ThumbnailLoader;
  readonly alt: string;
  readonly arriving?: boolean;
}): React.JSX.Element {
  return (
    <PhotoFace state={useStaffChatPhoto(load, photo, arriving)} labels={photoLabels()} alt={alt} />
  );
}

/** How many photos a bubble draws; the last tile says how many more there are. */
const PHOTOS_SHOWN = 4;

/** A message's photos in its bubble: one large, more two by two. Each opens the viewer on itself. */
export function MessagePhotos({
  photos,
  arriving,
  load,
  onOpen,
}: {
  readonly photos: readonly ChatAttachment[];
  /** Those the device that sent them is still uploading. */
  readonly arriving: readonly string[];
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
            <PhotoOf
              photo={photo}
              load={load}
              alt={position}
              arriving={arriving.includes(photo.mediaId)}
            />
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

/**
 * A short video, drawn as a voice note is: one round play button, the word "Video" and its length.
 * The app keeps no picture of a clip, so the row shows none. Pressing the button plays the clip in
 * the player; the file is fetched only then. Without `onPlay` it only stands for the clip (the one
 * staged above the field).
 */
export function MessageVideo({
  video,
  onPlay,
  testId,
}: {
  readonly video: ChatVideo;
  readonly onPlay?: (() => void) | undefined;
  readonly testId: string;
}): React.JSX.Element {
  const disc =
    'inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-text-muted bg-surface text-primary';
  return (
    <span className="flex min-w-60 items-center gap-3" data-testid={testId}>
      {onPlay === undefined ? (
        <span className={disc}>
          <Video size={16} aria-hidden />
        </span>
      ) : (
        <button
          type="button"
          aria-label={t('auth.chat.video.play')}
          onClick={onPlay}
          className={clsx(
            disc,
            'cursor-pointer transition-colors hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
          )}
          data-testid={`${testId}.play`}
        >
          <Play size={16} fill="currentColor" aria-hidden />
        </button>
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-body font-semibold text-text">{t('auth.chat.video.name')}</span>
        {video.durationMs === null ? null : (
          <span className="text-body text-text">{voiceLength(video.durationMs)}</span>
        )}
      </span>
    </span>
  );
}

const fileDisc =
  'inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-text-muted bg-surface text-primary';

/** The document staged above the field: its name and size, nothing to press. */
export function StagedFile({
  file,
  testId,
}: {
  readonly file: ChatDocument;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <span className="flex max-w-md min-w-0 items-center gap-3" data-testid={testId}>
      <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-md bg-surface text-primary">
        <FileText size={16} aria-hidden />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-body font-semibold break-words text-text">{file.name}</span>
        <span className="text-body text-text">
          {t('auth.chat.file.kind')} · {fileSize(file.sizeBytes)}
        </span>
      </span>
    </span>
  );
}

/**
 * A sent document (a PDF), drawn as a voice note and a video are: one round button, the file's
 * name and its size. Pressing the button fetches it, checks it and saves it in this PC's
 * downloads; the line under the name then says what the press came to.
 */
export function MessageFile({
  file,
  open,
  testId,
}: {
  readonly file: ChatDocument;
  readonly open: StaffChatFiles['open'];
  readonly testId: string;
}): React.JSX.Element {
  const opener = useStaffChatFile(open, file);
  return (
    <span className="flex max-w-md min-w-60 items-center gap-3" data-testid={testId}>
      <button
        type="button"
        aria-label={t('auth.chat.file.save')}
        aria-busy={opener.stage === 'opening'}
        onClick={opener.press}
        className={clsx(
          fileDisc,
          'cursor-pointer transition-colors hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
        )}
        data-testid={`${testId}.save`}
      >
        {opener.stage === 'opening' ? (
          <Spinner size={16} />
        ) : opener.stage === 'saved' ? (
          <Check size={16} aria-hidden />
        ) : (
          <Download size={16} aria-hidden />
        )}
      </button>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-body font-semibold break-words text-text">{file.name}</span>
        <span className="text-body" role="status" data-testid={`${testId}.state`}>
          {opener.stage === 'saved' ? (
            <span className="text-text">{t('auth.chat.file.saved')}</span>
          ) : opener.stage === 'unavailable' ? (
            <span className="text-danger">{t('auth.chat.file.unavailable')}</span>
          ) : opener.stage === 'failed' ? (
            <span className="text-danger">{t('auth.chat.file.failed')}</span>
          ) : (
            <span className="text-text">
              {t('auth.chat.file.kind')} · {fileSize(file.sizeBytes)}
            </span>
          )}
        </span>
      </span>
    </span>
  );
}

/** A record is pictured as its place in the app is. */
export const CARD_ICON: Record<ChatCard['kind'], LucideIcon> = {
  'repair.ticket': Wrench,
  'inventory.item': Package,
  'repair.customer': User,
  'sales.sale': ShoppingBag,
  'purchasing.bill': ReceiptText,
  'inventory.transfer': Truck,
};

/**
 * A record sent as a card: what it is, its number or name, and under it what the person here may
 * read of it on this PC (nothing where they may not). Where it opens, the whole card is a button.
 */
export function MessageCard({
  card,
  cards,
  place = null,
  testId,
}: {
  readonly card: ChatCard;
  /** How the card reads and opens here; absent, it only stands for the record. */
  readonly cards?: Pick<StaffChatCards, 'lookup' | 'opener'> | undefined;
  /** The store that keeps it, said where the person here can read nothing more of it. */
  readonly place?: string | null | undefined;
  readonly testId: string;
}): React.JSX.Element {
  const shown = useStaffChatCard(cards, card);
  const Glyph = CARD_ICON[card.kind];
  const inside = (
    <>
      <span className="flex min-w-0 flex-1 flex-col text-left">
        <span className="flex items-center gap-1.5 text-small text-text-muted">
          <Glyph size={14} aria-hidden className="shrink-0 text-primary" />
          {cardKindName(card.kind)}
        </span>
        {shown.title === '' ? null : (
          <span className="text-body font-semibold break-words text-text">{shown.title}</span>
        )}
        {shown.facts.map((fact) => (
          <span key={fact} className="text-small break-words text-text">
            {fact}
          </span>
        ))}
        {shown.press !== undefined || place === null ? null : (
          <span className="flex items-center gap-1.5 text-small break-words text-text-muted">
            <Store size={14} aria-hidden className="shrink-0" />
            {place}
          </span>
        )}
      </span>
      {shown.press !== undefined ? (
        <ChevronRight size={16} aria-hidden className="shrink-0 text-primary" />
      ) : cards === undefined ? null : (
        // Nothing more of it is this person's to read here: it does not open, and says so.
        <Lock
          size={14}
          role="img"
          aria-label={t('auth.chat.card.closed')}
          className="shrink-0 text-text-muted"
        />
      )}
    </>
  );
  const frame =
    'mb-1 flex w-72 max-w-full items-center gap-3 rounded-md border border-border bg-surface px-3 py-2';
  return shown.press === undefined ? (
    <span className={frame} data-testid={testId}>
      {inside}
    </span>
  ) : (
    <button
      type="button"
      onClick={shown.press}
      aria-label={`${t('auth.chat.card.open')} ${cardKindName(card.kind)} ${shown.title}`}
      className={clsx(
        frame,
        'cursor-pointer transition-colors hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
      )}
      data-testid={testId}
    >
      {inside}
    </button>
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

/**
 * A voice note in its bubble: one round button that plays or pauses it, a line that fills as it
 * plays, and its length. The file is fetched and checked only once the person asks to hear it.
 */
export function MessageVoice({
  voice,
  voices,
  testId,
}: {
  readonly voice: ChatVoice;
  readonly voices: Pick<StaffChatVoices, 'load' | 'usePlayback'>;
  readonly testId: string;
}): React.JSX.Element {
  const player = useStaffChatVoice(voices.load, voice, voices.usePlayback);
  const playing = player.stage === 'playing';
  const failed = player.stage === 'unavailable' || player.stage === 'mismatch';
  return (
    <span className="flex w-60 items-center gap-3" data-testid={testId} data-stage={player.stage}>
      <button
        type="button"
        aria-label={t(playing ? 'auth.chat.voice.pause' : 'auth.chat.voice.play')}
        aria-busy={player.stage === 'loading'}
        onClick={player.press}
        className={clsx(
          'inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border bg-surface text-primary transition-colors hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
          playing ? 'border-2 border-primary' : 'border-text-muted',
        )}
        data-testid={`${testId}.${playing ? 'pause' : 'play'}`}
      >
        {player.stage === 'loading' ? (
          <Spinner size={16} />
        ) : playing ? (
          <Pause size={16} fill="currentColor" aria-hidden />
        ) : (
          <Play size={16} fill="currentColor" aria-hidden />
        )}
      </button>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="relative mr-1.5 flex h-3 items-center">
          <span className="h-1 flex-1 overflow-hidden rounded-full bg-text-muted">
            <span
              className="block h-1 bg-primary"
              style={{ width: `${String(Math.round(player.progress * 100))}%` }}
            />
          </span>
          {playing || player.progress > 0 ? (
            <span
              className="absolute -ml-1.5 size-3 rounded-full bg-primary"
              style={{ left: `${String(Math.round(player.progress * 100))}%` }}
            />
          ) : null}
        </span>
        <span className={clsx('text-body', failed ? 'text-danger' : 'text-text')}>
          {player.stage === 'unavailable'
            ? t('auth.chat.voice.unavailable')
            : player.stage === 'mismatch'
              ? t('auth.chat.voice.mismatch')
              : voiceLength(playing ? player.progress * voice.durationMs : voice.durationMs)}
        </span>
      </span>
    </span>
  );
}

const TICK_ICON: Record<ChatTick, LucideIcon> = {
  waiting: Clock,
  uploading: Clock,
  sent: Check,
  read: CheckCheck,
  refused: CircleAlert,
};

/** How far the person's own message got. */
export function Tick({ tick }: { readonly tick: ChatTick }): React.JSX.Element {
  const Mark = TICK_ICON[tick];
  return (
    <Mark
      size={14}
      aria-hidden
      className={clsx(
        'shrink-0',
        tick === 'read' ? 'text-primary' : tick === 'refused' ? 'text-danger' : 'text-text-muted',
      )}
    />
  );
}
