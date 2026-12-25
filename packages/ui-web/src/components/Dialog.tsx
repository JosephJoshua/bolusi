// A dialog for a short task on top of the page (pick a technician, change a price): title, body,
// and the answer buttons bottom right with the primary last. Escape and the close button leave;
// a dialog holding unsaved input asks first through `onRequestClose`.
import * as RadixDialog from '@radix-ui/react-dialog';
import { clsx } from 'clsx';
import { X } from 'lucide-react';
import { useRef, type ReactNode } from 'react';

import { ActionRow, type ActionRowProps } from './ActionRow.js';

export interface DialogProps {
  readonly open: boolean;
  /** Called when the user asks to leave (Escape, the close button, the scrim). */
  readonly onRequestClose: () => void;
  readonly title: string;
  readonly description?: ReactNode;
  readonly closeLabel: string;
  /** `xl` fills the window, for work beside a page, such as a nota's lines beside its photo. */
  readonly size?: 'sm' | 'md' | 'lg' | 'xl' | undefined;
  /** Above the body, always visible: a refusal or a "changed elsewhere" notice. */
  readonly banner?: ReactNode;
  /** The answer buttons only, the primary last; words and quiet moves go in the two below. */
  readonly footer?: ReactNode;
  /** One sentence beside the buttons: what is still missing, or the question they answer. */
  readonly note?: ActionRowProps['note'];
  /** At the start of the buttons' line: a total, or a quiet move such as Arsipkan. */
  readonly aside?: ActionRowProps['aside'];
  readonly children?: ReactNode;
  readonly testId?: string | undefined;
}

// Centred in the room under the window's 40 px top bar, a dialog keeps 16 px clear of the bar and of
// the window's bottom at the smallest window (1024 x 520) and scrolls its body inside past that.
const WIDTH = {
  sm: 'top-[calc(50%+20px)] max-h-[min(calc(100vh-72px),820px)] w-[calc(100vw-48px)] max-w-[420px]',
  md: 'top-[calc(50%+20px)] max-h-[min(calc(100vh-72px),820px)] w-[calc(100vw-48px)] max-w-[560px]',
  lg: 'top-[calc(50%+20px)] max-h-[min(calc(100vh-72px),820px)] w-[calc(100vw-48px)] max-w-[760px]',
  xl: 'top-1/2 h-[calc(100vh-32px)] w-[calc(100vw-32px)] max-w-[1600px]',
};

const TABBABLE =
  'input:not(:disabled):not([type=hidden]):not([tabindex="-1"]), textarea:not(:disabled), select:not(:disabled), button:not(:disabled):not([tabindex="-1"]), a[href], [tabindex="0"]';
/** Fields a person types in, as against a tick or a file. */
const TYPED =
  'textarea, input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=range]):not([type=color])';

export function Dialog({
  open,
  onRequestClose,
  title,
  description,
  closeLabel,
  size = 'md',
  banner,
  footer,
  note,
  aside,
  children,
  testId,
}: DialogProps): React.JSX.Element {
  const body = useRef<HTMLDivElement>(null);
  // A dialog that only asks (a confirm) has no body: its question ends at the footer.
  const hasBody = children !== undefined && children !== null;
  return (
    <RadixDialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onRequestClose();
      }}
    >
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-50 bg-overlay/40 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
        {/* Overlay and content share a layer, so a dialog opened from another one dims it. */}
        <RadixDialog.Content
          data-testid={testId}
          // A stray click beside a dialog must not throw away what was typed in it; it closes
          // through its own buttons or Escape (which a dialog with input can intercept).
          onPointerDownOutside={(event) => event.preventDefault()}
          // Open on the answer marked for it (a confirm's), else the first thing to fill in, else the
          // dialog itself: never on the close button, where Enter would throw the task away. A field
          // that asks for focus itself keeps it.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            const dialog = event.currentTarget as HTMLElement;
            const answer = dialog.querySelector<HTMLElement>('[data-dialog-focus]');
            const first = body.current?.querySelector<HTMLElement>(TABBABLE);
            (answer ?? (first?.matches(TYPED) === true ? first : dialog)).focus();
          }}
          aria-describedby={description === undefined ? undefined : `${testId ?? 'dialog'}-desc`}
          className={clsx(
            'fixed left-1/2 z-50 flex -translate-x-1/2 -translate-y-1/2 flex-col rounded-md bg-surface shadow-2xl focus:outline-none data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out',
            WIDTH[size],
          )}
        >
          <div className={clsx('flex items-start gap-4 px-6 pt-5', hasBody ? 'pb-2' : 'pb-5')}>
            <div className="min-w-0 flex-1">
              <RadixDialog.Title className="text-title font-bold text-text">
                {title}
              </RadixDialog.Title>
              {description === undefined ? null : (
                <RadixDialog.Description
                  id={`${testId ?? 'dialog'}-desc`}
                  className="mt-1 text-body text-text-muted"
                >
                  {description}
                </RadixDialog.Description>
              )}
            </div>
            <RadixDialog.Close
              aria-label={closeLabel}
              className="-mr-2 flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-sm text-text-muted hover:bg-surface-alt hover:text-text"
            >
              <X size={18} aria-hidden />
            </RadixDialog.Close>
          </div>
          {banner === undefined || banner === null ? null : (
            <div className={clsx('px-6 pt-2', !hasBody && 'pb-4')}>{banner}</div>
          )}
          {/* A window-filling dialog lays its body out itself, each pane scrolling on its own. */}
          {hasBody ? (
            <div
              ref={body}
              className={clsx(
                'min-h-0 flex-1 py-4',
                size === 'xl' ? 'flex flex-col px-6' : 'scroll-pane-6',
              )}
            >
              {children}
            </div>
          ) : null}
          {footer === undefined ? null : (
            <div className="border-t border-border px-6 py-4">
              <ActionRow note={note} aside={aside}>
                {footer}
              </ActionRow>
            </div>
          )}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
