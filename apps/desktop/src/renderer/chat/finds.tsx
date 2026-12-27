// A message found by a search, as one row of a list; and the kinds a search can ask for.
import type { ChatFace } from '@bolusi/device/models/chat/rules';
import type { ChatFind } from '@bolusi/device/models/chat/search';
import type { ChatSearchKind } from '@bolusi/schemas';
import { OverflowText } from '@bolusi/ui-web';
import { clsx } from 'clsx';
import {
  Camera,
  ClipboardList,
  FileText,
  Mic,
  Pencil,
  Trash2,
  Video,
  type LucideIcon,
} from 'lucide-react';

import { CARD_ICON, ChatFaceMark } from './parts.js';

/** What a message can carry, as a search pictures it. */
export const FIND_ICON: Record<ChatSearchKind, LucideIcon> = {
  image: Camera,
  video: Video,
  audio: Mic,
  file: FileText,
  card: ClipboardList,
};

/** A found message in the list: where it is, who wrote it, what it says, and when. */
export function FindRow({
  find,
  face,
  faceName = find.title,
  open,
  scoped = false,
  note = null,
  onOpen,
}: {
  readonly find: ChatFind;
  readonly face: ChatFace;
  /** Whose face it is, where that is not the title. */
  readonly faceName?: string;
  readonly open: boolean;
  /** Within one conversation: the row is headed by who wrote it, since where is known. */
  readonly scoped?: boolean;
  /** What became of it since it was written ("Dihapus hari ini 12.39"). */
  readonly note?: { readonly text: string; readonly deleted: boolean } | null | undefined;
  readonly onOpen: () => void;
}): React.JSX.Element {
  const Glyph =
    find.carries === null
      ? null
      : find.record === null
        ? FIND_ICON[find.carries]
        : CARD_ICON[find.record];
  const author = scoped ? null : find.author;
  const title = scoped ? (find.author ?? find.title) : find.title;
  const line = author === null ? find.said : `${author}: ${find.said}`;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className={clsx(
          'flex w-full cursor-pointer items-center gap-3 rounded-sm px-2 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary',
          open ? 'bg-info-bg' : 'hover:bg-surface-alt',
        )}
        data-testid="desktop.chat.find"
      >
        {scoped ? null : <ChatFaceMark face={face} name={faceName} />}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline gap-2">
            <OverflowText
              text={title}
              lines={3}
              className="min-w-0 flex-1 text-body font-semibold text-text"
            />
            <span className="shrink-0 text-small text-text-muted">{find.time}</span>
          </span>
          <span className="flex items-start gap-1.5 text-small text-text-muted">
            {Glyph === null ? null : <Glyph size={14} aria-hidden className="mt-0.5 shrink-0" />}
            <OverflowText text={line} lines={note === null ? 2 : 3} className="min-w-0 flex-1">
              {author === null ? null : `${author}: `}
              {find.parts.map((part, index) =>
                part.hit ? (
                  <strong key={index} className="font-bold text-text">
                    {part.text}
                  </strong>
                ) : (
                  part.text
                ),
              )}
            </OverflowText>
          </span>
          {note === null ? null : (
            <span
              className={clsx(
                'flex items-center gap-1.5 text-small',
                note.deleted ? 'font-semibold text-danger' : 'text-text-muted',
              )}
              data-testid="desktop.chat.find.note"
            >
              {note.deleted ? (
                <Trash2 size={14} aria-hidden className="shrink-0" />
              ) : (
                <Pencil size={14} aria-hidden className="shrink-0" />
              )}
              {note.text}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}
