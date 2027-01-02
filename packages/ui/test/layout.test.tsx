// The tablet layout primitives size themselves to their own box, so a screen reads right on a phone,
// beside a list in a tablet's pane, and full screen on a big tablet.
import { useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { afterEach, describe, expect, test } from 'vitest';

import { ChipRow } from '../src/components/ChipRow.js';
import {
  Columns,
  ListDetail,
  TileGrid,
  listDetailMin,
  listPaneWidth,
  useListDetailSplit,
  tileColumns,
  twoColumnsMin,
} from '../src/layout.js';
import {
  RAIL_WIDTH,
  RailFrame,
  TabBar,
  barLabelMaxScale,
  railWidth,
  useTabsAsRail,
} from '../src/shell/TabBar.js';
import { useViewport } from '../src/viewport.js';
import { size, space, touch, type } from '../src/tokens.js';
import { __windowMetrics } from './doubles/react-native.js';
import { fire, render, type RenderResult } from './render.js';

const phone = { ...__windowMetrics };
afterEach(() => {
  Object.assign(__windowMetrics, phone);
});

function layOut(screen: RenderResult, testID: string, width: number): void {
  fire(screen.get(testID), 'onLayout', { nativeEvent: { layout: { width, height: 800 } } });
}

describe('Columns', () => {
  const columns = (end: React.ReactNode = <Text testID="end">e</Text>) =>
    render(<Columns start={<Text testID="start">s</Text>} end={end} />);

  test('at 1.3x text the halves stack until two columns fit at that size', () => {
    Object.assign(__windowMetrics, { width: 1280, height: 800, fontScale: 1.3 });
    const screen = columns();
    layOut(screen, 'ui.columns.two', twoColumnsMin);
    expect(screen.query('ui.columns.two')).toBeNull();
    layOut(screen, 'ui.columns', Math.ceil(twoColumnsMin * 1.3));
    expect(screen.query('ui.columns.two')).not.toBeNull();
  });

  test('on a phone the halves stack, the record first', () => {
    Object.assign(__windowMetrics, { width: 360, height: 740 });
    const screen = columns();
    expect(screen.query('ui.columns')).not.toBeNull();
    expect(screen.query('ui.columns.two')).toBeNull();
    // Stacked, the end keeps its own section gap above it.
    expect(screen.styleOf('ui.columns.end')['marginTop']).toBeUndefined();
  });

  test('side by side once two phone-width columns fit, both starting on one line', () => {
    Object.assign(__windowMetrics, { width: 800, height: 1280 });
    const screen = columns();
    expect(screen.query('ui.columns.two')).not.toBeNull();
    expect(screen.styleOf('ui.columns.two')['flexDirection']).toBe('row');
    expect(screen.styleOf('ui.columns.end')['marginTop']).toBe(-space['2xl']);
  });

  test('follows its own box, not the window: a narrow pane on a wide tablet stacks', () => {
    Object.assign(__windowMetrics, { width: 1280, height: 800 });
    const screen = columns();
    expect(screen.query('ui.columns.two')).not.toBeNull();
    layOut(screen, 'ui.columns.two', twoColumnsMin - 1);
    expect(screen.query('ui.columns.two')).toBeNull();
    layOut(screen, 'ui.columns', twoColumnsMin);
    expect(screen.query('ui.columns.two')).not.toBeNull();
  });

  test('switching between one column and two keeps what is inside, not remounting it', () => {
    Object.assign(__windowMetrics, { width: 1280, height: 800 });
    let mounts = 0;
    function Counted(): React.JSX.Element {
      useState(() => (mounts += 1));
      return <Text testID="counted">c</Text>;
    }
    const screen = render(<Columns start={<Counted />} end={<Counted />} />);
    expect(mounts).toBe(2);
    layOut(screen, 'ui.columns.two', 360);
    expect(screen.query('ui.columns.two')).toBeNull();
    layOut(screen, 'ui.columns', 900);
    expect(screen.query('ui.columns.two')).not.toBeNull();
    expect(mounts).toBe(2);
  });

  test('with nothing for the end today, the start keeps the whole width', () => {
    Object.assign(__windowMetrics, { width: 1280, height: 800 });
    const screen = columns(null);
    expect(screen.query('ui.columns.two')).toBeNull();
  });

  test('a strip in a column beside another bleeds only through the outer gutter', () => {
    Object.assign(__windowMetrics, { width: 1280, height: 800 });
    const screen = render(
      <Columns
        start={<ChipRow testID="startRow">{null}</ChipRow>}
        end={<ChipRow testID="endRow">{null}</ChipRow>}
      />,
    );
    // The row's chips start on the column's edge: padded back by as much as the row bleeds.
    const padding = (id: string) =>
      StyleSheet.flatten(screen.get(id).props['contentContainerStyle'] as never);
    expect(padding('startRow')).toMatchObject({ paddingLeft: space.lg, paddingRight: 0 });
    expect(padding('endRow')).toMatchObject({ paddingLeft: 0, paddingRight: space.lg });
    layOut(screen, 'ui.columns.two', 360);
    // Stacked, both reach through both gutters as on a phone.
    expect(padding('startRow')).toMatchObject({ paddingLeft: space.lg, paddingRight: space.lg });
  });
});

describe('TileGrid', () => {
  test('three photos to a phone row, more as the row grows, each near the tile size', () => {
    expect(tileColumns(328, 3)).toBe(3);
    expect(tileColumns(328, 2)).toBe(2);
    // A big phone (411 dp) keeps its two handover captures half the row each, as main had.
    expect(tileColumns(379, 2)).toBe(2);
    expect(tileColumns(379, 3)).toBe(3);
    expect(tileColumns(688, 3)).toBe(4);
    expect(tileColumns(1008, 2)).toBe(6);
    for (const width of [340, 379, 500, 688, 1008]) {
      const n = tileColumns(width, 2);
      const tile = (width - space.sm * (n - 1)) / n;
      expect(tile).toBeGreaterThanOrEqual(size.tileTarget * 0.75);
      expect(tile).toBeLessThanOrEqual(size.tileTarget * 1.3);
    }
  });

  test('each tile takes its share of the measured row', () => {
    const screen = render(
      <TileGrid min={2} testID="grid">
        <Text testID="a">a</Text>
        <Text testID="b">b</Text>
      </TileGrid>,
    );
    layOut(screen, 'grid', 688);
    const cell = screen.get('a').parent!;
    const width = StyleSheet.flatten(cell.props['style'] as never)['width'] as number;
    expect(width).toBe(Math.floor((688 - space.sm * 3) / 4));
  });
});

describe('ListDetail', () => {
  test('at a large font the list keeps a phone width at that font', () => {
    expect(listPaneWidth(1176, 1.3)).toBe(470);
    expect(listPaneWidth(900, 1.3)).toBe(468);
  });

  test('gives the list a phone width and the record the rest', () => {
    expect(listPaneWidth(720)).toBe(360);
    expect(listPaneWidth(840)).toBe(360);
    expect(listPaneWidth(960)).toBe(384);
    expect(listPaneWidth(1280)).toBe(420);
  });

  test('beside the list, a record is laid out for its pane from the first frame', () => {
    // A small tablet sideways: the pane is 576 wide, too narrow for two columns, though the
    // window alone would take them.
    Object.assign(__windowMetrics, { width: 960, height: 600 });
    const screen = render(
      <ListDetail
        split
        list={<Text>l</Text>}
        detail={<Columns start={<Text>s</Text>} end={<Text>e</Text>} />}
        testID="x.split"
      />,
    );
    expect(screen.query('ui.columns')).not.toBeNull();
    expect(screen.query('ui.columns.two')).toBeNull();
  });

  test('split shows both; otherwise only the one in front', () => {
    const both = render(
      <ListDetail
        split
        list={<Text testID="list">l</Text>}
        detail={<Text testID="detail">d</Text>}
        testID="x.split"
      />,
    );
    expect(both.query('x.split')).not.toBeNull();
    expect(both.query('x.split.detail')).not.toBeNull();
    expect(both.query('list')).not.toBeNull();
    expect(both.query('detail')).not.toBeNull();

    const one = render(
      <ListDetail
        split={false}
        list={null}
        detail={<Text testID="detail">d</Text>}
        testID="x.split"
      />,
    );
    expect(one.query('x.split')).toBeNull();
    expect(one.query('detail')).not.toBeNull();
  });
});

describe('tablets use their width', () => {
  /** What the app does: the rail when it is wide enough, and each place sized to the room left. */
  function Place(): React.JSX.Element {
    const rail = useTabsAsRail();
    return (
      <RailFrame
        rail={
          rail ? (
            <TabBar
              variant="rail"
              tabs={[{ key: 'a', label: 'A', icon: 'repair' }]}
              selected="a"
              onSelect={() => {}}
            />
          ) : null
        }
      >
        <Split rail={rail} />
      </RailFrame>
    );
  }
  function Split({ rail }: { readonly rail: boolean }): React.JSX.Element {
    const split = useListDetailSplit();
    return <Text testID="probe">{`${rail ? 'rail' : 'bar'} ${split ? 'split' : 'one'}`}</Text>;
  }

  test.each([
    [360, 740, 'bar one'],
    [412, 915, 'bar one'],
    // An upright 800 dp tablet: the rail, and both panes a phone wide beside it.
    [800, 1280, 'rail split'],
    [960, 600, 'rail split'],
    [1280, 800, 'rail split'],
  ] as const)('%d x %d dp: %s', (width, height, expected) => {
    Object.assign(__windowMetrics, { width, height });
    expect(render(<Place />).get('probe').props['children']).toBe(expected);
  });

  test.each([
    // At 1.3x text a phone-wide pane is 1.3 phones wide: an upright tablet shows one at a time.
    [800, 1280, 'rail one'],
    [960, 600, 'rail one'],
    [1280, 800, 'rail split'],
  ] as const)('%d x %d dp at 1.3x text: %s', (width, height, expected) => {
    Object.assign(__windowMetrics, { width, height, fontScale: 1.3 });
    expect(render(<Place />).get('probe').props['children']).toBe(expected);
  });

  test('a list beside its record needs the room the rail leaves', () => {
    // 600 dp in split screen: the rail leaves 520, less than two phones.
    Object.assign(__windowMetrics, { width: 600, height: 900 });
    expect(render(<Place />).get('probe').props['children']).toBe('rail one');
  });

  test('both panes beside the rail are at least a phone wide', () => {
    expect(800 - RAIL_WIDTH).toBeGreaterThanOrEqual(listDetailMin);
    expect(listDetailMin).toBe((size.columnMin + space.lg * 2) * 2);
    // A record alone beside the rail still takes its two columns.
    expect(800 - RAIL_WIDTH - space.lg * 2).toBeGreaterThanOrEqual(twoColumnsMin);
  });
});

test('the place under the rail stays mounted when a task hides the rail', () => {
  Object.assign(__windowMetrics, { width: 800, height: 1280 });
  function Counter(): React.JSX.Element {
    const [n, setN] = useState(0);
    return (
      <Pressable testID="bump" onPress={() => setN(n + 1)}>
        <Text testID="count">{String(n)}</Text>
      </Pressable>
    );
  }
  const rail = (
    <TabBar
      variant="rail"
      tabs={[{ key: 'a', label: 'A', icon: 'repair' }]}
      selected="a"
      onSelect={() => {}}
    />
  );
  const screen = render(
    <RailFrame rail={rail}>
      <Counter />
    </RailFrame>,
  );
  fire(screen.get('bump'), 'onPress');
  screen.rerender(
    <RailFrame rail={null}>
      <Counter />
    </RailFrame>,
  );
  expect(screen.get('count').props['children']).toBe('1');
});

test('the room a place lays out for does not change when a task hides the rail', () => {
  // Whether the rail shows follows whether a list sits beside its record, so the room must not
  // follow the rail, or that choice flips back and forth (960 x 600 at 1.3x text did).
  Object.assign(__windowMetrics, { width: 960, height: 600, fontScale: 1.3 });
  function Room(): React.JSX.Element {
    return <Text testID="room">{String(useViewport().width)}</Text>;
  }
  const rail = (
    <TabBar
      variant="rail"
      tabs={[{ key: 'a', label: 'A', icon: 'repair' }]}
      selected="a"
      onSelect={() => {}}
    />
  );
  const screen = render(
    <RailFrame rail={rail}>
      <Room />
    </RailFrame>,
  );
  const shown = screen.get('room').props['children'];
  screen.rerender(
    <RailFrame rail={null}>
      <Room />
    </RailFrame>,
  );
  expect(screen.get('room').props['children']).toBe(shown);
  expect(shown).toBe(String(960 - railWidth(1.3)));
});

describe('how far the bottom tab labels grow with the system font', () => {
  const owner = ['Beranda', 'Perlu dicek', 'Jual', 'Servisan', 'Kas', 'Barang'];

  test('a few short places grow well past a large font', () => {
    expect(barLabelMaxScale(['Servisan', 'Kas'], 360)).toBeGreaterThan(2);
  });

  test('six places on a narrow phone stop before their words outgrow the bar', () => {
    const scale = barLabelMaxScale(owner, 360);
    expect(scale).toBeGreaterThanOrEqual(1);
    expect(scale).toBeLessThan(1.3);
    // Every longest word, bold, at that scale, side by side with its padding, fits the bar.
    const letters = 7 + 5 + 4 + 8 + 3 + 6;
    expect(letters * 0.65 * 14 * scale + owner.length * 2 * space.xs).toBeLessThanOrEqual(360);
  });

  test('short labels keep a whole touch target, which the long ones cannot take', () => {
    const kasir = ['Mulai', 'Jual', 'Servisan', 'Kas', 'Barang', 'Chat'];
    const scale = barLabelMaxScale(kasir, 360);
    const taken = kasir.reduce(
      (sum, label) =>
        sum +
        Math.max(touch.min, label.length * 0.65 * type.caption.fontSize * scale + 2 * space.xs),
      0,
    );
    expect(taken).toBeLessThanOrEqual(360);
  });

  test('never below the type scale', () => {
    expect(barLabelMaxScale(owner, 200)).toBe(1);
  });

  test('on a very narrow screen the tabs give up their side padding, never the type size', () => {
    const labels = ['Beranda', 'Jual', 'Servisan', 'Kas', 'Barang', 'Chat'];
    const tabs = labels.map((label) => ({ key: label, label, icon: 'home' as const }));
    const padding = (width: number) => {
      Object.assign(__windowMetrics, { width, height: 640, fontScale: 1 });
      const bar = render(<TabBar tabs={tabs} selected="Kas" onSelect={() => undefined} />);
      const style = bar.get('ui.tabBar.Servisan').props['style'] as unknown;
      const drawn = typeof style === 'function' ? (style as (s: object) => unknown)({}) : style;
      return (StyleSheet.flatten(drawn as never) as Record<string, unknown>)['paddingHorizontal'];
    };
    expect(padding(360)).toBe(space.xs);
    expect(padding(320)).toBe(0);
  });
});
