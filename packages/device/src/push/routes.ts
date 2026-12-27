// Where a tapped notification leads (api/04-push §4): every app resolves its
// `data: { category, route, params }` here, then opens the target in its own shell. The payload
// carries only ids; the place loads its data from this device. An unknown `route`, a missing id or
// a `sync` wake (no route at all) resolves to `null`: nothing opens.

/**
 * The place a notification is about. Each app switches over `screen` with no case left out.
 * `storeId`: the store it happened at, opened first when it is not the one shown (a store visit).
 */
export type PushNavigation =
  | {
      readonly screen: 'conflicts';
      readonly params: { readonly conflictId: string; readonly storeId?: string };
    }
  | { readonly screen: 'devices'; readonly params: { readonly deviceId: string } }
  | { readonly screen: 'summary'; readonly params: { readonly day: string } }
  | {
      readonly screen: 'approvals';
      readonly params: { readonly requestId: string; readonly storeId?: string };
    }
  /** The person's own request was answered: what it was about. */
  | {
      readonly screen: 'answers';
      readonly params: { readonly requestId: string; readonly storeId?: string };
    }
  | {
      readonly screen: 'servisan';
      readonly params: { readonly ticketId: string; readonly storeId?: string };
    }
  | {
      readonly screen: 'bookings';
      readonly params: { readonly bookingId: string; readonly storeId?: string };
    }
  | {
      readonly screen: 'quotes';
      readonly params: { readonly quoteId: string; readonly storeId?: string };
    }
  /** Phones other stores sent to this one: Servisan. */
  | { readonly screen: 'phones'; readonly params: { readonly storeId: string } }
  | {
      readonly screen: 'transfers';
      readonly params: { readonly transferId: string; readonly storeId?: string };
    }
  | {
      readonly screen: 'stockRequests';
      readonly params: { readonly requestId: string; readonly storeId?: string };
    }
  /** Absen, which asks for a clock out forgotten yesterday. */
  | { readonly screen: 'clock'; readonly params: { readonly storeId: string } }
  | { readonly screen: 'reorder'; readonly params: { readonly storeId: string } }
  /** Perkiraan uang: the whole business's, so it names no store. */
  | { readonly screen: 'ahead'; readonly params: Readonly<Record<string, never>> }
  /** Pajak on Laporan, for PPh final to pay. */
  | { readonly screen: 'tax'; readonly params: Readonly<Record<string, never>> }
  | { readonly screen: 'messages'; readonly params: { readonly storeId: string } }
  /** Nomor WhatsApp: the number stopped sending. */
  | { readonly screen: 'whatsAppNumber'; readonly params: { readonly storeId: string } }
  | { readonly screen: 'chat'; readonly params: { readonly conversationId: string } }
  | { readonly screen: 'assistant'; readonly params: { readonly conversationId: string } };

const STORE_DAY = /^\d{4}-\d{2}-\d{2}$/;

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/**
 * Resolve a push `data` payload to a navigation target, or `null` when the route key is unknown /
 * the required id is absent. Total and defensive: a killed-app payload is untrusted input.
 */
export function resolvePushRoute(data: unknown): PushNavigation | null {
  const d = asRecord(data);
  const params = asRecord(d['params']);
  const store = typeof params['storeId'] === 'string' ? { storeId: params['storeId'] } : {};

  if (d['route'] === 'conflicts' && typeof params['conflictId'] === 'string') {
    return { screen: 'conflicts', params: { conflictId: params['conflictId'], ...store } };
  }
  if (d['route'] === 'devices' && typeof params['deviceId'] === 'string') {
    return { screen: 'devices', params: { deviceId: params['deviceId'] } };
  }
  if (
    d['route'] === 'summary' &&
    typeof params['day'] === 'string' &&
    STORE_DAY.test(params['day'])
  ) {
    return { screen: 'summary', params: { day: params['day'] } };
  }
  if (d['route'] === 'approvals' && typeof params['requestId'] === 'string') {
    return { screen: 'approvals', params: { requestId: params['requestId'], ...store } };
  }
  if (d['route'] === 'answers' && typeof params['requestId'] === 'string') {
    return { screen: 'answers', params: { requestId: params['requestId'], ...store } };
  }
  if (d['route'] === 'servisan' && typeof params['ticketId'] === 'string') {
    return { screen: 'servisan', params: { ticketId: params['ticketId'], ...store } };
  }
  if (d['route'] === 'bookings' && typeof params['bookingId'] === 'string') {
    return { screen: 'bookings', params: { bookingId: params['bookingId'], ...store } };
  }
  if (d['route'] === 'quotes' && typeof params['quoteId'] === 'string') {
    return { screen: 'quotes', params: { quoteId: params['quoteId'], ...store } };
  }
  if (d['route'] === 'phones' && typeof params['storeId'] === 'string') {
    return { screen: 'phones', params: { storeId: params['storeId'] } };
  }
  if (d['route'] === 'transfers' && typeof params['transferId'] === 'string') {
    return { screen: 'transfers', params: { transferId: params['transferId'], ...store } };
  }
  if (d['route'] === 'stockRequests' && typeof params['requestId'] === 'string') {
    return { screen: 'stockRequests', params: { requestId: params['requestId'], ...store } };
  }
  if (
    (d['route'] === 'reorder' || d['route'] === 'clock' || d['route'] === 'whatsAppNumber') &&
    typeof params['storeId'] === 'string'
  ) {
    return { screen: d['route'], params: { storeId: params['storeId'] } };
  }
  if (d['route'] === 'ahead') return { screen: 'ahead', params: {} };
  if (d['route'] === 'tax') return { screen: 'tax', params: {} };
  if (d['route'] === 'messages' && typeof params['storeId'] === 'string') {
    return { screen: 'messages', params: { storeId: params['storeId'] } };
  }
  if (d['route'] === 'chat' && typeof params['conversationId'] === 'string') {
    return { screen: 'chat', params: { conversationId: params['conversationId'] } };
  }
  if (d['route'] === 'assistant' && typeof params['conversationId'] === 'string') {
    return { screen: 'assistant', params: { conversationId: params['conversationId'] } };
  }
  return null;
}
