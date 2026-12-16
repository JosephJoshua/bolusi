// "Garansi" in Settings on the PC: each item category's warranty in days, saved together. The
// fields and the save live in `useWarrantySettings`; this only draws them.
import { SettingsPanel, TextField } from '@bolusi/ui-web';
import { useEffect, useState } from 'react';

import { FormFooter, SaveBar } from '../../repair/desktop/Settings.js';
import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { useDoneNote } from '../../screen-kit/index.js';
import { tsales } from '../i18n.js';
import { useWarrantySettings } from '../warranty-settings.js';

export interface WarrantiesSettingsProps {
  /** Says whether changed days are unsaved, so Settings asks before leaving them. */
  readonly onDirtyChange?: ((dirty: boolean) => void) | undefined;
}

export function WarrantiesSettings({ onDirtyChange }: WarrantiesSettingsProps): React.JSX.Element {
  const [retry, setRetry] = useState(0);
  const settings = useWarrantySettings(retry);
  const { note, say } = useDoneNote();
  const testId = 'sales.desk.warranties';
  useEffect(() => {
    onDirtyChange?.(settings.dirty);
  }, [settings.dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  return (
    <SettingsPanel
      title={tsales('sales.warranty.title')}
      lead={tsales('sales.warranty.hint')}
      testId={testId}
    >
      <ActionError errorCode={settings.runner.errorCode} onDismiss={settings.runner.clearError} />
      <QueryPanel query={settings.query} onRetry={() => setRetry((n) => n + 1)}>
        {() =>
          settings.fields.length === 0 ? (
            <p className="text-body text-text-muted">{tsales('sales.warranty.empty')}</p>
          ) : (
            <ul
              aria-label={tsales('sales.warranty.title')}
              className="rounded-md border border-border bg-surface"
              data-testid={`${testId}.rows`}
            >
              {settings.fields.map((field) => (
                <li
                  key={field.categoryId}
                  className="flex items-center gap-4 border-b border-border px-4 py-1.5 last:border-b-0"
                >
                  <span className="min-w-0 flex-1 break-words text-body text-text">
                    {field.name}
                  </span>
                  <TextField
                    label={tsales('sales.warranty.days', { name: field.name })}
                    labelHidden
                    value={field.text}
                    onChange={(event) => settings.setText(field.categoryId, event.target.value)}
                    inputMode="numeric"
                    suffix={tsales('sales.warranty.dayUnit')}
                    error={field.error ?? undefined}
                    selectOnFocus
                    className="w-44 shrink-0"
                    inputClassName="tabular"
                    data-testid={`${testId}.days.${field.categoryId}`}
                  />
                </li>
              ))}
            </ul>
          )
        }
      </QueryPanel>
      {settings.fields.length === 0 ? null : (
        <FormFooter>
          <SaveBar
            dirty={settings.dirty}
            busy={settings.runner.busy}
            saved={note}
            onSave={() => {
              if (!settings.blocked) settings.save(say);
            }}
            onDiscard={settings.discard}
            saveLabel={tsales('sales.warranty.save')}
            testId={testId}
          />
        </FormFooter>
      )}
    </SettingsPanel>
  );
}
