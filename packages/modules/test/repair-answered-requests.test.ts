// The answer to a request, told to whoever asked: once, only for one seen waiting, in words that
// name the decision, the approver and the servisan, and opening the record it was about.
import { initI18n } from '@bolusi/i18n';
import { beforeAll, expect, test } from 'vitest';

import type { ApprovalRow } from '../src/approvals/index.js';
import { MONEY_APPROVAL_KIND, MONEY_ENTRY_ENTITY } from '../src/money/constants.js';
import { PAY_APPROVAL_KIND, PAY_EMPLOYEE_ENTITY } from '../src/pay/constants.js';
import { answeredRecord, answerWords, newlyAnswered } from '../src/repair/answered-requests.js';
import { registerRepairCatalog } from '../src/repair/i18n.js';
import enCatalog from '../src/repair/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/repair/i18n/id.json' with { type: 'json' };
import { REPAIR_DOCUMENT_KIND } from '../src/repair/money-document.js';
import {
  SALES_APPROVAL_KIND,
  SALES_DOCUMENT_KIND,
  SALES_SALE_ENTITY,
} from '../src/sales/constants.js';
import { PERSON_RECORD_KIND } from '../src/screen-kit/record-opener.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerRepairCatalog({ id: idCatalog, en: enCatalog });
});

function request(over: Partial<ApprovalRow> = {}): ApprovalRow {
  return {
    id: 'r1',
    kind: MONEY_APPROVAL_KIND.refund,
    targetType: REPAIR_DOCUMENT_KIND,
    targetId: 't1',
    targetName: null,
    input: { account: 'cash' },
    amount: 50_000,
    counted: 50_000,
    subject: null,
    reason: 'Salah bayar',
    requestedBy: 'siti',
    requestedByName: 'Siti',
    requestedAt: 1,
    status: 'waiting',
    decidedBy: null,
    decidedByName: null,
    decidedAt: null,
    note: null,
    mine: true,
    canDecide: false,
    openPermit: false,
    ...over,
  } as ApprovalRow;
}

test('an answer is told once, and only for a request seen waiting', () => {
  const seen = new Set<string>();
  const old = request({ id: 'old', status: 'rejected' });
  expect(newlyAnswered([request(), old], seen)).toEqual([]);
  const answered = request({ status: 'approved' });
  expect(newlyAnswered([answered, old], seen)).toEqual([answered]);
  expect(newlyAnswered([answered, old], seen)).toEqual([]);
});

test('one taken back, or closed because its record moved on, is no answer', () => {
  const seen = new Set<string>();
  newlyAnswered([request(), request({ id: 'r2' })], seen);
  expect(
    newlyAnswered(
      [request({ status: 'withdrawn' }), request({ id: 'r2', status: 'closed' })],
      seen,
    ),
  ).toEqual([]);
});

test('it says who answered, what was asked and on which servisan, with their note', () => {
  const approved = request({ status: 'approved', decidedByName: 'Andi' });
  expect(answerWords(approved, 'K7Q-0001')).toEqual({
    message: 'Disetujui: Uang yang dikembalikan Rp\u00a050.000',
    detail: 'Andi · K7Q-0001',
  });
  const rejected = request({ status: 'rejected', decidedByName: 'Andi', note: 'Cek nota dulu' });
  expect(answerWords(rejected, null)).toEqual({
    message: 'Ditolak: Uang yang dikembalikan Rp\u00a050.000',
    detail: 'Andi\n“Cek nota dulu”',
  });
});

test('it opens the servisan, sale or person asked about; a cart’s discount has no record yet', () => {
  expect(answeredRecord(request())).toEqual({ kind: REPAIR_DOCUMENT_KIND, id: 't1' });
  expect(answeredRecord(request({ targetType: 'repair_ticket' }))?.kind).toBe(REPAIR_DOCUMENT_KIND);
  const sale = { targetType: SALES_SALE_ENTITY };
  expect(answeredRecord(request({ ...sale, kind: SALES_APPROVAL_KIND.cancel }))?.kind).toBe(
    SALES_DOCUMENT_KIND,
  );
  expect(answeredRecord(request({ ...sale, kind: SALES_APPROVAL_KIND.discount }))).toBeNull();
  const kasbon = { kind: PAY_APPROVAL_KIND.advance, targetType: PAY_EMPLOYEE_ENTITY };
  expect(answeredRecord(request(kasbon))?.kind).toBe(PERSON_RECORD_KIND);
  // Money taken from the drawer has no page of its own: no app lists its kind, so nothing opens.
  expect(answeredRecord(request({ targetType: MONEY_ENTRY_ENTITY }))?.kind).toBe(
    MONEY_ENTRY_ENTITY,
  );
});

test('an approved cancel whose servisan was opened again is not told', () => {
  const undone = request({
    id: 'u1',
    status: 'approved',
    subject: { label: 'S-1', lines: [], undone: true },
  });
  expect(newlyAnswered([undone], new Set(['u1']))).toEqual([]);
  // Control: the same answer still in force is.
  const standing = { ...undone, subject: { label: 'S-1', lines: [] } };
  expect(newlyAnswered([standing], new Set(['u1']))).toEqual([standing]);
});
