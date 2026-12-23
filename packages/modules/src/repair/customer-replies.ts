// What a servisan's customer wrote back to the store's WhatsApp (product-scope.md, "WhatsApp that
// sends itself"), in words for the servisan's page. Read live from the server, never kept on a device.
import { formatDayTime } from '@bolusi/i18n';
import type { CustomerReply } from '@bolusi/schemas';

import { whatsAppNumber } from './customer-message.js';
import { tn } from './i18n.js';
import type { TicketDetailRow } from './queries.js';

/** The customer's replies about a servisan, oldest first; null when they cannot be read now. */
export type CustomerRepliesReader = (ticketId: string) => Promise<readonly CustomerReply[] | null>;

/** The latest replies shown before the earlier ones are asked for. */
const REPLIES_SHOWN = 3;

const KIND_KEY = {
  image: 'repair.replies.kind.image',
  video: 'repair.replies.kind.video',
  audio: 'repair.replies.kind.audio',
  document: 'repair.replies.kind.document',
  sticker: 'repair.replies.kind.sticker',
  location: 'repair.replies.kind.location',
  contacts: 'repair.replies.kind.contacts',
} as const;

/** What was sent when it is more than words: shown beside its icon, and kept in WhatsApp. */
export type ReplyKind = keyof typeof KIND_KEY | 'other';

export interface ReplyLine {
  readonly id: string;
  /** Null for a plain message. */
  readonly kind: { readonly icon: ReplyKind; readonly label: string } | null;
  /** What the customer typed, a caption included; null when they typed nothing. */
  readonly text: string | null;
  readonly when: string;
}

function replyLine({ id, kind, words, sentAt }: CustomerReply): ReplyLine {
  const text = words.trim() === '' ? null : words.trim();
  const named = Object.hasOwn(KIND_KEY, kind) ? (kind as keyof typeof KIND_KEY) : null;
  // A kind this version does not know, or a text WhatsApp did not pass on, is never an empty line.
  const icon = named ?? (text === null ? 'other' : null);
  return {
    id,
    kind:
      icon === null
        ? null
        : {
            icon,
            label: tn(icon === 'other' ? 'repair.replies.kind.other' : KIND_KEY[icon]),
          },
    text,
    when: formatDayTime(sentAt),
  };
}

/**
 * Whether a servisan's page asks for replies: for whoever takes in customers, when the store sends
 * messages or this customer was asked about them, and their number takes WhatsApp.
 */
export function asksReplies(
  ticket: Pick<TicketDetailRow, 'customerPhone' | 'messagesAgreed'>,
  sendsMessages: boolean,
  canIntake: boolean,
): boolean {
  return (
    canIntake &&
    (sendsMessages || ticket.messagesAgreed !== null) &&
    whatsAppNumber(ticket.customerPhone) !== null
  );
}

export interface RepliesView {
  readonly lines: readonly ReplyLine[];
  /** The button for the ones before these; null when all are shown. */
  readonly earlier: string | null;
}

/** The replies as the page lists them; null when there are none. */
export function repliesView(replies: readonly CustomerReply[], all: boolean): RepliesView | null {
  if (replies.length === 0) return null;
  const shown = all ? replies : replies.slice(-REPLIES_SHOWN);
  const hidden = replies.length - shown.length;
  return {
    lines: shown.map(replyLine),
    earlier: hidden === 0 ? null : tn('repair.replies.earlier', { count: hidden }),
  };
}
