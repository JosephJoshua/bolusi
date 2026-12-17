// The microphone open, then its recording being dealt with: drawn in place of a message field. A
// red dot whose halo grows with the voice, the time so far, a way out, and a button that is done
// with the recording. While the recording is dealt with, only the way out.
import { Check, X, type LucideIcon } from 'lucide-react';

import { Button } from './Button.js';
import { Spinner } from './Spinner.js';

export interface VoiceBarProps {
  /** The microphone is open; false while the finished recording is dealt with. */
  readonly recording: boolean;
  /** How loud the microphone hears the room now, 0 to 1. */
  readonly level: number;
  /** Names the state for a test (`data-state`). */
  readonly state: string;
  readonly title: string;
  /** A quieter line under the title while recording. */
  readonly hint?: string | undefined;
  readonly cancel: { readonly label: string; readonly onClick: () => void };
  readonly done: {
    readonly label: string;
    readonly onClick: () => void;
    readonly icon?: LucideIcon | undefined;
  };
  readonly testId?: string;
}

export function VoiceBar({
  recording,
  level,
  state,
  title,
  hint,
  cancel,
  done,
  testId = 'voiceBar',
}: VoiceBarProps): React.JSX.Element {
  return (
    <div
      className="flex min-h-[4.25rem] items-center gap-4 rounded-md bg-surface-alt px-4 py-3"
      role="status"
      data-testid={testId}
      data-state={state}
    >
      {recording ? (
        <span className="relative flex size-6 shrink-0 items-center justify-center" aria-hidden>
          <span
            className="absolute size-3 rounded-full bg-danger opacity-25 transition-transform duration-75"
            style={{ transform: `scale(${String(1 + level * 1.4)})` }}
          />
          <span className="relative size-3 rounded-full bg-danger" />
        </span>
      ) : (
        <Spinner size={16} />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-body font-semibold text-text">{title}</p>
        {recording && hint !== undefined ? (
          <span className="text-small text-text-muted">{hint}</span>
        ) : null}
      </div>
      <Button
        type="button"
        variant="secondary"
        icon={X}
        label={cancel.label}
        onClick={cancel.onClick}
        data-testid={`${testId}Cancel`}
      />
      {recording ? (
        <Button
          type="button"
          variant="primary"
          icon={done.icon ?? Check}
          label={done.label}
          onClick={done.onClick}
          data-testid={`${testId}Done`}
        />
      ) : null}
    </div>
  );
}
