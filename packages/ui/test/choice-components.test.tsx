// Selection and guided-capture components: state is announced and shown with more than colour.
import { StyleSheet } from 'react-native';
import { describe, expect, test, vi } from 'vitest';

import { ChoiceChips } from '../src/components/ChoiceChips.js';
import { ListRow } from '../src/components/ListRow.js';
import { PatternLock } from '../src/components/PatternLock.js';
import { PhotoSlot } from '../src/components/PhotoSlot.js';
import { QuantityStepper } from '../src/components/QuantityStepper.js';
import { pickColumns } from '../src/components/OptionGrid.js';
import { SegmentedControl } from '../src/components/SegmentedControl.js';
import { StepHeader } from '../src/components/StepHeader.js';
import { ToggleChip } from '../src/components/ToggleChip.js';
import { gridColumns } from '../src/grid.js';
import { size, touch } from '../src/tokens.js';
import { fire, render, textsIn } from './render.js';

describe('SegmentedControl', () => {
  test('marks only the current option selected and reports a press', () => {
    const onChange = vi.fn();
    const r = render(
      <SegmentedControl
        testID="seg"
        options={[
          { value: 'queue', label: 'Antrian' },
          { value: 'mine', label: 'Saya' },
        ]}
        value="mine"
        onChange={onChange}
      />,
    );
    expect(r.get('seg.queue').props['accessibilityRole']).toBe('radio');
    expect(r.get('seg.queue').props['accessibilityState']).toEqual({
      checked: false,
      selected: false,
    });
    expect(r.get('seg.mine').props['accessibilityState']).toEqual({
      checked: true,
      selected: true,
    });
    fire(r.get('seg.queue'), 'onPress');
    expect(onChange).toHaveBeenCalledWith('queue');
  });

  // Regression: a ScrollView grows by default, so placed straight in a scrolling screen the
  // options stretched to the screen's full height (seen on the price-change step).
  test('the sideways scroller does not grow to fill its parent', () => {
    const r = render(
      <SegmentedControl
        testID="seg"
        layout="scroll"
        options={[{ value: 'a', label: 'A' }]}
        value="a"
        onChange={vi.fn()}
      />,
    );
    expect(StyleSheet.flatten(r.get('seg').props['style'])).toMatchObject({ flexGrow: 0 });
  });

  // Joseph (2026-11-28): a few pills sized to their labels left half the screen empty. A form's
  // answers now share the full width in equal cells.
  test('by default the options share the full width in equal cells, the picked one outlined', () => {
    const r = render(
      <SegmentedControl
        testID="seg"
        options={[
          { value: 'cash', label: 'Laci kas' },
          { value: 'bank', label: 'BCA Toko' },
          { value: 'owner', label: 'Uang pribadi pemilik' },
        ]}
        value="bank"
        onChange={vi.fn()}
      />,
    );
    expect(r.get('seg').props['accessibilityRole']).toBe('radiogroup');
    fire(r.get('seg'), 'onLayout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 328, height: 0 } },
    });
    // Each label reports its one-line width from its own cell.
    const labels = { 'Laci kas': 60, 'BCA Toko': 70, 'Uang pribadi pemilik': 130 };
    for (const [label, width] of Object.entries(labels)) {
      const measured = r.container.queryAll(
        (n) => n.props['children'] === label && n.props['onLayout'] !== undefined,
      )[0];
      fire(measured!, 'onLayout', { nativeEvent: { layout: { x: 0, y: 0, width, height: 20 } } });
    }
    // The long label fits neither three nor two across on one line, but its words fit three across
    // in two lines: three equal fixed cells rather than a stack.
    const basis = (value: string): unknown =>
      StyleSheet.flatten(r.get(`seg.${value}`).props['style']).width;
    expect(basis('cash')).toBe(104);
    expect(basis('owner')).toBe(104);
    expect(StyleSheet.flatten(r.get('seg.owner').props['style'])).toMatchObject({ flexGrow: 0 });
    // The picked answer has a heavier outline (shape, not only colour), from the same outer size.
    const look = (value: string) => StyleSheet.flatten(r.get(`seg.${value}`).props['style']);
    expect(look('bank')).toMatchObject({ borderWidth: 2 });
    expect(look('cash')).toMatchObject({ borderWidth: 1 });
    expect(look('bank').paddingHorizontal + 2).toBe(look('cash').paddingHorizontal + 1);
    // Up and down too: a picked cell on two lines is no taller than the rest of its row.
    expect(look('bank').paddingVertical + 2).toBe(look('cash').paddingVertical + 1);
    // Measured once, then gone: a label is in the page only in its own cell.
    expect(
      r.container.queryAll((n) => n.type === 'Text' && n.props['children'] === 'Laci kas'),
    ).toHaveLength(1);
  });

  // On Android a hidden measuring copy never reported its layout, and cells with a zero basis
  // collapsed to their padding with no text shown. Until measured, each cell keeps its label's
  // natural width and the label measures itself.
  test('before its labels are measured, each cell is as wide as its label', () => {
    const r = render(
      <SegmentedControl
        testID="seg"
        options={[
          { value: 'shared', label: 'Toko' },
          { value: 'personal', label: 'Pribadi' },
        ]}
        value="shared"
        onChange={vi.fn()}
      />,
    );
    expect(StyleSheet.flatten(r.get('seg.shared').props['style'])).toMatchObject({
      flexGrow: 0,
      flexShrink: 0,
    });
    expect(StyleSheet.flatten(r.get('seg.shared').props['style']).width).toBeUndefined();
    const label = r.container.queryAll((n) => n.type === 'Text' && n.props['children'] === 'Toko');
    expect(label).toHaveLength(1);
    expect(label[0]!.props['onLayout']).toBeTypeOf('function');
  });

  test('picking never changes the label: same weight, same room', () => {
    const draw = (value: string) =>
      render(
        <SegmentedControl
          testID="seg"
          options={[
            { value: 'self', label: 'Saya' },
            { value: 'shared', label: 'HP toko' },
          ]}
          value={value}
          onChange={() => undefined}
        />,
      );
    const look = (value: string) => {
      const r = draw(value);
      const label = r.container.queryAll(
        (n) => n.type === 'Text' && n.props['children'] === 'Saya',
      )[0]!;
      // Everything but the colour: the picked label is tinted, nothing else may differ.
      const shape: Record<string, unknown> = { ...StyleSheet.flatten(label.props['style']) };
      delete shape['color'];
      return { shape, parts: r.get('seg.self').children.length };
    };
    expect(look('self')).toEqual(look('shared'));
  });
});

describe('gridColumns', () => {
  test('puts as many to a row as fit, then evens the rows out', () => {
    expect(gridColumns(328, 80, 3, touch.gap)).toBe(3);
    expect(gridColumns(328, 190, 3, touch.gap)).toBe(1);
    // Four fit a row of five: 3 + 2 rather than 4 + 1.
    expect(gridColumns(328, 70, 5, touch.gap)).toBe(3);
    // Ten where three fit a row: two columns of five, not 3 + 3 + 3 + 1.
    expect(gridColumns(328, 100, 10, touch.gap)).toBe(2);
    // Three where two fit a row: one per row, not 2 + 1.
    expect(gridColumns(328, 150, 3, touch.gap)).toBe(1);
    // Seven where two fit a row: two columns, never a column of seven full-width cells.
    expect(gridColumns(275, 110, 7, 8)).toBe(2);
  });

  test('a set that would stack shares one row when its labels break into two lines', () => {
    const label = (...words: number[]) => ({ words, space: 5 });
    // 3 across leaves 104 a cell, 76 inside with 28 of padding and outline.
    expect(pickColumns(328, 120, [label(50, 65), label(40), label(30)], 28, 3)).toBe(3);
    // A label that needs three lines there still stacks.
    expect(pickColumns(328, 160, [label(50, 50, 50), label(40), label(30)], 28, 3)).toBe(1);
    // Short of twice the cell, yet its breaks need three lines ("Uang / pribadi / pemilik").
    expect(pickColumns(328, 140, [label(40, 55, 40), label(40), label(30)], 28, 3)).toBe(1);
    // Checkbox sets measure no words: they stack.
    expect(pickColumns(328, 160, null, 28, 3)).toBe(1);
    // Four that would share two rows with wrapped labels stack instead, one on each line.
    expect(pickColumns(328, 170, [label(80, 80), label(40), label(30), label(30)], 28, 4)).toBe(1);
  });
});

describe('SegmentedControl inline', () => {
  // Beside a label each pill keeps its text's width: squeezed, "Tidak dicek" showed as "Tidak".
  test('lays the options in one row whose pills never shrink, and leaves labels uncut', () => {
    const r = render(
      <SegmentedControl
        testID="seg"
        layout="inline"
        size="compact"
        options={[{ value: 'not_checked', label: 'Tidak dicek' }]}
        value="not_checked"
        onChange={vi.fn()}
      />,
    );
    expect(StyleSheet.flatten(r.get('seg').props['style'])).toMatchObject({ flexShrink: 0 });
    expect(StyleSheet.flatten(r.get('seg.not_checked').props['style'])).toMatchObject({
      flexShrink: 0,
    });
    const [label] = r.get('seg.not_checked').queryAll((n) => n.type === 'Text');
    expect(label?.props['numberOfLines']).toBeUndefined();
  });
});

describe('ListRow as a choice', () => {
  // The enrolment store list showed no chosen state at all (first Android QA run).
  test('the chosen row is a checked radio with a check mark; the others are not', () => {
    const chosen = render(
      <ListRow testID="r" primaryText="Toko Utama" onPress={vi.fn()} selected />,
    );
    expect(chosen.get('r').props['accessibilityRole']).toBe('radio');
    expect(chosen.get('r').props['accessibilityState']).toEqual({ checked: true, selected: true });
    expect(chosen.query('r.check')).not.toBeNull();

    const other = render(
      <ListRow testID="r" primaryText="Toko Kota" onPress={vi.fn()} selected={false} />,
    );
    expect(other.get('r').props['accessibilityState']).toEqual({ checked: false, selected: false });
    expect(other.query('r.check')).toBeNull();
  });

  test('a plain tappable row stays a button', () => {
    const r = render(<ListRow testID="r" primaryText="x" onPress={vi.fn()} />);
    expect(r.get('r').props['accessibilityRole']).toBe('button');
    expect(r.get('r').props['accessibilityState']).toBeUndefined();
  });
});

describe('ToggleChip', () => {
  test('a selected chip is checked and carries a check icon; pressing toggles', () => {
    const onToggle = vi.fn();
    const off = render(
      <ToggleChip testID="c" label="Casing" selected={false} onToggle={onToggle} />,
    );
    expect(off.get('c').props['accessibilityState']).toEqual({ checked: false });
    fire(off.get('c'), 'onPress');
    expect(onToggle).toHaveBeenCalledTimes(1);

    const on = render(<ToggleChip testID="c" label="Casing" selected onToggle={onToggle} />);
    expect(on.get('c').props['accessibilityState']).toEqual({ checked: true });
    expect(on.query('c.check')).not.toBeNull();
    expect(off.query('c.check')).toBeNull();
  });

  test('keeps its width when toggled: the check takes room the label is padded with', () => {
    const style = (selected: boolean) =>
      StyleSheet.flatten(
        render(<ToggleChip testID="c" label="Casing" selected={selected} onToggle={vi.fn()} />).get(
          'c',
        ).props['style'],
      ) as { paddingHorizontal: number; gap: number };
    const off = style(false);
    const on = style(true);
    expect(2 * off.paddingHorizontal).toBe(2 * on.paddingHorizontal + size.iconChip + on.gap);
  });
});

describe('StepHeader', () => {
  test('shows the step count as text, not just the bar', () => {
    const r = render(
      <StepHeader
        testID="s"
        step={2}
        total={6}
        progressLabel="Langkah 2 dari 6"
        title="Perangkat"
      />,
    );
    expect(textsIn(r.get('s.progress'))).toEqual(['Langkah 2 dari 6']);
    expect(textsIn(r.get('s.title'))).toEqual(['Perangkat']);
  });
});

describe('PhotoSlot', () => {
  test('an empty slot is a labelled capture target; a filled one shows done', () => {
    const onPress = vi.fn();
    const empty = render(
      <PhotoSlot
        testID="p"
        label="Depan"
        image={null}
        actionLabel="Ambil foto"
        onPress={onPress}
      />,
    );
    expect(empty.get('p.press').props['accessibilityLabel']).toBe('Depan. Ambil foto');
    expect(empty.query('p.done')).toBeNull();
    fire(empty.get('p.press'), 'onPress');
    expect(onPress).toHaveBeenCalledTimes(1);

    const filled = render(<PhotoSlot testID="p" label="Depan" image={<></>} actionLabel="Ulang" />);
    expect(filled.query('p.done')).not.toBeNull();
    expect(filled.query('p.press')).toBeNull();
  });
});

describe('ListRow as a checkbox', () => {
  test('announces a combinable choice as a checkbox and shows a tick box, filled only when ticked', () => {
    const onPress = vi.fn();
    const r = render(
      <>
        <ListRow testID="on" primaryText="Kasir" checked onPress={onPress} />
        <ListRow testID="off" primaryText="Teknisi" checked={false} onPress={onPress} />
      </>,
    );
    expect(r.get('on').props['accessibilityRole']).toBe('checkbox');
    expect(r.get('on').props['accessibilityState']).toEqual({ checked: true });
    expect(r.get('off').props['accessibilityState']).toEqual({ checked: false });
    // Both rows draw the box (the choice never rides on colour alone); only the ticked one has a tick.
    expect(r.query('on.box')).not.toBeNull();
    expect(r.query('off.box')).not.toBeNull();
    expect(r.get('on.box').children.length).toBe(1);
    expect(r.get('off.box').children.length).toBe(0);
    fire(r.get('off'), 'onPress');
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('PatternLock', () => {
  test('shows a pattern read-only: drawn dots carry their order, and it is read out as steps', () => {
    const r = render(<PatternLock value="1475" accessibilityLabel="Pola" testID="lock" />);
    expect(r.get('lock').props['accessibilityLabel']).toBe('Pola: 1-4-7-5');
    expect(textsIn(r.get('lock.dot.1'))).toEqual(['1']);
    expect(textsIn(r.get('lock.dot.4'))).toEqual(['2']);
    expect(textsIn(r.get('lock.dot.5'))).toEqual(['4']);
    expect(textsIn(r.get('lock.dot.9'))).toEqual([]);
  });
});

describe('QuantityStepper', () => {
  const stepper = (value: number, onChange: (n: number) => void) => (
    <QuantityStepper
      testID="qty"
      label="Jumlah"
      value={value}
      onChange={onChange}
      min={1}
      max={10}
      decreaseLabel="Kurangi"
      increaseLabel="Tambah"
      limitLabel={(limit, kind) =>
        `${kind === 'most' ? 'Paling banyak' : 'Paling sedikit'} ${limit}.`
      }
    />
  );

  test('the buttons step within the limits and stop at them', () => {
    const onChange = vi.fn();
    const r = render(stepper(1, onChange));
    expect(r.get('qty.decrease').props['accessibilityState']).toEqual({ disabled: true });
    fire(r.get('qty.increase'), 'onPress');
    expect(onChange).toHaveBeenLastCalledWith(2);
  });

  // Regression: typing "0" with the value already at the minimum left "0" in the box while the
  // value stayed 1, so a take read 0 and recorded 1.
  test('a typed number out of range shows the nearest allowed one', () => {
    const onChange = vi.fn();
    const r = render(stepper(1, onChange));
    fire(r.get('qty.input'), 'onChangeText', '0');
    expect(r.get('qty.input').props['value']).toBe('1');
    expect(onChange).toHaveBeenLastCalledWith(1);
    fire(r.get('qty.input'), 'onChangeText', '99');
    expect(r.get('qty.input').props['value']).toBe('10');
    expect(onChange).toHaveBeenLastCalledWith(10);
  });

  // Regression: leaving the emptied field set the minimum, just before the tap on "Simpan
  // penjualan" that left it landed: 1 was saved under a total for 12.
  test('emptied and left, it shows the count it still has and changes nothing', () => {
    const onChange = vi.fn();
    const r = render(stepper(5, onChange));
    fire(r.get('qty.input'), 'onChangeText', '');
    expect(r.get('qty.input').props['value']).toBe('');
    fire(r.get('qty.input'), 'onBlur');
    expect(r.get('qty.input').props['value']).toBe('5');
    expect(onChange).not.toHaveBeenCalled();
  });

  test('a typed number that was changed says so, until the count changes again', () => {
    const r = render(stepper(1, vi.fn()));
    fire(r.get('qty.input'), 'onChangeText', '5');
    expect(r.query('qty.limited')).toBeNull();
    fire(r.get('qty.input'), 'onChangeText', '55');
    expect(textsIn(r.get('qty.limited'))).toEqual(['Paling banyak 10.']);
    fire(r.get('qty.input'), 'onChangeText', '0');
    expect(textsIn(r.get('qty.limited'))).toEqual(['Paling sedikit 1.']);
    fire(r.get('qty.increase'), 'onPress');
    expect(r.query('qty.limited')).toBeNull();
  });
});

describe('ChoiceChips', () => {
  const chips = (
    value: readonly string[],
    onChange: (v: readonly string[]) => void,
    multiple = false,
  ) => (
    <ChoiceChips
      testID="cc"
      label="Kualitas"
      options={['Original', 'OEM', 'KW']}
      value={value}
      onChange={onChange}
      multiple={multiple}
      addLabel="Lainnya"
    />
  );

  test('one value: a tap picks it in place of the last, a second tap clears it', () => {
    const onChange = vi.fn();
    const r = render(chips(['OEM'], onChange));
    fire(r.get('cc.option.kw'), 'onPress');
    expect(onChange).toHaveBeenLastCalledWith(['KW']);
    fire(r.get('cc.option.oem'), 'onPress');
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  test('several values add up, and the picked ones lead the row', () => {
    const onChange = vi.fn();
    const r = render(chips(['KW'], onChange, true));
    expect(textsIn(r.get('cc.chips'))).toStrictEqual(['KW', 'Original', 'OEM', 'Lainnya']);
    fire(r.get('cc.option.original'), 'onPress');
    expect(onChange).toHaveBeenLastCalledWith(['KW', 'Original']);
  });

  test('a typed value is added once, matching a listed one whatever its case', () => {
    const onChange = vi.fn();
    const r = render(chips([], onChange, true));
    fire(r.get('cc.add'), 'onPress');
    fire(r.get('cc.field.field'), 'onChangeText', 'oem');
    fire(r.get('cc.field.field'), 'onSubmitEditing');
    expect(onChange).toHaveBeenLastCalledWith(['OEM']);
    fire(r.get('cc.field.field'), 'onChangeText', 'Copotan');
    fire(r.get('cc.field.field'), 'onSubmitEditing');
    expect(onChange).toHaveBeenLastCalledWith(['Copotan']);
  });
});
