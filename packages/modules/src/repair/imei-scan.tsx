// Reading a phone's IMEI with the camera instead of typing it: the barcode on its box, or the one
// many phones show on the *#06# screen, or else the IMEI printed as text beside it. A build without
// a camera scanner (the counter PC, which takes a USB scanner as typing) offers no scan. The code
// and the text are read on this device, never sent.
import { useState } from 'react';

import { imeisIn, imeisInPrint } from './contact.js';
import { tn } from './i18n.js';
import { useRepairRuntime } from './runtime.js';

export interface ImeiScan {
  /** Open the scanner. Absent ⇒ this device cannot scan. */
  readonly scan: (() => void) | undefined;
  /** Why the last code read was not taken; cleared by the next scan or by typing. */
  readonly problem: string | undefined;
  readonly clearProblem: () => void;
}

/**
 * The scanner for the IMEI field. The camera passes over a box's other barcodes (EAN, serial
 * number) and stops at the first code holding an IMEI; the field takes the first IMEI in it (a
 * dual-SIM box's QR code lists IMEI 1 first). Read from printed text, IMEI 1 is the first line
 * from the top holding one. A scanner that ignores `accept` and hands back a
 * code with none fills nothing and says what to scan instead.
 */
export function useImeiScan(onImei: (imei: string) => void): ImeiScan {
  const { scanCode } = useRepairRuntime();
  const [problem, setProblem] = useState<string | undefined>(undefined);
  return {
    scan:
      scanCode === undefined
        ? undefined
        : () => {
            setProblem(undefined);
            void scanCode({
              accept: (code) => imeisIn(code).length > 0,
              hint: tn('repair.device.scanImeiHint'),
              refused: tn('repair.device.scanNoImei'),
              digits: true,
              fromText: {
                pick: (lines) => imeisInPrint(lines)[0],
                label: tn('repair.device.scanReadImei'),
                missing: tn('repair.device.scanTextNoImei'),
              },
            }).then(
              (code) => {
                if (code === null) return;
                const [imei] = imeisIn(code);
                if (imei === undefined) setProblem(tn('repair.device.scanNoImei'));
                else onImei(imei);
              },
              () => setProblem(tn('repair.device.scanFailed')),
            );
          },
    problem,
    clearProblem: () => setProblem(undefined),
  };
}
