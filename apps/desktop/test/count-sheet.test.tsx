// A count box on the opname sheet saves what is half typed when its row goes out of sight, but never
// over the count someone else saved meanwhile, which is also how a row leaves "Belum dihitung".
// @vitest-environment jsdom
import { initI18n } from '@bolusi/i18n';
import {
  CountSheet,
  InventoryRuntimeProvider,
  registerInventoryCatalog,
  type CountSheetProps,
  type InventoryRuntime,
} from '@bolusi/modules/inventory/desktop';
import enInventoryCatalog from '@bolusi/modules/inventory/i18n/en.json' with { type: 'json' };
import idInventoryCatalog from '@bolusi/modules/inventory/i18n/id.json' with { type: 'json' };
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const OPNAME = '01920000-0000-7000-8000-0000000e0001';

beforeEach(() => {
  initI18n({ locale: 'id' });
  registerInventoryCatalog({ id: idInventoryCatalog, en: enInventoryCatalog });
});
afterEach(cleanup);

type Line = CountSheetProps['lines'][number];

const line = (itemId: string, counted: number | null = null): Line => ({
  itemId,
  name: `Barang ${itemId}`,
  code: null,
  barcode: null,
  categoryId: null,
  archived: false,
  createdAt: 0,
  counted,
  countedRusak: null,
  countedBy: null,
  countedByName: null,
  countedAt: null,
  recount: false,
  undecided: 0,
  awaits: { stock: null, rusak: null },
  recountFrom: null,
  sentBackFrom: null,
});

function show() {
  const run = vi.fn(() => Promise.resolve({}));
  const runtime = {
    userId: 'maria',
    subscribe: () => () => undefined,
    hasPermission: () => true,
    query: () => Promise.resolve({ rows: [], nextCursor: null }),
    run,
  } as unknown as InventoryRuntime;
  const sheet = (lines: readonly Line[], filter: CountSheetProps['filter'] = 'uncounted') => (
    <TooltipProvider>
      <InventoryRuntimeProvider runtime={runtime}>
        <CountSheet
          opnameId={OPNAME}
          lines={lines}
          categories={[]}
          editable
          sheet={null}
          filter={filter}
          onFilter={() => undefined}
          testId="sheet"
        />
      </InventoryRuntimeProvider>
    </TooltipProvider>
  );
  const view = render(sheet([line('a'), line('b')]));
  const box = screen.getByTestId('sheet.line.a.count');
  const input = box.tagName === 'INPUT' ? box : box.querySelector('input')!;
  fireEvent.change(input, { target: { value: '1' } });
  return {
    run,
    now: (lines: readonly Line[], filter?: CountSheetProps['filter']) =>
      view.rerender(sheet(lines, filter)),
  };
}

it('a scan with the cursor in no box goes to that part, and never types a count', async () => {
  const { now } = show();
  now([line('a'), { ...line('b'), barcode: '6941059648208' }], 'all');
  (document.activeElement as HTMLElement | null)?.blur();
  let at = 10_000;
  for (const key of [...'6941059648208', 'Enter']) {
    const event = createEvent.keyDown(document.body, { key });
    Object.defineProperty(event, 'timeStamp', { value: (at += 8) });
    fireEvent(document.body, event);
  }
  await waitFor(() =>
    expect((document.activeElement as HTMLElement | null)?.dataset['countItem']).toBe('b'),
  );
});

describe('a half-typed count whose row goes away', () => {
  it('never replaces the count someone else just saved', async () => {
    const { run, now } = show();
    now([line('a', 12), line('b')]);
    expect(screen.queryByTestId('sheet.line.a')).toBeNull();
    await Promise.resolve();
    expect(run).not.toHaveBeenCalled();
  });

  it('is saved when nobody counted it meanwhile', async () => {
    const { run, now } = show();
    now([line('a'), line('b')], 'recount');
    await waitFor(() =>
      expect(run).toHaveBeenCalledWith(
        'countOpname',
        expect.objectContaining({ counts: [{ itemId: 'a', counted: 1, rusak: false }] }),
      ),
    );
  });
});
