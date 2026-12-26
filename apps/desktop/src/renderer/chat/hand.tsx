// What a sent file and a sent place offer on the PC: Buka and Simpan on the row, and a card that
// opens the place in Maps.
import { t } from '@bolusi/i18n';
import {
  accuracyText,
  HAND_LABEL,
  type StaffChatHand,
  type StaffChatHandStep,
} from '@bolusi/modules/screen-kit';
import { openLink } from '@bolusi/modules/repair/desktop';
import { documentKind, mapsUrl, type ChatLocation, type DocumentMime } from '@bolusi/schemas';
import { Spinner } from '@bolusi/ui-web';
import { clsx } from 'clsx';
import {
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FileType,
  MapPin,
  Presentation,
  Share2,
  type LucideIcon,
} from 'lucide-react';

export const HAND_ICON: Record<StaffChatHandStep, LucideIcon> = {
  open: ExternalLink,
  save: Download,
  share: Share2,
};

/** A document is pictured by its kind. */
export const DOCUMENT_ICON: Record<ReturnType<typeof documentKind>, LucideIcon> = {
  pdf: FileText,
  sheet: FileSpreadsheet,
  words: FileType,
  slides: Presentation,
  text: FileText,
};

export function DocumentGlyph({ mime }: { readonly mime: DocumentMime }): React.JSX.Element {
  const Glyph = DOCUMENT_ICON[documentKind(mime)];
  return <Glyph size={16} aria-hidden />;
}

const PRESS =
  'inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-sm px-2 text-body font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-primary';

/** One button for each thing this PC can do with the file, and what the last press came to. */
export function HandRow({
  hand,
  onDark = false,
  testId,
}: {
  readonly hand: StaffChatHand;
  /** Over a photo shown whole. */
  readonly onDark?: boolean;
  readonly testId: string;
}): React.JSX.Element | null {
  if (hand.steps.length === 0) return null;
  const note =
    hand.note === null ? null : (
      <span
        role="status"
        className={clsx(
          'text-small',
          onDark ? 'font-semibold text-warning-bg' : hand.note.failed ? 'text-danger' : 'text-text',
        )}
        data-testid={`${testId}.state`}
      >
        {hand.note.text}
      </span>
    );
  return (
    <span className={clsx('flex', onDark ? 'items-center gap-3' : 'max-w-md flex-col')}>
      {onDark ? note : null}
      <span className={clsx('flex items-center gap-1', !onDark && '-ml-2')}>
        {hand.steps.map((step) => {
          const Glyph = HAND_ICON[step];
          return (
            <button
              key={step}
              type="button"
              aria-busy={hand.busy === step}
              onClick={() => hand.press(step)}
              className={clsx(
                PRESS,
                onDark ? 'hover:bg-white/15' : 'text-primary hover:bg-surface',
              )}
              data-testid={`${testId}.${step}`}
            >
              {hand.busy === step ? <Spinner size={16} /> : <Glyph size={16} aria-hidden />}
              {t(HAND_LABEL[step])}
            </button>
          );
        })}
      </span>
      {onDark ? null : note}
    </span>
  );
}

/** A place somebody sent. No map is fetched: the button opens it in Maps. */
export function MessagePlace({
  place,
  testId,
}: {
  readonly place: ChatLocation;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <span className="flex max-w-md min-w-60 flex-col" data-testid={testId}>
      <span className="flex items-center gap-3">
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-text-muted bg-surface text-primary">
          <MapPin size={16} aria-hidden />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-body font-semibold text-text">{t('auth.chat.location.name')}</span>
          <span className="text-body text-text">{accuracyText(place.accuracyMeters)}</span>
        </span>
      </span>
      <span className="-ml-2 flex">
        <button
          type="button"
          onClick={() => openLink(mapsUrl(place))}
          className={clsx(PRESS, 'text-primary hover:bg-surface')}
          data-testid={`${testId}.open`}
        >
          <ExternalLink size={16} aria-hidden />
          {t('auth.chat.location.open')}
        </button>
      </span>
    </span>
  );
}
