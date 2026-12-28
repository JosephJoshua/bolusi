// Printing a paper count sheet: one that did not come out of the printer is the one printed next, so
// failed tries do not leave a list of sheets nobody holds.
import { initI18n } from '@bolusi/i18n';
import idCatalog from '@bolusi/modules/inventory/i18n/id.json';
import enCatalog from '@bolusi/modules/inventory/i18n/en.json';
import {
  InventoryRuntimeProvider,
  PrintSheetDialog,
  registerInventoryCatalog,
  type InventoryRuntime,
} from '@bolusi/modules/inventory/desktop';
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => {
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idCatalog, en: enCatalog });
});
afterEach(cleanup);

type Props = ComponentProps<typeof PrintSheetDialog>;

it('prints the sheet that failed again, and records a new one only after paper came out', async () => {
  let recorded = 0;
  const run = vi.fn(() => {
    recorded += 1;
    return Promise.resolve({ sheetId: `sheet-${String(recorded)}` });
  });
  const runtime = {
    userId: 'u',
    run,
    query: () => Promise.resolve({ rows: [], nextCursor: null }),
    subscribe: () => () => undefined,
    hasPermission: () => true,
  } as unknown as InventoryRuntime;
  const print = vi
    .fn<Props['printer']['print']>()
    .mockResolvedValueOnce({ kind: 'problem', message: 'Kertas habis' })
    .mockResolvedValueOnce({ kind: 'cancelled' })
    .mockResolvedValueOnce({ kind: 'done' })
    .mockResolvedValueOnce({ kind: 'problem', message: 'Menunggu printer', waits: true })
    .mockResolvedValue({ kind: 'done' });
  const onDone = vi.fn();
  render(
    <TooltipProvider>
      <InventoryRuntimeProvider runtime={runtime}>
        <PrintSheetDialog
          opname={{ id: 'print-again', countedCount: 0 } as Props['opname']}
          lines={
            [
              {
                itemId: 'lcd',
                name: 'LCD',
                counted: null,
                recount: false,
                awaits: { stock: null, rusak: null },
              },
            ] as unknown as Props['lines']
          }
          categories={[]}
          printer={{ print, pdf: { goes: 'saved', make: print } }}
          onClose={() => undefined}
          onDone={onDone}
        />
      </InventoryRuntimeProvider>
    </TooltipProvider>,
  );
  const press = async (times: number): Promise<void> => {
    fireEvent.click(screen.getByTestId('inventory.desk.opname.print.submit'));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(times));
    await waitFor(() =>
      expect(screen.getByTestId('inventory.desk.opname.print.submit')).toHaveProperty(
        'disabled',
        false,
      ),
    );
  };
  await press(1);
  expect(screen.getByText('Kertas habis')).toBeDefined();
  await press(2);
  await press(3);
  expect(run).toHaveBeenCalledTimes(1);
  expect(onDone).toHaveBeenCalledTimes(1);
  await press(4);
  expect(run).toHaveBeenCalledTimes(2);
  // The one waiting at the printer comes out by itself, so the next is a sheet of its own.
  await press(5);
  expect(run).toHaveBeenCalledTimes(3);
});
