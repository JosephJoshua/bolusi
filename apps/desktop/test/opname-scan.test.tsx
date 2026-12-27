// A photographed count sheet on the PC: a row says it is saved only when its counts are what goes
// out, and a count the person settled stays with its part while the opname changes behind it.
import { initI18n } from '@bolusi/i18n';
import idCatalog from '@bolusi/modules/inventory/i18n/id.json';
import enCatalog from '@bolusi/modules/inventory/i18n/en.json';
import {
  InventoryRuntimeProvider,
  registerInventoryCatalog,
  SheetScanDialog,
  type InventoryRuntime,
} from '@bolusi/modules/inventory/desktop';
import type { ReadCountSheetRes } from '@bolusi/schemas';
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined;
  Element.prototype.scrollTo = () => undefined;
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idCatalog, en: enCatalog });
});
afterEach(cleanup);

const ROW = 'inventory.desk.scan.review.row';
const byTestId = (id: string): HTMLElement => screen.getByTestId(id);

type Lines = ComponentProps<typeof SheetScanDialog>['lines'];
const part = (itemId: string, name: string): Lines[number] =>
  ({
    itemId,
    name,
    categoryId: null,
    counted: null,
    countedRusak: null,
    recount: false,
    awaits: { stock: null, rusak: null },
    createdAt: 0,
  }) as unknown as Lines[number];
const read = (...rows: (readonly [string, number, boolean])[]): ReadCountSheetRes => ({
  reading: {
    reference: 'OP-1',
    lines: rows.map(([name, count, sure], index) => ({
      row: index + 1,
      name,
      count,
      damaged: null,
      sure,
      top: null,
    })),
  },
  repeatedRows: [],
});

async function open(result: ReadCountSheetRes, lines: Lines) {
  const run = vi.fn((name: string, input: unknown) => Promise.resolve({ name, input }));
  const runtime = {
    userId: 'u',
    run,
    query: () => Promise.resolve({ rows: [], nextCursor: null }),
    subscribe: () => () => undefined,
    hasPermission: () => true,
    capturePhoto: () =>
      Promise.resolve({ mediaRef: { mediaId: 'm', sha256: 'x', mimeType: 'image/jpeg' } }),
    readCountSheet: () => Promise.resolve({ kind: 'read', result }),
  } as unknown as InventoryRuntime;
  const window = (now: Lines): React.JSX.Element => (
    <TooltipProvider>
      <InventoryRuntimeProvider runtime={runtime}>
        <SheetScanDialog
          opname={{ id: 'o', opnameNumber: 'OP-1' }}
          lines={now}
          categories={[]}
          sheet={{ sheetId: 's', opnameId: 'o', printedAt: 1, printedBy: 'u', printedByName: null }}
          onClose={() => undefined}
          onDone={() => undefined}
        />
      </InventoryRuntimeProvider>
    </TooltipProvider>
  );
  const { rerender } = render(window(lines));
  await screen.findByTestId(`${ROW}.1`);
  const saved = async (): Promise<{ readonly counts: unknown; readonly photos: unknown }> => {
    fireEvent.click(byTestId('inventory.desk.scan.submit'));
    await waitFor(() => expect(run).toHaveBeenCalledOnce());
    return run.mock.calls[0]![1] as { counts: unknown; photos: unknown };
  };
  return {
    change: (now: Lines) => rerender(window(now)),
    saved,
    save: async (): Promise<unknown> => (await saved()).counts,
  };
}

it('two rows that differ are both marked, and neither saved, until one is left out', async () => {
  const { save } = await open(read(['LCD iPhone 11', 2, true], ['LCD iPhone 11', 2, false]), [
    part('ip11', 'LCD iPhone 11'),
  ]);
  fireEvent.change(byTestId(`${ROW}.2.count`), { target: { value: '5' } });
  for (const row of [1, 2]) {
    expect(byTestId(`${ROW}.${String(row)}`).textContent).toContain('dengan jumlah berbeda');
  }
  expect((byTestId('inventory.desk.scan.submit') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(byTestId(`${ROW}.1.skip`));
  expect(byTestId(`${ROW}.1`).textContent).toContain('Dilewati');
  expect(byTestId(`${ROW}.2`).textContent).not.toContain('berbeda');
  expect(await save()).toEqual([{ itemId: 'ip11', counted: 5, rusak: false }]);
});

it('a row to look at takes a two-digit count without leaving the list', async () => {
  const { save } = await open(
    read(['LCD iPhone 11', 7, false], ['Baterai Oppo', 3, false], ['LCD Oppo', 4, true]),
    [part('ip11', 'LCD iPhone 11'), part('bat', 'Baterai Oppo'), part('oppo', 'LCD Oppo')],
  );
  const check = byTestId('inventory.desk.scan.review.filter.check');
  fireEvent.click(check);
  const box = byTestId(`${ROW}.1.count`);
  fireEvent.focus(box);
  fireEvent.change(box, { target: { value: '1' } });
  expect(byTestId(`${ROW}.1.count`)).toBe(box);
  fireEvent.change(box, { target: { value: '12' } });
  expect(byTestId(`${ROW}.1.count`)).toBe(box);
  expect(check.textContent).toContain('(1)');
  // Going on to the next row closes it.
  fireEvent.focus(byTestId(`${ROW}.2.count`));
  expect(screen.queryByTestId(`${ROW}.1`)).toBeNull();
  expect(await save()).toEqual([
    { itemId: 'ip11', counted: 12, rusak: false },
    { itemId: 'oppo', counted: 4, rusak: false },
  ]);
});

it('a row left out on purpose is neither to look at nor still to save', async () => {
  await open(read(['LCD iPhone 11', 2, true], ['LCD iPhone 11', 5, true]), [
    part('ip11', 'LCD iPhone 11'),
  ]);
  const check = byTestId('inventory.desk.scan.review.filter.check');
  expect(check.textContent).toContain('(2)');
  fireEvent.click(check);
  fireEvent.click(byTestId(`${ROW}.1.skip`));
  expect(check.textContent).toContain('(0)');
  expect(screen.queryByTestId(`${ROW}.1`)).toBeNull();
  expect(document.body.textContent).not.toContain('belum disimpan');
});

it('a settled row stays on its part when the opname gets another one meanwhile', async () => {
  const { change, save } = await open(read(['LCD iPhone 11', 2, true]), [
    part('pro', 'LCD iPhone 11 Pro'),
  ]);
  fireEvent.click(byTestId(`${ROW}.1.confirm`));
  change([part('ip11', 'LCD iPhone 11'), part('pro', 'LCD iPhone 11 Pro')]);
  expect(await save()).toEqual([{ itemId: 'pro', counted: 2, rusak: false }]);
});

it('the photo goes with the counts it was read for, as one save', async () => {
  const { saved } = await open(read(['LCD iPhone 11', 2, true]), [part('ip11', 'LCD iPhone 11')]);
  expect((await saved()).photos).toMatchObject([{ mediaId: 'm' }]);
});
