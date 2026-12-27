// The receipt printer page says what a refused search needs: Lokasi on an older Android, or Bluetooth.
import { demoRepairRuntime } from '@bolusi/modules/repair/demo';
import { PrinterProblem, RepairRuntimeProvider } from '@bolusi/modules/repair/screens';
import { ReceiptPrinterScreen, tsales } from '@bolusi/modules/sales/screens';
import { act } from 'react';
import { expect, test } from 'vitest';

import { render, textsIn } from '../../../../../packages/ui/test/render.js';

async function said(reason: PrinterProblem['reason']): Promise<readonly string[]> {
  const demo = demoRepairRuntime('owner');
  const receipt = demo.printing!.receipt!;
  const runtime = {
    ...demo,
    printing: {
      ...demo.printing!,
      receipt: {
        ...receipt,
        printers: {
          ...receipt.printers!,
          list: () => Promise.reject(new PrinterProblem(reason)),
        },
      },
    },
  };
  const screen = render(
    <RepairRuntimeProvider runtime={runtime}>
      <ReceiptPrinterScreen chrome={{ syncChip: null, avatar: null }} onClose={() => undefined} />
    </RepairRuntimeProvider>,
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return textsIn(screen.get('sales.receiptPrinter.off'));
}

test('a refused search says to turn on Lokasi or Bluetooth, whichever is the reason', async () => {
  expect(await said('locationOff')).toContain(tsales('sales.receipt.locationOff'));
  expect(await said('bluetoothOff')).toContain(tsales('sales.receipt.bluetoothOff'));
});
