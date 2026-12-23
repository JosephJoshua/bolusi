// What counts as far more often than usual: enough faults, twice the usual of the same repairs, and
// a floor under what is usual.
import { expect, test } from 'vitest';

import { faultsOf, type Fault, type FaultUse } from './often-faulty.js';

/** `count` servisan of one repair type, each using one piece from `source`. */
function world(
  lots: readonly {
    readonly source: string;
    readonly type: string;
    readonly count: number;
    readonly faulty: number;
  }[],
) {
  const uses: FaultUse[] = [];
  const faults: Fault[] = [];
  const typesOf = new Map<string, readonly string[]>();
  for (const { source, type, count, faulty } of lots) {
    for (let n = 0; n < count; n += 1) {
      const ticketId = `${source}-${type}-${String(n)}`;
      typesOf.set(ticketId, [type]);
      uses.push({ ticketId, source, qty: 1 });
      if (n < faulty) faults.push({ source, types: [type] });
    }
  }
  return (source: string) => faultsOf(source, faults, uses, typesOf);
}

test('a part that fails three times and twice the usual for its repair stands out', () => {
  const of = world([
    { source: 'kw', type: 'lcd', count: 20, faulty: 4 },
    { source: 'original', type: 'lcd', count: 40, faulty: 4 },
  ]);
  expect(of('kw')).toEqual({ faulty: 4, used: 20 });
  expect(of('original')).toBeNull();
});

test('two faults say nothing yet, however few were used', () => {
  expect(world([{ source: 'kw', type: 'lcd', count: 2, faulty: 2 }])('kw')).toBeNull();
});

test('a repair that often fails is measured against itself, not against easier ones', () => {
  const of = world([
    { source: 'port-a', type: 'port', count: 20, faulty: 4 },
    { source: 'port-b', type: 'port', count: 20, faulty: 3 },
    { source: 'battery', type: 'battery', count: 200, faulty: 1 },
  ]);
  expect(of('port-a')).toBeNull();
});

test('a part used a great deal may fail three times where nothing else ever fails', () => {
  const lots = (count: number) =>
    world([
      { source: 'busy', type: 'lcd', count, faulty: 3 },
      { source: 'other', type: 'lcd', count: 50, faulty: 0 },
    ])('busy');
  expect(lots(100)).toBeNull();
  expect(lots(60)).toEqual({ faulty: 3, used: 60 });
});

test('the only part for its repair is measured against every other repair', () => {
  const of = world([
    { source: 'only', type: 'camera', count: 10, faulty: 3 },
    { source: 'lcd', type: 'lcd', count: 50, faulty: 5 },
  ]);
  expect(of('only')).toEqual({ faulty: 3, used: 10 });
});

test('pieces no supplier can be named for still show what is usual', () => {
  const uses: FaultUse[] = Array.from({ length: 10 }, (_, n) => ({
    ticketId: `t${String(n)}`,
    source: n < 5 ? 'jaya' : null,
    qty: 1,
  }));
  const typesOf = new Map(uses.map((use) => [use.ticketId, ['lcd']] as const));
  const faults = [...Array(3)].flatMap(() => [
    { source: 'jaya', types: ['lcd'] },
    { source: null, types: ['lcd'] },
  ]);
  expect(faultsOf('jaya', faults, uses, typesOf)).toBeNull();
});
