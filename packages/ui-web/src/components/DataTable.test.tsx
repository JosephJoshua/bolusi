import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { initI18n, t } from '@bolusi/i18n';
import { setDataArriving } from '@bolusi/ui/arrival';
import { markFresh } from '@bolusi/ui/fresh';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { DataTable, fitTracks, foldColumns, type ColumnDef } from './DataTable.js';

describe('fitTracks', () => {
  const tracks = ['96px', 'minmax(140px, 1fr)', 'minmax(160px, 2fr)', '116px'];
  // Minimums 512 + 3 gaps of 12 + 48 padding = 596.

  it('shares the room by fr while there is little of it', () => {
    // 90 px of room: 30 to the 1fr column, 60 to the 2fr one.
    expect(fitTracks(tracks, 686)).toBe('96px minmax(140px, 170px) minmax(160px, 220px) 116px');
  });

  it('stops growing a column at its cap and leaves the rest after the last column', () => {
    // A 1920 px screen: each grows 80 px per fr and no more, so the facts stay together.
    expect(fitTracks(tracks, 1920)).toBe('96px minmax(140px, 220px) minmax(160px, 320px) 116px');
  });

  it('gives a little left over to the columns too, so the last one ends at the edge', () => {
    // 300 px of room, 60 past the caps: under a quarter of the table, so none is left.
    expect(fitTracks(tracks, 896)).toBe('96px minmax(140px, 240px) minmax(160px, 360px) 116px');
  });

  it('keeps the tracks as given before the table is measured, and leaves auto columns alone', () => {
    expect(fitTracks(tracks, 0)).toBe(tracks.join(' '));
    expect(fitTracks(['minmax(140px, auto)', '1fr'], 1000)).toBe(
      'minmax(140px, auto) minmax(0px, 80px)',
    );
  });
});

describe('foldColumns', () => {
  const columns = [
    { id: 'number', track: '96px' },
    { id: 'customer', track: 'minmax(140px, 1fr)' },
    { id: 'device', track: 'minmax(160px, 2fr)', fold: 3 },
    { id: 'technician', track: 'minmax(140px, 1fr)', fold: 2 },
    { id: 'received', track: '104px', fold: 1 },
    { id: 'total', track: '116px' },
  ];
  // Minimums 756 + 5 gaps of 12 + 48 padding = 864.

  it('keeps every column when they fit', () => {
    expect(foldColumns(columns, 864)).toEqual([]);
  });

  it('folds the lowest-ranked columns first, only as many as needed', () => {
    expect(foldColumns(columns, 863)).toEqual(['received']);
    expect(foldColumns(columns, 747)).toEqual(['received', 'technician']);
    expect(foldColumns(columns, 500)).toEqual(['received', 'technician', 'device']);
  });

  it('never folds a column without a rank, however narrow', () => {
    expect(foldColumns(columns, 100)).toEqual(['received', 'technician', 'device']);
  });

  it('folds columns that share a level together', () => {
    const parts = [
      { id: 'name', track: 'minmax(200px, 2fr)' },
      { id: 'salary', track: '120px', fold: 2 },
      { id: 'commission', track: '120px', fold: 2 },
      { id: 'kasbon', track: '120px', fold: 1 },
      { id: 'total', track: '120px' },
    ];
    expect(foldColumns(parts, 2000)).toEqual([]);
    expect(foldColumns(parts, 700)).toEqual(['kasbon']);
    expect(foldColumns(parts, 500)).toEqual(['kasbon', 'salary', 'commission']);
  });

  it('folds nothing before the width is known', () => {
    expect(foldColumns(columns, 0)).toEqual([]);
  });
});

interface Row {
  readonly id: string;
  readonly name: string;
}

const ROWS: Row[] = [
  { id: 'a', name: 'Alpha' },
  { id: 'b', name: 'Bravo' },
  { id: 'c', name: 'Charlie' },
];
const COLUMNS: ColumnDef<Row, unknown>[] = [
  { id: 'name', accessorFn: (row) => row.name, header: 'Name', meta: { track: '1fr' } },
];

describe('DataTable keyboard', () => {
  beforeAll(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      },
    );
    // jsdom has no layout: give the scroll area a height so the virtual rows render.
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800);
  });
  afterEach(cleanup);

  it('moves the selection with the arrows and opens the row with Enter', () => {
    const onSelect = vi.fn();
    const onActivate = vi.fn();
    const { rerender } = render(
      <DataTable
        rows={ROWS}
        columns={COLUMNS}
        getRowId={(row) => row.id}
        selectedId="a"
        onSelect={onSelect}
        onActivate={onActivate}
        label="Rows"
        testId="t"
      />,
    );
    const body = screen.getAllByRole('rowgroup')[1]!;
    fireEvent.keyDown(body, { key: 'ArrowDown' });
    expect(onSelect).toHaveBeenLastCalledWith(ROWS[1]);
    fireEvent.keyDown(body, { key: 'End' });
    expect(onSelect).toHaveBeenLastCalledWith(ROWS[2]);

    rerender(
      <DataTable
        rows={ROWS}
        columns={COLUMNS}
        getRowId={(row) => row.id}
        selectedId="c"
        onSelect={onSelect}
        onActivate={onActivate}
        label="Rows"
        testId="t"
      />,
    );
    fireEvent.keyDown(body, { key: 'ArrowDown' });
    expect(onSelect).toHaveBeenLastCalledWith(ROWS[2]);
    fireEvent.keyDown(body, { key: 'Enter' });
    expect(onActivate).toHaveBeenCalledWith(ROWS[2]);
  });

  it('keeps a row its own height when a taller one above it leaves', () => {
    // Alpha takes three lines, the others one.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const height = this.textContent?.includes('Alpha') === true ? 120 : 40;
      return new DOMRect(0, 0, 800, height);
    });
    const list = (rows: Row[]) => (
      <DataTable
        rows={rows}
        columns={COLUMNS}
        getRowId={(row) => row.id}
        selectedId={null}
        onSelect={() => undefined}
        rowHeight={40}
        label="Rows"
        testId="t"
      />
    );
    const top = (id: string) => screen.getByTestId(`t.row.${id}`).style.transform;
    const { rerender } = render(list(ROWS));
    expect(top('b')).toBe('translateY(120px)');
    rerender(list([ROWS[1]!, ROWS[2]!]));
    expect(top('c')).toBe('translateY(40px)');
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockRestore();
  });

  it('activates on a single click and on Space when asked, never twice for a double click', () => {
    const onSelect = vi.fn();
    const onActivate = vi.fn();
    render(
      <DataTable
        rows={ROWS}
        columns={COLUMNS}
        getRowId={(row) => row.id}
        selectedId="a"
        onSelect={onSelect}
        onActivate={onActivate}
        activateOnClick
        label="Rows"
        testId="t"
      />,
    );
    fireEvent.click(screen.getByTestId('t.row.b'));
    expect(onSelect).toHaveBeenLastCalledWith(ROWS[1]);
    expect(onActivate).toHaveBeenLastCalledWith(ROWS[1]);
    // A real double click: two clicks, the second counted as such, then the double click.
    fireEvent.click(screen.getByTestId('t.row.c'), { detail: 1 });
    fireEvent.click(screen.getByTestId('t.row.c'), { detail: 2 });
    fireEvent.doubleClick(screen.getByTestId('t.row.c'), { detail: 2 });
    expect(onActivate).toHaveBeenCalledTimes(2);
    expect(onActivate).toHaveBeenLastCalledWith(ROWS[2]);
    fireEvent.keyDown(screen.getAllByRole('rowgroup')[1]!, { key: ' ' });
    expect(onActivate).toHaveBeenLastCalledWith(ROWS[0]);
  });

  it('only selects on a click otherwise, and Space does nothing', () => {
    const onActivate = vi.fn();
    render(
      <DataTable
        rows={ROWS}
        columns={COLUMNS}
        getRowId={(row) => row.id}
        selectedId="a"
        onSelect={() => undefined}
        onActivate={onActivate}
        label="Rows"
        testId="t"
      />,
    );
    fireEvent.click(screen.getByTestId('t.row.b'));
    fireEvent.keyDown(screen.getAllByRole('rowgroup')[1]!, { key: ' ' });
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('lets a row another device just changed glow, and only that row', () => {
    render(
      <DataTable
        rows={ROWS}
        columns={COLUMNS}
        getRowId={(row) => row.id}
        selectedId={null}
        onSelect={vi.fn()}
        label="Rows"
        testId="t"
      />,
    );
    const glowing = (): string[] =>
      [...document.querySelectorAll('[data-fresh]')].map((glow) =>
        glow.closest('[role="row"]')!.getAttribute('data-testid')!,
      );
    expect(glowing()).toEqual([]);
    act(() => markFresh('b', Date.now() + 5));
    expect(glowing()).toEqual(['t.row.b']);
  });

  it('selects a row on click', () => {
    const onSelect = vi.fn();
    render(
      <DataTable
        rows={ROWS}
        columns={COLUMNS}
        getRowId={(row) => row.id}
        selectedId={null}
        onSelect={onSelect}
        label="Rows"
        testId="t"
      />,
    );
    fireEvent.click(screen.getByTestId('t.row.b'));
    expect(onSelect).toHaveBeenCalledWith(ROWS[1]);
  });
});

describe('DataTable ticks', () => {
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
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800);
  });
  afterEach(cleanup);

  const Ticking = ({ onChange }: { readonly onChange: (ids: ReadonlySet<string>) => void }) => {
    const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
    return (
      <DataTable
        rows={ROWS}
        columns={COLUMNS}
        getRowId={(row) => row.id}
        label="Rows"
        testId="t"
        selectedId={null}
        onSelect={() => undefined}
        checks={{
          ids,
          onChange: (next) => {
            setIds(next);
            onChange(next);
          },
          rowLabel: (row) => `Pick ${row.name}`,
          allLabel: 'Pick all',
        }}
      />
    );
  };

  it('ticks a range with Shift, and every row from the header box', () => {
    const onChange = vi.fn<(ids: ReadonlySet<string>) => void>();
    render(<Ticking onChange={onChange} />);
    fireEvent.click(screen.getByTestId('t.check.a'));
    fireEvent.click(screen.getByTestId('t.check.c'), { shiftKey: true });
    expect([...onChange.mock.lastCall![0]].sort()).toEqual(['a', 'b', 'c']);
    // A Shift-click on a ticked row unticks the range back to it.
    fireEvent.click(screen.getByTestId('t.check.b'), { shiftKey: true });
    expect([...onChange.mock.lastCall![0]]).toEqual(['a']);
    fireEvent.click(screen.getByTestId('t.checkAll'));
    expect(onChange.mock.lastCall![0].size).toBe(3);
    fireEvent.click(screen.getByTestId('t.checkAll'));
    expect(onChange.mock.lastCall![0].size).toBe(0);
  });
});

describe("a new PC's first sync", () => {
  beforeAll(() => initI18n({ locale: 'id' }));
  afterEach(() => {
    cleanup();
    setDataArriving(false);
  });

  it('that never comes through is said in words, not loading rows without end', () => {
    setDataArriving(true);
    const table = (
      <DataTable
        rows={[]}
        columns={COLUMNS}
        getRowId={(row) => row.id}
        label="Rows"
        testId="t"
        selectedId={null}
        onSelect={() => undefined}
        empty="Kosong"
      />
    );
    const { container } = render(table);
    expect(container.querySelector('.animate-pulse')).not.toBeNull();
    act(() => setDataArriving(true, true));
    expect(container.querySelector('.animate-pulse')).toBeNull();
    expect(container.textContent).toContain(t('sync.firstSync.stalled'));
    expect(container.textContent).not.toContain('Kosong');
  });
});
