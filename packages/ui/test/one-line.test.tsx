import { StyleSheet } from 'react-native';
import { beforeEach, describe, expect, test } from 'vitest';
import type { TestInstance } from 'test-renderer';

import { AmountRow } from '../src/components/Amount.js';
import { Fact, FactGrid } from '../src/components/Fact.js';
import { NameLine } from '../src/components/NameLine.js';
import { ownShares } from '../src/components/OptionGrid.js';
import { fieldWidth } from '../src/components/QuantityStepper.js';
import { Text } from '../src/text.js';
import { textWidth } from '../src/text-width.js';
import { __windowMetrics } from './doubles/react-native.js';
import { fire, render } from './render.js';

// Joseph (2026-12-28): text wrapped on phones because a price, a stock or an equal cell took the
// room beside it. What fits on one line of the row stands on one.

const laidOut = (width: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width, height: 20 } } });
/** The nearest ancestor that lays its children side by side. */
function rowOf(node: TestInstance): TestInstance | null {
  for (let at = node.parent; at !== null; at = at.parent)
    if (StyleSheet.flatten(at.props['style'])?.flexDirection === 'row') return at;
  return null;
}

beforeEach(() => {
  __windowMetrics.width = 360;
  __windowMetrics.fontScale = 1;
});

describe('textWidth', () => {
  test('grows with the letters, the weight and the font size', () => {
    const body = { fontSize: 16 };
    expect(textWidth('Baterai Original', body)).toBeGreaterThan(textWidth('Baterai', body));
    expect(textWidth('Baterai', { ...body, fontWeight: '600' })).toBeGreaterThan(
      textWidth('Baterai', body),
    );
    expect(textWidth('Baterai', body, 2)).toBeGreaterThan(1.9 * textWidth('Baterai', body));
  });
  test('is the widest line of a text with several', () => {
    const body = { fontSize: 16 };
    expect(textWidth('a\nBaterai\nb', body)).toBe(textWidth('Baterai', body));
  });
});

describe('NameLine', () => {
  const long = 'Baterai Samsung Galaxy A10s Original';
  const draw = (name: string, endAt?: 'fit' | 'under') => {
    const r = render(
      <NameLine name={name} endAt={endAt} end={<Text testID="price">Rp 185.000</Text>} testID="n">
        <Text>Baterai</Text>
      </NameLine>,
    );
    fire(r.get('price').parent!, 'onLayout', laidOut(84));
    return r;
  };
  test('a short name shares its line with the price', () => {
    const r = draw('Backdoor Redmi Note 8');
    expect(rowOf(r.get('n'))).toBe(rowOf(r.get('price')));
  });
  test('a long name has the whole line and the price goes under it', () => {
    const r = draw(long);
    expect(rowOf(r.get('n'))).toBeNull();
    expect(rowOf(r.get('price'))).not.toBeNull();
  });
  test('`under` keeps every row alike', () => {
    expect(rowOf(draw('Backdoor', 'under').get('n'))).toBeNull();
  });
});

describe('Fact', () => {
  const widthOf = (value: string, grid: number): unknown => {
    const r = render(
      <FactGrid>
        <Fact label="Tipe" value={value} testID="v" />
      </FactGrid>,
    );
    const fact = r.get('v').parent!;
    fire(fact.parent!, 'onLayout', laidOut(grid));
    return StyleSheet.flatten(r.get('v').parent!.props['style']).width;
  };
  test('takes half the row while its value fits there on one line, else all of it', () => {
    expect(widthOf('Redmi Note 12', 328)).toBe('50%');
    expect(widthOf('Samsung Galaxy A14 5G', 328)).toBe('100%');
    expect(widthOf('Samsung Galaxy A14 5G', 600)).toBe('50%');
  });
});

describe('ownShares', () => {
  test('answers equal cells would break share the row at their own widths', () => {
    const shares = ownShares(328, 130, [60, 70, 130])!;
    expect(shares).not.toBeNull();
    expect(shares[2]).toBeGreaterThan(130);
    expect(shares.reduce((sum, one) => sum + one, 16)).toBeLessThanOrEqual(328);
  });
  test('is not used where equal cells hold every label, or where the labels cannot share', () => {
    expect(ownShares(328, 60, [50, 60])).toBeNull();
    expect(ownShares(328, 200, [150, 200])).toBeNull();
  });
});

describe('AmountRow', () => {
  test('a label too long to stand beside its amount has a line of its own', () => {
    const draw = (label: string) =>
      render(<AmountRow label={label} amount="Rp 1.250.000" testID="row" />);
    const wide = (label: string): boolean => {
      const r = draw(label);
      const text = r.container.queryAll(
        (n) => n.type === 'Text' && n.children.length === 1 && n.children[0] === label,
      )[0]!;
      let shares = false;
      for (let at: TestInstance | null = text; at !== null; at = at.parent)
        if (StyleSheet.flatten(at.props['style'])?.width === '100%') shares = true;
      return shares;
    };
    expect(wide('Servisan')).toBe(false);
    expect(wide('Tempered glass 9D Samsung Galaxy A14')).toBe(true);
  });
});

describe('fieldWidth', () => {
  test('a count typed with too many digits is never cut to one that reads as less', () => {
    expect(fieldWidth('12', 1)).toBe(96);
    expect(fieldWidth('123456', 1)).toBeGreaterThan(96);
    expect(fieldWidth('99999', 1.3)).toBeGreaterThan(fieldWidth('99999', 1));
  });
});
