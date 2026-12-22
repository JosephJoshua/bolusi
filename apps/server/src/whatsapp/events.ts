// Reads the events WhatsApp's Cloud API posts about a number into Bolusi's own words. A number that
// stays on the WhatsApp Business app sends more than new messages: what staff typed on the phone
// ("echoes"), up to six months of old chats ("history"), and the phone's contacts.
//
// Anything unknown or malformed is left out one item at a time, so one strange message never loses
// the rest of its event.
import { z } from 'zod';

import { failureOfMetaCode } from './meta-errors.js';
import type { WhatsAppFailure } from './port.js';
import type { DeliveryEvent } from './sends.js';

export interface ChatMessage {
  readonly providerMessageId: string;
  readonly customer: string;
  readonly fromCustomer: boolean;
  readonly kind: string;
  readonly words: string;
  readonly mediaId: string | null;
  /** The message it answers or reacts to. */
  readonly aboutMessageId: string | null;
  readonly sentAt: number;
  /** Told as it happened, not an old message copied over when the number was linked. */
  readonly live: boolean;
}

export type WhatsAppEvent =
  | { readonly type: 'message'; readonly message: ChatMessage }
  | { readonly type: 'edited'; readonly message: ChatMessage }
  | {
      readonly type: 'deleted';
      readonly providerMessageId: string;
      readonly customer: string;
      readonly fromCustomer: boolean;
      readonly at: number;
    }
  /** `saved` on the phone, whose name is null once removed there; or as the customer calls themselves. */
  | {
      readonly type: 'contact';
      readonly customer: string;
      readonly name: string | null;
      readonly saved: boolean;
      readonly at: number;
    }
  | { readonly type: 'delivery'; readonly event: DeliveryEvent }
  /** The phone was changed or signed in again, and works again once it is back. */
  | { readonly type: 'health'; readonly healthy: boolean; readonly at: number }
  /** Unlinked for good: only linking it again brings it back. */
  | { readonly type: 'disconnected' };

const zNumber = z
  .string()
  .transform((text) => text.replace(/\D/g, ''))
  .pipe(z.string().regex(/^\d{8,15}$/));
/** Seconds since 1970, as text. */
const zTime = z.coerce
  .number()
  .int()
  .positive()
  .max(9_999_999_999)
  .transform((seconds) => seconds * 1000);

/** WhatsApp's id for a person, all it gives for one who hides their number: "ID.1234567890". */
const zUserId = z.string().regex(/^[A-Z]{2}\.[A-Za-z0-9.]{1,150}$/);
const zId = z.string().min(1).max(500);
/** Something that may be missing or odd without losing what it belongs to. */
const maybe = <T extends z.ZodType>(schema: T) => schema.optional().catch(undefined);

const zContent = z.looseObject({ type: z.string().min(1).max(40) });
const zMessage = zContent.extend({
  id: zId,
  from: maybe(zNumber),
  from_user_id: maybe(zUserId),
  to: maybe(zNumber),
  to_user_id: maybe(zUserId),
  timestamp: zTime,
  context: maybe(z.object({ id: zId })),
});
const zEdit = z.object({ original_message_id: zId, message: zContent });
const zRevoke = z.object({ original_message_id: zId });
const zStatus = z.object({
  id: zId,
  status: z.enum(['sent', 'delivered', 'read', 'failed']),
  biz_opaque_callback_data: maybe(z.uuid()),
  pricing: maybe(z.object({ billable: z.boolean(), category: z.string() })),
  errors: maybe(z.array(z.object({ code: z.number() }))),
});
const zContact = z.object({
  type: z.literal('contact'),
  action: z.enum(['add', 'remove']),
  contact: z.object({
    phone_number: maybe(zNumber),
    user_id: maybe(zUserId),
    full_name: maybe(z.string()),
  }),
  metadata: z.object({ timestamp: zTime }),
});
const zProfile = z.object({
  wa_id: maybe(zNumber),
  user_id: maybe(zUserId),
  profile: z.object({ name: z.string().min(1) }),
});
const zThread = z.object({
  id: maybe(zNumber),
  context: maybe(z.object({ wa_id: maybe(zNumber), user_id: maybe(zUserId) })),
  messages: z.array(z.unknown()),
});

const list = z.array(z.unknown()).catch([]);
const zValue = z.looseObject({
  metadata: z
    .object({ display_phone_number: zNumber, phone_number_id: maybe(z.string()) })
    .optional()
    .catch(undefined),
  contacts: list,
  messages: list,
  message_echoes: list,
  statuses: list,
  state_sync: list,
  history: z.array(z.object({ threads: list }).catch({ threads: [] })).catch([]),
  event: z.string().optional().catch(undefined),
});
const zBody = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(
    z.object({
      id: maybe(z.string()),
      time: maybe(zTime),
      changes: z.array(z.object({ field: z.string(), value: zValue })),
    }),
  ),
});

const WORDS_MAX = 10_000;
const NAME_MAX = 200;

interface Said {
  readonly words: string;
  readonly mediaId: string | null;
  readonly aboutMessageId: string | null;
}

const zText = z.object({ body: z.string() }).transform((it) => it.body);
/** Each kind's words, in the order of what says most. Media is read apart. */
const WORDS: Readonly<Record<string, z.ZodType<string>>> = {
  text: zText,
  button: z.object({ text: z.string() }).transform((it) => it.text),
  interactive: z
    .looseObject({ type: z.string() })
    .transform((it) => z.object({ title: z.string() }).safeParse(it[it.type]).data?.title ?? ''),
  reaction: z.object({ emoji: z.string() }).transform((it) => it.emoji),
  location: z
    .object({
      name: maybe(z.string()),
      address: maybe(z.string()),
      latitude: z.number(),
      longitude: z.number(),
    })
    .transform((it) => it.name ?? it.address ?? `${it.latitude}, ${it.longitude}`),
  contacts: z
    .array(
      z.object({
        name: z.object({ formatted_name: z.string() }),
        phones: z.array(z.object({ phone: maybe(z.string()) })).catch([]),
      }),
    )
    .transform((them) =>
      them
        .map((it) =>
          [it.name.formatted_name, ...it.phones.flatMap(({ phone }) => phone ?? [])].join(' '),
        )
        .join(', '),
    ),
};
const zMedia = z.object({
  id: maybe(zId),
  caption: maybe(z.string()),
  filename: maybe(z.string()),
});

/** What a message says: its words, or a caption; a file's name when it has no other words. */
function said(content: z.infer<typeof zContent>): Said {
  const { type } = content;
  const body = content[type];
  const reads = Object.hasOwn(WORDS, type) ? WORDS[type] : undefined;
  if (reads !== undefined) {
    const about = type === 'reaction' ? z.object({ message_id: zId }).safeParse(body).data : null;
    return {
      words: (reads.safeParse(body).data ?? '').slice(0, WORDS_MAX),
      mediaId: null,
      aboutMessageId: about?.message_id ?? null,
    };
  }
  const media = zMedia.safeParse(body).data;
  return {
    words: (media?.caption ?? media?.filename ?? '').slice(0, WORDS_MAX),
    mediaId: media?.id ?? null,
    aboutMessageId: null,
  };
}

function failureOf(code: number | undefined): WhatsAppFailure {
  const failure = code === undefined ? 'other' : failureOfMetaCode(code);
  return failure === 'unknown' ? 'other' : failure;
}

function each<T>(items: readonly unknown[], schema: z.ZodType<T>): T[] {
  return items.flatMap((item) => {
    const read = schema.safeParse(item);
    return read.success ? [read.data] : [];
  });
}

/** `other` is the chat's other side when the event names it apart from its messages. */
function messageEvents(
  items: readonly unknown[],
  own: string,
  live: boolean,
  other?: string,
): WhatsAppEvent[] {
  return each(items, zMessage).flatMap((item): WhatsAppEvent[] => {
    // Only the store's own messages say who they went to.
    const fromCustomer =
      item.from === undefined
        ? item.to === undefined && item.to_user_id === undefined
        : item.from !== own;
    const customer =
      other ?? (fromCustomer ? (item.from ?? item.from_user_id) : (item.to ?? item.to_user_id));
    if (customer === undefined || customer === own) return [];
    const base = { customer, fromCustomer };
    if (item.type === 'revoke') {
      const revoke = zRevoke.safeParse(item['revoke']);
      return revoke.success
        ? [
            {
              type: 'deleted',
              ...base,
              providerMessageId: revoke.data.original_message_id,
              at: item.timestamp,
            },
          ]
        : [];
    }
    if (item.type === 'edit') {
      const edit = zEdit.safeParse(item['edit']);
      return edit.success
        ? [
            {
              type: 'edited',
              message: {
                ...base,
                providerMessageId: edit.data.original_message_id,
                kind: edit.data.message.type,
                ...said(edit.data.message),
                sentAt: item.timestamp,
                live,
              },
            },
          ]
        : [];
    }
    const content = said(item);
    return [
      {
        type: 'message',
        message: {
          ...base,
          providerMessageId: item.id,
          kind: item.type,
          ...content,
          aboutMessageId: content.aboutMessageId ?? item.context?.id ?? null,
          sentAt: item.timestamp,
          live,
        },
      },
    ];
  });
}

function deliveries(items: readonly unknown[]): WhatsAppEvent[] {
  return each(items, zStatus).map((status) => ({
    type: 'delivery',
    event: {
      ...(status.biz_opaque_callback_data === undefined
        ? {}
        : { reference: status.biz_opaque_callback_data }),
      providerMessageId: status.id,
      state:
        status.status === 'failed'
          ? { status: 'failed', failure: failureOf(status.errors?.[0]?.code) }
          : { status: status.status },
      ...(status.pricing === undefined
        ? {}
        : { charge: { category: status.pricing.category, charged: status.pricing.billable } }),
    },
  }));
}

/** The people named beside messages, as they call themselves when those were sent. */
function profiles(items: readonly unknown[], messages: readonly unknown[]): WhatsAppEvent[] {
  const at = Math.max(0, ...each(messages, zMessage).map((one) => one.timestamp));
  if (at === 0) return [];
  return each(items, zProfile).flatMap(({ wa_id: number, user_id: id, profile }) => {
    const customer = number ?? id;
    return customer === undefined
      ? []
      : [{ type: 'contact', customer, name: profile.name.slice(0, NAME_MAX), saved: false, at }];
  });
}

function savedContacts(items: readonly unknown[]): WhatsAppEvent[] {
  return each(items, zContact).flatMap(({ action, contact, metadata }) => {
    const customer = contact.phone_number ?? contact.user_id;
    if (customer === undefined) return [];
    const name = action === 'add' ? (contact.full_name ?? '').trim().slice(0, NAME_MAX) : '';
    return [
      {
        type: 'contact',
        customer,
        name: name === '' ? null : name,
        saved: true,
        at: metadata.timestamp,
      },
    ];
  });
}

function accountEvents(event: string | undefined, at: number | undefined): WhatsAppEvent[] {
  if (event === 'PARTNER_REMOVED') return [{ type: 'disconnected' }];
  if (at === undefined) return [];
  if (event === 'ACCOUNT_OFFBOARDED') return [{ type: 'health', healthy: false, at }];
  if (event === 'ACCOUNT_RECONNECTED') return [{ type: 'health', healthy: true, at }];
  return [];
}

/** A number a post is about, as Meta knows it. */
export interface NamedNumber {
  readonly phoneNumber: string;
  readonly phoneNumberId: string | undefined;
  readonly businessId: string | undefined;
}

/** The number in the example posts Meta's and a partner's "test" buttons send. */
const EXAMPLE_NUMBER = '16505551111';

/** The numbers one post is about. */
export function numbersIn(body: unknown): readonly NamedNumber[] {
  const read = zBody.safeParse(body);
  if (!read.success) return [];
  return read.data.entry.flatMap(({ id: businessId, changes }) =>
    changes.flatMap(({ value: { metadata } }) => {
      const phoneNumber = metadata?.display_phone_number;
      const phoneNumberId = metadata?.phone_number_id;
      return !phoneNumber || phoneNumber === EXAMPLE_NUMBER
        ? []
        : [{ phoneNumber, phoneNumberId, businessId }];
    }),
  );
}

/**
 * The events in one post about the number `own`; anything about another number is left out. What
 * happened to a WhatsApp account counts only for `businessId`, the one the number is in: null while
 * that is not known, when another number may have been linked by mistake.
 */
export function readEvents(
  body: unknown,
  own: string,
  businessId: string | null,
): readonly WhatsAppEvent[] {
  const read = zBody.safeParse(body);
  if (!read.success) return [];
  return read.data.entry
    .flatMap((entry) =>
      entry.changes.map((change) => ({ ...change, time: entry.time, account: entry.id })),
    )
    .flatMap(({ field, value, time, account }): WhatsAppEvent[] => {
      if (field === 'account_update') {
        return businessId !== null && account === businessId
          ? accountEvents(value.event, time)
          : [];
      }
      if (value.metadata?.display_phone_number !== own) return [];
      switch (field) {
        case 'messages':
          return [
            ...profiles(value.contacts, value.messages),
            ...messageEvents(value.messages, own, true),
            ...deliveries(value.statuses),
          ];
        case 'smb_message_echoes':
          return messageEvents(value.message_echoes, own, true);
        case 'history':
          return [
            ...value.history
              .flatMap((part) => each(part.threads, zThread))
              .flatMap(({ id, context, messages }) =>
                messageEvents(messages, own, false, id ?? context?.wa_id ?? context?.user_id),
              ),
            // The photos and files of old chats follow on their own.
            ...messageEvents(value.messages, own, false),
            ...messageEvents(value.message_echoes, own, false),
          ];
        case 'smb_app_state_sync':
          return savedContacts(value.state_sync);
        default:
          return [];
      }
    });
}
