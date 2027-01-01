import { cleanup, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { Package, ShoppingCart, Wrench } from 'lucide-react';

import { AppShell, PageHeader, Sidebar, type NavGroup, type NavItem } from './Shell.js';
import { TooltipProvider } from './Tooltip.js';

function header(onBack: () => void, crumb = vi.fn()) {
  return render(
    <TooltipProvider>
      <PageHeader
        title="Terima HP"
        trail={[{ key: 'repair', label: 'Servisan', onSelect: crumb }]}
        trailLabel="Lokasi halaman"
        onBack={onBack}
        backLabel="Kembali"
      />
    </TooltipProvider>,
  );
}

afterEach(cleanup);

describe('AppShell', () => {
  test('the second click of a double click never presses a button the first one brought up', () => {
    const approve = vi.fn();
    function Page(): React.JSX.Element {
      const [open, setOpen] = useState(false);
      return open ? (
        <button onClick={approve}>Setujui</button>
      ) : (
        <div onClick={() => setOpen(true)}>Janji Maria</div>
      );
    }
    const r = render(
      <AppShell sidebar={null}>
        <Page />
      </AppShell>,
    );
    fireEvent.click(r.getByText('Janji Maria'), { detail: 1 });
    fireEvent.click(r.getByText('Setujui'), { detail: 2 });
    expect(approve).not.toHaveBeenCalled();
    fireEvent.click(r.getByText('Setujui'), { detail: 1 });
    fireEvent.click(r.getByText('Setujui'), { detail: 2 });
    expect(approve).toHaveBeenCalledTimes(2);
  });
});

describe('a place named after its first section', () => {
  const section = (key: string, label: string, active: boolean): NavItem => ({
    key,
    label,
    icon: Wrench,
    active,
    onSelect: vi.fn(),
  });
  const shown = (active: string) =>
    render(
      <TooltipProvider>
        <Sidebar
          label="Menu"
          nav={[
            {
              key: 'repairPlace',
              label: 'Servisan',
              icon: Wrench,
              items: [
                section('repair', 'Servisan', active === 'repair'),
                section('prices', 'Daftar harga', active === 'prices'),
              ],
            },
          ]}
        />
      </TooltipProvider>,
    );

  test('says its name once, on the row that opens it', () => {
    const r = shown('repair');
    expect(r.getAllByText('Servisan')).toHaveLength(1);
    expect(r.getByTestId('nav.repair').getAttribute('aria-current')).toBe('page');
  });

  test('keeps that row over its other sections, unmarked', () => {
    const r = shown('prices');
    expect(r.getByTestId('nav.repair').getAttribute('aria-current')).toBeNull();
    expect(r.getByTestId('nav.prices').getAttribute('aria-current')).toBe('page');
  });
});

describe('PageHeader', () => {
  test('names the way to the page, each level a link back to it', () => {
    const crumb = vi.fn();
    const r = header(vi.fn(), crumb);
    expect(r.getByRole('navigation', { name: 'Lokasi halaman' }).textContent).toBe('Servisan');
    expect(r.getByRole('heading', { level: 1 }).textContent).toBe('Terima HP');
    fireEvent.click(r.getByTestId('page.crumb.repair'));
    expect(crumb).toHaveBeenCalledTimes(1);
  });

  test('a level that is no page of its own is named, not linked', () => {
    const r = render(
      <PageHeader title="Stok" trail={[{ key: 'items', label: 'Barang' }]} trailLabel="Lokasi" />,
    );
    expect(r.getByTestId('page.crumb.items').tagName).toBe('SPAN');
  });

  test('the back arrow, Alt+Left and the mouse back button all go back', () => {
    const onBack = vi.fn();
    const r = header(onBack);
    fireEvent.click(r.getByTestId('page.back'));
    fireEvent.keyDown(window, { key: 'ArrowLeft', altKey: true });
    fireEvent.mouseDown(window, { button: 3 });
    fireEvent.mouseUp(window, { button: 3 });
    expect(onBack).toHaveBeenCalledTimes(3);
    // A plain arrow key moves the caret, and other mouse buttons do nothing.
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    fireEvent.mouseUp(window, { button: 0 });
    expect(onBack).toHaveBeenCalledTimes(3);
  });

  test('a dialog over the page keeps back to itself', () => {
    const onBack = vi.fn();
    header(onBack);
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.append(dialog);
    try {
      fireEvent.keyDown(window, { key: 'ArrowLeft', altKey: true });
      fireEvent.mouseUp(window, { button: 3 });
      expect(onBack).not.toHaveBeenCalled();
    } finally {
      dialog.remove();
    }
  });
});

describe('Sidebar', () => {
  function places(active: string, select: (key: string) => void = vi.fn()): (NavItem | NavGroup)[] {
    const item = (key: string, label: string, icon = Package): NavItem => ({
      key,
      label,
      icon,
      active: active === key,
      onSelect: () => select(key),
    });
    return [
      item('repair', 'Servisan', Wrench),
      {
        key: 'items',
        label: 'Barang',
        icon: Package,
        items: [item('parts', 'Stok'), item('purchasing', 'Belanja', ShoppingCart)],
      },
    ];
  }

  test('a place not on show is one row that opens its first section', () => {
    const select = vi.fn();
    const r = render(
      <TooltipProvider>
        <Sidebar label="Menu" nav={places('repair', select)} />
      </TooltipProvider>,
    );
    const row = r.getByTestId('nav.parts');
    expect(row.textContent).toBe('Barang');
    expect(row.getAttribute('aria-expanded')).toBe('false');
    expect(r.queryByTestId('nav.purchasing')).toBeNull();
    fireEvent.click(row);
    expect(select).toHaveBeenCalledWith('parts');
  });

  test('a place opened with Enter keeps the keyboard, on the section now open', () => {
    function Shell(): React.JSX.Element {
      const [active, setActive] = useState('repair');
      return <Sidebar label="Menu" nav={places(active, setActive)} />;
    }
    const r = render(
      <TooltipProvider>
        <Shell />
      </TooltipProvider>,
    );
    r.getByTestId('nav.parts').focus();
    fireEvent.click(r.getByTestId('nav.parts'));
    expect(document.activeElement).toBe(r.getByTestId('nav.parts'));
    expect(document.activeElement?.getAttribute('aria-current')).toBe('page');
  });

  test('the place on show unfolds its sections under its name', () => {
    const r = render(
      <TooltipProvider>
        <Sidebar label="Menu" nav={places('purchasing')} />
      </TooltipProvider>,
    );
    expect(r.getByRole('group', { name: 'Barang' })).toBeTruthy();
    expect(r.getByTestId('nav.parts').textContent).toBe('Stok');
    expect(r.getByTestId('nav.purchasing').getAttribute('aria-current')).toBe('page');
  });
});

describe('Sidebar place keys', () => {
  test('Alt+1 to Alt+9 open the places in their listed order, never over a dialog', () => {
    const sell = vi.fn();
    const stock = vi.fn();
    const repair = vi.fn();
    const nav: (NavItem | NavGroup)[] = [
      { key: 'sell', label: 'Jual', icon: ShoppingCart, active: false, onSelect: sell },
      {
        key: 'items',
        label: 'Barang',
        items: [
          { key: 'stock', label: 'Stok', icon: Package, active: false, onSelect: stock },
          { key: 'buy', label: 'Belanja', icon: Package, active: false, onSelect: vi.fn() },
        ],
      },
      { key: 'repair', label: 'Servisan', icon: Wrench, active: true, onSelect: repair },
    ];
    render(
      <TooltipProvider>
        <Sidebar nav={nav} label="Menu" />
      </TooltipProvider>,
    );
    fireEvent.keyDown(window, { code: 'Digit1', key: '1', altKey: true });
    fireEvent.keyDown(window, { code: 'Digit2', key: '2', altKey: true });
    expect(sell).toHaveBeenCalledTimes(1);
    // A place with sections opens its first.
    expect(stock).toHaveBeenCalledTimes(1);
    // Without Alt the digit is typed, and a key past the last place does nothing.
    fireEvent.keyDown(window, { code: 'Digit3', key: '3' });
    fireEvent.keyDown(window, { code: 'Digit4', key: '4', altKey: true });
    expect(repair).not.toHaveBeenCalled();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.append(dialog);
    fireEvent.keyDown(window, { code: 'Digit3', key: '3', altKey: true });
    dialog.remove();
    expect(repair).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { code: 'Digit3', key: '3', altKey: true });
    expect(repair).toHaveBeenCalledTimes(1);
  });
});
