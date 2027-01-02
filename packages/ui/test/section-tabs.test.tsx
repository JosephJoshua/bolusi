// A place's sections: underlined tabs, never the boxes of an answer or the pills of a view.
import { StyleSheet } from 'react-native';
import { expect, test, vi } from 'vitest';

import { SegmentedControl } from '../src/components/SegmentedControl.js';
import { border, color, type } from '../src/tokens.js';
import { fire, render } from './render.js';

const flat = (node: { props: Record<string, unknown> }): Record<string, unknown> =>
  StyleSheet.flatten(node.props['style'] as never) ?? {};

const SHORT = [
  { value: 'stock', label: 'Stok' },
  { value: 'sent', label: 'Kiriman', count: 2 },
];
const LONG = ['Jual', 'Pesanan', 'Cek harga', 'Riwayat', 'Pelanggan', 'Penawaran'].map((label) => ({
  value: label,
  label,
}));

test('sections are tabs, the open one underlined, and another opens with a press', () => {
  const onChange = vi.fn();
  const r = render(
    <SegmentedControl
      layout="sections"
      options={SHORT}
      value="stock"
      onChange={onChange}
      testID="s"
    />,
  );
  const open = r.get('s.stock');
  expect(open.props['accessibilityRole']).toBe('tab');
  expect(open.props['accessibilityState']).toMatchObject({ selected: true });
  expect(r.get('s.sent').props['accessibilityLabel']).toBe('Kiriman 2');
  const bars = (id: string) =>
    r
      .get(id)
      .queryAll((node) => flat(node)['height'] === border.tab)
      .filter((node) => flat(node)['backgroundColor'] === color.primary).length;
  expect(bars('s.stock')).toBe(1);
  expect(bars('s.sent')).toBe(0);
  fire(r.get('s.sent'), 'onPress');
  expect(onChange).toHaveBeenCalledWith('sent');
});

test('sections that do not all fit step their words down a size', () => {
  const words = (options: typeof LONG, label: string) => {
    const r = render(
      <SegmentedControl
        layout="sections"
        options={options}
        value={options[0]!.value}
        onChange={() => undefined}
        testID="s"
      />,
    );
    return r.get(`s.${label}`).queryAll((node) => node.type === 'Text')[0]!;
  };
  expect(flat(words(LONG.slice(0, 2), 'Jual'))['fontSize']).toBe(type.name.fontSize);
  expect(flat(words(LONG, 'Jual'))['fontSize']).toBe(type.caption.fontSize);
});
