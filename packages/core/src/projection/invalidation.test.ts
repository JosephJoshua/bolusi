import { describe, expect, test } from 'vitest';

import { InvalidationBus } from './invalidation.js';

describe('InvalidationBus.subscribeTables', () => {
  test('fires once per emission touching any watched table, never for others', () => {
    const bus = new InvalidationBus();
    let fires = 0;
    const unsubscribe = bus.subscribeTables(['tickets', 'lines'], () => {
      fires += 1;
    });
    bus.emit(new Set(['tickets', 'lines']));
    bus.emit(new Set(['lines']));
    bus.emit(new Set(['notes']));
    expect(fires).toBe(2);
    unsubscribe();
    bus.emit(new Set(['tickets']));
    expect(fires).toBe(2);
  });
});

// 2026-12-24, on a phone: every sign-in pulled the owner's changes, hundreds in one transaction, and
// the app read its sync status again for each of them, which kept the phone busy for six minutes.
describe('a transaction that applies many ops', () => {
  function inTransaction() {
    let end = (): void => undefined;
    const boundaries = {
      inTransaction: true,
      onTransactionEnd: (listener: () => void) => {
        end = listener;
        return () => undefined;
      },
    };
    return { bus: new InvalidationBus(boundaries), end: () => end() };
  }

  test('asks each reader to read again once, naming every table written', () => {
    const { bus, end } = inTransaction();
    const all: string[][] = [];
    let tickets = 0;
    let either = 0;
    bus.subscribe((tables) => all.push([...tables].sort()));
    bus.subscribeTable('tickets', () => (tickets += 1));
    bus.subscribeTables(['tickets', 'lines'], () => (either += 1));
    for (let op = 0; op < 500; op += 1) bus.emit(new Set([op % 2 === 0 ? 'tickets' : 'lines']));
    expect(all).toEqual([]);
    end();
    expect(all).toEqual([['lines', 'tickets']]);
    expect(tickets).toBe(1);
    expect(either).toBe(1);
    end();
    expect(all).toHaveLength(1);
  });

  test('still names every record changed, before the readers are asked', () => {
    const { bus, end } = inTransaction();
    const seen: string[] = [];
    bus.subscribeChanges((_tables, change) => seen.push(change?.entityId ?? 'rebuild'));
    bus.subscribe(() => seen.push('read'));
    bus.emit(new Set(['tickets']), { entityType: 'ticket', entityId: 'a' });
    bus.emit(new Set(['tickets']), { entityType: 'ticket', entityId: 'b' });
    end();
    expect(seen).toEqual(['a', 'b', 'read']);
  });
});
