import { createDemoAssistantControls } from '@bolusi/device/models/assistant/demo';
import { initI18n } from '@bolusi/i18n';
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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

  it('drops the last period’s cards when the next one cannot be counted, and keeps them on a retry', async () => {
    const demo = createDemoAssistantControls();
    let offline = false;
    render(
      <TooltipProvider>
        <BerandaPage
          controls={{
            ...demo,
            overview: (period, storeId) =>
              offline ? Promise.resolve({ kind: 'offline' }) : demo.overview(period, storeId),
          }}
          onAsk={() => undefined}
          onOpen={() => undefined}
          onOpenSummary={() => undefined}
        />
      </TooltipProvider>,
    );
    await screen.findByTestId('desktop.beranda.cards');
    offline = true;
    fireEvent.click(screen.getByRole('radio', { name: 'Minggu ini' }));
    await screen.findByTestId('desktop.beranda.retry');
    expect(screen.queryByTestId('desktop.beranda.cards')).toBeNull();
    // Back online the week is counted; the same week failing again keeps what was counted for it.
    offline = false;
    fireEvent.click(screen.getByTestId('desktop.beranda.retry'));
    await screen.findByTestId('desktop.beranda.cards');
  });
});
