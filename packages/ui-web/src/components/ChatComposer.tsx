/**
 * The message field of a chat (Tanya AI) on the PC: one rounded box that grows with the text, a
 * microphone beside the text while the device can listen, and one round button that sends, or stops
 * the answer that is coming. Enter sends; Shift+Enter starts a new line. No label above the field:
 * the placeholder and the page say what it is for, and every button's name is read aloud.
 */
import { clsx } from 'clsx';
import { ArrowUp, Mic, Square } from 'lucide-react';
import { forwardRef } from 'react';

import { Tooltip } from './Tooltip.js';

export interface ChatComposerProps {
  readonly value: string;
  readonly onChange: (text: string) => void;
  readonly placeholder: string;
  /** Read aloud for the field, since no label is drawn. */
  readonly label: string;
  readonly maxLength?: number;
  readonly onSend: () => void;
  readonly canSend: boolean;
  readonly send: string;
  /** Set while an answer is coming: the round button stops it. */
  readonly stop?: { readonly label: string; readonly onClick: () => void } | undefined;
  /** Set when the device can listen. */
  readonly speak?: { readonly label: string; readonly onClick: () => void } | undefined;
  readonly testId?: string;
}

const ROUND =
  'inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed';

export const ChatComposer = forwardRef<HTMLTextAreaElement, ChatComposerProps>(
  function ChatComposer(
    {
      value,
      onChange,
      placeholder,
      label,
      maxLength,
      onSend,
      canSend,
      send,
      stop,
      speak,
      testId = 'chatComposer',
    },
    ref,
  ) {
    return (
      <div
        className="flex items-end gap-1 rounded-3xl border border-border bg-surface-alt p-1.5 pl-4 focus-within:border-primary focus-within:ring-1 focus-within:ring-primary"
        data-testid={testId}
      >
        <textarea
          ref={ref}
          aria-label={label}
          rows={1}
          value={value}
          maxLength={maxLength}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (stop === undefined && canSend) onSend();
            }
          }}
          className="max-h-48 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-body text-text outline-none [field-sizing:content] placeholder:text-text-muted"
          data-testid={`${testId}.field`}
        />
        {speak === undefined ? null : (
          <Tooltip label={speak.label}>
            <button
              type="button"
              aria-label={speak.label}
              onClick={speak.onClick}
              className={clsx(ROUND, 'text-text-muted hover:bg-border/60 hover:text-text')}
              data-testid={`${testId}.speak`}
            >
              <Mic size={18} aria-hidden />
            </button>
          </Tooltip>
        )}
        {stop === undefined ? (
          <Tooltip label={send}>
            <button
              type="button"
              aria-label={send}
              disabled={!canSend}
              onClick={onSend}
              className={clsx(
                ROUND,
                canSend
                  ? 'bg-primary text-on-primary hover:bg-primary-pressed'
                  : 'bg-border text-text-disabled',
              )}
              data-testid={`${testId}.send`}
            >
              <ArrowUp size={18} strokeWidth={2.5} aria-hidden />
            </button>
          </Tooltip>
        ) : (
          <Tooltip label={stop.label}>
            <button
              type="button"
              aria-label={stop.label}
              onClick={stop.onClick}
              className={clsx(ROUND, 'bg-primary text-on-primary hover:bg-primary-pressed')}
              data-testid={`${testId}.stop`}
            >
              <Square size={14} fill="currentColor" aria-hidden />
            </button>
          </Tooltip>
        )}
      </div>
    );
  },
);
