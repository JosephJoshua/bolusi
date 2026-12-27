// A nota page photographed twice, on the counter PC: said once with the way to take one away, and
// asked about before its goods are counted twice. A nota that does say the same twice goes on.
import { t } from '@bolusi/i18n';
import { Button, ConfirmDialog } from '@bolusi/ui-web';
import { TriangleAlert } from 'lucide-react';
import { useState } from 'react';

import { tp } from '../i18n.js';
import type { NotaRepeat } from '../receive-form.js';

export function RepeatNotice({
  repeat,
  onRemove,
  testId,
}: {
  readonly repeat: NotaRepeat;
  readonly onRemove: (page: NotaRepeat) => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid={testId}>
      <p className="inline-flex items-center gap-1 text-body text-warning">
        <TriangleAlert size={16} className="shrink-0" aria-hidden />
        {repeat.text}
      </p>
      <Button
        label={tp('purchasing.notaOrder.removePage', { number: repeat.number })}
        variant="text"
        size="sm"
        onClick={() => onRemove(repeat)}
        data-testid={`${testId}.remove`}
      />
    </div>
  );
}

/** Goes on at once, or asks first while a page repeats another. */
export function useRepeatAsk(
  repeat: NotaRepeat | null,
  to: 'receive' | 'order',
  act: () => void,
  testId: string,
): { readonly go: () => void; readonly dialog: React.JSX.Element | null } {
  const [asking, setAsking] = useState(false);
  return {
    go: () => (repeat === null ? act() : setAsking(true)),
    dialog:
      asking && repeat !== null ? (
        <ConfirmDialog
          open
          title={tp(`purchasing.receive.nota.repeatTitle.${to}`)}
          message={repeat.message}
          confirmLabel={tp(`purchasing.receive.nota.repeatConfirm.${to}`)}
          cancelLabel={t('core.action.back')}
          closeLabel={t('core.action.close')}
          onConfirm={() => {
            setAsking(false);
            act();
          }}
          onCancel={() => setAsking(false)}
          testId={`${testId}.repeatAsk`}
        />
      ) : null,
  };
}
