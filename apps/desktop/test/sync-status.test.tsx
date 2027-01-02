// The title bar's sync status reads its age again as time passes, not only when a new snapshot
// arrives: a server that hangs sends none, and "baru saja" must still become "5 menit lalu".
import { APP_UPDATE_REQUIRED_ERROR_CODE, type SyncState } from '@bolusi/core';
import type { SyncStatusInput } from '@bolusi/device/models/sync-status/model';
import { initI18n, keepNumbersWhole } from '@bolusi/i18n';
import { TooltipProvider } from '@bolusi/ui-web';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';

import { SyncStatusButton } from '../src/renderer/SyncStatus.js';

import { fakePrinters, fakeUpdates, setBridge } from './fake-printers.js';

const NOW = 1_700_000_000_000;

beforeAll(() => {
  initI18n({ locale: 'id' });
});

afterEach(() => {
  cleanup();
  delete (window as { bolusi?: unknown }).bolusi;
  vi.useRealTimers();
});

function input(): SyncStatusInput {
  const state: SyncState = {
    cursor: 0,
    devicesDirectoryVersion: 0,
    lastSuccessfulSyncAt: NOW,
    lastPushAt: null,
    lastPullAt: null,
    pushHalted: false,
    syncDisabled: false,
    syncDisabledReason: null,
    lastSyncError: null,
    backoffUntil: null,
    tokenRejectedSince: null,
    tokenRejectedCount: 0,
    readSet: null,
    backfill: null,
    resendRefusedAfter: null,
    lastServerTime: NOW,
    lastServerTimeReceivedAt: NOW,
  };
  return {
    state,
    loopState: 'pushing',
    pendingOperationCount: 1,
    pendingMediaCount: 0,
    rejected: [],
    colleagueRefusals: [],
    quarantined: [],
    media: [],
    isOffline: false,
    manualSyncBusy: true,
    manualSyncError: null,
    firstSync: null,
    now: NOW,
  };
}

test('"Terakhir terhubung" ages while no new snapshot arrives', () => {
  vi.useFakeTimers();
  const snapshot = input();
  render(
    <TooltipProvider>
      <SyncStatusButton
        input={snapshot}
        open
        onOpenChange={() => undefined}
        onSyncNow={() => undefined}
        onReenrol={() => undefined}
        onMarkRejectedHandled={() => undefined}
      />
    </TooltipProvider>,
  );
  const panel = () => screen.getByTestId('desktop.sync.dialog').textContent;
  expect(panel()).toContain('Terakhir terhubung baru saja');
  act(() => {
    vi.advanceTimersByTime(5 * 60_000);
  });
  expect(panel()).toContain('Terakhir terhubung 5 menit lalu');
});

test('a "Sinkronkan sekarang" that did not get through says so in the panel', () => {
  render(
    <TooltipProvider>
      <SyncStatusButton
        input={{
          ...input(),
          loopState: 'backoff',
          manualSyncBusy: false,
          manualSyncError: 'NETWORK',
        }}
        open
        onOpenChange={() => undefined}
        onSyncNow={() => undefined}
        onReenrol={() => undefined}
        onMarkRejectedHandled={() => undefined}
      />
    </TooltipProvider>,
  );
  expect(
    screen.getByTestId('desktop.sync.manualError').textContent?.replaceAll('\u00a0', ' '),
  ).toBe('Tidak ada internet. Perubahan tetap tersimpan di perangkat ini.');
});

test('work held for the owner is listed apart from what was refused', () => {
  const row = (opId: string, held: boolean) => ({
    opId,
    type: 'repair.ticket_cancelled',
    at: NOW,
    rejectionCode: held ? 'PERMISSION_DENIED' : 'RULE_VIOLATED',
    rejectionReason: held ? 'core.refusal.heldForOwner' : null,
    subject: null,
  });
  render(
    <TooltipProvider>
      <SyncStatusButton
        input={{ ...input(), rejected: [row('op-1', false), row('op-2', true), row('op-3', true)] }}
        open
        onOpenChange={() => undefined}
        onSyncNow={() => undefined}
        onReenrol={() => undefined}
        onMarkRejectedHandled={() => undefined}
      />
    </TooltipProvider>,
  );
  expect(screen.getByTestId('desktop.sync.rejected').textContent).toContain('Ditolak (1)');
  const held = screen.getByTestId('desktop.sync.held');
  expect(held.textContent).toContain('Menunggu pemilik (2)');
  // The reason is said once above the list, not on every row.
  expect(held.textContent).toContain(
    'Jabatan atau hak Anda berubah, jadi pemilik yang memutuskan.',
  );
  expect(held.textContent).not.toContain('Menunggu keputusan pemilik di Perlu dicek');
});

test('the refused changes listed can be marked checked, all of them at once', () => {
  const marked: (readonly string[])[] = [];
  const row = (opId: string) => ({
    opId,
    type: 'repair.ticket_cancelled',
    at: NOW,
    rejectionCode: 'RULE_VIOLATED',
    rejectionReason: null,
    subject: null,
  });
  render(
    <TooltipProvider>
      <SyncStatusButton
        input={{ ...input(), rejected: [row('op-1'), row('op-2')] }}
        open
        onOpenChange={() => undefined}
        onSyncNow={() => undefined}
        onReenrol={() => undefined}
        onMarkRejectedHandled={(opIds) => marked.push(opIds)}
      />
    </TooltipProvider>,
  );
  fireEvent.click(screen.getByTestId('desktop.sync.rejected.handled'));
  expect(marked).toEqual([['op-1', 'op-2']]);
});

test('only what is waiting is counted, and the filled action follows it', () => {
  const panel = (over: Partial<SyncStatusInput>) =>
    render(
      <TooltipProvider>
        <SyncStatusButton
          input={{ ...input(), loopState: 'idle', manualSyncBusy: false, ...over }}
          open
          onOpenChange={() => undefined}
          onSyncNow={() => undefined}
          onReenrol={() => undefined}
          onMarkRejectedHandled={() => undefined}
        />
      </TooltipProvider>,
    );
  panel({ pendingOperationCount: 0 });
  expect(screen.queryByTestId('desktop.sync.waiting.changes')).toBeNull();
  expect(screen.queryByTestId('desktop.sync.waiting.photos')).toBeNull();
  expect(screen.getByTestId('desktop.sync.dialog').textContent).not.toContain('0 belum');
  cleanup();

  panel({ pendingOperationCount: 2 });
  expect(screen.getByTestId('desktop.sync.waiting.changes').textContent).toContain('2 menunggu');
  expect(screen.queryByTestId('desktop.sync.waiting.photos')).toBeNull();
});

/** The panel of a device whose data waits for a newer app. */
function renderUpdateNeeded(): void {
  const needed = input();
  render(
    <TooltipProvider>
      <SyncStatusButton
        input={{
          ...needed,
          manualSyncBusy: false,
          state: { ...needed.state, lastSyncError: APP_UPDATE_REQUIRED_ERROR_CODE },
        }}
        open
        onOpenChange={() => undefined}
        onSyncNow={() => undefined}
        onReenrol={() => undefined}
        onMarkRejectedHandled={() => undefined}
      />
    </TooltipProvider>,
  );
}

test('a PC whose data waits for a newer app looks for it at once, and again when asked', async () => {
  const updates = fakeUpdates();
  setBridge(fakePrinters(), updates);
  renderUpdateNeeded();
  expect(updates.check).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Periksa pembaruan' }));
  expect(updates.check).toHaveBeenCalledTimes(2);
  expect(
    await screen.findByText('Belum ada pembaruan untuk komputer ini. Coba lagi nanti.'),
  ).toBeTruthy();
});

test('a browser whose data waits for a newer app is told to reload', () => {
  delete (window as { bolusi?: unknown }).bolusi;
  renderUpdateNeeded();
  expect(screen.getByRole('button', { name: 'Muat ulang' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Periksa pembaruan' })).toBeNull();
});

test('the reload waits until the browser holds the newest version', async () => {
  delete (window as { bolusi?: unknown }).bolusi;
  const reload = vi.fn();
  vi.stubGlobal('location', { ...window.location, reload });
  const worker = Object.assign(new EventTarget(), { state: 'installing' });
  const update = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: () => Promise.resolve({ update, installing: worker }) },
  });
  try {
    renderUpdateNeeded();
    fireEvent.click(screen.getByRole('button', { name: 'Muat ulang' }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(reload).not.toHaveBeenCalled();
    worker.state = 'activated';
    worker.dispatchEvent(new Event('statechange'));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  } finally {
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    vi.unstubAllGlobals();
  }
});

test('an update needed is said once, with its own button as the only one', () => {
  setBridge(fakePrinters());
  const base = input();
  render(
    <TooltipProvider>
      <SyncStatusButton
        input={{
          ...base,
          state: { ...base.state, lastSyncError: APP_UPDATE_REQUIRED_ERROR_CODE },
          loopState: 'backoff',
          manualSyncBusy: false,
          manualSyncError: APP_UPDATE_REQUIRED_ERROR_CODE,
        }}
        open
        onOpenChange={() => undefined}
        onSyncNow={() => undefined}
        onReenrol={() => undefined}
        onMarkRejectedHandled={() => undefined}
      />
    </TooltipProvider>,
  );
  expect(screen.queryByTestId('desktop.sync.manualError')).toBeNull();
  expect(screen.queryByTestId('desktop.sync.now')).toBeNull();
  expect(screen.getByTestId('desktop.sync.update')).toBeTruthy();
});

test("a colleague's refused work is one line, and nothing here can mark it checked", () => {
  render(
    <TooltipProvider>
      <SyncStatusButton
        input={{
          ...input(),
          loopState: 'idle',
          manualSyncBusy: false,
          pendingOperationCount: 0,
          colleagueRefusals: [{ userId: 'user-rina', name: 'Rina', count: 4, toCheck: null }],
        }}
        open
        onOpenChange={() => undefined}
        onSyncNow={() => undefined}
        onReenrol={() => undefined}
        onMarkRejectedHandled={() => undefined}
      />
    </TooltipProvider>,
  );
  expect(
    screen.getByTestId('desktop.sync.colleagueRefusals').textContent?.replaceAll('\u00a0', ' '),
  ).toContain('Rina: 4 ditolak');
  expect(screen.getByTestId('desktop.sync.dialog').textContent).toContain(
    'Perubahan Anda sudah disinkronkan',
  );
  // The title bar claims no more than the panel does.
  expect(screen.getByTestId('desktop.sync').getAttribute('aria-label')).toBe(
    'Perubahan Anda sudah disinkronkan',
  );
  expect(screen.queryByTestId('desktop.sync.rejected.handled')).toBeNull();
});

test('an owner opens the refused work of someone who left and marks it checked', async () => {
  const marked = vi.fn();
  const refused = {
    opId: 'op-1',
    with: ['op-2'],
    type: 'repair.ticket_cancelled',
    at: NOW,
    rejectionCode: 'RULE_VIOLATED',
    rejectionReason: null,
    subject: 'Servisan K7Q-0042',
  };
  render(
    <TooltipProvider>
      <SyncStatusButton
        input={{
          ...input(),
          colleagueRefusals: [
            { userId: 'user-rina', name: 'Rina', count: 1, toCheck: [refused] },
            { userId: 'user-budi', name: 'Budi', count: 2, toCheck: null },
          ],
        }}
        open
        onOpenChange={() => undefined}
        onSyncNow={() => undefined}
        onReenrol={() => undefined}
        onMarkRejectedHandled={marked}
      />
    </TooltipProvider>,
  );
  // One button: Budi still works here, so that is theirs to check.
  act(() => screen.getByTestId('desktop.sync.colleague.open').click());
  const dialog = await screen.findByTestId('desktop.sync.colleague.dialog');
  expect(dialog.textContent).toContain(keepNumbersWhole('Servisan K7Q-0042'));
  act(() => screen.getByTestId('desktop.sync.colleague.handled').click());
  expect(marked).toHaveBeenCalledWith(['op-1', 'op-2']);
  // It closes, so a second click cannot clear what was not on screen.
  expect(screen.queryByTestId('desktop.sync.colleague.dialog')).toBeNull();
});

test('"Isi lagi" leads over the rest, and another refusal opens its servisan', () => {
  const opened: string[] = [];
  const row = (opId: string, ticketId?: string) => ({
    opId,
    type: 'repair.ticket_cancelled',
    at: NOW,
    rejectionCode: 'RULE_VIOLATED',
    rejectionReason: null,
    subject: null,
    ticketId,
  });
  render(
    <TooltipProvider>
      <SyncStatusButton
        input={{ ...input(), rejected: [row('op-1'), row('op-2', 'ticket-2'), row('op-3')] }}
        open
        onOpenChange={() => undefined}
        onSyncNow={() => undefined}
        onReenrol={() => undefined}
        onMarkRejectedHandled={() => undefined}
        refillOf={({ opId }) => (opId === 'op-1' ? () => Promise.resolve(true) : null)}
        onOpenTicket={(ticketId) => opened.push(ticketId)}
      />
    </TooltipProvider>,
  );
  const filled = screen
    .getAllByRole('button')
    .filter((button) => button.className.includes('bg-primary'));
  expect(filled.map((button) => button.textContent)).toEqual(['Isi lagi']);
  expect(screen.queryByTestId('desktop.sync.ticket.op-3')).toBeNull();
  fireEvent.click(screen.getByTestId('desktop.sync.ticket.op-2'));
  expect(opened).toEqual(['ticket-2']);
});
