import { describe, expect, it } from 'vitest';
import { pushPlace } from '../src/renderer/browser-push.js';

describe('pushPlace', () => {
  it('opens the place each notification is about', () => {
    expect(pushPlace({ route: 'devices', params: { deviceId: 'd1' } })).toEqual({
      kind: 'devices',
    });
    expect(pushPlace({ route: 'approvals', params: { storeId: 's1' } })).toEqual({
      kind: 'approvals',
      storeId: 's1',
    });
    expect(pushPlace({ route: 'approvals' })).toEqual({ kind: 'approvals', storeId: null });
    expect(pushPlace({ route: 'summary', params: { day: '2026-12-15' } })).toEqual({
      kind: 'summary',
      day: '2026-12-15',
    });
    expect(pushPlace({ route: 'servisan', params: { ticketId: 't1' } })).toEqual({
      kind: 'servisan',
      ticketId: 't1',
    });
    expect(pushPlace({ route: 'reorder', params: { storeId: 's1' } })).toEqual({
      kind: 'reorder',
      storeId: 's1',
    });
    expect(pushPlace({ route: 'messages', params: { storeId: 's1' } })).toEqual({
      kind: 'messages',
      storeId: 's1',
    });
    expect(pushPlace({ route: 'chat', params: { conversationId: 'c1' } })).toEqual({
      kind: 'chat',
      conversationId: 'c1',
    });
    expect(pushPlace({ route: 'chat', params: {} })).toBeNull();
  });

  it('opens nothing for a notification it cannot place', () => {
    expect(pushPlace(null)).toBeNull();
    expect(pushPlace('devices')).toBeNull();
    expect(pushPlace({ route: 'sync' })).toBeNull();
    expect(pushPlace({ route: 'summary', params: {} })).toBeNull();
    expect(pushPlace({ route: 'servisan', params: { ticketId: 7 } })).toBeNull();
  });
});
