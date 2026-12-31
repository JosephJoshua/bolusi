import { describe, expect, it } from 'vitest';

import { factsOf, withTwins, type RecordedOp } from './facts.js';

const AT = Date.UTC(2026, 11, 21, 1);
const DAY = 86_400_000;

const op = (payload: RecordedOp['payload'], more: Partial<RecordedOp> = {}): RecordedOp => ({
  id: 'a',
  type: 'made.up',
  at: AT,
  receivedAt: AT,
  storeId: 's',
  userId: 'u',
  entityId: 'e',
  payload,
  before: [],
  ...more,
});

describe('what a change says about itself', () => {
  it('reads every field without knowing any of them', () => {
    const { marks, numbers } = factsOf(
      op({
        shape: { colour: 'Biru ' },
        empty: '',
        gone: null,
        yes: true,
        parts: [{ kind: 'b' }, { kind: 'a' }],
        price: 50_000,
        due: '2026-12-23',
        since: AT - 3 * DAY,
      }),
    );
    expect(marks).toEqual(
      expect.arrayContaining([
        'shape.colour=biru',
        'empty=',
        'gone=',
        'yes=true',
        'parts[].kind=a',
        'parts[].kind=b',
        'parts[].kind=a + b',
        '@after=',
        '@hour=9-12',
      ]),
    );
    expect(numbers.get('price')).toBe(50_000);
    expect(numbers.get('parts.count')).toBe(2);
    expect(numbers.get('since.days')).toBeCloseTo(-3);
    expect(numbers.get('due.days')).toBeCloseTo(2, 0);
  });

  it('keeps a shortage apart from an excess', () => {
    const { marks, numbers } = factsOf(op({ difference: -150_000 }));
    expect(marks).toContain('difference=below 0');
    expect(numbers.get('difference (below 0)')).toBe(150_000);
    expect(numbers.has('difference')).toBe(false);
  });

  it('never keeps what identifies a person, a phone or a login', () => {
    const { marks } = factsOf(
      op({ passcode: '1234', customer: { phoneNumber: '0812' }, imei: '3569', ktpNumber: '91' }),
    );
    const said = marks.filter((mark) => !mark.startsWith('@'));
    expect(said.map((mark) => mark.split('=')[1])).toEqual(['*', '*', '*', '*']);
  });

  it('knows what came before on the same record, and by whom', () => {
    const { marks, numbers, rupiah } = factsOf(
      op(
        {},
        {
          receivedAt: AT + 2 * DAY,
          before: [
            { type: 'x', at: AT - 4 * DAY, userId: 'u', amount: 75_000 },
            { type: 'y', at: AT - DAY, userId: 'v', amount: null },
          ],
        },
      ),
    );
    expect(marks).toEqual(
      expect.arrayContaining(['@after=x', '@after=y', '@after own=x', '@sent=late']),
    );
    expect(marks).not.toContain('@after own=y');
    expect(numbers.get('@days since it began')).toBeCloseTo(4);
    expect(numbers.get('@days since the last change')).toBeCloseTo(1);
    expect(rupiah).toBe(75_000);
  });

  it('sees the same thing written twice on a day, whatever its number is', () => {
    const rows = withTwins(
      Array.from({ length: 12 }, (_, n) =>
        factsOf(
          op(
            {
              number: `S-${String(n)}`,
              model: 'A15',
              work: n < 2 ? 'screen' : `other ${String(n % 4)}`,
            },
            { id: String(n), at: n < 2 ? AT + n : AT + n * DAY },
          ),
        ),
      ),
    );
    expect(rows.filter(({ marks }) => marks.includes('@same=today')).map(({ id }) => id)).toEqual([
      '0',
      '1',
    ]);
  });
});
