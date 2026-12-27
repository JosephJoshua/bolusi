// Writing down what the customer agreed to before their phone is opened, the same on the phone and
// the PC. Each app only draws the form.
import { useState } from 'react';

import { useActionRunner } from '../screen-kit/index.js';

import {
  agreedRisks,
  hasRisks,
  NO_RISKS,
  RISK_KEY,
  RISKS,
  sameRisks,
  type AgreedRisks,
  type Risk,
} from './agreed-risks.js';
import { tn } from './i18n.js';
import type { TicketDetailRow } from './queries.js';
import { useRepairRuntime } from './runtime.js';

/** The questions of the form, shared by the intake and the servisan's own step. */
export function risksForm(value: AgreedRisks, onChange: (next: AgreedRisks) => void) {
  return {
    risks: RISKS.map((risk) => ({ value: risk, label: tn(RISK_KEY[risk]) })),
    picked: (risk: Risk): boolean => value.risks.includes(risk),
    toggle: (risk: Risk): void =>
      onChange({
        ...value,
        risks: value.risks.includes(risk)
          ? value.risks.filter((one) => one !== risk)
          : [...value.risks, risk],
      }),
    other: value.other,
    setOther: (other: string): void => onChange({ ...value, other }),
    dataOptions: [
      { value: 'yes' as const, label: tn('repair.risks.eraseYes') },
      { value: 'no' as const, label: tn('repair.risks.eraseNo') },
    ],
    data: (value.dataErase === null ? '' : value.dataErase ? 'yes' : 'no') as 'yes' | 'no' | '',
    setData: (answer: 'yes' | 'no' | ''): void =>
      onChange({ ...value, dataErase: answer === '' ? null : answer === 'yes' }),
  };
}

export function useAgreeRisks(ticket: Pick<TicketDetailRow, 'id' | 'events'>, onDone: () => void) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  // What stood when the step opened: a colleague's answer syncing in does not change the form.
  const [was] = useState<AgreedRisks>(() => {
    const standing = agreedRisks(ticket);
    if (standing === null) return NO_RISKS;
    const { risks, other, dataErase } = standing;
    return { risks, other, dataErase };
  });
  const [value, setValue] = useState(was);
  const changed = !sameRisks(value, was);
  const submit = (): void => {
    if (!changed) return;
    void runner
      .run(() => runtime.run('agreeRisks', { ticketId: ticket.id, agreed: value }))
      .then((result) => {
        if (result !== undefined) onDone();
      });
  };
  return {
    runner,
    value,
    setValue,
    changed,
    hint: changed ? null : tn(hasRisks(was) ? 'repair.risks.hintSame' : 'repair.risks.hintEmpty'),
    submit,
  };
}
