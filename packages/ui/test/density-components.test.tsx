// The kit pieces that keep a phone screen dense: an action never takes a row of its own.
import type { TestInstance } from 'test-renderer';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { StyleSheet, View } from 'react-native';

import { BottomActions } from '../src/components/BottomActions.js';
import { Button } from '../src/components/Button.js';
import { ButtonRow } from '../src/components/ButtonRow.js';
import { Fact } from '../src/components/Fact.js';
import { InlineAction } from '../src/components/InlineAction.js';
import { Text } from '../src/text.js';
import { __windowMetrics } from './doubles/react-native.js';
import { render } from './render.js';

afterEach(() => {
  __windowMetrics.fontScale = 1;
});

describe('Fact', () => {
  test("an action sits on its label's line, never beside or under the value", () => {
    const r = render(
      <Fact label="Teknisi" value="Budi Santoso" action={<View testID="ganti" />} testID="tech" />,
    );
    const action = r.get('ganti');
    const value = r.get('tech');
    // The action's row is a sibling before the value, not the value's own row.
    const row = action.parent!.parent!;
    expect(row.parent).toBe(value.parent);
    const fact = value.parent!.children;
    expect(fact.indexOf(row)).toBeLessThan(fact.indexOf(value));
  });
});

describe('InlineAction', () => {
  test('keeps the text and its action on one row', () => {
    const r = render(
      <InlineAction testID="row" action={<View testID="act" />}>
        <Text>Belum pernah dicek</Text>
      </InlineAction>,
    );
    expect(r.styleOf('row')['flexDirection']).toBe('row');
    expect(r.get('act').parent!.parent).toBe(r.get('row'));
  });

  test('without an action the text has the row to itself', () => {
    const r = render(
      <InlineAction testID="row" action={null}>
        <Text>Dipesan 21/07/2026</Text>
      </InlineAction>,
    );
    expect(r.get('row').children).toHaveLength(1);
  });
});

describe('BottomActions', () => {
  test('draws nothing when there is neither a next step nor other moves', () => {
    const r = render(
      <View testID="dock">
        <BottomActions />
      </View>,
    );
    expect(r.get('dock').children).toHaveLength(0);
  });

  test('puts "Lainnya" beside the next step', () => {
    const r = render(
      <BottomActions primary={<View testID="next" />} more={<View testID="more" />} />,
    );
    expect(r.get('next').parent!.parent).toBe(r.get('more').parent!.parent);
  });

  test('grows both buttons to the taller one, so a wrapped label leaves no uneven pair', () => {
    const Probe = ({ fill, testID }: { fill?: boolean; testID: string }) => (
      <View testID={testID} accessibilityHint={fill === true ? 'fill' : 'own'} />
    );
    const r = render(
      <BottomActions primary={<Probe testID="next" />} more={<Probe testID="more" />} />,
    );
    expect(r.get('next').props['accessibilityHint']).toBe('fill');
    expect(r.get('more').props['accessibilityHint']).toBe('fill');
  });
});

describe('BottomActions with labels too long to share', () => {
  test('stack instead of breaking a label', () => {
    const bar = (more: string) =>
      render(
        <BottomActions
          primary={<Button label="Koreksi stok" onPress={vi.fn()} testID="next" />}
          more={<Button label={more} variant="secondary" onPress={vi.fn()} testID="more" />}
        />,
      );
    const directions = (more: string) => {
      const shown = bar(more);
      // The bar is the first box around the button that lays its children in a row or a column.
      let at = shown.get('next').parent;
      while (at !== null && StyleSheet.flatten(at.props['style'])?.gap === undefined)
        at = at.parent;
      return StyleSheet.flatten(at!.props['style']).flexDirection as string | undefined;
    };
    expect(directions('Lainnya')).toBe('row');
    expect(directions('Cetak label')).toBe('row');
    __windowMetrics.fontScale = 1.3;
    expect(directions('Cetak label')).toBe('row');
    expect(directions('Pindahkan ke toko lain')).toBeUndefined();
  });
});

describe('ButtonRow', () => {
  test('gives every action an equal share of the width', () => {
    const r = render(
      <ButtonRow testID="actions">
        <View testID="a" />
        <View testID="b" />
      </ButtonRow>,
    );
    const cells = r.get('actions').children;
    expect(cells).toHaveLength(2);
    expect(r.styleOf('actions')['flexDirection']).toBe('row');
  });

  test('a longer label takes its room from its neighbours; labels that cannot share stack', () => {
    const row = (first: string, second: string) =>
      render(
        <ButtonRow testID="actions">
          <Button label={first} size="compact" onPress={vi.fn()} testID="a" />
          <Button label={second} size="compact" onPress={vi.fn()} testID="b" />
        </ButtonRow>,
      );
    const shared = row('Beri diskon', 'Simpan penawaran');
    expect(shared.styleOf('actions')['flexDirection']).toBe('row');
    const [short, long] = (shared.get('actions').children as TestInstance[]).map(
      (cell) => StyleSheet.flatten(cell.props['style']).minWidth as number,
    );
    // More than half of the 360 dp phone's row, which equal cells would give it.
    expect(long).toBeGreaterThan(160);
    expect(short! + long!).toBeLessThanOrEqual(320);
    const apart = row('Kembalikan ke supplier', 'Pindahkan ke barang rusak');
    expect(apart.styleOf('actions')['flexDirection']).toBeUndefined();
  });

  test('stacks its actions at the font size amounts stack at, so no label breaks word by word', () => {
    __windowMetrics.fontScale = 2;
    const r = render(
      <ButtonRow testID="actions">
        <View testID="a" />
        <View testID="b" />
      </ButtonRow>,
    );
    expect(r.styleOf('actions')['flexDirection']).toBeUndefined();
  });
});
