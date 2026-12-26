// Pictures and PDFs dropped anywhere in an open conversation on the PC, or pasted into it.
import { t } from '@bolusi/i18n';
import type { StaffChatRoom } from '@bolusi/modules/screen-kit';
import { CHAT_MEDIA_MAX } from '@bolusi/schemas';
import { Spinner } from '@bolusi/ui-web';
import { clsx } from 'clsx';
import { ImageOff, ImagePlus } from 'lucide-react';
import { useState, type ClipboardEvent, type DragEvent, type RefObject } from 'react';

type Takes = Pick<StaffChatRoom, 'bringing' | 'bring'>;

/** What the conversation's own element listens for, and the area it shows while files are over it. */
export function useIncomingFiles(
  { bringing, bring }: Takes,
  field: RefObject<HTMLTextAreaElement | null>,
  /** Nothing is written here any more. */
  closed: boolean,
): {
  readonly handlers: Pick<
    React.HTMLAttributes<HTMLElement>,
    'onDragOver' | 'onDragLeave' | 'onDrop' | 'onPaste'
  >;
  readonly area: React.JSX.Element | null;
} {
  const [over, setOver] = useState(false);
  if (closed || bringing === null) return { handlers: {}, area: null };
  // A dialog of the conversation is drawn elsewhere on the page and keeps its own.
  const here = (event: DragEvent<HTMLElement> | ClipboardEvent<HTMLElement>): boolean =>
    event.currentTarget.contains(event.target as Node);
  return {
    handlers: {
      onDragOver: (event) => {
        if (!here(event) || !event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        setOver(true);
      },
      onDragLeave: (event) => {
        // Moving onto something inside is not leaving.
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      },
      onDrop: (event) => {
        setOver(false);
        if (!here(event) || event.dataTransfer.files.length === 0) return;
        event.preventDefault();
        bring([...event.dataTransfer.files]);
        field.current?.focus();
      },
      onPaste: (event) => {
        // Cells and formatted text come with a picture of themselves: the text is what is pasted.
        if (!here(event) || event.clipboardData.getData('text/plain') !== '') return;
        if (event.clipboardData.files.length === 0) return;
        event.preventDefault();
        bring([...event.clipboardData.files]);
        field.current?.focus();
      },
    },
    area: over ? (
      <div
        className="pointer-events-none absolute inset-0 z-10 bg-surface p-4"
        data-testid="desktop.chat.drop"
      >
        <p
          className={clsx(
            'flex h-full flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed text-center text-title font-semibold text-text',
            bringing === 'open' ? 'border-primary' : 'border-border',
          )}
        >
          {bringing === 'open' ? (
            <ImagePlus size={32} className="text-primary" aria-hidden />
          ) : (
            <ImageOff size={32} className="text-text-muted" aria-hidden />
          )}
          {bringing === 'most'
            ? t('auth.chat.photo.full', { count: CHAT_MEDIA_MAX })
            : t(bringing === 'open' ? 'auth.chat.photo.drop' : 'auth.chat.photo.blocked')}
        </p>
      </div>
    ) : null,
  };
}

/** What became of the photos chosen, dropped or pasted, over the field. */
export function PhotoNotes({
  room: { photosComing, photoNote },
}: {
  readonly room: Pick<StaffChatRoom, 'photosComing' | 'photoNote'>;
}): React.JSX.Element {
  return (
    <>
      {photosComing ? (
        <p
          className="flex items-center gap-2 text-small text-text-muted"
          role="status"
          data-testid="desktop.chat.photo.coming"
        >
          <Spinner size={16} />
          {t('auth.assistant.photo.reading')}
        </p>
      ) : null}
      {photoNote === null ? null : (
        <p className="text-small text-danger" role="alert" data-testid="desktop.chat.photo.note">
          {photoNote === 'most'
            ? t('auth.chat.photo.most', { count: CHAT_MEDIA_MAX })
            : t(`auth.chat.photo.${photoNote}`)}
        </p>
      )}
    </>
  );
}
