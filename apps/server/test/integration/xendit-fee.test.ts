// Reading what Xendit kept of a payment (qris/xendit.ts `paymentFee`) from its transaction list, as
// docs.xendit.co/apidocs/list-transactions describes it and test mode answers it. Only a settled fee of that very payment is
// taken: anything else reads as "not said yet", so the day is counted again later.
import { expect, test } from 'vitest';

import { XENDIT_PROCESSING_FEE, XenditRefusal, createXenditClient } from '../../src/qris/xendit.js';

const paid = {
  product_id: '1',
  cashflow: 'MONEY_IN',
  status: 'SUCCESSFUL',
  amount: 150_000,
  net_amount: 148_834.5,
  fee: { xendit_fee: 1_050, value_added_tax: 115.5, status: 'COMPLETED' },
};

function feeFrom(body: unknown, status = 200) {
  const asked: string[] = [];
  const client = createXenditClient({
    fetchImpl: (url) => {
      asked.push(String(url));
      return Promise.resolve(Response.json(body, { status }));
    },
  });
  return { asked, fee: client.paymentFee('xnd_development_key', 'qrpy_1') };
}

test('the fee with its tax and the processing fee, in whole rupiah, of the payment asked about', async () => {
  const { asked, fee } = feeFrom({
    data: [{ ...paid, product_id: '2', net_amount: 1 }, paid],
  });
  expect(await fee).toBe(1_166 + XENDIT_PROCESSING_FEE);
  expect(asked[0]).toMatch(/\/transactions\?product_id=1$/);
  expect(await feeFrom({ data: [{ ...paid, net_amount: 150_000 }] }).fee).toBe(
    XENDIT_PROCESSING_FEE,
  );
  expect(await feeFrom({ data: [{ ...paid, status: 'SUCCESS' }] }).fee).toBe(
    1_166 + XENDIT_PROCESSING_FEE,
  );
});

test.each([
  ['nothing listed yet', []],
  ['another payment', [{ ...paid, product_id: '2' }]],
  ['a payment that did not go through', [{ ...paid, status: 'FAILED' }]],
  ['a fee still pending', [{ ...paid, fee: { ...paid.fee, status: 'PENDING' } }]],
  ['money out', [{ ...paid, cashflow: 'MONEY_OUT' }]],
  ['more arriving than was paid', [{ ...paid, net_amount: 150_001 }]],
  ['no figure', [{ ...paid, net_amount: undefined }]],
])('%s is not a fee', async (_, data) => {
  expect(await feeFrom({ data }).fee).toBeNull();
});

test('a key that may not read transactions is refused as such', async () => {
  const error = await feeFrom({ error_code: 'REQUEST_FORBIDDEN_ERROR' }, 403).fee.catch(
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(XenditRefusal);
  expect((error as XenditRefusal).reason).toBe('keyNotAllowed');
});
