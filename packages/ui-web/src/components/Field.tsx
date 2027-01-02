// Form fields: a label above the control, an optional hint, and the problem in place of the hint
// once there is one. The label is the field's accessible name; placeholders are examples only.
import { clsx } from 'clsx';
import { Eye, EyeOff } from 'lucide-react';
import {
  forwardRef,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type InputHTMLAttributes,
  type MouseEvent,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';

import { Tooltip } from './Tooltip.js';

interface FieldFrameProps {
  readonly label: string;
  readonly hint?: string | undefined;
  /** `warning`: the hint is something to act on, though the value may still be saved. */
  readonly hintTone?: 'muted' | 'warning' | undefined;
  /** What the field did to what was typed ("Paling banyak 4."), above the hint. */
  readonly warning?: string | undefined;
  readonly error?: string | undefined;
  /** Beside the label, such as "Opsional" or a text button. */
  readonly labelAside?: ReactNode;
  /** Keeps the label for screen readers only, for a field in a list whose header names it. */
  readonly labelHidden?: boolean | undefined;
  readonly className?: string | undefined;
}

export function FieldFrame({
  id,
  label,
  hint,
  hintTone,
  warning,
  error,
  labelAside,
  labelHidden = false,
  className,
  children,
}: FieldFrameProps & { readonly id: string; readonly children: ReactNode }): React.JSX.Element {
  return (
    // Placed, so a label kept for screen readers (absolutely placed) stays inside the scrolling pane.
    <div className={clsx('relative flex flex-col gap-1', className)}>
      {labelHidden ? (
        <label htmlFor={id} className="sr-only">
          {label}
        </label>
      ) : (
        <div className="flex min-h-6 items-center justify-between gap-2">
          <label htmlFor={id} className="text-small font-semibold text-text">
            {label}
          </label>
          {labelAside}
        </div>
      )}
      {children}
      {warning === undefined ? null : (
        <p role="status" className="text-small font-semibold text-warning">
          {warning}
        </p>
      )}
      {error === undefined ? (
        hint === undefined ? null : (
          <p
            id={`${id}-hint`}
            className={clsx(
              'text-small',
              hintTone === 'warning' ? 'text-warning' : 'text-text-muted',
            )}
          >
            {hint}
          </p>
        )
      ) : (
        <p id={`${id}-hint`} role="alert" className="text-small text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export const controlClass = (invalid: boolean): string =>
  clsx(
    'w-full rounded-sm border bg-surface px-3 text-body text-text placeholder:text-text-disabled transition-colors',
    'focus:outline-none focus:ring-2 focus:ring-primary/25',
    'disabled:bg-surface-alt disabled:text-text-muted',
    invalid ? 'border-danger focus:border-danger' : 'border-border focus:border-primary',
  );

/**
 * Focus handlers that select what a field holds, so typing replaces it. For amounts and counts: a
 * click puts the caret wherever it lands, and typing 50000 before a "0" makes 500.000. The mouse-up
 * after a click would drop the selection, so the one that focused the field is swallowed.
 */
export function useSelectOnFocus<T extends HTMLInputElement>(handlers: {
  readonly onFocus?: ((event: FocusEvent<T>) => void) | undefined;
  readonly onMouseUp?: ((event: MouseEvent<T>) => void) | undefined;
}): { onFocus: (event: FocusEvent<T>) => void; onMouseUp: (event: MouseEvent<T>) => void } {
  const justFocused = useRef(false);
  return {
    onFocus: (event) => {
      event.currentTarget.select();
      justFocused.current = true;
      handlers.onFocus?.(event);
    },
    onMouseUp: (event) => {
      if (justFocused.current) event.preventDefault();
      justFocused.current = false;
      handlers.onMouseUp?.(event);
    },
  };
}

export interface TextFieldProps
  extends FieldFrameProps, Omit<InputHTMLAttributes<HTMLInputElement>, 'className'> {
  /** Shown inside the field before the value, such as "Rp". */
  readonly prefix?: string | undefined;
  /** Shown inside the field after the value, such as "%". */
  readonly suffix?: string | undefined;
  readonly inputClassName?: string | undefined;
  /** Selects what the field holds when it gets focus, for amounts (see useSelectOnFocus). */
  readonly selectOnFocus?: boolean | undefined;
}

export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  {
    label,
    hint,
    error,
    labelAside,
    labelHidden,
    className,
    prefix,
    suffix,
    inputClassName,
    selectOnFocus = false,
    id: idProp,
    ...rest
  },
  ref,
) {
  const generated = useId();
  const id = idProp ?? generated;
  const select = useSelectOnFocus(rest);
  const input = (
    <input
      ref={ref}
      id={id}
      aria-invalid={error !== undefined || undefined}
      aria-describedby={error !== undefined || hint !== undefined ? `${id}-hint` : undefined}
      className={clsx(
        controlClass(error !== undefined),
        'h-10',
        prefix !== undefined && 'pl-10',
        // The number stands against its unit.
        suffix !== undefined && 'pr-9 text-right',
        inputClassName,
      )}
      // A word after the value ("hari") needs room for itself, past what a sign ("%") takes.
      style={
        suffix !== undefined && suffix.length > 2
          ? { paddingRight: `calc(${String(suffix.length)}ch + 1.25rem)` }
          : undefined
      }
      {...rest}
      {...(selectOnFocus ? select : {})}
    />
  );
  return (
    <FieldFrame
      id={id}
      label={label}
      hint={hint}
      error={error}
      labelAside={labelAside}
      labelHidden={labelHidden}
      className={className}
    >
      {prefix === undefined && suffix === undefined ? (
        input
      ) : (
        <div className="relative">
          {prefix === undefined ? null : (
            <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-body text-text-muted">
              {prefix}
            </span>
          )}
          {input}
          {suffix === undefined ? null : (
            <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-body text-text-muted">
              {suffix}
            </span>
          )}
        </div>
      )}
    </FieldFrame>
  );
});

export interface TextAreaProps
  extends FieldFrameProps, Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'className'> {}

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextArea(
  { label, hint, error, labelAside, className, id: idProp, rows = 3, ...rest },
  ref,
) {
  const generated = useId();
  const id = idProp ?? generated;
  return (
    <FieldFrame
      id={id}
      label={label}
      hint={hint}
      error={error}
      labelAside={labelAside}
      className={className}
    >
      <textarea
        ref={ref}
        id={id}
        rows={rows}
        aria-invalid={error !== undefined || undefined}
        aria-describedby={error !== undefined || hint !== undefined ? `${id}-hint` : undefined}
        className={clsx(controlClass(error !== undefined), 'resize-y py-2')}
        {...rest}
      />
    </FieldFrame>
  );
});

export interface SecretFieldProps extends Omit<TextFieldProps, 'type' | 'prefix'> {
  readonly showLabel: string;
  readonly hideLabel: string;
}

/** A value typed hidden so it is not read over the counter, with an eye to check it. */
export const SecretField = forwardRef<HTMLInputElement, SecretFieldProps>(function SecretField(
  { showLabel, hideLabel, label, hint, error, labelAside, className, id: idProp, ...rest },
  ref,
) {
  const generated = useId();
  const id = idProp ?? generated;
  const [shown, setShown] = useState(false);
  return (
    <FieldFrame
      id={id}
      label={label}
      hint={hint}
      error={error}
      labelAside={labelAside}
      className={className}
    >
      <div className="relative">
        <input
          ref={ref}
          id={id}
          type={shown ? 'text' : 'password'}
          autoComplete="off"
          aria-invalid={error !== undefined || undefined}
          className={clsx(controlClass(error !== undefined), 'h-10 pr-11')}
          {...rest}
        />
        <Tooltip label={shown ? hideLabel : showLabel}>
          <button
            type="button"
            aria-label={shown ? hideLabel : showLabel}
            aria-pressed={shown}
            onClick={() => setShown((value) => !value)}
            className="absolute inset-y-0 right-1 my-auto flex size-8 cursor-pointer items-center justify-center rounded-sm text-text-muted hover:bg-surface-alt hover:text-text"
          >
            {shown ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
          </button>
        </Tooltip>
      </div>
    </FieldFrame>
  );
});
