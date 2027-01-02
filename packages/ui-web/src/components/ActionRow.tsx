// The buttons that finish a dialog or a form, at the end of its last line, with what stands before
// them. The buttons are one group: when a sentence beside them needs their room, it takes a line of
// its own over them, and one button never drops under the other.
import { holdLastWord } from '@bolusi/i18n';
import { clsx } from 'clsx';
import { CircleAlert, CircleCheck, TriangleAlert, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/** `question`: what the buttons answer. The rest say how things stand, in the tone's colour. */
export type ActionNoteTone = 'muted' | 'question' | 'success' | 'warning' | 'danger';

export interface ActionNote {
  readonly text: string;
  readonly tone?: ActionNoteTone | undefined;
  /** For the buttons' `aria-describedby`. */
  readonly id?: string | undefined;
  readonly testId?: string | undefined;
}

const TONE: Readonly<Record<ActionNoteTone, string>> = {
  muted: 'text-small text-text-muted',
  question: 'text-body font-semibold text-text',
  success: 'text-small text-on-success-bg',
  warning: 'text-body font-semibold text-warning',
  danger: 'text-small text-danger',
};
const ICON: Readonly<Partial<Record<ActionNoteTone, LucideIcon>>> = {
  success: CircleCheck,
  warning: TriangleAlert,
  danger: CircleAlert,
};
const ROLE: Readonly<Partial<Record<ActionNoteTone, 'status' | 'alert'>>> = {
  success: 'status',
  warning: 'alert',
  danger: 'alert',
};

export interface ActionRowProps {
  /** One sentence: what is still missing, or the question the buttons answer. */
  readonly note?: string | ActionNote | null | undefined;
  /** At the start of the line, apart from the buttons: a total, or a quiet move such as Arsipkan. */
  readonly aside?: ReactNode;
  /** The buttons, the primary last. */
  readonly children: ReactNode;
}

export function ActionRow({ note, aside, children }: ActionRowProps): React.JSX.Element {
  const said = typeof note === 'string' ? { text: note } : note;
  const tone = said?.tone ?? 'muted';
  const Icon = ICON[tone];
  return (
    <div className="flex w-full flex-wrap items-center justify-end gap-x-3 gap-y-2">
      {aside === undefined || aside === null ? null : (
        <div className="mr-auto flex max-w-full shrink-0 flex-wrap items-center gap-3">{aside}</div>
      )}
      {said === undefined || said === null ? null : (
        <p
          id={said.id}
          role={ROLE[tone]}
          className={clsx('flex min-w-0 grow items-center gap-2', TONE[tone])}
          // A long sentence wraps beside the buttons down to 14rem; a short one asks only for its own
          // width, so it never takes a line of its own while there is room for it.
          style={{
            flexBasis: `min(14rem, ${String(said.text.length + (Icon === undefined ? 0 : 4))}ch)`,
          }}
          data-testid={said.testId}
        >
          {Icon === undefined ? null : <Icon size={16} aria-hidden className="shrink-0" />}
          <span className="min-w-0">{holdLastWord(said.text)}</span>
        </p>
      )}
      {/* Its buttons part only where they do not fit on a line even on their own. */}
      <div className="ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-3">
        {children}
      </div>
    </div>
  );
}
