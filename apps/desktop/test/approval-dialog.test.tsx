// The PC's answer to one request, over a stand-in port: an approver whose limit it is beyond is
// offered only rejecting, said up front instead of refused after "Setujui".
import { initI18n } from '@bolusi/i18n';
import idApprovalsCatalog from '@bolusi/modules/approvals/i18n/id.json';
import enApprovalsCatalog from '@bolusi/modules/approvals/i18n/en.json';
import idRepairCatalog from '@bolusi/modules/repair/i18n/id.json';
import enRepairCatalog from '@bolusi/modules/repair/i18n/en.json';
import { registerRepairCatalog } from '@bolusi/modules/repair/desktop';
import { ApprovalDialog, registerApprovalsCatalog } from '@bolusi/modules/approvals/desktop';
import type { ApprovalRow, ApprovalsPort } from '@bolusi/modules/approvals';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  initI18n({ locale: 'id' });
  registerApprovalsCatalog({ id: idApprovalsCatalog, en: enApprovalsCatalog });
  registerRepairCatalog({ id: idRepairCatalog, en: enRepairCatalog });
});
afterEach(cleanup);

const REQUEST: ApprovalRow = {
  id: 'ap-1',
  kind: 'repair.downPayment',
  targetType: 'repair_ticket',
  targetId: 't-1',
  targetName: null,
  input: { ticketId: 't-1', amount: 40_000, reason: 'Salah ketik' },
  amount: 60_000,
  reason: 'Salah ketik',
  requestedBy: 'u-siti',
  requestedByName: 'Siti Rahayu',
  requestedAt: Date.UTC(2026, 9, 28, 3),
  status: 'waiting',
  decidedBy: null,
  decidedByName: null,
  decidedAt: null,
  note: null,
  mine: false,
  canDecide: true,
  held: null,
  counted: 60_000,
  limitedBy: 'money.void_payment',
  countsInDay: true,
  openPermit: false,
  aiDrafted: false,
  subject: null,
};

function open(amount: number | null, held: string | null = null) {
  const run = vi.fn(async () => ({}));
  const port = {
    roomOf: () => (amount === null ? null : { amount, byDay: false, perRecord: amount }),
    run,
  } as unknown as ApprovalsPort;
  const onDone = vi.fn();
  render(
    <ApprovalDialog
      port={port}
      request={{ ...REQUEST, held }}
      description={{ title: 'DP yang benar', amount: 'Rp\u00A040.000', notes: [] }}
      onDone={onDone}
      onClose={() => undefined}
    />,
  );
  return { run, onDone };
}

describe('ApprovalDialog', () => {
  it('offers a manager only rejecting a request beyond their limit, with the note', async () => {
    const { run, onDone } = open(30_000);
    expect(screen.getByTestId('approvals.desk.dialog.approve')).toHaveProperty('disabled', true);
    expect(screen.getByTestId('approvals.desk.dialog.held').textContent).toBe(
      'Melebihi batas Anda (Rp\u00A030.000). Hanya pemilik yang bisa menyetujui.',
    );
    fireEvent.change(screen.getByTestId('approvals.desk.dialog.note'), {
      target: { value: 'Pakai nota asli' },
    });
    fireEvent.click(screen.getByTestId('approvals.desk.dialog.reject'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(run).toHaveBeenCalledWith('rejectRequest', {
      requestId: 'ap-1',
      note: 'Pakai nota asli',
    });
  });

  it('lets an approver within their limit (or with none) approve', () => {
    open(null);
    expect(screen.getByTestId('approvals.desk.dialog.approve')).toHaveProperty('disabled', false);
    expect(screen.queryByTestId('approvals.desk.dialog.held')).toBeNull();
    cleanup();
    open(60_000);
    expect(screen.getByTestId('approvals.desk.dialog.approve')).toHaveProperty('disabled', false);
  });

  it('says why nobody can approve it for now, and still takes a no', async () => {
    const { run } = open(null, 'repair.refusal.outside');
    expect(screen.getByTestId('approvals.desk.dialog.approve')).toHaveProperty('disabled', true);
    expect(screen.getByTestId('approvals.desk.dialog.held').textContent).toBe(
      'HP masih diservis di luar. Catat dulu HP sudah kembali.',
    );
    fireEvent.click(screen.getByTestId('approvals.desk.dialog.reject'));
    await waitFor(() => expect(run).toHaveBeenCalledWith('rejectRequest', expect.anything()));
  });
});
