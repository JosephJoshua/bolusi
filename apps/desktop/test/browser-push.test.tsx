import { DEMO_CHAT_GROUP, DEMO_CHAT_STORE } from '@bolusi/device/models/chat/demo';
import { initI18n } from '@bolusi/i18n';
import { TooltipProvider } from '@bolusi/ui-web';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { BrowserPushBridge } from '../src/main/bridge.js';
import { App } from '../src/renderer/App.js';

let click: (data: unknown) => void;

beforeEach(async () => {
  window.localStorage.clear();
  initI18n({ locale: 'id' });
  const bridge: Pick<BrowserPushBridge, 'onOpen'> = {
    onOpen: (listener) => {
      click = listener;
      return () => undefined;
    },
  };
  (window as { bolusi?: unknown }).bolusi = { browserPush: bridge };
  render(
    <TooltipProvider>
      <App />
    </TooltipProvider>,
  );
  await screen.findByTestId('nav.sidebar');
});
afterEach(() => {
  cleanup();
  delete (window as { bolusi?: unknown }).bolusi;
});

const clicked = (route: string, params: Record<string, string>): void =>
  act(() => click({ route, params }));

describe('a clicked notification', () => {
  it('opens the booking a customer asked for, and the next one after it', async () => {
    clicked('bookings', { bookingId: 'b-8' });
    const first = (await screen.findByTestId('repair.desk.bookings.booking')).textContent;
    clicked('bookings', { bookingId: 'b-9' });
    expect((await screen.findByTestId('repair.desk.bookings.booking')).textContent).not.toBe(first);
  });

  it('opens the order a reseller sent from their link', async () => {
    clicked('quotes', { quoteId: 'q-demo-link' });
    const quote = await screen.findByTestId('sales.desk.quotes.quote');
    expect(await within(quote).findByText(/P-DEMO-/)).toBeTruthy();
  });

  it('opens the conversation of a new message while another one is open', async () => {
    clicked('chat', { conversationId: DEMO_CHAT_GROUP });
    const heading = async (): Promise<string | null> =>
      within(await screen.findByTestId('desktop.chat.room')).getAllByRole('heading')[0]!
        .textContent;
    const first = await heading();
    clicked('chat', { conversationId: DEMO_CHAT_STORE });
    expect(await heading()).not.toBe(first);
  });

  async function asOwner(): Promise<void> {
    fireEvent.pointerDown(screen.getByTestId('desktop.person'), {
      button: 0,
      pointerType: 'mouse',
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Andi Pratama' }));
    await waitFor(() => expect(screen.getByTestId('desktop.person').textContent).toContain('Andi'));
  }

  it('opens the WhatsApp limit an alert is about', async () => {
    await asOwner();
    clicked('messages', { storeId: 'store-home' });
    expect(await screen.findByTestId('repair.desk.messages')).toBeTruthy();
  });

  it('opens the store a flag is about, then Perlu dicek at it, and comes back for one here', async () => {
    await asOwner();
    clicked('conflicts', { conflictId: 'c-demo-1', storeId: 'store-sentani' });
    expect((await screen.findByTestId('desktop.stores.banner')).textContent).toContain('Sentani');
    expect(await screen.findByTestId('repair.desk.attention.flagged')).toBeTruthy();
    clicked('messages', { storeId: 'store-home' });
    expect(await screen.findByTestId('repair.desk.messages')).toBeTruthy();
    expect(screen.queryByTestId('desktop.stores.banner')).toBeNull();
  });

  it('drops one about a store this person does not open', async () => {
    await asOwner();
    clicked('bookings', { bookingId: 'b-8', storeId: 's-elsewhere' });
    await act(() => Promise.resolve());
    expect(screen.queryByTestId('repair.desk.bookings')).toBeNull();
  });

  it('opens nothing for one it cannot place', () => {
    clicked('payments', { id: 'x' });
    expect(screen.queryByTestId('repair.desk.bookings')).toBeNull();
    expect(screen.queryByTestId('sales.desk.quotes')).toBeNull();
  });
});
