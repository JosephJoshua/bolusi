import { createDemoAssistantControls } from '@bolusi/device/models/assistant/demo';
import { demoOverview } from '@bolusi/device/models/assistant/demo-overview';
import { overviewModel } from '@bolusi/device/models/assistant/overview';
import { initI18n } from '@bolusi/i18n';
import type { OverviewPeriod } from '@bolusi/schemas';
import { LeftAsProvider, RecordOpenerProvider } from '@bolusi/modules/screen-kit';
import { TooltipProvider } from '@bolusi/ui-web';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BerandaPage } from '../src/renderer/assistant/BerandaPage.js';

beforeEach(() => {
  initI18n({ locale: 'id' });
});
afterEach(cleanup);

function renderBeranda(withAi: boolean) {
  const demo = createDemoAssistantControls();
  const ai = {
    charts: vi.fn(demo.charts),
    latestSummary: vi.fn(demo.latestSummary),
  };
  render(
    <TooltipProvider>
      <BerandaPage
        controls={demo}
        live={{ changes: undefined, offline: false }}
        assistant={withAi ? { ...demo, ...ai } : undefined}
        onAsk={() => undefined}
        onOpen={() => undefined}
        onOpenSummary={() => undefined}
      />
    </TooltipProvider>,
  );
  return ai;
}

describe('Beranda', () => {
  it('keeps the cards when Tanya AI is off, with no AI part and nothing asked of it', async () => {
    const ai = renderBeranda(false);
    await screen.findByTestId('desktop.beranda.cards');
    expect(screen.queryByTestId('desktop.beranda.ask')).toBeNull();
    expect(screen.queryByText('Grafik tersimpan')).toBeNull();
    expect(screen.queryByTestId('desktop.beranda.empty')).toBeNull();
    expect(ai.charts).not.toHaveBeenCalled();
    expect(ai.latestSummary).not.toHaveBeenCalled();
  });

  it('shows Tanya AI, its summary and saved charts beside the cards for someone who may ask', async () => {
    const ai = renderBeranda(true);
    await screen.findByTestId('desktop.beranda.cards');
    expect(screen.getByTestId('desktop.beranda.ask')).toBeTruthy();
    expect(ai.charts).toHaveBeenCalled();
    expect(ai.latestSummary).toHaveBeenCalled();
  });
});

describe('a figure of a card', () => {
  const opened = vi.fn();
  const demo = createDemoAssistantControls();
  /** Each record kept in this PC's store: the demo's are nobody's. */
  const controls = {
    ...demo,
    overviewRecords: async (...asked: Parameters<typeof demo.overviewRecords>) => {
      const res = await demo.overviewRecords(...asked);
      if (!('overview' in res)) return res;
      const tables = res.overview.tables.map((table) => ({
        ...table,
        rows: table.rows.map((row) => ({
          ...row,
          record: { kind: 'repair.ticket', id: row.key, at: 0 },
        })),
      }));
      return { ...res, overview: { ...res.overview, tables } };
    },
  };
  const onOpenProfit = vi.fn();
  /** The page inside what the app keeps above it, so leaving it and coming back can be tried. */
  const app = (there: boolean) => (
    <LeftAsProvider personId="owner">
      <RecordOpenerProvider value={{ kinds: ['repair.ticket'], open: opened }}>
        <TooltipProvider>
          {there ? (
            <BerandaPage
              controls={controls}
              live={{ changes: undefined, offline: false }}
              onAsk={() => undefined}
              onOpen={() => undefined}
              onOpenSummary={() => undefined}
              onOpenProfit={onOpenProfit}
            />
          ) : null}
        </TooltipProvider>
      </RecordOpenerProvider>
    </LeftAsProvider>
  );
  const card = async (id: string) =>
    within(await screen.findByTestId(`desktop.beranda.card.${id}`));
  const dialog = () => screen.findByTestId('desktop.beranda.records');

  it('lists the records it counts, for the whole and for one row, adding up to it', async () => {
    render(app(true));
    const payments = await card('payments');
    const total = within(payments.getByTestId('desktop.beranda.card.payments.total'));
    const amount = total.getByRole('button').textContent!;
    fireEvent.click(total.getByRole('button'));
    const list = within(await dialog());
    expect((await list.findByTestId('desktop.beranda.records.total')).textContent).toBe(
      `3 catatan${amount}`,
    );
    fireEvent.click(list.getByRole('button', { name: 'Tutup' }));

    fireEvent.click(payments.getByRole('button', { name: /^Toko Abepura/ }));
    expect((await dialog()).textContent).toContain('Pembayaran masuk · Toko Abepura');
  });

  it('opens a record this device keeps, and is still open on the way back', async () => {
    const view = render(app(true));
    const waiting = await card('open');
    fireEvent.click(waiting.getByRole('button', { name: /^Yakob Tabuni/ }));
    const list = within(await dialog());
    const [record] = await list.findAllByRole('button', { name: /^K-/ });
    fireEvent.click(record!);
    expect(opened).toHaveBeenCalledWith(expect.objectContaining({ kind: 'repair.ticket' }));
    view.rerender(app(false));
    view.rerender(app(true));
    expect((await dialog()).textContent).toContain('Yakob Tabuni');
    // Closed there, it stays closed the next time.
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'Tutup' }));
    view.rerender(app(false));
    view.rerender(app(true));
    await card('open');
    expect(screen.queryByTestId('desktop.beranda.records')).toBeNull();
  });

  it('opens Laporan from Laba rugi', async () => {
    render(app(true));
    const profit = await card('profit');
    fireEvent.click(
      within(profit.getByTestId('desktop.beranda.card.profit.total')).getByRole('button'),
    );
    expect(onOpenProfit).toHaveBeenCalledOnce();
  });
});

const counted = (period: OverviewPeriod, storeId: string | null) => ({
  kind: 'listed' as const,
  overview: overviewModel(demoOverview(period, storeId), period),
  at: Date.now(),
});

/** Beranda over an overview that answers with its question, or fails while `failing`. */
function liveBeranda(failing = false) {
  const demo = createDemoAssistantControls();
  const state = { failing };
  const overview = vi.fn<typeof demo.overview>((period, storeId) =>
    Promise.resolve(state.failing ? { kind: 'offline' } : counted(period, storeId)),
  );
  const listeners = new Set<() => void>();
  const changes = {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const page = (offline: boolean) => (
    <TooltipProvider>
      <BerandaPage
        controls={{ ...demo, overview }}
        live={{ changes, offline }}
        onAsk={() => undefined}
        onOpen={() => undefined}
        onOpenSummary={() => undefined}
      />
    </TooltipProvider>
  );
  const view = render(page(false));
  return {
    state,
    overview,
    change: () => act(() => listeners.forEach((listener) => listener())),
    offline: (offline: boolean) => act(async () => view.rerender(page(offline))),
  };
}
const CARDS = 'desktop.beranda.cards';
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('Beranda while it stays open', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse('2026-12-25T10:00:00+09:00') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('never shows the figures of one period under another after a failed switch', async () => {
    const beranda = liveBeranda();
    await pass(0);
    expect(screen.getByTestId(CARDS)).toBeTruthy();
    beranda.state.failing = true;
    fireEvent.click(screen.getByText('Bulan ini'));
    await pass(0);
    expect(screen.queryByTestId(CARDS)).toBeNull();
    expect(screen.getByTestId('desktop.beranda.noFigures').textContent).toBe(
      'Angka bulan ini belum ada',
    );
    // Over the scrolling cards, so it stays in sight on a short screen.
    expect(screen.getByText(/Tidak ada internet/).closest('.scroll-pane-6')).toBeNull();
  });

  it('keeps the figures of the same period after a failed reload, with when they were counted', async () => {
    const beranda = liveBeranda();
    await pass(0);
    beranda.state.failing = true;
    await pass(61_000);
    await act(async () => window.dispatchEvent(new Event('focus')));
    expect(screen.getByText(/Tidak ada internet/)).toBeTruthy();
    expect(screen.getByTestId(CARDS).className).not.toContain('opacity-50');
    expect(screen.getByTestId('desktop.beranda.updated').textContent).toContain('10.00');
    // And counts by itself once the connection is back.
    beranda.state.failing = false;
    await beranda.offline(true);
    await beranda.offline(false);
    await pass(0);
    expect(screen.queryByText(/Tidak ada internet/)).toBeNull();
    expect(screen.getByTestId('desktop.beranda.updated').textContent).toContain('10.01');
  });

  it('counts again as synced changes arrive, once a minute at most and with no flicker', async () => {
    const beranda = liveBeranda();
    await pass(0);
    expect(beranda.overview).toHaveBeenCalledTimes(1);
    let answer = (): void => undefined;
    beranda.overview.mockImplementation(
      () => new Promise((resolve) => (answer = () => resolve(counted('today', null)))),
    );
    for (let i = 0; i < 59; i += 1) {
      beranda.change();
      await pass(1_000);
    }
    expect(beranda.overview).toHaveBeenCalledTimes(1);
    await pass(1_000);
    expect(beranda.overview).toHaveBeenCalledTimes(2);
    // Still waiting for the answer: the figures stay as they are.
    expect(screen.getByTestId(CARDS).className).not.toContain('opacity-50');
    await act(async () => answer());
    await pass(600_000);
    // Nothing changed since, so nothing is asked.
    expect(beranda.overview).toHaveBeenCalledTimes(2);
  });

  it('waits for a slow answer instead of asking over it', async () => {
    const beranda = liveBeranda(true);
    await pass(1_000);
    expect(screen.getByText(/Tidak ada internet/)).toBeTruthy();
    // On a slow line each answer takes longer than the page waits to try again.
    beranda.overview.mockImplementation(
      (period, storeId) =>
        new Promise((resolve) => setTimeout(() => resolve(counted(period, storeId)), 40_000)),
    );
    await pass(56_000);
    expect(beranda.overview).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId(CARDS)).toBeTruthy();
  });

  it('left open overnight, moves on to the new store day, and drops the old day if it cannot', async () => {
    vi.setSystemTime(Date.parse('2026-12-25T23:58:30+09:00'));
    const beranda = liveBeranda();
    await pass(61_000);
    expect(beranda.overview).toHaveBeenCalledTimes(1);
    beranda.state.failing = true;
    await pass(60_000);
    expect(screen.queryByTestId(CARDS)).toBeNull();
    beranda.state.failing = false;
    await pass(60_000);
    expect(screen.getByTestId(CARDS)).toBeTruthy();
  });
});
