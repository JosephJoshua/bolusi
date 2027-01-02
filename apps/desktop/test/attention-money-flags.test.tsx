// Perlu dicek on the PC: a monthly cost recorded for a month already paid, a payment cancelled
// after it was matched and cash out under a clock set back, with the way to Kas to cancel one.
import { initI18n } from '@bolusi/i18n';
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import idMoneyCatalog from '@bolusi/modules/money/i18n/id.json';
import enMoneyCatalog from '@bolusi/modules/money/i18n/en.json';
import idApprovalsCatalog from '@bolusi/modules/approvals/i18n/id.json';
import enApprovalsCatalog from '@bolusi/modules/approvals/i18n/en.json';
import { registerApprovalsCatalog } from '@bolusi/modules/approvals/desktop';
import { KasPage, MoneyRuntimeProvider, registerMoneyCatalog } from '@bolusi/modules/money/desktop';
import { MONEY_CONFLICT_KEY, type MoneyEntryRow } from '@bolusi/modules/money';
import {
  AttentionPage,
  moneyRuntimeOf,
  registerRepairCatalog,
  RepairRuntimeProvider,
} from '@bolusi/modules/repair/desktop';
import { demoRepairRuntime } from '@bolusi/modules/repair/demo';
import { storeMonth } from '@bolusi/schemas';
import { TooltipProvider } from '@bolusi/ui-web';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { pickAttentionKind } from './attention-kind.js';

beforeEach(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
  registerMoneyCatalog({ id: idMoneyCatalog, en: enMoneyCatalog });
  registerApprovalsCatalog({ id: idApprovalsCatalog, en: enApprovalsCatalog });
});
afterEach(cleanup);

type Runtime = ReturnType<typeof demoRepairRuntime>;

/** The demo with this one record flagged as the server would, by the counter. */
function flagged(runtime: Runtime, conflictKey: string, entityId: string): Runtime {
  const conflicts = runtime.conflicts!;
  const query = (async (name: 'listConflicts', input: { conflictKey?: string }) =>
    input.conflictKey === conflictKey
      ? {
          rows: [
            {
              id: 'c-test',
              entityId,
              conflictKey,
              status: 'surfaced',
              authors: ['u-siti'],
              detectedAt: Date.now(),
              nota: null,
              deviceSyncedAt: null,
            },
          ],
          nextCursor: null,
        }
      : conflicts.query(name, input as never)) as typeof conflicts.query;
  return { ...runtime, conflicts: { ...conflicts, query } } as Runtime;
}

const shown = (id: string): string => screen.getByTestId(id).textContent!.replace(/\u00a0/g, ' ');

async function openFlag(
  runtime: Runtime,
  tab: RegExp,
  onOpenEntry?: (entry: MoneyEntryRow, opensTo: 'cancel' | 'read') => void,
): Promise<string> {
  render(
    <TooltipProvider>
      <RepairRuntimeProvider runtime={runtime}>
        <AttentionPage
          now={() => Date.now()}
          refused={0}
          onOpenList={() => undefined}
          onOpenEntry={onOpenEntry}
        />
      </RepairRuntimeProvider>
    </TooltipProvider>,
  );
  await pickAttentionKind(tab);
  const [row] = await screen.findAllByTestId(/^repair\.desk\.attention\.\w+\.row\./);
  fireEvent.click(row!);
  await screen.findByTestId('repair.desk.attention.flagged');
  return shown('repair.desk.attention.flagged');
}

/** This month of the demo's rent, recorded as a store cost. */
async function payRent(runtime: Runtime, amount: number): Promise<string> {
  const { entryId } = (await runtime.money.run('moveCash', {
    kind: 'expense',
    amount,
    reason: 'Sewa ruko',
    account: null,
    receipt: {
      mediaId: `media-${String(amount)}`,
      sha256: String(amount).padStart(64, '0'),
      mime: 'image/jpeg',
      type: 'image',
      sizeBytes: 1,
      capturedAt: Date.now(),
      location: null,
      userId: 'u-andi',
      deviceId: 'd-demo',
    },
    recurring: { id: 'rc-1', month: storeMonth(Date.now()) },
  } as never)) as { entryId: string };
  return entryId;
}

it('a monthly cost paid twice names the other one and opens Kas to cancel it', async () => {
  const runtime = demoRepairRuntime('owner', { now: Date.now() });
  await payRent(runtime, 100_000);
  const second = await payRent(runtime, 110_000);
  const opened: MoneyEntryRow[] = [];
  const pane = await openFlag(
    flagged(runtime, MONEY_CONFLICT_KEY.recurringTwice, second),
    /Biaya rutin tercatat lagi/,
    (entry) => opened.push(entry),
  );
  expect(pane).toContain('Rp 110.000');
  expect(pane).toMatch(/Sewa ruko · \S+ \d{4}/);
  expect(pane).toMatch(/\S+ sudah mencatat biaya ini\. Jika hanya dibayar sekali, batalkan satu\./);
  expect(pane).toMatch(/Catatan lainRp 100\.000/);
  fireEvent.click(screen.getByTestId('repair.desk.attention.flagged.openEntry'));
  expect(opened.map((entry) => entry.id)).toEqual([second]);
  cleanup();

  // Kas opens on its cancel; once one of the two is cancelled the row has nothing to warn of.
  render(
    <TooltipProvider>
      <MoneyRuntimeProvider runtime={moneyRuntimeOf(runtime, () => null)}>
        <KasPage now={Date.now} open={{ nonce: 1, target: { kind: 'void', entry: opened[0]! } }} />
      </MoneyRuntimeProvider>
    </TooltipProvider>,
  );
  await screen.findByTestId('money.desk.void');
  expect(shown('money.desk.void.amount')).toBe('Rp 110.000');
  fireEvent.change(screen.getByTestId('money.desk.void.reason'), {
    target: { value: 'Dibayar sekali' },
  });
  fireEvent.click(screen.getByTestId('money.desk.void.submit'));
  await waitFor(() => expect(screen.queryByTestId('money.desk.void')).toBeNull());
  cleanup();
  const after = await openFlag(
    flagged(runtime, MONEY_CONFLICT_KEY.recurringTwice, second),
    /Biaya rutin tercatat lagi/,
    () => undefined,
  );
  expect(after).not.toContain('sudah mencatat');
  expect(screen.queryByTestId('repair.desk.attention.flagged.openEntry')).toBeNull();
});

it('a payment two devices both recorded shows the other one and opens Kas to cancel one', async () => {
  const runtime = demoRepairRuntime('owner', { now: Date.now() });
  const owed = (await runtime.money.query('openBalances', {} as never)).rows as readonly {
    documentId: string;
    documentKind: string;
    documentLabel: string;
    balance: number;
  }[];
  const bill = owed.find((row) => row.balance > 0)!;
  const pay = async (): Promise<string> =>
    (
      (await runtime.money.run('receivePayments', {
        document: { kind: bill.documentKind, id: bill.documentId, label: bill.documentLabel },
        payments: [{ account: 'cash', amount: bill.balance, tendered: null }],
      } as never)) as { entryIds: string[] }
    ).entryIds[0]!;
  await pay();
  const second = await pay();
  const opened: MoneyEntryRow[] = [];
  const pane = await openFlag(
    flagged(runtime, MONEY_CONFLICT_KEY.paidTwice, second),
    /Pembayaran mungkin tercatat dua kali/,
    (entry) => opened.push(entry),
  );
  expect(pane).toMatch(
    /Pembayaran Rp [\d.]+ juga dicatat oleh .+ \(.+\)\. Cek apakah pelanggan benar membayar/,
  );
  expect(pane).toContain('Jika tidak, batalkan salah satu di Kas.');
  fireEvent.click(screen.getByTestId('repair.desk.attention.flagged.openEntry'));
  expect(opened.map((entry) => entry.id)).toEqual([second]);
  cleanup();
  // Once one of the two is cancelled there is nothing left to look at.
  await runtime.money.run('voidPayment', { entryId: second, reason: 'Dicatat dua kali' } as never);
  render(
    <TooltipProvider>
      <RepairRuntimeProvider runtime={flagged(runtime, MONEY_CONFLICT_KEY.paidTwice, second)}>
        <AttentionPage now={() => Date.now()} refused={0} onOpenList={() => undefined} />
      </RepairRuntimeProvider>
    </TooltipProvider>,
  );
  await screen.findAllByRole('tab');
  expect(screen.queryAllByText(/Pembayaran mungkin tercatat dua kali/)).toHaveLength(0);
});

it('money two devices both gave back shows the other one, with nothing to cancel', async () => {
  const runtime = demoRepairRuntime('owner', { now: Date.now() });
  const owed = (await runtime.money.query('openBalances', {} as never)).rows as readonly {
    documentId: string;
    documentKind: string;
    documentLabel: string;
    balance: number;
  }[];
  const bill = owed.find((row) => row.balance > 0)!;
  const document = {
    kind: bill.documentKind,
    id: bill.documentId,
    label: bill.documentLabel,
  };
  await runtime.money.run('receivePayments', {
    document,
    payments: [{ account: 'cash', amount: bill.balance, tendered: null }],
  } as never);
  for (const reason of ['Batal ganti LCD', 'Uang kembali']) {
    await runtime.money.run('refund', {
      document,
      amount: 20_000,
      account: 'cash',
      reason,
    } as never);
  }
  const money = await runtime.money.query('documentMoney', {
    kind: document.kind,
    id: document.id,
  });
  const second = (money.rows[0]!.entries as readonly MoneyEntryRow[]).find(
    (entry) => entry.kind === 'refund_paid' && entry.reason === 'Uang kembali',
  )!;
  const pane = await openFlag(
    flagged(runtime, MONEY_CONFLICT_KEY.refundedTwice, second.id),
    /Uang dikembalikan dua kali/,
  );
  expect(pane).toMatch(/juga mengembalikan Rp 20\.000 \(.+\)\. Cek apakah pelanggan menerima/);
  expect(screen.queryByTestId('repair.desk.attention.flagged.openEntry')).toBeNull();
});

it('cancelling a matched payment warns first, and Perlu dicek says who did it', async () => {
  const runtime = demoRepairRuntime('owner', { now: Date.now() });
  const checks = await runtime.money.query('paymentChecks', {} as never);
  const payment = (checks.rows as readonly MoneyEntryRow[]).find(
    (row) => row.kind === 'payment_received' && row.voidLock === null,
  )!;
  await runtime.money.run('checkPayment', { entryId: payment.id, outcome: 'matched' } as never);
  render(
    <TooltipProvider>
      <MoneyRuntimeProvider runtime={moneyRuntimeOf(runtime, () => null)}>
        <KasPage now={Date.now} open={{ nonce: 1, target: { kind: 'void', entry: payment } }} />
      </MoneyRuntimeProvider>
    </TooltipProvider>,
  );
  expect((await screen.findByTestId('money.desk.void.matched')).textContent).toBe(
    'Pembayaran ini sudah cocok dengan catatan bank, jadi uangnya sudah masuk. Batalkan hanya jika salah catat.',
  );
  fireEvent.change(screen.getByTestId('money.desk.void.reason'), {
    target: { value: 'Tercatat dua kali' },
  });
  fireEvent.click(screen.getByTestId('money.desk.void.submit'));
  await waitFor(() => expect(screen.queryByTestId('money.desk.void')).toBeNull());
  cleanup();

  const opened: [MoneyEntryRow, string][] = [];
  const pane = await openFlag(
    flagged(runtime, MONEY_CONFLICT_KEY.voidedAfterMatch, payment.id),
    /Batal setelah cocok/,
    (entry, opensTo) => opened.push([entry, opensTo]),
  );
  expect(pane).toContain('Tercatat dua kali');
  expect(pane).toContain('Cek lagi di catatan bank.');
  expect(pane).toMatch(/Dibatalkan olehAndi/);
  // The way to the record leads: the first button under the name, before the quieter one.
  const openEntry = screen.getByTestId('repair.desk.attention.flagged.openEntry');
  expect(
    openEntry.compareDocumentPosition(screen.getByTestId('repair.desk.attention.flagged.check')) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  fireEvent.click(openEntry);
  expect(opened).toHaveLength(1);
  expect(opened[0]![1]).toBe('read');
  cleanup();

  // Kas shows it on its own day, picked out, with nothing left to cancel.
  render(
    <TooltipProvider>
      <MoneyRuntimeProvider runtime={moneyRuntimeOf(runtime, () => null)}>
        <KasPage
          now={Date.now}
          open={{ nonce: 1, target: { kind: 'record', entry: opened[0]![0] } }}
        />
      </MoneyRuntimeProvider>
    </TooltipProvider>,
  );
  expect(await screen.findByTestId(`money.desk.history.table.row.${payment.id}`)).toBeDefined();
  expect(screen.queryByTestId('money.desk.void')).toBeNull();
  expect(screen.queryByTestId(`money.desk.history.void.${payment.id}`)).toBeNull();
});

it('cash out under a clock set back says to check the drawer', async () => {
  const runtime = demoRepairRuntime('owner', { now: Date.now() });
  const entry = await payRent(runtime, 90_000);
  const pane = await openFlag(
    flagged(runtime, MONEY_CONFLICT_KEY.cashOutBackdated, entry),
    /Tanggal mundur/,
    () => undefined,
  );
  expect(pane).toMatch(
    /Tanggal di perangkat Andi Pratama salah, dan uang keluarnya melebihi batas harian\. Cek uang di laci\./,
  );
  expect(screen.getByTestId('repair.desk.attention.flagged.openEntry')).toBeDefined();
});
