// Renaming this PC from Settings > Komputer ini. Online only: the server takes the name first, and
// the core then shows it here; a refusal keeps the dialog open with the reason.
import { staffAdminFailure, type StaffAdminFailure } from '@bolusi/core';
import {
  deviceNameProblem,
  RENAME_FAILURE_KEY,
  RENAME_PROBLEM_KEY,
} from '@bolusi/device/models/settings/rename';
import { t } from '@bolusi/i18n';
import { Banner, Button, Dialog, TextField } from '@bolusi/ui-web';
import { useState } from 'react';

/** What the device is called: this computer, or in the web app this browser. */
export const DEVICE_WORDS = {
  pc: {
    title: 'auth.pc.settings.thisPc',
    name: 'auth.pc.deviceNameField',
    example: 'auth.pc.deviceNamePlaceholder',
    rename: 'auth.rename.titlePc',
  },
  browser: {
    title: 'auth.web.thisBrowser',
    name: 'auth.web.deviceNameField',
    example: 'auth.web.deviceNamePlaceholder',
    rename: 'auth.web.renameTitle',
  },
} as const;
export type DeviceWords = (typeof DEVICE_WORDS)[keyof typeof DEVICE_WORDS];

/** What a refused rename says on the PC: offline asks to connect this computer, not a phone. */
function failureText(failure: StaffAdminFailure): string {
  return failure === 'offline'
    ? t('auth.pc.settings.staffOffline')
    : t(RENAME_FAILURE_KEY[failure]);
}

export function RenameDeviceDialog({
  current,
  words,
  onRename,
  onClose,
}: {
  readonly current: string;
  readonly words: DeviceWords;
  /** REJECTS with a `StaffAdminError`. */
  readonly onRename: (name: string) => Promise<void>;
  readonly onClose: () => void;
}): React.JSX.Element {
  const [name, setName] = useState(current);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<StaffAdminFailure | null>(null);
  const problem = deviceNameProblem(name);

  const save = (): void => {
    setAttempted(true);
    if (problem !== null || busy) return;
    if (name.trim() === current) {
      onClose();
      return;
    }
    setBusy(true);
    setFailure(null);
    onRename(name.trim()).then(onClose, (error: unknown) => {
      setBusy(false);
      setFailure(staffAdminFailure(error));
    });
  };

  return (
    <Dialog
      open
      onRequestClose={() => (busy ? undefined : onClose())}
      title={t(words.rename)}
      closeLabel={t('core.action.close')}
      size="sm"
      testId="desktop.rename"
      banner={
        failure === null ? undefined : (
          <Banner
            tone={failure === 'offline' ? 'warning' : 'danger'}
            message={failureText(failure)}
          />
        )
      }
      footer={
        <>
          <Button label={t('core.action.back')} onClick={onClose} disabled={busy} />
          <Button
            label={t('core.action.save')}
            variant="primary"
            onClick={save}
            busy={busy}
            data-testid="desktop.rename.save"
          />
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <TextField
          label={t(words.name)}
          placeholder={t(words.example)}
          error={attempted && problem !== null ? t(RENAME_PROBLEM_KEY[problem]) : undefined}
          value={name}
          onChange={(event) => {
            setFailure(null);
            setName(event.target.value);
          }}
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
          autoFocus
          data-testid="desktop.rename.name"
        />
      </form>
    </Dialog>
  );
}
