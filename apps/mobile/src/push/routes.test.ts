// Deep-link route map (api/04-push §4). Pure resolver over an untrusted payload — no native module.
import { describe, expect, test } from 'vitest';

import { resolvePushRoute } from '@bolusi/device/push/routes';

import { resolvePushRequest } from './router.js';

const CONFLICT_ID = '018f4e2a-1111-7abc-8def-000000000001';
const DEVICE_ID = '018f4e2a-2222-7abc-8def-000000000002';

describe('resolvePushRoute (api/04-push §4)', () => {
  test('conflict route resolves to the conflicts screen with conflictId', () => {
    expect(
      resolvePushRoute({
        category: 'conflict',
        route: 'conflicts',
        params: { conflictId: CONFLICT_ID },
      }),
    ).toEqual({ screen: 'conflicts', params: { conflictId: CONFLICT_ID } });
  });

  test('device route resolves to the devices screen with deviceId', () => {
    expect(
      resolvePushRoute({ category: 'device', route: 'devices', params: { deviceId: DEVICE_ID } }),
    ).toEqual({ screen: 'devices', params: { deviceId: DEVICE_ID } });
  });

  test('a device alert opens Perangkat; a flagged record opens Perlu dicek on it, at its store', () => {
    expect(
      resolvePushRequest({ category: 'device', route: 'devices', params: { deviceId: DEVICE_ID } }),
    ).toEqual({ route: 'devices' });
    expect(
      resolvePushRequest({
        category: 'conflict',
        route: 'conflicts',
        params: { conflictId: CONFLICT_ID, storeId: DEVICE_ID },
      }),
    ).toEqual({
      route: 'home',
      approvalRequestId: CONFLICT_ID,
      approvalStoreId: DEVICE_ID,
    });
  });

  test('the evening summary opens on its store day; a day that is not a date is ignored', () => {
    expect(
      resolvePushRoute({ category: 'summary', route: 'summary', params: { day: '2026-12-06' } }),
    ).toEqual({ screen: 'summary', params: { day: '2026-12-06' } });
    expect(resolvePushRoute({ route: 'summary', params: { day: 'today' } })).toBeNull();
    expect(
      resolvePushRequest({ category: 'summary', route: 'summary', params: { day: '2026-12-06' } }),
    ).toEqual({ route: 'assistant', summaryDay: '2026-12-06' });
  });

  test('an approval request opens Perlu dicek on that request; one with no id is ignored', () => {
    const data = { category: 'approval', route: 'approvals', params: { requestId: DEVICE_ID } };
    expect(resolvePushRoute(data)).toEqual({
      screen: 'approvals',
      params: { requestId: DEVICE_ID },
    });
    expect(resolvePushRequest(data)).toEqual({ route: 'home', approvalRequestId: DEVICE_ID });
    expect(resolvePushRoute({ route: 'approvals', params: {} })).toBeNull();
  });

  test('work and goods that reached someone open their record, at its store', () => {
    const storeId = '01920000-0000-7000-8000-0000000057a1';
    const opens = (route: string, id: Record<string, string>) =>
      resolvePushRequest({ route, params: { ...id, storeId } });
    expect(opens('phones', {})).toMatchObject({ phones: true, storeId });
    for (const [route, key] of [
      ['transfers', 'transferId'],
      ['stockRequests', 'requestId'],
    ] as const) {
      expect(opens(route, { [key]: DEVICE_ID })).toMatchObject({
        goods: { [key]: DEVICE_ID },
        storeId,
      });
      expect(resolvePushRoute({ route, params: { storeId } })).toBeNull();
    }
  });

  test('an answered request opens what it was about', () => {
    const data = { category: 'approval', route: 'answers', params: { requestId: DEVICE_ID } };
    expect(resolvePushRequest(data)).toEqual({ route: 'home', answeredRequestId: DEVICE_ID });
    const storeId = '01920000-0000-7000-8000-0000000057a1';
    const named = { ...data, params: { requestId: DEVICE_ID, storeId } };
    expect(resolvePushRequest(named)).toEqual({
      route: 'home',
      answeredRequestId: DEVICE_ID,
      storeId,
    });
    expect(resolvePushRoute({ route: 'answers', params: {} })).toBeNull();
  });

  test('an approval request of another store names it, so Perlu dicek opens that store first', () => {
    const storeId = '01920000-0000-7000-8000-0000000057a1';
    const data = {
      category: 'approval',
      route: 'approvals',
      params: { requestId: DEVICE_ID, storeId },
    };
    expect(resolvePushRequest(data)).toEqual({
      route: 'home',
      approvalRequestId: DEVICE_ID,
      approvalStoreId: storeId,
    });
  });

  test('a part that came in opens its servisan; one with no id is ignored', () => {
    const data = { category: 'part', route: 'servisan', params: { ticketId: DEVICE_ID } };
    expect(resolvePushRoute(data)).toEqual({ screen: 'servisan', params: { ticketId: DEVICE_ID } });
    expect(resolvePushRequest(data)).toEqual({ route: 'home', ticketId: DEVICE_ID });
    expect(resolvePushRoute({ route: 'servisan', params: {} })).toBeNull();
  });

  test('a link order opens Pesanan on it; one with no id is ignored', () => {
    const data = { category: 'order', route: 'quotes', params: { quoteId: DEVICE_ID } };
    expect(resolvePushRoute(data)).toEqual({ screen: 'quotes', params: { quoteId: DEVICE_ID } });
    expect(resolvePushRequest(data)).toEqual({ route: 'home', quoteId: DEVICE_ID });
    expect(resolvePushRoute({ route: 'quotes', params: { quoteId: 7 } })).toBeNull();
  });

  test('an ask for a booking opens Janji servis on it; one with no id is ignored', () => {
    const data = { category: 'booking', route: 'bookings', params: { bookingId: DEVICE_ID } };
    expect(resolvePushRoute(data)).toEqual({
      screen: 'bookings',
      params: { bookingId: DEVICE_ID },
    });
    expect(resolvePushRequest(data)).toEqual({ route: 'home', bookingId: DEVICE_ID });
    expect(resolvePushRoute({ route: 'bookings', params: {} })).toBeNull();
  });

  test('a servisan, an order and a booking name the store they are at', () => {
    const at = { storeId: CONFLICT_ID };
    for (const [route, id] of [
      ['servisan', 'ticketId'],
      ['quotes', 'quoteId'],
      ['bookings', 'bookingId'],
    ] as const) {
      expect(resolvePushRequest({ route, params: { [id]: DEVICE_ID, ...at } })).toEqual({
        route: 'home',
        [id]: DEVICE_ID,
        ...at,
      });
    }
  });

  test('parts to order open Perlu dipesan of the store; one with no store is ignored', () => {
    const data = { category: 'reorder', route: 'reorder', params: { storeId: DEVICE_ID } };
    expect(resolvePushRoute(data)).toEqual({ screen: 'reorder', params: { storeId: DEVICE_ID } });
    expect(resolvePushRequest(data)).toEqual({ route: 'home', reorderStoreId: DEVICE_ID });
    expect(resolvePushRoute({ route: 'reorder', params: {} })).toBeNull();
    const limit = { category: 'messages', route: 'messages', params: { storeId: DEVICE_ID } };
    expect(resolvePushRequest(limit)).toEqual({
      route: 'automaticMessages',
      storeId: DEVICE_ID,
    });
    expect(resolvePushRoute({ route: 'messages', params: {} })).toBeNull();
    // The number that stopped sending, and Absen for a clock out forgotten, open as they are named.
    for (const route of ['whatsAppNumber', 'clock'] as const) {
      const told = { route, params: { storeId: DEVICE_ID } };
      expect(resolvePushRoute(told)).toEqual({ screen: route, params: { storeId: DEVICE_ID } });
      expect(resolvePushRequest(told)).toEqual({ route, storeId: DEVICE_ID });
      expect(resolvePushRoute({ route, params: {} })).toBeNull();
    }
  });

  test('money expected to run short opens Perkiraan uang', () => {
    const data = { category: 'ahead', route: 'ahead', params: {} };
    expect(resolvePushRoute(data)).toEqual({ screen: 'ahead', params: {} });
    expect(resolvePushRequest(data)).toEqual({ route: 'home', ahead: true });
  });

  test('a new chat message opens its conversation; one with no conversation is ignored', () => {
    const data = { category: 'chat', route: 'chat', params: { conversationId: DEVICE_ID } };
    expect(resolvePushRoute(data)).toEqual({
      screen: 'chat',
      params: { conversationId: DEVICE_ID },
    });
    expect(resolvePushRequest(data)).toEqual({ route: 'home', chatConversationId: DEVICE_ID });
    expect(resolvePushRoute({ route: 'chat', params: {} })).toBeNull();
  });

  test('a sync data-only payload (no route) resolves to null', () => {
    expect(resolvePushRoute({ category: 'sync' })).toBeNull();
  });

  test('an unknown route key is safely ignored (null), never navigated', () => {
    expect(resolvePushRoute({ route: 'payments', params: { id: 'x' } })).toBeNull();
  });

  test('a known route missing its required id resolves to null', () => {
    expect(resolvePushRoute({ route: 'conflicts', params: {} })).toBeNull();
    expect(resolvePushRoute({ route: 'devices' })).toBeNull();
  });

  test('a malformed / non-object payload resolves to null', () => {
    expect(resolvePushRoute(null)).toBeNull();
    expect(resolvePushRoute('conflicts')).toBeNull();
    expect(resolvePushRoute(undefined)).toBeNull();
  });
});
