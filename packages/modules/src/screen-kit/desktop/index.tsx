// Pieces every desktop module screen shares (React DOM, apps/desktop only): a read's states,
// a refused action's banner and the dialog frame a task is filled in.
import {
  errorAboveRetry,
  t,
  translateErrorCode,
  translateFailure,
  translateLoadError,
} from '@bolusi/i18n';
import { PIN_REFUSED, useSignInAgain } from '@bolusi/ui/sign-in-again';
import { Banner, Button, ConfirmDialog, Dialog, StatePanel } from '@bolusi/ui-web';
import { CloudOff, FileQuestion, KeyRound, LoaderCircle, Lock, SearchX } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import type { ActionRunner } from '../action.js';
import type { QueryState } from '../live.js';
import { useToastScope } from '../toast.js';
import { UnreadFields, useHasUnread, useWhyUnread } from '../unread-fields.js';

export { overlayOpen, typingInField } from '@bolusi/ui-web';

/** A refused action, in the dialog or pane it came from. */
export function ActionError({
  errorCode,
  onDismiss,
}: {
  readonly errorCode: string | null;
  readonly onDismiss: () => void;
}): React.JSX.Element | null {
  if (errorCode === null) return null;
  return (
    <Banner
      tone="danger"
      message={translateFailure(errorCode)}
      onDismiss={onDismiss}
      dismissLabel={t('core.action.close')}
    />
  );
}

/** A read's loading, no-access, missing and error states; `ready` renders through `children`. */
export function QueryPanel<TData>({
  query,
  onRetry,
  children,
}: {
  readonly query: QueryState<TData>;
  readonly onRetry: () => void;
  readonly children: (data: TData) => ReactNode;
}): React.JSX.Element {
  const signInAgain = useSignInAgain();
  switch (query.status) {
    case 'loading':
      return (
        <div className="flex justify-center py-12 text-text-muted">
          <LoaderCircle size={24} className="animate-spin" aria-label={t('core.status.loading')} />
        </div>
      );
    case 'unauthorized':
      return (
        <StatePanel
          icon={Lock}
          title={t('core.errors.PERMISSION_DENIED')}
          hint={t('core.unauthorized.askOwner')}
        />
      );
    case 'error':
      // The server did not take this person's PIN: trying again cannot help, signing in does.
      if (query.code === PIN_REFUSED && signInAgain !== null) {
        return (
          <StatePanel
            icon={KeyRound}
            title={translateErrorCode(query.code)}
            hint={signInAgain.hint}
            action={<Button label={signInAgain.label} onClick={signInAgain.onPress} />}
            testId="query.pinRefused"
          />
        );
      }
      // Not kept on this device and not pulled for this person yet: it fills in once online.
      if (query.code === 'NOT_ON_DEVICE') {
        return (
          <StatePanel
            icon={CloudOff}
            title={t('core.errors.NOT_ON_DEVICE')}
            hint={t('core.notOnDevice.hint')}
            testId="query.notOnDevice"
          />
        );
      }
      // Often a tapped notification whose record is still on its way: the read runs again as it lands.
      if (query.code === 'ENTITY_NOT_FOUND') {
        return (
          <StatePanel
            icon={SearchX}
            title={t('core.notYetHere.title')}
            hint={t('core.notYetHere.hint')}
            testId="query.notYetHere"
          />
        );
      }
      return (
        <StatePanel
          icon={FileQuestion}
          tone="danger"
          title={errorAboveRetry(
            translateLoadError(query.code, t('core.status.loadFailed')),
            t('core.action.retry'),
          )}
          action={
            <button
              type="button"
              onClick={onRetry}
              className="cursor-pointer text-body font-semibold text-primary hover:underline"
            >
              {t('core.action.retry')}
            </button>
          }
        />
      );
    case 'ready':
      return <>{children(query.data)}</>;
  }
}

/** What leaving a task with something typed asks, in the module's words. */
export interface DiscardCopy {
  readonly title: string;
  readonly message: string;
  readonly confirm: string;
  readonly keep: string;
}

interface TaskDialogProps {
  readonly title: string;
  readonly description?: ReactNode;
  readonly runner: ActionRunner;
  /** Something typed: leaving asks first, so a mis-click does not lose it. */
  readonly dirty: boolean;
  readonly discard: DiscardCopy;
  readonly onClose: () => void;
  readonly submitLabel: string;
  readonly onSubmit: () => void;
  readonly submitDisabled?: boolean | undefined;
  readonly destructive?: boolean | undefined;
  /** What is still missing, beside the buttons. */
  readonly hint?: string | null | undefined;
  /**
   * The question a held-back save asks ("Stok 3. Benar kirim 50? Tekan lagi untuk mengirim."). It
   * stands out, and the press that raised it, doubled by a quick hand, does not answer it.
   */
  readonly ask?: string | null | undefined;
  /** What the task comes to, first on the buttons' line, such as the amount being received. */
  readonly summary?: ReactNode;
  /** A second way to finish, such as saving and starting the next one; it takes Kembali's place. */
  readonly secondary?:
    | {
        readonly label: string;
        readonly onClick: () => void;
        /** Defaults to the submit's own state. */
        readonly disabled?: boolean | undefined;
        readonly testId: string;
      }
    | undefined;
  /** Nothing is left to do here: the submit only closes it, so Kembali would be the same button. */
  readonly nothingToKeep?: boolean | undefined;
  /**
   * A move that takes the record away (Arsipkan): red text at the start of the buttons' line, apart
   * from Kembali and the task's own button. It asks first itself.
   */
  readonly remove?:
    | {
        readonly label: string;
        readonly onClick: () => void;
        readonly disabled?: boolean | undefined;
        readonly testId: string;
      }
    | undefined;
  readonly size?: 'sm' | 'md' | 'lg' | 'xl';
  readonly children: ReactNode;
  readonly testId: string;
}

/** How long a just-asked question takes no answer: the second half of a double click is none. */
const ASK_HOLD_MS = 600;

/** One task in a dialog: the refusal above the body, Cancel and the task's own button below. */
export function TaskDialog(props: TaskDialogProps): React.JSX.Element {
  return (
    <UnreadFields>
      <TaskFrame {...props} />
    </UnreadFields>
  );
}

function TaskFrame({
  title,
  description,
  runner,
  dirty,
  discard,
  onClose,
  submitLabel,
  onSubmit,
  submitDisabled = false,
  destructive = false,
  hint,
  ask,
  summary,
  secondary,
  nothingToKeep = false,
  remove,
  size = 'sm',
  children,
  testId,
}: TaskDialogProps): React.JSX.Element {
  // A task is a screen of its own: opening it drops the toast the page showed.
  useToastScope(`task:${testId}`, { over: true });
  const [asking, setAsking] = useState(false);
  const unread = useHasUnread();
  // What still blocks the save: a field's own words before the form's.
  const why = useWhyUnread();
  const missing = why ?? (unread ? null : hint);
  const question = why === null && !unread ? (ask ?? null) : null;
  const askedAt = useRef(0);
  useLayoutEffect(() => {
    if (question !== null) askedAt.current = Date.now();
  }, [question]);
  const submit = (): void => {
    if (question !== null && Date.now() - askedAt.current < ASK_HOLD_MS) return;
    onSubmit();
  };
  const blocked = submitDisabled || unread;
  const requestClose = (): void => (dirty || unread ? setAsking(true) : onClose());
  return (
    <>
      <Dialog
        open
        onRequestClose={requestClose}
        title={title}
        description={description}
        closeLabel={t('core.action.close')}
        banner={
          runner.errorCode === null ? undefined : (
            <ActionError errorCode={runner.errorCode} onDismiss={runner.clearError} />
          )
        }
        size={size}
        unsaved={dirty}
        testId={testId}
        note={
          question !== null
            ? { text: question, tone: 'warning', testId: `${testId}.hint` }
            : missing == null
              ? undefined
              : { text: missing, testId: `${testId}.hint` }
        }
        aside={
          remove === undefined && (summary === undefined || summary === null) ? undefined : (
            <>
              {remove === undefined ? null : (
                <Button
                  label={remove.label}
                  variant="dangerText"
                  edge="start"
                  onClick={remove.onClick}
                  disabled={runner.busy || (remove.disabled ?? false)}
                  data-testid={remove.testId}
                />
              )}
              {summary === undefined || summary === null ? null : (
                <div data-testid={`${testId}.summary`}>{summary}</div>
              )}
            </>
          )
        }
        footer={
          <>
            {/* "Kembali", never "Batal": beside "Batalkan …" the two read alike. With two ways to
                finish, those two are the footer and the ✕ (or Escape) leaves. */}
            {secondary === undefined && !nothingToKeep ? (
              <Button label={t('core.action.back')} onClick={requestClose} />
            ) : null}
            {secondary === undefined ? null : (
              <Button
                label={secondary.label}
                onClick={secondary.onClick}
                disabled={runner.busy || unread || (secondary.disabled ?? submitDisabled)}
                data-testid={secondary.testId}
              />
            )}
            <Button
              label={submitLabel}
              variant={destructive ? 'danger' : 'primary'}
              onClick={submit}
              busy={runner.busy}
              disabled={blocked}
              data-testid={`${testId}.submit`}
            />
          </>
        }
      >
        <form
          className={size === 'xl' ? 'flex min-h-0 flex-1 flex-col gap-4' : 'flex flex-col gap-4'}
          onSubmit={(event) => {
            event.preventDefault();
            // A destructive task is never one Enter away: it takes the button.
            if (!blocked && !runner.busy && !destructive) submit();
          }}
        >
          {children}
          {/* Enter in a field submits, as the button does. */}
          <button type="submit" hidden aria-hidden tabIndex={-1} />
        </form>
      </Dialog>
      <ConfirmDialog
        open={asking}
        title={discard.title}
        message={discard.message}
        confirmLabel={discard.confirm}
        cancelLabel={discard.keep}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          setAsking(false);
          onClose();
        }}
        onCancel={() => setAsking(false)}
        testId={`${testId}.leave`}
      />
    </>
  );
}
export { PageTabs, type PageTab } from './page-tabs.js';
export { PaperStrip } from './paper-strip.js';
export { EverywhereDialog } from './everywhere.js';
export { useHistoryItem } from './history-item.js';
export { RecordName } from './record-name.js';
export { SCAN_GAP_MS, SCAN_MIN_KEYS, useScanner, type Scanner } from './scanner.js';

/**
 * Moves the cursor to the control with this test id once the change that draws it has rendered:
 * the next field after a choice made with the keyboard (a customer picked, a payment method).
 */
export function focusSoon(testId: string): void {
  requestAnimationFrame(() =>
    document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.focus(),
  );
}
