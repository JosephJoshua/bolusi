// What the chat's page and its dialogs both draw.
import type { ChatFace } from '@bolusi/device/models/chat/rules';
import type { ChatTick } from '@bolusi/device/models/chat/view';
import { t } from '@bolusi/i18n';
import { cardKindName, fileSize, voiceLength } from '@bolusi/device/models/chat/words';
import {
  useStaffChatPhoto,
  useStaffChatPhotoStates,
  useStaffChatCard,
  documentKindName,
  useStaffChatHand,
  type StaffChatCards,
  type StaffChatHandoff,
  type ThumbnailLoader,
} from '@bolusi/modules/screen-kit';
import type {
  ChatCard,
  ChatDocument,
  ChatPhoto as ChatAttachment,
  ChatVideo,
} from '@bolusi/schemas';
import { Avatar, PhotoFace, PhotoViewer, type PhotoLabels } from '@bolusi/ui-web';
import { clsx } from 'clsx';
import {
  Check,
  CheckCheck,
  ChevronRight,
  CircleAlert,
  Clock,
  Lock,
  Package,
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
import { DocumentGlyph, HandRow } from './hand.js';

const photoLabels = (lost = false, said = false): PhotoLabels => ({
  unavailable: lost && said ? '' : t(lost ? 'auth.chat.photo.lost' : 'auth.chat.photo.unavailable'),
  mismatch: t('auth.chat.photo.mismatch'),
});

const positionOf = (index: number, total: number): string =>
  t('auth.chat.photo.position', { index, total });

/** One photo of a message, as far as this PC has it. */
export function PhotoOf({
  photo,
  load,
  alt,
  arriving = false,
  lost = false,
  lostSaid = false,
}: {
  readonly photo: ChatAttachment;
  readonly load: ThumbnailLoader;
  readonly alt: string;
  readonly arriving?: boolean;
  /** It never will be there: the device that sent it stopped trying. */
  readonly lost?: boolean;
  /** The place it is in says itself that it is lost. */
  readonly lostSaid?: boolean;
}): React.JSX.Element {
  return (
    <PhotoFace
      state={useStaffChatPhoto(load, photo, arriving)}
      labels={photoLabels(lost, lostSaid)}
      alt={alt}
    />
  );
}

/** How many photos a bubble draws; the last tile says how many more there are. */
const PHOTOS_SHOWN = 4;

/** A message's photos in its bubble: one large, more two by two. Each opens the viewer on itself. */
export function MessagePhotos({
  photos,
  arriving,
  lost,
  load,
  onOpen,
}: {
  readonly photos: readonly ChatAttachment[];
  /** Those the device that sent them is still uploading. */
  readonly arriving: readonly string[];
  /** Those of them that never will be there. */
  readonly lost: readonly string[];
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
              lost={lost.includes(photo.mediaId)}
              lostSaid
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
  handoff,
  testId,
}: {
  readonly video: ChatVideo;
  /** What else this PC can do with the clip; absent for the staged one. */
  readonly handoff?: StaffChatHandoff | undefined;
  readonly onPlay?: (() => void) | undefined;
  readonly testId: string;
}): React.JSX.Element {
  const disc =
    'inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-text-muted bg-surface text-primary';
  const hand = useStaffChatHand(handoff, video);
  const row = (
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
  return handoff === undefined ? (
    row
  ) : (
    <span className="flex flex-col">
      {row}
      <HandRow hand={hand} testId={testId} />
    </span>
  );
}

/** A document's icon, name, kind and size: as staged above the field, and at the top of its bubble. */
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
        <DocumentGlyph mime={file.mime} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-body font-semibold break-words text-text">{file.name}</span>
        <span className="text-body text-text">
          {documentKindName(file.mime)} · {fileSize(file.sizeBytes)}
        </span>
      </span>
    </span>
  );
}

/** A sent document, and what this PC can do with it: each press fetches it and checks it first. */
export function MessageFile({
  file,
  handoff,
  testId,
}: {
  readonly file: ChatDocument;
  readonly handoff: StaffChatHandoff;
  readonly testId: string;
}): React.JSX.Element {
  const hand = useStaffChatHand(handoff, file);
  return (
    <span className="flex min-w-60 flex-col" data-testid={testId}>
      <StagedFile file={file} testId={`${testId}.about`} />
      <HandRow hand={hand} testId={testId} />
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
  handoff,
  onIndexChange,
  onClose,
}: {
  readonly photos: readonly ChatAttachment[];
  readonly index: number;
  readonly load: ThumbnailLoader;
  /** What this PC can do with the photo on show. */
  readonly handoff?: StaffChatHandoff | undefined;
  /** Whose message they are from. */
  readonly title: string;
  readonly onIndexChange: (index: number) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const states = useStaffChatPhotoStates(load, photos);
  const hand = useStaffChatHand(handoff, photos[index] ?? null);
  return (
    <PhotoViewer
      // A photo that has not come yet has nothing to open or save.
      actions={
        states[index]?.kind === 'ready' ? (
          <HandRow hand={hand} onDark testId="desktop.chat.viewer" />
        ) : undefined
      }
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

const TICK_ICON: Record<ChatTick, LucideIcon> = {
  waiting: Clock,
  uploading: Clock,
  lost: CircleAlert,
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
        tick === 'read'
          ? 'text-primary'
          : tick === 'refused' || tick === 'lost'
            ? 'text-danger'
            : 'text-text-muted',
      )}
    />
  );
}
