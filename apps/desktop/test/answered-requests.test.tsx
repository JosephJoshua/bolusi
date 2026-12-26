// An answer to a request reaches whoever asked for it on any page, and opens what it was about.
import { initI18n } from '@bolusi/i18n';
import { registerMoneyCatalog } from '@bolusi/modules/money';
import idMoney from '@bolusi/modules/money/i18n/id.json';
import enMoney from '@bolusi/modules/money/i18n/en.json';
import { registerRepairCatalog } from '@bolusi/modules/repair';
import { AnsweredRequests, type AnswerTap } from '@bolusi/modules/repair/desktop';
import enRepair from '@bolusi/modules/repair/i18n/en.json';
import idRepair from '@bolusi/modules/repair/i18n/id.json';
import { TOAST_MS } from '@bolusi/modules/screen-kit';
import { TooltipProvider } from '@bolusi/ui-web';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ToastHost } from '../src/renderer/ToastHost.js';

type Runtime = React.ComponentProps<typeof AnsweredRequests>['runtime'];

let signedIn = 'u-siti';

const asked = {
  requestedBy: 'u-siti',
  kind: 'money.refund',
  targetType: 'repair.ticket',
  input: { account: 'cash' },
  amount: 50_000,
  counted: 50_000,
  subject: null,
  decidedByName: 'Andi',
  note: null,
};

let ids = 0;
let rows: object[] = [];
let change: () => void = () => undefined;
const runtime = {
  approvals: {
    hasPermission: () => true,
    query: () => Promise.resolve({ rows }),
  },
  query: () => Promise.resolve({ rows: [{ ticketNumber: 'K7Q-0001' }] }),
  subscribe: (listener: () => void) => {
    change = listener;
    return () => undefined;
  },
} as unknown as Runtime;

const open = vi.fn();
const onTold = vi.fn();
const onTapped = vi.fn();
const opener = { kinds: ['repair.ticket'], open };

const settle = () => act(() => vi.advanceTimersByTimeAsync(0));

function app(page: string, tapped: AnswerTap | null = null): React.JSX.Element {
  return (
    <TooltipProvider>
      <ToastHost place={page}>
        <AnsweredRequests
          runtime={runtime}
          userId={signedIn}
          opener={opener}
          tapped={tapped}
          onTapped={onTapped}
          onTold={onTold}
        />
      </ToastHost>
    </TooltipProvider>
  );
}

function request(status: string): { id: string; targetId: string } {
  ids += 1;
  return { ...asked, id: `r${ids}`, targetId: `t${ids}`, status } as never;
}

beforeEach(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepair, en: enRepair });
  registerMoneyCatalog({ id: idMoney, en: enMoney });
  vi.useFakeTimers();
  open.mockClear();
  onTold.mockClear();
  onTapped.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('tells the answer on whatever page the asker is, and Lihat opens the servisan', async () => {
  const one = request('waiting');
  rows = [one];
  const view = render(app('board'));
  await settle();
  expect(screen.queryByTestId('toast')).toBeNull();

  rows = [{ ...one, status: 'approved' }];
  change();
  await settle();
  expect(screen.getByTestId('toast').textContent).toContain('K7Q-0001');
  expect(onTold).toHaveBeenCalledWith(one.id);

  // Another page, and past a done note's time: still there to read.
  view.rerender(app('kas'));
  act(() => vi.advanceTimersByTime(TOAST_MS + 1_000));
  fireEvent.click(screen.getByTestId('toast.action'));
  await settle();
  expect(open).toHaveBeenCalledWith({ kind: 'repair.ticket', id: one.targetId, at: 0 });
  expect(screen.queryByTestId('toast')).toBeNull();
});

it('an answer that came while a colleague was signed in is told when the asker is back', async () => {
  const one = request('waiting');
  rows = [one];
  render(app('board'));
  await settle();
  cleanup();
  // The colleague's page reads the answer first, as the app changes over to the asker: not told there.
  rows = [{ ...one, status: 'rejected' }];
  signedIn = 'u-andi';
  render(app('board'));
  await settle();
  expect(screen.queryByTestId('toast')).toBeNull();
  cleanup();
  signedIn = 'u-siti';
  render(app('board'));
  await settle();
  expect(screen.getByTestId('toast').textContent).toContain('Ditolak: ');
});

it('a tapped notification opens its servisan at once, and says the answer with it', async () => {
  const one = request('approved');
  rows = [one];
  render(app('board', { requestId: one.id }));
  await settle();
  expect(open).toHaveBeenCalledWith({ kind: 'repair.ticket', id: one.targetId, at: 0 });
  expect(screen.getByTestId('toast').textContent).toContain('Disetujui: ');
});

it('a tap whose request has not come in yet waits for it, and is let go of after a minute', async () => {
  const one = request('approved');
  rows = [];
  const view = render(app('board', { requestId: one.id }));
  await settle();
  expect(onTapped).not.toHaveBeenCalled();
  rows = [one];
  change();
  await settle();
  expect(onTapped).toHaveBeenCalledOnce();
  expect(open).toHaveBeenCalledWith({ kind: 'repair.ticket', id: one.targetId, at: 0 });

  view.rerender(app('board', { requestId: 'never-comes' }));
  await settle();
  expect(onTapped).toHaveBeenCalledOnce();
  act(() => vi.advanceTimersByTime(60_000));
  expect(onTapped).toHaveBeenCalledTimes(2);
});
