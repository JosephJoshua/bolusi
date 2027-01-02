import { clsx } from 'clsx';
import { Check, type LucideIcon } from 'lucide-react';

export type ChipTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

const TONE: Readonly<Record<ChipTone, string>> = {
  neutral: 'bg-surface-alt text-text',
  info: 'bg-info-bg text-info',
  success: 'bg-success-bg text-on-success-bg',
  warning: 'bg-warning-bg text-warning',
  danger: 'bg-danger-bg text-on-danger-bg',
};

/** A status or fact in a few words. It always has an icon, so colour never carries it alone. */
export function Chip({
  label,
  icon: Icon,
  tone = 'neutral',
  className,
}: {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly tone?: ChipTone;
  readonly className?: string;
}): React.JSX.Element {
  return (
    <span
      className={clsx(
        'inline-flex h-6 max-w-full shrink-0 items-center gap-1 whitespace-nowrap rounded-xs px-2 text-small font-medium',
        TONE[tone],
        className,
      )}
    >
      <Icon size={14} aria-hidden className="shrink-0" />
      {label}
    </span>
  );
}

/** The picked chip's check, which `ChipGrid` leaves room for in every cell. */
export const CHECK_SIZE = 14;

/** What a cell's tick box and the space after it take. */
export const TICK_ROOM = 24;

/** A chip's box and text; `ChipGrid` measures its labels with it. */
export const CHIP =
  'inline-flex h-8 items-center whitespace-nowrap rounded-full border px-3 text-small';

/** An on/off choice among several, such as an accessory left with the phone. */
export function ToggleChip({
  label,
  selected,
  onToggle,
  icon: Glyph,
  skipTab = false,
  fill = false,
  ticks,
  testId,
}: {
  readonly label: string;
  readonly selected: boolean;
  readonly onToggle: () => void;
  /** What the chip stands for, pictured before its label; the check takes its place when picked. */
  readonly icon?: LucideIcon | undefined;
  /** A mouse shortcut for a field beside it: Tab passes it by instead of stopping at each chip. */
  readonly skipTab?: boolean;
  /** Takes its cell's whole width, its label centred (`ChipGrid`). */
  readonly fill?: boolean;
  /** One line of a checklist (`ChipGrid`): a tick box (round where only one may be picked), then
      the words from the left. */
  readonly ticks?: 'one' | 'several' | undefined;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  return (
    <button
      type="button"
      data-testid={testId}
      tabIndex={skipTab ? -1 : undefined}
      aria-pressed={selected}
      onClick={onToggle}
      className={clsx(
        CHIP,
        'cursor-pointer font-medium transition-colors',
        // `!`: over the chip's own pill, whichever comes first in the stylesheet.
        ticks !== undefined ? 'h-9! gap-2 rounded-sm!' : 'gap-1',
        fill
          ? clsx('w-full min-w-0', ticks !== undefined ? 'justify-start' : 'justify-center')
          : 'shrink-0',
        selected
          ? 'border-primary bg-info-bg text-info'
          : 'border-border bg-surface text-text hover:bg-surface-alt',
      )}
    >
      {/* Picked reads without colour too (design guide §9), as the phone's chip. */}
      {ticks !== undefined ? (
        <span
          aria-hidden
          className={clsx(
            'flex size-4 shrink-0 items-center justify-center border-2',
            ticks === 'one' ? 'rounded-full' : 'rounded-xs',
            selected ? 'border-primary bg-primary text-on-primary' : 'border-text-muted',
          )}
        >
          {selected ? <Check size={12} strokeWidth={3} /> : null}
        </span>
      ) : selected ? (
        <Check size={CHECK_SIZE} aria-hidden className="shrink-0" />
      ) : Glyph === undefined ? null : (
        <Glyph size={CHECK_SIZE} aria-hidden className="shrink-0 text-text-muted" />
      )}
      {label}
    </button>
  );
}
