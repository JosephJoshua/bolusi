import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  EditableGrid,
  matchSuggestions,
  type GridColumn,
  type GridRow,
  type GridSuggestion,
} from './EditableGrid.js';
import { TooltipProvider } from './Tooltip.js';

const COLUMNS: GridColumn[] = [
  { id: 'q', label: 'Kualitas', width: 120, suggestions: ['Original', 'OEM', 'KW'] },
  {
    id: 'x',
    label: 'Tambahan',
    width: 160,
    multiple: true,
    suggestions: ['+ frame', '+ backdoor'],
  },
  { id: 'stock', label: 'Stok', width: 80, numeric: true },
];

let n = 0;
const newRow = (): GridRow => ({ id: `row${String((n += 1))}`, cells: {} });

function Harness({
  onRows,
  columns = COLUMNS,
}: {
  readonly onRows?: (rows: readonly GridRow[]) => void;
  readonly columns?: readonly GridColumn[];
}) {
  const [rows, setRows] = useState<readonly GridRow[]>(() => [newRow()]);
  return (
    <TooltipProvider>
      <EditableGrid
        columns={columns}
        rows={rows}
        onChange={(next) => {
          setRows(next);
          onRows?.(next);
        }}
        newRow={newRow}
        labels={{
          row: (r) => `Baris ${String(r)}`,
          deleteRow: 'Hapus baris',
          where: (r, c) => `Baris ${String(r)}, ${c}`,
        }}
        label="Barang"
        testId="g"
      />
    </TooltipProvider>
  );
}

const body = (): HTMLElement => screen.getByTestId('g.body');
const cell = (r: number, id: string): HTMLElement =>
  screen.getByTestId(`g.cell.${String(r)}.${id}`);
const key = (k: string, init: Record<string, unknown> = {}): void => {
  fireEvent.keyDown(document.activeElement ?? body(), { key: k, ...init });
};

describe('EditableGrid', () => {
  beforeAll(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      },
    );
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(900);
  });
  afterEach(cleanup);

  it('types over a cell, commits with Enter and keeps a spare row at the end', () => {
    let latest: readonly GridRow[] = [];
    render(<Harness onRows={(rows) => (latest = rows)} />);
    body().focus();
    key('K');
    const input = screen.getByTestId('g.input') as HTMLInputElement;
    expect(input.value).toBe('K');
    fireEvent.change(input, { target: { value: 'KW' } });
    key('Enter');
    expect(latest.map((r) => r.cells)).toEqual([{ q: 'KW' }, {}]);
    expect(cell(0, 'q').textContent).toBe('KW');
    // Enter moved down to the new spare row.
    expect(cell(1, 'q').getAttribute('aria-selected')).toBe('true');
  });

  it('takes a suggestion with Enter, and completes a list item by item', () => {
    let latest: readonly GridRow[] = [];
    render(<Harness onRows={(rows) => (latest = rows)} />);
    body().focus();
    key('o');
    expect(screen.getByTestId('g.suggestions').textContent).toContain('Original');
    key('Enter');
    expect(latest[0]!.cells['q']).toBe('Original');

    fireEvent.mouseDown(cell(0, 'x'), { button: 0 });
    key('+');
    key('Enter');
    const input = screen.getByTestId('g.input') as HTMLInputElement;
    expect(input.value).toBe('+ frame, ');
    fireEvent.change(input, { target: { value: '+ frame, +' } });
    expect(screen.getByTestId('g.suggestions').textContent).toBe('+ backdoor');
    key('Enter');
    key('Tab');
    expect(latest[0]!.cells['x']).toBe('+ frame, + backdoor');
  });

  it('keeps text that already is a whole value, with longer ones still on offer', () => {
    let latest: readonly GridRow[] = [];
    const columns = [{ id: 'q', label: 'Kualitas', width: 120, suggestions: ['KW', 'KW Super'] }];
    render(<Harness columns={columns} onRows={(rows) => (latest = rows)} />);
    body().focus();
    key('k');
    fireEvent.change(screen.getByTestId('g.input'), { target: { value: 'KW' } });
    expect(screen.getByTestId('g.suggestions').textContent).toBe('KW Super');
    key('Enter');
    expect(latest[0]!.cells['q']).toBe('KW');

    fireEvent.mouseDown(cell(0, 'q'), { button: 0 });
    key('k');
    fireEvent.change(screen.getByTestId('g.input'), { target: { value: 'KW' } });
    key('ArrowUp');
    key('Enter');
    expect(latest[0]!.cells['q']).toBe('KW Super');
  });

  it('shows every choice of a cell at a click, before anything is typed', () => {
    let latest: readonly GridRow[] = [];
    render(<Harness onRows={(rows) => (latest = rows)} />);
    const click = (at: HTMLElement): void => {
      fireEvent.mouseDown(at, { button: 0 });
      fireEvent.click(at);
    };
    const offered = (): (string | null)[] =>
      screen.queryAllByRole('option').map((option) => option.textContent);
    click(cell(0, 'q'));
    expect(offered()).toEqual(['Original', 'OEM', 'KW']);
    fireEvent.mouseDown(screen.getByText('OEM'));
    expect(latest[0]!.cells['q']).toBe('OEM');

    // Opened again it still offers them all, the one it holds marked and kept by Enter.
    click(cell(0, 'q'));
    expect(offered()).toEqual(['Original', 'OEM', 'KW']);
    expect(screen.getByRole('option', { selected: true }).textContent).toBe('OEM');
    key('ArrowDown');
    key('Enter');
    expect(latest[0]!.cells['q']).toBe('KW');

    // A list takes one after another.
    click(cell(0, 'x'));
    fireEvent.mouseDown(screen.getByText('+ backdoor'));
    expect(offered()).toEqual(['+ frame']);
    key('Enter');
    expect(latest[0]!.cells['x']).toBe('+ backdoor');
    click(cell(0, 'x'));
    expect(offered()).toEqual(['+ frame']);
    key('Escape');
    expect(screen.queryByTestId('g.input')).toBeNull();
    expect(latest[0]!.cells['x']).toBe('+ backdoor');
  });

  it('offers the empty choice first, and picking it empties the cell', () => {
    let latest: readonly GridRow[] = [];
    const columns = [
      { id: 'q', label: 'Kualitas', width: 120, suggestions: ['OEM', 'KW'], emptyChoice: 'Semua' },
    ];
    render(<Harness columns={columns} onRows={(rows) => (latest = rows)} />);
    body().focus();
    key('k');
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['KW']);
    key('Enter');
    fireEvent.mouseDown(cell(0, 'q'), { button: 0 });
    fireEvent.click(cell(0, 'q'));
    fireEvent.mouseDown(screen.getByText('Semua'));
    expect(latest[0]!.cells['q']).toBe('');
  });

  it('opens the choices on Tab, and passing by changes nothing', () => {
    let latest: readonly GridRow[] = [];
    render(<Harness onRows={(rows) => (latest = rows)} />);
    body().focus();
    key('k');
    key('Tab');
    expect(latest[0]!.cells).toEqual({ q: 'KW' });
    expect(screen.getAllByRole('option')).toHaveLength(2);
    fireEvent.mouseMove(screen.getByText('+ frame'), { movementX: 4, movementY: 4 });
    key('Tab');
    expect(latest[0]!.cells).toEqual({ q: 'KW' });
    expect(screen.queryByTestId('g.input')).toBeNull();
    expect(cell(0, 'stock').getAttribute('aria-selected')).toBe('true');

    // Delete, Ctrl+Z and a paste do to the cell what they do anywhere on the sheet.
    key('Tab', { shiftKey: true });
    key('Tab', { shiftKey: true });
    expect((screen.getByTestId('g.input') as HTMLInputElement).value).toBe('KW');
    fireEvent.paste(screen.getByTestId('g.input'), { clipboardData: { getData: () => 'OEM' } });
    expect(latest[0]!.cells['q']).toBe('OEM');
    fireEvent.mouseDown(cell(0, 'q'), { button: 0 });
    fireEvent.click(cell(0, 'q'));
    key('z', { ctrlKey: true });
    expect(latest[0]!.cells['q']).toBe('KW');
    fireEvent.click(cell(0, 'q'));
    key('Delete');
    key('Enter');
    expect(latest[0]!.cells['q']).toBe('');
  });

  it('offers what a column looks up, and never takes an answer to an earlier text', async () => {
    let latest: readonly GridRow[] = [];
    const answers = new Map<string, (found: readonly GridSuggestion[]) => void>();
    const columns: GridColumn[] = [
      {
        id: 'hp',
        label: 'HP',
        width: 200,
        multiple: true,
        suggest: (typed) => new Promise((resolve) => answers.set(typed, resolve)),
      },
    ];
    render(<Harness columns={columns} onRows={(rows) => (latest = rows)} />);
    body().focus();
    key('a');
    const type = (value: string): void => {
      fireEvent.change(screen.getByTestId('g.input'), { target: { value } });
    };
    type('a5');
    answers.get('a5')!([{ value: 'Samsung Galaxy A5' }]);
    expect((await screen.findByTestId('g.suggestions')).textContent).toBe('Samsung Galaxy A5');
    key('Enter');
    expect((screen.getByTestId('g.input') as HTMLInputElement).value).toBe('Samsung Galaxy A5, ');

    type('Samsung Galaxy A5, a1');
    answers.get('a1')!([{ value: 'Samsung Galaxy A1' }]);
    await screen.findByTestId('g.suggestions');
    // The A15 is typed and entered before its own answer is there: it stays as typed.
    type('Samsung Galaxy A5, a15');
    key('Enter');
    expect(latest[0]!.cells['hp']).toBe('Samsung Galaxy A5, a15');

    // One only close to the text is taken once the arrows pick it, not by Enter alone.
    for (const [picks, held] of [
      [false, 'tab'],
      [true, 'Galaxy Tab A9'],
    ] as const) {
      fireEvent.mouseDown(cell(0, 'hp'), { button: 0 });
      key('t');
      type('tab');
      answers.get('tab')!([{ value: 'Galaxy Tab A9', close: true }]);
      await screen.findByTestId('g.suggestions');
      if (picks) key('ArrowDown');
      key('Enter');
      if (picks) key('Enter');
      expect(latest[0]!.cells['hp']).toBe(held);
    }
  });

  it('pastes a block from Excel across cells and undoes it with Ctrl+Z', () => {
    let latest: readonly GridRow[] = [];
    render(<Harness onRows={(rows) => (latest = rows)} />);
    body().focus();
    fireEvent.paste(body(), {
      clipboardData: { getData: () => 'OEM\t+ frame\t2\r\nKW\t\t5\r\n' },
    });
    expect(latest.map((r) => r.cells)).toEqual([
      { q: 'OEM', x: '+ frame', stock: '2' },
      { q: 'KW', x: '', stock: '5' },
      {},
    ]);
    key('z', { ctrlKey: true });
    expect(latest.map((r) => r.cells)).toEqual([{}]);
    key('y', { ctrlKey: true });
    expect(latest).toHaveLength(3);
  });

  it('copies the selected block as Excel reads it, and Delete clears it', () => {
    let latest: readonly GridRow[] = [];
    render(<Harness onRows={(rows) => (latest = rows)} />);
    body().focus();
    fireEvent.paste(body(), { clipboardData: { getData: () => 'OEM\ta\nKW\tb' } });
    fireEvent.mouseDown(cell(0, 'q'), { button: 0 });
    fireEvent.mouseDown(cell(1, 'x'), { button: 0, shiftKey: true });
    let copied = '';
    fireEvent.copy(body(), {
      clipboardData: { setData: (_type: string, text: string) => (copied = text) },
    });
    expect(copied).toBe('OEM\ta\nKW\tb');
    key('Delete');
    // Emptied rows at the end fold into the one spare row.
    expect(latest.map((r) => r.cells)).toEqual([{ q: '', x: '' }]);
  });

  it('deletes the selected row with Ctrl+−', () => {
    let latest: readonly GridRow[] = [];
    render(<Harness onRows={(rows) => (latest = rows)} />);
    body().focus();
    fireEvent.paste(body(), { clipboardData: { getData: () => 'OEM\nKW' } });
    fireEvent.mouseDown(cell(0, 'q'), { button: 0 });
    key('-', { ctrlKey: true });
    expect(latest.map((r) => r.cells['q'])).toEqual(['KW', undefined]);
  });
});

describe('matchSuggestions', () => {
  it('puts values that start with the text first, then those containing it', () => {
    expect(matchSuggestions(['KW Super', 'Original', 'OEM', 'Copy KW'], 'kw', false)).toEqual([
      'KW Super',
      'Copy KW',
    ]);
  });

  it('completes the last list item and leaves out the ones already there', () => {
    expect(matchSuggestions(['+ frame', '+ backdoor'], '+ frame, +', true)).toEqual(['+ backdoor']);
    expect(matchSuggestions(['+ frame'], '+ frame, ', true)).toEqual([]);
  });
});
