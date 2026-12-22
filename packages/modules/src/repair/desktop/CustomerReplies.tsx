// What the customer wrote back to the store's WhatsApp, on the PC's servisan pane, as the phone
// lists it: the latest few, oldest first as in a chat. Nothing shows until there is one.
import type { CustomerReply } from '@bolusi/schemas';
import { Button, Section } from '@bolusi/ui-web';
import {
  CircleUser,
  FileText,
  Image,
  Info,
  MapPin,
  Mic,
  Sticker,
  Video,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';

import { repliesView, type ReplyKind } from '../customer-replies.js';
import { tn } from '../i18n.js';

const KIND_ICON: Readonly<Record<ReplyKind, LucideIcon>> = {
  image: Image,
  video: Video,
  audio: Mic,
  document: FileText,
  sticker: Sticker,
  location: MapPin,
  contacts: CircleUser,
  other: Info,
};

export function CustomerReplies({
  replies,
  priceWaits,
  testId,
}: {
  readonly replies: readonly CustomerReply[];
  /** A price waits for the customer's answer, and this person may record it. */
  readonly priceWaits: boolean;
  readonly testId: string;
}): React.JSX.Element | null {
  const [all, setAll] = useState(false);
  const view = repliesView(replies, all);
  if (view === null) return null;
  return (
    <Section
      title={tn('repair.replies.title')}
      action={
        view.earlier === null ? undefined : (
          <Button
            label={view.earlier}
            variant="text"
            size="sm"
            edge="end"
            onClick={() => setAll(true)}
            data-testid={`${testId}.earlier`}
          />
        )
      }
      testId={testId}
    >
      {priceWaits ? (
        <div className="flex items-start gap-2" data-testid={`${testId}.priceNote`}>
          <Info size={16} aria-hidden className="mt-0.5 shrink-0 text-primary" />
          <p className="min-w-0 text-small text-text">{tn('repair.replies.priceNote')}</p>
        </div>
      ) : null}
      <ul className="flex flex-col gap-2">
        {view.lines.map(({ id, kind, text, when }) => {
          const KindIcon = kind === null ? null : KIND_ICON[kind.icon];
          return (
            <li
              key={id}
              className="flex flex-col gap-1 rounded-md bg-surface-alt px-3 py-2"
              data-testid={`${testId}.row.${id}`}
            >
              {kind === null || KindIcon === null ? null : (
                <p className="flex items-center gap-2 text-small text-text-muted">
                  <KindIcon size={16} aria-hidden className="shrink-0" />
                  {kind.label}
                </p>
              )}
              {text === null ? null : (
                <p className="whitespace-pre-line break-words text-body text-text">{text}</p>
              )}
              <p className="text-small text-text-muted">{when}</p>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
