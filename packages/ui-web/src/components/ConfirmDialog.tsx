import { Button } from './Button.js';
import { Dialog } from './Dialog.js';

/** Asks once before something that cannot be taken back, saying what will happen. */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  closeLabel,
  destructive = false,
  onConfirm,
  onCancel,
  onClose,
  testId,
}: {
  readonly open: boolean;
  readonly title: string;
  /** Several are drawn as a paragraph each. */
  readonly message: string | readonly string[];
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly closeLabel: string;
  readonly destructive?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  /** The cross and Escape, where the safe answer does something too; otherwise `onCancel`. */
  readonly onClose?: (() => void) | undefined;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  return (
    <Dialog
      open={open}
      onRequestClose={onClose ?? onCancel}
      title={title}
      description={
        typeof message === 'string'
          ? message
          : message.map((line) => (
              <span key={line} className="mt-2 block first:mt-0">
                {line}
              </span>
            ))
      }
      closeLabel={closeLabel}
      size="sm"
      testId={testId}
      footer={
        <>
          {/* The safe answer has the focus, so a stray Enter keeps what is there; where cancelling
              does something too, the answer that asks more has it. */}
          <Button
            label={cancelLabel}
            onClick={onCancel}
            data-dialog-focus={onClose === undefined ? true : undefined}
            data-testid={`${testId ?? 'confirm'}.cancel`}
          />
          <Button
            label={confirmLabel}
            variant={destructive ? 'danger' : 'primary'}
            onClick={onConfirm}
            data-dialog-focus={onClose === undefined ? undefined : true}
            data-testid={`${testId ?? 'confirm'}.confirm`}
          />
        </>
      }
    />
  );
}
