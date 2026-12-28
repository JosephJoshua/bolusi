// The BPJS forms' rules, shared by the phone steps and the PC dialogs (bpjs.ts): the business's
// setting with its rates, and the programmes one person is in. Screens only draw.
import { useState } from 'react';

import { useActionRunner } from '../screen-kit/index.js';

import {
  BPJS_PROGRAMMES,
  bpjsRateFromText,
  bpjsRateText,
  type BpjsProgramme,
  type BpjsRates,
} from './bpjs.js';
import { payAmount, type MissingKey } from './forms.js';
import type { BpjsSettingRow } from './queries.js';
import { usePayRuntime } from './runtime.js';

/** The programmes that have a wage cap: their cap is a field of its own. */
export const CAPPED_PROGRAMMES: readonly BpjsProgramme[] = ['kesehatan', 'jp'];
/** The programmes the worker pays a share of; JKK and JKM are the store's alone. */
export const WORKER_PROGRAMMES: readonly BpjsProgramme[] = ['kesehatan', 'jht', 'jp'];

interface RateFields {
  readonly worker: string;
  readonly store: string;
  readonly cap: string;
}

function fieldsOf(rates: BpjsRates): Record<BpjsProgramme, RateFields> {
  return Object.fromEntries(
    BPJS_PROGRAMMES.map((programme) => {
      const rate = rates[programme];
      return [
        programme,
        {
          worker: bpjsRateText(rate.worker),
          store: bpjsRateText(rate.store),
          cap: rate.cap === null ? '' : String(rate.cap),
        },
      ];
    }),
  ) as Record<BpjsProgramme, RateFields>;
}

/**
 * BPJS and PPh 21 for the whole business: each on or off, and each BPJS programme's shares and cap.
 * The official rates come filled in; whatever is typed is checked here before it is sent.
 */
export function useBpjsForm(current: BpjsSettingRow, onDone: () => void) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const [on, setOn] = useState(current.on);
  const [taxOn, setTaxOn] = useState(current.taxOn);
  const start = fieldsOf(current.rates);
  const [fields, setFields] = useState(start);
  const set = (programme: BpjsProgramme, part: keyof RateFields, text: string): void => {
    setFields((was) => ({ ...was, [programme]: { ...was[programme], [part]: text } }));
  };
  const rates: Partial<Record<BpjsProgramme, BpjsRates[BpjsProgramme]>> = {};
  let missing: {
    readonly field: `${BpjsProgramme}.${keyof RateFields}`;
    readonly says: MissingKey;
  } | null = null;
  for (const programme of BPJS_PROGRAMMES) {
    const typed = fields[programme];
    const worker = WORKER_PROGRAMMES.includes(programme) ? bpjsRateFromText(typed.worker) : 0;
    const store = bpjsRateFromText(typed.store);
    const cap = CAPPED_PROGRAMMES.includes(programme) ? payAmount(typed.cap) : null;
    if (worker === null || store === null) {
      const part = worker === null ? 'worker' : 'store';
      missing ??= { field: `${programme}.${part}`, says: 'pay.bpjs.missingRate' };
    } else if (CAPPED_PROGRAMMES.includes(programme) && (cap === null || cap === 0)) {
      missing ??= { field: `${programme}.cap`, says: 'pay.bpjs.missingCap' };
    } else rates[programme] = { worker, store, cap };
  }
  const bpjsDirty =
    on !== current.on ||
    BPJS_PROGRAMMES.some(
      (programme) =>
        fields[programme].worker !== start[programme].worker ||
        fields[programme].store !== start[programme].store ||
        fields[programme].cap !== start[programme].cap,
    );
  const taxDirty = taxOn !== current.taxOn;
  // Off keeps the rates as they were saved, ready for when it is turned on again.
  const checked = on ? missing : null;
  const submit = (): void => {
    if (checked !== null) return;
    void runner
      .run(async () => {
        if (bpjsDirty) {
          await runtime.run('setBpjs', { on, rates: on ? (rates as BpjsRates) : current.rates });
        }
        if (taxDirty) await runtime.run('setTax', { on: taxOn });
        return true;
      })
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    on,
    setOn,
    taxOn,
    setTaxOn,
    fields,
    set,
    missing: checked?.says ?? null,
    /** The field that line is about, as "jht.worker". */
    asks: checked?.field ?? null,
    dirty: bpjsDirty || taxDirty,
    submit,
  };
}
