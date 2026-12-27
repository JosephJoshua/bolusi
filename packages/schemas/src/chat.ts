// Internal chat (product-scope.md, "Internal chat"): the wire between a device and the server.
//
// Chat is not written as signed operations. A conversation is read by its members, not by a
// permission, its history is paged rather than held whole, and a new phone must not fold every
// message ever sent before it opens. So the server keeps the conversations and each device keeps a
// cache and an outbox: one call sends what the person did (offline or not) and brings back what
// changed for them since their cursor.
import { z } from 'zod';

import { zLocation } from './envelope.js';
import {
  isVideoMime,
  VIDEO_MAX_SIZE_BYTES,
  VOICE_NOTE_MAX_SECONDS,
  zAudioMime,
  zDocumentMime,
  zMediaRefMime,
  zVideoMime,
} from './media.js';
import { zStoreDay } from './ai.js';
import { zPersonPhotoVersion } from './person-photo.js';
import { zMsEpoch, zSha256Hex, zUuid, zUuidV7 } from './primitives.js';

export const CHAT_KINDS = ['store', 'direct', 'group'] as const;
export type ChatKind = (typeof CHAT_KINDS)[number];

/** The longest message text, group name and member list the server takes. */
export const CHAT_BODY_MAX = 4000;
export const CHAT_TITLE_MAX = 60;
export const CHAT_GROUP_MEMBERS_MAX = 256;
/** How much of an answered message goes with the message that answers it. */
export const CHAT_QUOTE_TEXT_MAX = 200;
/** A sending time further back than this is a phone clock gone wrong: the server takes its own. */
export const CHAT_SENT_LATE_MAX_MS = 60 * 24 * 60 * 60 * 1000;
/** How long after sending its author may still change a message's text (the server's clock). */
export const CHAT_EDIT_WINDOW_MS = 15 * 60 * 1000;
/** How many changes one sync call sends, and how many messages one page brings. */
export const CHAT_CHANGES_MAX = 100;
export const CHAT_PAGE_MAX = 200;
/** The newest messages sent with a conversation the device does not hold yet. */
export const CHAT_OPENING_PAGE = 30;
/** How many conversations a device may ask to be sent whole in one call. */
export const CHAT_WANT_MAX = 50;

const UUID_HEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function uuidBytes(id: string): number[] {
  const lower = id.toLowerCase();
  if (!UUID_HEX.test(lower)) throw new Error(`not a uuid: ${id}`);
  const hex = lower.replaceAll('-', '');
  const bytes: number[] = [];
  for (let i = 0; i < 32; i += 2) bytes.push(Number.parseInt(hex.slice(i, i + 2), 16));
  return bytes;
}

/** A version 8 (custom) uuid from 16 bytes: the version and variant bits are set, the rest kept. */
function customUuid(bytes: readonly number[]): string {
  const out = [...bytes];
  out[6] = ((out[6] ?? 0) & 0x0f) | 0x80;
  out[8] = ((out[8] ?? 0) & 0x3f) | 0x80;
  const hex = out.map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const STORE_SALT = uuidBytes('5b0c4a17-6f3e-4d2a-9c81-0e7d5a3b1f46');

/**
 * The id of the one-to-one conversation of two people: the same whoever opens it and on whichever
 * device, so two phones that each start it offline are writing into one conversation. The server
 * takes a one-to-one conversation only under this id.
 */
export function directConversationId(userA: string, userB: string): string {
  const a = uuidBytes(userA);
  const b = uuidBytes(userB);
  return customUuid(a.map((byte, i) => byte ^ (b[i] ?? 0)));
}

/** The id of a store's own conversation, which exists for every store without anyone making it. */
export function storeConversationId(storeId: string): string {
  return customUuid(uuidBytes(storeId).map((byte, i) => byte ^ (STORE_SALT[i] ?? 0)));
}

const zBody = z.string().min(1).max(CHAT_BODY_MAX);

/** How many photos one message carries. */
export const CHAT_MEDIA_MAX = 10;
/** The most people one message names. */
export const CHAT_MENTIONS_MAX = 20;

/**
 * Something sent with a message. The file itself travels through the media upload, on its own and
 * possibly later than the message; this names it and carries the hash a device checks it against.
 * A person may open it while they may read the message (server media/reads.ts).
 */
const zChatFile = {
  mediaId: zUuidV7,
  /** Of the file as uploaded: the device checks what it downloads against it. */
  sha256: zSha256Hex,
  sizeBytes: z.number().int().min(1),
};
export const zChatPhoto = z.strictObject({
  kind: z.literal('image'),
  ...zChatFile,
  mime: zMediaRefMime,
});
export type ChatPhoto = z.infer<typeof zChatPhoto>;
/** A voice note: one to a message, sent without words. */
export const zChatVoice = z.strictObject({
  kind: z.literal('audio'),
  ...zChatFile,
  mime: zAudioMime,
  /** How long it runs, as the recorder measured it; shown before the file has arrived. */
  durationMs: z
    .number()
    .int()
    .min(1)
    .max((VOICE_NOTE_MAX_SECONDS + 5) * 1000),
});
export type ChatVoice = z.infer<typeof zChatVoice>;
/** How long a video sent in chat may run: a short clip, not a film. */
export const CHAT_VIDEO_MAX_SECONDS = 60;
/** A short video: one to a message, with words beside it or none. */
export const zChatVideo = z.strictObject({
  kind: z.literal('video'),
  ...zChatFile,
  mime: zVideoMime,
  /** How long it runs, as the recorder timed it; null where the recorder did not say. */
  durationMs: z
    .number()
    .int()
    .min(1)
    .max((CHAT_VIDEO_MAX_SECONDS + 5) * 1000)
    .nullable(),
});
export type ChatVideo = z.infer<typeof zChatVideo>;

export type ChatVideoTrouble = 'notVideo' | 'videoTooLong' | 'videoTooLarge';
/**
 * Why a clip already on a device is not sent, by its own file; null when it is. A length nobody
 * can read is refused, since the server could not be told how long it runs.
 */
export function chatVideoTrouble(clip: {
  readonly mime: string;
  readonly sizeBytes: number;
  readonly durationMs: number | null;
}): ChatVideoTrouble | null {
  if (!isVideoMime(clip.mime) || clip.durationMs === null || clip.durationMs <= 0) {
    return 'notVideo';
  }
  // A clip cut to a minute by the phone's own editor runs a little over it.
  if (clip.durationMs > CHAT_VIDEO_MAX_SECONDS * 1000 + 500) return 'videoTooLong';
  return clip.sizeBytes > VIDEO_MAX_SIZE_BYTES ? 'videoTooLarge' : null;
}
/** How long a sent document's name may be. */
export const CHAT_FILE_NAME_MAX = 120;
/** A document (`DOCUMENT_MIMES`): one to a message, with words beside it or none. */
export const zChatDocument = z.strictObject({
  kind: z.literal('file'),
  ...zChatFile,
  mime: zDocumentMime,
  /** The file's name as the sender's device had it, shown on the message and used when it is opened. */
  name: z.string().trim().min(1).max(CHAT_FILE_NAME_MAX),
});
export type ChatDocument = z.infer<typeof zChatDocument>;
export const zChatAttachment = z.discriminatedUnion('kind', [
  zChatPhoto,
  zChatVoice,
  zChatVideo,
  zChatDocument,
]);
export type ChatAttachment = z.infer<typeof zChatAttachment>;

/**
 * The records a message can carry as a card, by the kind each place opens them under: a servisan,
 * an item of Barang, a customer, a sale, a supplier's bill and a Kiriman between stores.
 */
export const CHAT_CARD_KINDS = [
  'repair.ticket',
  'inventory.item',
  'repair.customer',
  'sales.sale',
  'purchasing.bill',
  'inventory.transfer',
] as const;
export type ChatCardKind = (typeof CHAT_CARD_KINDS)[number];
/** The record a person sends: only which one. What a reader sees of it is never the sender's to say. */
export const zChatCardRef = z.strictObject({ kind: z.enum(CHAT_CARD_KINDS), id: zUuid });
export type ChatCardRef = z.infer<typeof zChatCardRef>;
/** How long a card's title may be. */
export const CHAT_CARD_TITLE_MAX = 200;
/**
 * A card as its sender's device sends it: the record, and what that device calls it, which only
 * that device shows while the message waits. The server keeps the record alone and writes the
 * title everyone reads.
 */
export const zChatSentCard = zChatCardRef.extend({
  title: z.string().max(CHAT_CARD_TITLE_MAX).default(''),
});
export type ChatSentCard = z.infer<typeof zChatSentCard>;
/**
 * A record as every reader of the message may see it: what it is called (a servisan's number, an
 * item's name) and the store it belongs to, written by the server. Anything more (a customer, a
 * price, the stock) a reader's own device shows from what that person may read there. It is an
 * answer, so a field the app does not know is read past.
 */
export const zChatCard = zChatCardRef.strip().extend({
  /** Empty for a customer: a name is only for those who may read the customer. */
  title: z.string(),
  /** The store the record belongs to; null for a record every store shares. */
  storeId: zUuid.nullable(),
});
export type ChatCard = z.infer<typeof zChatCard>;
/**
 * Where its sender was as they sent it, once: a place, never followed, and how sure the phone was
 * of it. No picture of a map goes with it; a reader's own maps app shows the place.
 */
export const zChatLocation = zLocation.extend({
  lat: zLocation.shape.lat.min(-90).max(90),
  lng: zLocation.shape.lng.min(-180).max(180),
  accuracyMeters: zLocation.shape.accuracyMeters.min(0).max(100_000),
});
export type ChatLocation = z.infer<typeof zChatLocation>;
/** The place in the reader's maps app or browser; opened only when they ask for it. */
export const mapsUrl = ({ lat, lng }: Pick<ChatLocation, 'lat' | 'lng'>): string =>
  `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`;
/** What a message carrying a place is found by in a search, in the languages of the app. */
export const CHAT_LOCATION_WORDS = 'lokasi location';
const zTitle = z.string().trim().min(1).max(CHAT_TITLE_MAX);

/** What a person can answer a message with in one press: one of these, and one per person. */
export const CHAT_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;
/** The rest a person can answer with, behind "+": work first, then feelings. */
export const CHAT_REACTIONS_MORE = [
  '✅',
  '👌',
  '👀',
  '⏳',
  '💯',
  '🙌',
  '👏',
  '💪',
  '🤝',
  '🎉',
  '🔥',
  '⭐',
  '💰',
  '📦',
  '🔧',
  '📱',
  '☕',
  '🚀',
  '👎',
  '❌',
  '❓',
  '⚠️',
  '😊',
  '😁',
  '😅',
  '😍',
  '😎',
  '🤔',
  '😴',
  '😡',
] as const;
export const CHAT_REACTIONS_ALL = [...CHAT_REACTIONS, ...CHAT_REACTIONS_MORE] as const;
export type ChatReactionEmoji = (typeof CHAT_REACTIONS_ALL)[number];

export const zChatReaction = z.object({ userId: zUuid, emoji: z.enum(CHAT_REACTIONS_ALL) });
export type ChatReaction = z.infer<typeof zChatReaction>;
/** Reactions as a device reads them: one this app does not know yet is left out, not an error. */
const zChatReactions = z.array(z.object({ userId: zUuid, emoji: z.string() })).transform((all) =>
  all.flatMap((one): ChatReaction[] => {
    const known = zChatReaction.safeParse(one);
    return known.success ? [known.data] : [];
  }),
);

/** How many messages one conversation keeps pinned; another takes the place of the oldest. */
export const CHAT_PINS_MAX = 3;
/** How many conversations one press of "Teruskan" sends a message on to. */
export const CHAT_FORWARD_MAX = 5;
/**
 * How many messages are ticked at once. All of them sent on to the most chats still go in one call:
 * 20 × 5 = `CHAT_CHANGES_MAX`.
 */
export const CHAT_SELECT_MAX = 20;
/** How many chats a person keeps at the top of their list. */
export const CHAT_TOPS_MAX = 3;

/**
 * One thing a person did in chat, sent in the order they did it. `changeId` names the change in the
 * server's answer; sending a change twice is harmless.
 */
export const zChatChange = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('direct.open'), changeId: zUuid, peerId: zUuid }),
  z.strictObject({
    type: z.literal('group.create'),
    changeId: zUuid,
    conversationId: zUuid,
    title: zTitle,
    memberIds: z.array(zUuid).max(CHAT_GROUP_MEMBERS_MAX),
  }),
  z.strictObject({
    type: z.literal('group.rename'),
    changeId: zUuid,
    conversationId: zUuid,
    title: zTitle,
  }),
  z.strictObject({
    type: z.literal('members.add'),
    changeId: zUuid,
    conversationId: zUuid,
    userIds: z.array(zUuid).min(1).max(CHAT_GROUP_MEMBERS_MAX),
  }),
  z.strictObject({
    type: z.literal('members.remove'),
    changeId: zUuid,
    conversationId: zUuid,
    /** The person leaving: themselves, or someone an admin removes. */
    userId: zUuid,
  }),
  /** An admin names another admin of the group, or takes that back, from themselves too. */
  z.strictObject({
    type: z.literal('members.admin'),
    changeId: zUuid,
    conversationId: zUuid,
    userId: zUuid,
    admin: z.boolean(),
  }),
  z.strictObject({
    type: z.literal('message.send'),
    changeId: zUuid,
    messageId: zUuid,
    conversationId: zUuid,
    /** The text; may be empty only beside something sent with it. */
    body: z.string().max(CHAT_BODY_MAX),
    media: z.array(zChatAttachment).max(CHAT_MEDIA_MAX).default([]),
    /** A record sent as a card: alone in its message, with words beside it or none. */
    card: zChatSentCard.nullable().default(null),
    /** Where the sender is: alone in its message, with words beside it or none. */
    location: zChatLocation.nullable().default(null),
    replyTo: zUuid.nullable(),
    /** The people the words name ("@Ani"); the server keeps those who are in the conversation. */
    mentions: z.array(zUuid).max(CHAT_MENTIONS_MAX).default([]),
    /** Sent as an announcement: each reader confirms it with "Sudah dibaca". */
    announcement: z.boolean().default(false),
    /**
     * The message this one sends on from another conversation, or null. The server takes the words
     * and everything carried from that message itself; what is written here is only what the
     * sender's own device shows meanwhile.
     */
    forwardOf: zUuid.nullable().default(null),
    /** The phone's clock when the person pressed send. */
    sentAt: zMsEpoch,
  }),
  z.strictObject({
    type: z.literal('message.edit'),
    changeId: zUuid,
    messageId: zUuid,
    body: zBody,
    /** The phone's clock when the person rewrote it: the window is judged then, not on arrival. */
    writtenAt: zMsEpoch.optional(),
  }),
  z.strictObject({ type: z.literal('message.delete'), changeId: zUuid, messageId: zUuid }),
  /** "Sudah dibaca" on an announcement: said once, never taken back. */
  z.strictObject({ type: z.literal('message.ack'), changeId: zUuid, messageId: zUuid }),
  /** Keeps a message at the top of its conversation for everyone in it, or takes it from there. */
  z.strictObject({
    type: z.literal('message.pin'),
    changeId: zUuid,
    messageId: zUuid,
    pinned: z.boolean(),
    /** With `pinned`: one just taken off goes back to its own place, and the chat says nothing. */
    undo: z.boolean().optional(),
  }),
  /** Makes a message a task for one person, or changes whose it is and when it is due. */
  z.strictObject({
    type: z.literal('task.set'),
    changeId: zUuid,
    messageId: zUuid,
    assigneeId: zUuid,
    /** The store day it is due, or none. */
    dueDay: zStoreDay.nullable(),
  }),
  /** "Selesai" on a task, or taking that back. */
  z.strictObject({
    type: z.literal('task.done'),
    changeId: zUuid,
    messageId: zUuid,
    done: z.boolean(),
  }),
  /** The message stops being a task; the message itself stays. */
  z.strictObject({ type: z.literal('task.remove'), changeId: zUuid, messageId: zUuid }),
  z.strictObject({
    type: z.literal('message.react'),
    changeId: zUuid,
    messageId: zUuid,
    /** The person's one reaction to the message; null takes it back. */
    emoji: z.enum(CHAT_REACTIONS_ALL).nullable(),
  }),
  z.strictObject({
    type: z.literal('mute'),
    changeId: zUuid,
    conversationId: zUuid,
    /** Whether the person wants no notice of new messages here; theirs alone. */
    muted: z.boolean(),
  }),
  /** The person keeps the conversation at the top of their own list, or lets it go. */
  z.strictObject({
    type: z.literal('top'),
    changeId: zUuid,
    conversationId: zUuid,
    top: z.boolean(),
  }),
  /** The person stars a message for themselves, or takes the star back. Nobody else sees it. */
  z.strictObject({
    type: z.literal('message.star'),
    changeId: zUuid,
    messageId: zUuid,
    starred: z.boolean(),
  }),
  /**
   * The person marks the conversation unread for themselves, or takes that back. What they have read
   * stays read for the others; opening the conversation (`read`) takes the mark away.
   */
  z.strictObject({
    type: z.literal('unread'),
    changeId: zUuid,
    conversationId: zUuid,
    marked: z.boolean(),
  }),
  z.strictObject({
    type: z.literal('read'),
    changeId: zUuid,
    conversationId: zUuid,
    /** The newest message the person has seen, by its place in the conversation. */
    throughSeq: z.number().int().min(0),
    /**
     * The unread mark the person saw as they opened it (`markedAt`), null for none: one made since
     * stays. An app that does not say takes any mark away.
     */
    mark: zMsEpoch.nullable().optional(),
  }),
]);
export type ChatChange = z.infer<typeof zChatChange>;

/** Why the server did not take a change. */
export const CHAT_REFUSALS = [
  'notMember',
  'notFound',
  'notAllowed',
  'unknownPerson',
  'editWindowClosed',
  'deleted',
] as const;
export type ChatRefusal = (typeof CHAT_REFUSALS)[number];

export const zChatChangeResult = z.object({
  changeId: zUuid,
  status: z.enum(['ok', 'refused']),
  reason: z.enum(CHAT_REFUSALS).optional(),
});
export type ChatChangeResult = z.infer<typeof zChatChangeResult>;

export const zChatSyncRequest = z.strictObject({
  /** Where this person's cache on this device stands; 0 for none. */
  cursor: z.number().int().min(0),
  changes: z.array(zChatChange).max(CHAT_CHANGES_MAX).default([]),
  /** Conversations the device learned it may read and does not hold: send them whole. */
  want: z.array(zUuid).max(CHAT_WANT_MAX).default([]),
});
export type ChatSyncRequest = z.infer<typeof zChatSyncRequest>;

export const zChatMember = z.object({
  userId: zUuid,
  /** An admin may rename the group, take people out and name other admins. */
  admin: z.boolean(),
  /** The newest message this person has seen (0: none). */
  readSeq: z.number().int(),
  /** Where their reading began (0: from the start): what is older was there before they came. */
  startSeq: z.number().int().default(0),
  /** False for the other person of a one-to-one chat once their account is closed. */
  active: z.boolean().default(true),
});

/** What a line the app writes itself says: who did what to the conversation. */
export const zChatEvent = z.discriminatedUnion('event', [
  z.object({ event: z.literal('created') }),
  z.object({ event: z.literal('renamed'), title: z.string() }),
  z.object({ event: z.literal('added'), userIds: z.array(zUuid) }),
  z.object({ event: z.literal('removed'), userId: zUuid }),
  z.object({ event: z.literal('left') }),
  z.object({ event: z.literal('pinned'), messageId: zUuid }),
  z.object({ event: z.literal('admin'), userId: zUuid, admin: z.boolean() }),
]);
export type ChatEvent = z.infer<typeof zChatEvent>;

/** A message turned into a task: whose it is, who asked, when it is due and when it was done. */
export const zChatTask = z.object({
  assigneeId: zUuid,
  createdBy: zUuid,
  dueDay: zStoreDay.nullable(),
  doneAt: zMsEpoch.nullable(),
});
export type ChatTask = z.infer<typeof zChatTask>;

/** How much of a message a task carries to the list of tasks. */
export const CHAT_TASK_TEXT_MAX = 200;
/** How long a finished task stays on a person's list. */
export const CHAT_TASK_DONE_KEPT_MS = 7 * 24 * 60 * 60 * 1000;

/** A task on a person's list: theirs to do, or one they asked of someone. */
export const zChatTaskEntry = zChatTask.extend({
  messageId: zUuid,
  conversationId: zUuid,
  /** The start of the message's words; empty where it has none (a photo, a voice note). */
  text: z.string(),
  createdAt: zMsEpoch,
});
export type ChatTaskEntry = z.infer<typeof zChatTaskEntry>;

/**
 * The message another one answers, as every reader of the conversation may see it: its author, the
 * start of its words and what it carried. A deleted one says only whose it was.
 */
export const zChatQuote = z.object({
  id: zUuid,
  authorId: zUuid,
  /** The start of its words (CHAT_QUOTE_TEXT_MAX); empty once deleted. */
  body: z.string(),
  /** How many photos it carries. */
  photos: z.number().int(),
  voice: z.boolean(),
  video: z.boolean(),
  /** The name of the document it carries; null when it carries none. */
  file: z.string().nullable(),
  /** The record it carries as a card; null when it carries none. */
  card: zChatCard.nullable(),
  /** It carries where its writer was. */
  location: z.boolean().default(false),
  deleted: z.boolean(),
});
export type ChatQuote = z.infer<typeof zChatQuote>;

/** A message kept at the top of its conversation, as every reader there may see it. */
export const zChatPin = z.object({
  /** Its place in the conversation, to go to it. */
  seq: z.number().int(),
  message: zChatQuote,
});
export type ChatPin = z.infer<typeof zChatPin>;

export const zChatConversation = z.object({
  id: zUuid,
  kind: z.enum(CHAT_KINDS),
  /** The store of a store conversation; null otherwise. */
  storeId: zUuid.nullable(),
  /** A group's name; null for a store's or a one-to-one conversation, named by what they are. */
  title: z.string().nullable(),
  createdAt: zMsEpoch,
  members: z.array(zChatMember),
  /** The place of its newest message (0: none yet). */
  lastSeq: z.number().int(),
  /** Messages by others the asking person has not seen. */
  unread: z.number().int(),
  /** The asking person muted it: it is not counted on the chat place and sends no notice. */
  muted: z.boolean().default(false),
  /** The asking person keeps it at the top of their list (at most `CHAT_TOPS_MAX`). */
  top: z.boolean().optional(),
  /** Unseen messages that name the asking person: counted even where the conversation is muted. */
  mentioned: z.number().int().default(0),
  /** The asking person marked it unread, or was just added to it: until they open it. */
  marked: z.boolean().default(false),
  /** When it was marked, by the server's clock: names the mark a `read` takes away. */
  markedAt: zMsEpoch.nullable().optional(),
  /** The messages kept at its top, the last pinned first. */
  pins: z.array(zChatPin).default([]),
});
export type ChatConversation = z.infer<typeof zChatConversation>;

export const zChatMessage = z.object({
  id: zUuid,
  conversationId: zUuid,
  /** Its place in the conversation: the order everyone sees, set by the server. */
  seq: z.number().int(),
  authorId: zUuid,
  /** The text; empty once deleted, and for a line the app wrote itself. */
  body: z.string(),
  /** What was sent with it; none once deleted. */
  media: z.array(zChatAttachment).default([]),
  /** Those of `media` whose file is not on the server yet: the device that sent it still uploads. */
  arriving: z.array(zUuid).default([]),
  /** Those of `arriving` that never will be: the device that sent them stopped trying. */
  lost: z.array(zUuid).default([]),
  /** The record sent as a card; none once deleted, or once the record is no longer there. */
  card: zChatCard.nullable().default(null),
  /** Where its writer was as they sent it; none once deleted. */
  location: zChatLocation.nullable().default(null),
  event: zChatEvent.nullable(),
  /** Who reacted with what, in the order they did; none once deleted. */
  reactions: zChatReactions.default([]),
  /** The people its words name; none once deleted. */
  mentions: z.array(zUuid).default([]),
  /** An announcement: its readers confirm it with "Sudah dibaca". */
  announcement: z.boolean().default(false),
  /** It was sent on from another conversation, which is not named. */
  forwarded: z.boolean().default(false),
  /** The asking person starred it; not said where nobody in the conversation asks. */
  starred: z.boolean().optional(),
  /** Who confirmed an announcement, in the order they did; none once deleted. */
  acks: z.array(zUuid).default([]),
  /** The task this message was made into; none once deleted. */
  task: zChatTask.nullable().default(null),
  replyTo: zUuid.nullable(),
  /** What it answers, for a device that does not hold that message; null when it answers none. */
  quote: zChatQuote.nullable().default(null),
  /** The phone's clock when it was written, never later than `receivedAt`. */
  sentAt: zMsEpoch,
  /** When the server took it in, which is its place in the order; null as an older app kept it. */
  receivedAt: zMsEpoch.nullable().default(null),
  editedAt: zMsEpoch.nullable(),
  deletedAt: zMsEpoch.nullable(),
});
export type ChatMessage = z.infer<typeof zChatMessage>;

export const zChatSyncResponse = z.object({
  results: z.array(zChatChangeResult),
  /** Every conversation the person may read now; the device drops any other it holds. */
  conversationIds: z.array(zUuid),
  /** Conversations that changed since the cursor, and the ones asked for. */
  conversations: z.array(zChatConversation),
  /** Messages new or changed since the cursor, oldest change first, and the asked-for pages. */
  messages: z.array(zChatMessage),
  /** Conversations sent whole on request: the device holds them from their oldest message here. */
  opened: z.array(zUuid),
  /**
   * The person's whole list of tasks, each time: those for them and those they asked of others,
   * open ones and the ones finished lately. The device replaces what it held.
   */
  tasks: z.array(zChatTaskEntry).default([]),
  /**
   * Another value than last time: someone's profile photo was set or taken away, and the device
   * reads the list of people again. Absent from a server that does not say.
   */
  photos: z.string().optional(),
  cursor: z.number().int(),
  /** More changed than one answer carries: ask again from `cursor`. */
  hasMore: z.boolean(),
});
export type ChatSyncResponse = z.infer<typeof zChatSyncResponse>;

/**
 * What an app can read of chat, said with every call. An app that says nothing (0) reads neither the
 * line about a pinned message nor the reactions behind "+", so it is sent neither. One below 2 reads
 * no line about a group's admins, which it is not sent, and no document but a PDF and no location:
 * it is sent their names or a link in words instead. From 2 it keeps which messages the person
 * starred, and from 3 which files will never come: a cache an older app fetched lacks that and is
 * fetched again.
 */
export const CHAT_LEVEL_HEADER = 'X-Chat-Level';
export const CHAT_LEVEL = 3;

/** How long after a person last had the app in front of them they still count as online. */
export const CHAT_ONLINE_MS = 90_000;
/** How often an app that is in front of its person says so. */
export const CHAT_ACTIVE_EVERY_MS = 60_000;
/** How often someone typing says so, and how long that holds without another word of it. */
export const CHAT_TYPING_EVERY_MS = 4_000;
export const CHAT_TYPING_MS = 7_000;
/** How long the server holds a question about who is there before it answers that nothing changed. */
export const CHAT_PRESENCE_HOLD_MS = 25_000;

/** The app is in front of the person now, or they just left it (POST /v1/chat/active). */
export const zChatActiveRequest = z.strictObject({ active: z.boolean() });
/** The person types in a conversation, or stopped (POST /v1/chat/typing). Never stored. */
export const zChatTypingRequest = z.strictObject({ conversationId: zUuid, typing: z.boolean() });
/**
 * Who is there in the conversation the person has open (POST /v1/chat/presence). With `known`, the
 * mark of the answer the device shows, the server answers once something differs from it. With no
 * conversation it is asked of all the person is in, for the list of them: who types where (`rooms`).
 */
export const zChatPresenceRequest = z.strictObject({
  conversationId: zUuid.nullable(),
  known: z.string().max(400).nullable().default(null),
});
export type ChatPresenceRequest = z.infer<typeof zChatPresenceRequest>;

export const zChatPresence = z.object({
  /** The others typing in it now. */
  typing: z.array(zUuid),
  /** The other person of a one-to-one chat; null in any other, and for someone never seen. */
  peer: z
    .object({
      online: z.boolean(),
      /** When they last had the app open. */
      seenAt: zMsEpoch,
    })
    .nullable(),
  /** The conversations someone types in, asked for the list of them; none for one conversation. */
  rooms: z.array(z.object({ conversationId: zUuid, typing: z.array(zUuid) })).default([]),
  /** Names this answer, to ask for the next one with. */
  mark: z.string(),
});
export type ChatPresence = z.infer<typeof zChatPresence>;

export const zChatTold = z.object({ ok: z.literal(true) });
export type ChatTold = z.infer<typeof zChatTold>;

/** An older page of one conversation. */
export const zChatHistoryQuery = z.strictObject({
  before: z.coerce.number().int().min(1),
  limit: z.coerce.number().int().min(1).max(CHAT_PAGE_MAX).default(50),
});

export const zChatHistoryResponse = z.object({
  messages: z.array(zChatMessage),
  /** Whether the conversation has messages older than this page. */
  hasMore: z.boolean(),
});
export type ChatHistoryResponse = z.infer<typeof zChatHistoryResponse>;

/** What a message may be asked to carry, to be found by it. */
export const CHAT_SEARCH_KINDS = ['image', 'video', 'audio', 'file', 'card'] as const;
export type ChatSearchKind = (typeof CHAT_SEARCH_KINDS)[number];
/** What a list of all one conversation holds may ask for: a message whose words hold a link too. */
export const CHAT_HELD_KINDS = [...CHAT_SEARCH_KINDS, 'link'] as const;
export type ChatHeldKind = (typeof CHAT_HELD_KINDS)[number];
export const CHAT_SEARCH_TEXT_MAX = 100;
/** How many of a person's last searches a device remembers. */
export const CHAT_RECENT_SEARCHES_MAX = 8;

/**
 * A search of everything the person may read, newest first: the words typed (a slip in a word
 * still finds it), what the message carries, whether they starred it, one conversation or all of
 * them. `before` asks for the page of older finds, so every find is reached and none is left out.
 */
export const zChatSearchRequest = z
  .strictObject({
    text: z.string().max(CHAT_SEARCH_TEXT_MAX).default(''),
    kinds: z.array(z.enum(CHAT_HELD_KINDS)).max(CHAT_HELD_KINDS.length).default([]),
    /** Only messages the person starred. */
    starred: z.boolean().default(false),
    conversationId: zUuid.nullable().default(null),
    before: z.number().int().min(1).nullable().default(null),
    limit: z.number().int().min(1).max(CHAT_PAGE_MAX).default(30),
  })
  .refine((request) => request.text.trim() !== '' || request.kinds.length > 0 || request.starred);
export type ChatSearchRequest = z.infer<typeof zChatSearchRequest>;
/** A search as a screen asks it; what is left out takes its default. */
export type ChatSearchAsk = z.input<typeof zChatSearchRequest>;

export const zChatSearchResponse = z.object({
  messages: z.array(zChatMessage),
  /** Whether older finds remain. */
  hasMore: z.boolean(),
});
export type ChatSearchResponse = z.infer<typeof zChatSearchResponse>;

/** Where a day begins in a conversation (GET /v1/chat/conversations/:id/day). */
export const zChatDayQuery = z.strictObject({ day: zStoreDay });

export const zChatDayResponse = z.object({
  /** The first message people wrote on that store day, or on the next day that has one; or null. */
  message: z.object({ id: zUuid, seq: z.number().int(), receivedAt: zMsEpoch }).nullable(),
});
export type ChatDayResponse = z.infer<typeof zChatDayResponse>;

/**
 * A conversation as an owner looking over every chat sees it (GET /v1/chat/all): who is in it and
 * how much was said, whether or not the owner is in it.
 */
export const zChatOverseenConversation = z.object({
  id: zUuid,
  kind: z.enum(CHAT_KINDS),
  storeId: zUuid.nullable(),
  title: z.string().nullable(),
  /** The people in it now; a store's conversation lists who works there now. */
  memberIds: z.array(zUuid),
  /** When its newest message was sent; null with none yet. */
  lastAt: zMsEpoch.nullable(),
  messages: z.number().int(),
  /** How many of its messages were deleted by their writers. */
  deleted: z.number().int(),
});
export type ChatOverseenConversation = z.infer<typeof zChatOverseenConversation>;

export const zChatOverseeResponse = z.object({
  conversations: z.array(zChatOverseenConversation),
});
export type ChatOverseeResponse = z.infer<typeof zChatOverseeResponse>;

/**
 * A message as the owner reads it: a deleted one still carries what it said and held (`deletedAt`
 * says when it was deleted), and an edited one its earlier texts, oldest first.
 */
export const zChatOverseenMessage = zChatMessage.extend({
  versions: z.array(z.object({ body: z.string(), replacedAt: zMsEpoch })),
});
export type ChatOverseenMessage = z.infer<typeof zChatOverseenMessage>;

export const zChatOverseenHistoryResponse = z.object({
  messages: z.array(zChatOverseenMessage),
  hasMore: z.boolean(),
});
export type ChatOverseenHistoryResponse = z.infer<typeof zChatOverseenHistoryResponse>;

/**
 * An owner's search of every conversation they may look over (POST /v1/chat/all/search): the words,
 * found in what a message says, said before it was edited or said when it was deleted; with
 * `deleted`, only among the deleted ones.
 */
export const zChatOverseeSearchRequest = z
  .strictObject({
    text: z.string().max(CHAT_SEARCH_TEXT_MAX).default(''),
    deleted: z.boolean().default(false),
    before: z.number().int().min(1).nullable().default(null),
    limit: z.number().int().min(1).max(CHAT_PAGE_MAX).default(30),
  })
  .refine((request) => request.text.trim() !== '' || request.deleted);
export type ChatOverseeSearchRequest = z.infer<typeof zChatOverseeSearchRequest>;
export type ChatOverseeSearchAsk = z.input<typeof zChatOverseeSearchRequest>;

/** The earlier texts of an edited or deleted message, oldest first. */
export const zChatVersionsResponse = z.object({
  versions: z.array(z.object({ body: z.string(), replacedAt: zMsEpoch })),
});
export type ChatVersionsResponse = z.infer<typeof zChatVersionsResponse>;

/**
 * Who a person can write to and what a store is called (GET /v1/chat/people): everyone in the
 * business by name, since a chat reaches across stores. People who left stay listed, not active,
 * so their earlier messages keep their name.
 */
export const zChatPerson = z.object({
  userId: zUuid,
  name: z.string(),
  storeIds: z.array(zUuid),
  active: z.boolean(),
  /** What they do ("Kasir"), to tell two people of one name apart; none from an older server. */
  roles: z.array(z.string()).default([]),
  /** The version of their profile photo, for whoever set one (/v1/people brings the photo). */
  photo: zPersonPhotoVersion.optional().catch(undefined),
});
export type ChatPerson = z.infer<typeof zChatPerson>;

export const zChatStoreName = z.object({ id: zUuid, name: z.string() });

export const zChatPeopleResponse = z.object({
  people: z.array(zChatPerson),
  stores: z.array(zChatStoreName),
});
export type ChatPeopleResponse = z.infer<typeof zChatPeopleResponse>;

/** The message being answered or rewritten, as the bar over the field shows it. */
export const zChatTarget = z.object({
  messageId: zUuid,
  /** Whose message it is, in words ("Anda", "Ani"). */
  author: z.string(),
  text: z.string(),
});

/** A message being put together in one conversation, all but its words. */
export const zChatStaged = z.object({
  replying: zChatTarget.nullable(),
  /** One of the person's own messages being rewritten, with its new words so far. */
  editing: zChatTarget.extend({ words: z.string() }).nullable(),
  photos: z.array(zChatPhoto).max(CHAT_MEDIA_MAX),
  video: zChatVideo.nullable(),
  file: zChatDocument.nullable(),
  card: zChatSentCard.nullable(),
  announces: z.boolean(),
  /** The people picked after an "@", in order: two of one name are told apart by it. */
  named: z.array(z.object({ userId: zUuid, name: z.string() })),
  /** When its first file was added; the device deletes a file no message went out with after a day. */
  filedAt: z.number().int().nullable(),
});
export type ChatStaged = z.infer<typeof zChatStaged>;

export const CHAT_NOTHING_STAGED: ChatStaged = {
  replying: null,
  editing: null,
  photos: [],
  video: null,
  file: null,
  card: null,
  announces: false,
  named: [],
  filedAt: null,
};

/**
 * A conversation that closed for the person, told once, with the words and the files they had not
 * sent there.
 */
export const zChatClosed = z.object({
  conversationId: zUuid,
  title: z.string().nullable(),
  draft: z.string().nullable(),
  files: zChatStaged
    .pick({ photos: true, video: true, file: true, filedAt: true })
    .nullable()
    .default(null),
});
export type ChatClosed = z.infer<typeof zChatClosed>;

/**
 * How a device keeps a person's chats between app runs (device bootstrap/chat-cache.ts): what
 * waits to be sent with where their cache stands, and each conversation with the messages held.
 * Checked when read back, since an older app version may have written another shape.
 */
export const zChatCacheHead = z.object({
  cursor: z.number().int().min(0),
  /** The `CHAT_LEVEL` of the app that fetched it: the server leaves out what that one lacks. */
  level: z.number().int().min(0).default(0),
  outbox: z.array(
    z.object({
      change: zChatChange,
      refused: z.enum(CHAT_REFUSALS).nullable(),
      /** What its conversation was called when it was done; null when the device did not know. */
      title: z.string().nullable().default(null),
    }),
  ),
  /** The words written in a conversation and not sent, one per conversation. */
  drafts: z
    .array(z.object({ conversationId: zUuid, text: z.string().max(CHAT_BODY_MAX) }))
    .default([]),
  /**
   * What is with those words, per conversation, and the conversations that closed for the person.
   * A list this app cannot read is empty: it never costs what waits to be sent.
   */
  staged: z
    .array(z.object({ conversationId: zUuid, staged: zChatStaged }))
    .default([])
    .catch([]),
  closed: z.array(zChatClosed).default([]).catch([]),
  people: z.array(zChatPerson).default([]),
  stores: z.array(zChatStoreName).default([]),
  /** What the person last searched their chats for, newest first. */
  searches: z
    .array(z.string().min(1).max(CHAT_SEARCH_TEXT_MAX))
    .max(CHAT_RECENT_SEARCHES_MAX)
    .default([]),
  /** The person's tasks as the server last listed them. */
  tasks: z.array(zChatTaskEntry).default([]),
});
export type ChatCacheHead = z.infer<typeof zChatCacheHead>;

export const zChatCacheConversation = z.object({
  conversation: zChatConversation,
  loaded: z.object({ from: z.number().int(), hasOlder: z.boolean() }).nullable(),
  messages: z.array(zChatMessage),
});
export type ChatCacheConversation = z.infer<typeof zChatCacheConversation>;
