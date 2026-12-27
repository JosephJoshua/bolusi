// Several messages ticked at once on the PC (product-scope.md, "Internal chat"): the box beside
// each, and the bar in the field's place with what can be done to them together.
import type { ChatSelectionOffer, ChatSelectionStep } from '@bolusi/device/models/chat/selection';
import { t } from '@bolusi/i18n';
import { CHAT_SELECT_MAX } from '@bolusi/schemas';
import { BulkBar, Button, ConfirmDialog } from '@bolusi/ui-web';
import { clsx } from 'clsx';
import { Copy, Forward, Star, StarOff, Trash2, type LucideIcon } from 'lucide-react';
import { useEffect, type ReactNode, type RefObject } from 'react';

import { TickBox } from './ChatDialogs.js';

const TEST_ID = 'desktop.chat.select';

const STEP: Record<ChatSelectionStep, { readonly icon: LucideIcon; readonly label: () => string }> =
  {
    forward: { icon: Forward, label: () => t('auth.chat.action.forward') },
    copy: { icon: Copy, label: () => t('auth.chat.action.copy') },
    star: { icon: Star, label: () => t('auth.chat.action.star') },
    unstar: { icon: StarOff, label: () => t('auth.chat.action.unstar') },
    delete: { icon: Trash2, label: () => t('auth.chat.select.delete') },
  };

/** The ticking of an open conversation, as its lines are drawn from it. */
export interface Ticks {
  readonly chosen: ReadonlySet<string>;
  readonly onTick: (messageId: string) => void;
  /** The box the keyboard goes to as the ticking starts. */
  readonly first: RefObject<HTMLElement | null>;
}

/** One message with its box; without `ticks` it is only the message. */
export function Tickable({
  id,
  ticks,
  can,
  label,
  children,
}: {
  readonly id: string;
  readonly ticks: Ticks | null;
  /** A deleted message has no box. */
  readonly can: boolean;
  /** The message in words, for the box. */
  readonly label: string;
  readonly children: ReactNode;
}): React.JSX.Element {
  const ticked = ticks?.chosen.has(id) ?? false;
  return (
    <div
      className={
        ticks === null
          ? 'contents'
          : clsx(
              '-mx-2 flex items-center gap-3 rounded-sm px-2 transition-colors',
              can && 'relative',
              ticked ? 'bg-info-bg/60' : can && 'hover:bg-surface-alt/60',
            )
      }
    >
      {ticks === null ? null : can ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={ticked}
          aria-label={label}
          ref={(box) => {
            if (box !== null && ticked) ticks.first.current = box;
          }}
          onClick={() => ticks.onTick(id)}
          data-testid={`${TEST_ID}.${id}`}
          // The whole row is pressed, over the message.
          className="absolute inset-0 z-1 flex cursor-pointer items-center rounded-sm px-2 focus-visible:outline-2 focus-visible:outline-primary"
        >
          <TickBox checked={ticked} />
        </button>
      ) : null}
      {ticks === null ? null : <span className="w-5 shrink-0" />}
      {/* What is in a message is not pressed while messages are ticked. */}
      <div
        className={ticks === null ? 'contents' : 'min-w-0 flex-1'}
        inert={ticks !== null}
        data-ticking={ticks === null ? undefined : ''}
      >
        {children}
      </div>
    </div>
  );
}

export function SelectBar({
  count,
  offers,
  full,
  onStep,
  onLeave,
}: {
  readonly count: number;
  readonly offers: readonly ChatSelectionOffer[];
  /** One more was pressed than go together. */
  readonly full: boolean;
  readonly onStep: (offer: ChatSelectionOffer) => void;
  readonly onLeave: () => void;
}): React.JSX.Element {
  // Escape ends it, unless a dialog over it took the key.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      onLeave();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onLeave]);
  return (
    <div>
      {full ? (
        <p
          role="status"
          className="border-t border-border px-6 py-2 text-small text-text"
          data-testid={`${TEST_ID}.full`}
        >
          {t('auth.chat.select.full', { count: CHAT_SELECT_MAX })}
        </p>
      ) : null}
      <BulkBar
        count={count}
        countLabel={t('auth.chat.select.count', { count })}
        clearLabel={t('auth.chat.select.leave')}
        onClear={onLeave}
        testId={`${TEST_ID}.bar`}
        actions={offers.map((offer) => (
          <Button
            key={offer.step}
            label={STEP[offer.step].label()}
            icon={STEP[offer.step].icon}
            variant={offer.step === 'delete' ? 'dangerText' : 'text'}
            size="sm"
            onClick={() => onStep(offer)}
            data-testid={`${TEST_ID}.${offer.step}`}
          />
        ))}
      />
    </div>
  );
}

/** Asked before several messages are deleted: how many go, and how many ticked ones stay. */
export function DeleteTickedDialog({
  offer,
  onDelete,
  onClose,
}: {
  readonly offer: ChatSelectionOffer | null;
  readonly onDelete: (ids: readonly string[]) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  return (
    <ConfirmDialog
      open={offer !== null}
      title={t('auth.chat.select.deleteTitle', { count: offer?.ids.length ?? 0 })}
      message={[
        t('auth.chat.delete.body'),
        ...(offer === null || offer.skipped === 0
          ? []
          : [t('auth.chat.select.deleteSome', { count: offer.skipped })]),
      ].join(' ')}
      confirmLabel={t('auth.chat.delete.confirm')}
      cancelLabel={t('core.action.back')}
      closeLabel={t('core.action.close')}
      destructive
      onConfirm={() => {
        if (offer !== null) onDelete(offer.ids);
      }}
      onCancel={onClose}
      testId={`${TEST_ID}.deleteAsk`}
    />
  );
}
