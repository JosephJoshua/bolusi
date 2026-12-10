// A buyer's order as the model reads it: kept in range, never refused for a slip the device can fix.
import { describe, expect, test } from 'vitest';

import { orderRequest, parseOrder } from './order-read.js';

describe('an order reply', () => {
  test('quantities are kept in range and empty lines dropped', () => {
    expect(
      parseOrder(
        JSON.stringify({
          lines: [
            { said: 'tg a14', qty: 0, colour: '' },
            { said: '  ', qty: 2, colour: null },
            { said: 'case ip13', qty: 2.6, colour: ' hitam ' },
            { said: 'cas 20w', qty: 5000, colour: null },
          ],
        }),
      ),
    ).toEqual({
      lines: [
        { said: 'tg a14', qty: 1, colour: null },
        { said: 'case ip13', qty: 3, colour: 'hitam' },
        { said: 'cas 20w', qty: 999, colour: null },
      ],
    });
  });

  test('anything but the agreed shape is refused, so the gateway asks once more', () => {
    expect(() => parseOrder('not json')).toThrow('not JSON');
    expect(() => parseOrder(JSON.stringify({ items: [] }))).toThrow();
    expect(parseOrder(JSON.stringify({ lines: [] }))).toEqual({ lines: [] });
  });

  test('pasted text reaches the model fenced as the buyer’s words', () => {
    const request = orderRequest({ kind: 'text', text: 'tg a14 2' });
    expect(request.messages[0]!.parts).toEqual([
      { kind: 'text', text: expect.stringContaining('"""\ntg a14 2\n"""') },
    ]);
  });
});
