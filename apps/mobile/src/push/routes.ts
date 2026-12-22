// Deep-link route map for push notifications (api/04-push §4). A tapped notification carries
// `data: { category, route, params }`; this resolves the `route` + entity ids to a navigation
// target. The screen then loads its data from local projections — the push carried NO business data
// (api/04-push §1/§4), only the id.
//
// v0 route registry (api/04-push §4): `conflicts` → conflict detail (`conflictId`); `devices` →
// device detail (`deviceId`); `summary` → the evening summary of a store day (`day`); `approvals` →
// a request waiting for a decision (`requestId`); `servisan` → a servisan whose awaited part came
// in (`ticketId`); `quotes` → an order from a customer's link, or a quote they agreed (`quoteId`);
// `bookings` → a customer's ask for a booking (`bookingId`);
// `reorder` → Perlu dipesan of a store (`storeId`); `messages` → its WhatsApp otomatis (`storeId`); `chat` → a
// conversation (`conversationId`). Any other `route` — including a `sync` data-only wake, which has no
// route at all — resolves to `null` and is safely ignored (never navigate on an unknown key).

/** A resolved navigation target from a push payload. */
export type PushNavigation =
  | { readonly screen: 'conflicts'; readonly params: { readonly conflictId: string } }
  | { readonly screen: 'devices'; readonly params: { readonly deviceId: string } }
  | { readonly screen: 'summary'; readonly params: { readonly day: string } }
  | {
      readonly screen: 'approvals';
      /** `storeId`: the request's store, opened first when it is not the one shown (a store visit). */
      readonly params: { readonly requestId: string; readonly storeId?: string };
    }
  | { readonly screen: 'servisan'; readonly params: { readonly ticketId: string } }
  | { readonly screen: 'bookings'; readonly params: { readonly bookingId: string } }
  | { readonly screen: 'quotes'; readonly params: { readonly quoteId: string } }
  | { readonly screen: 'reorder'; readonly params: { readonly storeId: string } }
  | { readonly screen: 'messages'; readonly params: { readonly storeId: string } }
  | { readonly screen: 'chat'; readonly params: { readonly conversationId: string } };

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

  if (d['route'] === 'conflicts' && typeof params['conflictId'] === 'string') {
    return { screen: 'conflicts', params: { conflictId: params['conflictId'] } };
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
    const storeId = params['storeId'];
    return {
      screen: 'approvals',
      params: {
        requestId: params['requestId'],
        ...(typeof storeId === 'string' ? { storeId } : {}),
      },
    };
  }
  if (d['route'] === 'servisan' && typeof params['ticketId'] === 'string') {
    return { screen: 'servisan', params: { ticketId: params['ticketId'] } };
  }
  if (d['route'] === 'bookings' && typeof params['bookingId'] === 'string') {
    return { screen: 'bookings', params: { bookingId: params['bookingId'] } };
  }
  if (d['route'] === 'quotes' && typeof params['quoteId'] === 'string') {
    return { screen: 'quotes', params: { quoteId: params['quoteId'] } };
  }
  if (d['route'] === 'reorder' && typeof params['storeId'] === 'string') {
    return { screen: 'reorder', params: { storeId: params['storeId'] } };
  }
  if (d['route'] === 'messages' && typeof params['storeId'] === 'string') {
    return { screen: 'messages', params: { storeId: params['storeId'] } };
  }
  if (d['route'] === 'chat' && typeof params['conversationId'] === 'string') {
    return { screen: 'chat', params: { conversationId: params['conversationId'] } };
  }
  return null;
}
