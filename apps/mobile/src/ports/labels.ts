// Barcode labels on A4 sheets, through the phone's print dialog (`InventoryRuntime.labelPrinter`).
import type { PrintPlatform } from '@bolusi/device/bootstrap/repair-printing';
import { LABEL_SHEET, type LabelSheetPrinter } from '@bolusi/modules/inventory/screens';
import { PrinterProblem } from '@bolusi/modules/repair/screens';

export function labelSheets(platform: Pick<PrintPlatform, 'print'>): LabelSheetPrinter {
  const paper = { widthMm: LABEL_SHEET.pageWidthMm, heightMm: LABEL_SHEET.pageHeightMm };
  return {
    kind: 'sheet',
    async print(html) {
      try {
        return (await platform.print({ html, paper })) === 'cancelled' ? 'cancelled' : 'opened';
      } catch (error) {
        if (error instanceof PrinterProblem && error.reason === 'stuck') return 'stuck';
        throw error;
      }
    },
  };
}
