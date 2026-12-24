// Xendit for a harness server (qris/service.ts): one account, QRs it makes up, and Xendit's test
// mode paying a QR in full when the counter asks it to (`money.qris.simulate`). It decides nothing
// about Bolusi's money: the real QRIS service records each payment it reads here.
import {
  createSecretSealer,
  type QrisConfig,
  type XenditPort,
  type XenditQr,
  type XenditQrPayment,
} from '@bolusi/server/test-support';

/** A Xendit test-mode secret key for a harness QRIS method. */
export const HARNESS_XENDIT_KEY = 'xnd_development_harness0123456789abcdef';

export class HarnessXendit implements XenditPort {
  readonly #qrs = new Map<string, { amount: number; payments: XenditQrPayment[] }>();
  #made = 0;

  setQrWebhook() {
    return Promise.resolve({
      callbackToken: 'harness-callback-token',
      environment: 'test' as const,
    });
  }

  createDynamicQr(_key: unknown, input: { readonly amount: number }): Promise<XenditQr> {
    this.#made += 1;
    const qrId = `qr_${String(this.#made)}`;
    this.#qrs.set(qrId, { amount: input.amount, payments: [] });
    return Promise.resolve({ qrId, qrString: `harness-qr-${String(this.#made)}` });
  }

  listQrPayments(_secretKey: string, qrId: string): Promise<readonly XenditQrPayment[]> {
    return Promise.resolve(this.#qrs.get(qrId)?.payments ?? []);
  }

  /** Never says: the harness's banks keep nothing. */
  paymentFee() {
    return Promise.resolve(null);
  }

  simulateQrPayment(_secretKey: string, qrId: string, amount: number): Promise<void> {
    const qr = this.#qrs.get(qrId);
    if (qr !== undefined) {
      qr.payments.push({ paymentId: `qrpy_${qrId}`, amount, succeeded: true, paidAt: null });
    }
    return Promise.resolve();
  }
}

/** QRIS for a harness server: test keys allowed for the businesses in `testTenants`. */
export function harnessQris(testTenants: ReadonlySet<string>): QrisConfig {
  return {
    sealer: createSecretSealer(Buffer.alloc(32, 7).toString('base64')),
    xendit: new HarnessXendit(),
    publicUrl: 'https://api.bolusi.test',
    testTenants,
  };
}
