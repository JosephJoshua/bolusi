// Parts on a use (a servisan) on the counter PC: the section in its pane, with the dialogs that take
// a part off the shelf for it and put an unused one back. The customer never sees these: parts used
// are the store's own record, not lines on the bill (owner decision, 2026-10-28).
//
// Whether the user may take or put back now is the owning module's call (the servisan pane knows
// its state); the stock rules check it again on save and on the server.
import { isNotHereCode } from '@bolusi/core';
import { formatMoney, t } from '@bolusi/i18n';
import { Button, SearchField, Section, Segmented, OverflowText, TextArea } from '@bolusi/ui-web';
import { Check, TriangleAlert } from 'lucide-react';
import { useState } from 'react';

import { QueryPanel, TaskDialog } from '../../screen-kit/desktop/index.js';
import { MAX_MOVEMENT_QTY } from '../constants.js';
import { ti } from '../i18n.js';
import { stockText } from '../labels.js';
import type { ItemRow, UsedPartRow } from '../queries.js';
import type { usePartSearch } from '../take-part.js';
import {
  moreHint,
  overStockHint,
  PUT_BACK_CONDITIONS,
  usePutBack,
  useTakePart,
  useUseCost,
  useUsedParts,
  type PartUse,
} from '../take-part.js';
import { discardCopy } from './dialogs.js';
import { QtyField } from './fields.js';
import { RusakCausePicker } from './RusakCausePicker.js';

export interface UsedPartsSectionProps {
  readonly use: PartUse;
  /** The phone being repaired: parts that fit it are offered first, before anything is typed. */
  readonly device?: { readonly brand: string; readonly model: string } | undefined;
  /** The user may put back parts taken for this use now. */
  readonly editable: boolean;
  /** The user may take a new part for this use now (not once a servisan is cancelled). */
  readonly takeable: boolean;
  /** The use is closed without its work (a cancelled servisan): parts still out are flagged. */
  readonly flagUnreturned: boolean;
  /** A take or put-back landed, in words for the pane's banner. */
  readonly onDone: (message: string) => void;
  /** Opens a part on its Barang page; without it the part's name only reads. */
  readonly onOpenPart?: ((itemId: string) => void) | undefined;
  readonly testId?: string | undefined;
}

type Task =
  | { readonly kind: 'none' }
  | { readonly kind: 'take' }
  | { readonly kind: 'putBack'; readonly part: UsedPartRow };

export function UsedPartsSection({
  use,
  device,
  editable,
  takeable,
  flagUnreturned,
  onDone,
  onOpenPart,
  testId = 'inventory.desk.used',
}: UsedPartsSectionProps): React.JSX.Element | null {
  const [task, setTask] = useState<Task>({ kind: 'none' });
  const { query, parts, hidden, retry } = useUsedParts(use, takeable);
  // What each part cost the store, for people who may see buy prices: on the same row, never a
  // second list of the same parts.
  const cost = useUseCost(use);
  const costs =
    cost.shown && cost.query.status === 'ready'
      ? new Map(cost.query.data.map((row) => [row.itemId, row.cost]))
      : null;
  if (hidden) return null;
  const finish = (message: string): void => {
    setTask({ kind: 'none' });
    onDone(message);
  };
  return (
    <>
      <Section
        title={ti('inventory.use.title')}
        action={
          takeable ? (
            <Button
              label={ti('inventory.use.take')}
              aria-label={ti('inventory.use.takeTitle')}
              variant="text"
              size="sm"
              className="-my-1"
              onClick={() => setTask({ kind: 'take' })}
              data-testid={`${testId}.take`}
            />
          ) : undefined
        }
        testId={testId}
      >
        <QueryPanel query={query} onRetry={retry}>
          {() =>
            parts.length === 0 ? (
              <p className="text-body text-text-muted">{ti('inventory.use.none')}</p>
            ) : (
              <div>
                <ul className="flex flex-col divide-y divide-border">
                  {parts.map((part) => {
                    const partCost = costs?.get(part.itemId);
                    return (
                      <li
                        key={part.itemId}
                        className="py-2"
                        data-testid={`${testId}.part.${part.itemId}`}
                      >
                        <div className="flex items-start gap-4">
                          <div className="min-w-0 flex-1">
                            {onOpenPart === undefined ? (
                              <p className="text-body font-semibold text-text">{part.name}</p>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onOpenPart(part.itemId)}
                                className="rounded-xs text-left text-body font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary"
                                data-testid={`${testId}.open.${part.itemId}`}
                              >
                                {part.name}
                              </button>
                            )}
                          </div>
                          {partCost === undefined ? null : partCost === null ? (
                            <span className="shrink-0 text-body text-text-muted">
                              {ti('inventory.useCost.missing')}
                            </span>
                          ) : (
                            <span
                              className="tabular shrink-0 text-right text-body font-semibold text-text"
                              data-testid={`${testId}.cost.${part.itemId}`}
                            >
                              {formatMoney(partCost)}
                            </span>
                          )}
                        </div>
                        {/* Putting it back sits under the cost, so a long name keeps its width. */}
                        <div className="flex items-start gap-4">
                          <div className="min-w-0 flex-1">
                            <p className="text-small text-text-muted">
                              {ti('inventory.use.out', { count: part.out })}
                            </p>
                            {flagUnreturned ? (
                              <p className="mt-1 flex items-center gap-1 text-small font-semibold text-warning">
                                <TriangleAlert size={14} aria-hidden />
                                {ti('inventory.use.notReturned')}
                              </p>
                            ) : null}
                          </div>
                          {editable ? (
                            <Button
                              label={ti('inventory.use.putBack')}
                              aria-label={`${ti('inventory.use.putBack')} ${part.name}`}
                              variant="text"
                              size="sm"
                              onClick={() => setTask({ kind: 'putBack', part })}
                              data-testid={`${testId}.putBack.${part.itemId}`}
                            />
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {costs !== null && parts.length > 1 && cost.unpriced === 0 ? (
                  <div
                    className="flex items-baseline justify-between gap-4 border-t border-border pt-3"
                    data-testid={`${testId}.cost.total`}
                  >
                    <span className="text-body font-semibold text-text">
                      {ti('inventory.useCost.total')}
                    </span>
                    <span className="tabular text-body font-semibold text-text">
                      {formatMoney(cost.total)}
                    </span>
                  </div>
                ) : null}
                {costNote()}
              </div>
            )
          }
        </QueryPanel>
        {task.kind === 'take' ? (
          <TakePartDialog
            use={use}
            device={device}
            onClose={() => setTask({ kind: 'none' })}
            onDone={() => finish(ti('inventory.done.taken'))}
          />
        ) : task.kind === 'putBack' ? (
          <PutBackDialog
            use={use}
            part={task.part}
            onClose={() => setTask({ kind: 'none' })}
            onDone={finish}
          />
        ) : null}
      </Section>
    </>
  );

  /** What stands in for the costs when they are not all there: one line, never a section. */
  function costNote(): React.JSX.Element | null {
    if (!cost.shown) return null;
    const read = cost.query;
    if (read.status === 'ready') {
      // One part says it on its own row; the line explains a missing total for several.
      return cost.unpriced === 0 || parts.length < 2 ? null : (
        <p className="pt-2 text-small text-warning" data-testid={`${testId}.cost.unpriced`}>
          {ti('inventory.useCost.unpriced', { count: cost.unpriced })}
        </p>
      );
    }
    if (read.status !== 'error') return null;
    // Buy prices are read live: on a store PC without them yet (offline, or the PIN not taken by the
    // server) they wait.
    return isNotHereCode(read.code) ? (
      <p className="pt-2 text-small text-text-muted" data-testid={`${testId}.cost.offline`}>
        {ti('inventory.useCost.offline')}
      </p>
    ) : (
      <p className="flex items-center gap-2 pt-2 text-small text-text-muted">
        <span data-testid={`${testId}.cost.error`}>{ti('inventory.useCost.failed')}</span>
        <Button
          label={t('core.action.retry')}
          variant="text"
          size="sm"
          onClick={cost.retry}
          data-testid={`${testId}.cost.retry`}
        />
      </p>
    );
  }
}

/**
 * Pick a part, say how many, take it. Stock may go below zero; the owner sees it flagged. Exported
 * for a use that offers taking elsewhere (a servisan that went home keeps it under "Lainnya").
 */
export function TakePartDialog({
  use,
  device,
  onClose,
  onDone,
}: {
  readonly use: PartUse;
  readonly device?: { readonly brand: string; readonly model: string } | undefined;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const {
    text,
    setText,
    searchText,
    query,
    retry,
    picked,
    pick,
    qty,
    setQty,
    pickCode,
    take,
    runner,
  } = useTakePart(use, device, onDone);
  const testId = 'inventory.desk.take';

  return (
    <TaskDialog
      title={ti('inventory.use.takeTitle')}
      description={use.label}
      runner={runner}
      dirty={picked !== null}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={ti('inventory.use.takeAction')}
      onSubmit={take}
      submitDisabled={picked === null}
      hint={picked === null ? ti('inventory.use.pickFirst') : null}
      size="md"
      testId={testId}
    >
      <PartSearchList
        search={{ text, setText, searchText, query, retry }}
        device={device}
        pickedId={picked?.id ?? null}
        onPick={pick}
        onCode={(code) => void pickCode(code)}
        testId={testId}
      />
      {picked === null ? null : (
        <div
          className="flex flex-col gap-3 border-t border-border pt-4"
          data-testid={`${testId}.picked`}
        >
          {/* Named here too: a new search can leave the picked part out of the list. */}
          <p className="text-body font-semibold text-text">{picked.name}</p>
          <QtyField
            label={ti('inventory.use.qty')}
            value={qty}
            onChange={setQty}
            min={1}
            max={MAX_MOVEMENT_QTY}
            hint={
              overStockHint(picked, qty) ??
              ti('inventory.pick.stock', { count: stockText(picked.onHand) })
            }
            testId={`${testId}.qty`}
          />
        </div>
      )}
    </TaskDialog>
  );
}

/** Put unused parts back on the shelf: at most what this use took. */
function PutBackDialog({
  use,
  part,
  onClose,
  onDone,
}: {
  readonly use: PartUse;
  readonly part: UsedPartRow;
  readonly onClose: () => void;
  readonly onDone: (said: string) => void;
}): React.JSX.Element {
  const back = usePutBack(use, part, onDone);
  const { qty, setQty, condition, setCondition, putBack, runner } = back;
  const rusak = condition === 'rusak';
  return (
    <TaskDialog
      title={ti('inventory.use.putBackTitle')}
      // The part alone: the choice below says where it goes, and a short window keeps its room.
      description={part.name}
      runner={runner}
      dirty={rusak && (back.note.trim() !== '' || back.photo !== null || back.cause !== null)}
      discard={discardCopy()}
      onClose={onClose}
      // Named in full: beside "Kembali" a bare "Kembalikan" reads as the same button.
      submitLabel={ti('inventory.use.putBackTitle')}
      onSubmit={putBack}
      submitDisabled={back.missing !== null}
      hint={back.missing}
      testId="inventory.desk.putBack"
    >
      <Segmented
        label={ti('inventory.use.condition')}
        options={PUT_BACK_CONDITIONS.map((value) => ({
          value,
          label: ti(`inventory.use.${value}`),
        }))}
        value={condition}
        onChange={setCondition}
        testId="inventory.desk.putBack.condition"
      />
      {rusak ? (
        <>
          <RusakCausePicker
            value={back.cause}
            onChange={back.setCause}
            testId="inventory.desk.putBack.cause"
          />
          <TextArea
            label={ti('inventory.use.rusakNote')}
            placeholder={ti('inventory.use.rusakNotePlaceholder')}
            value={back.note}
            onChange={(event) => back.setNote(event.target.value)}
            rows={2}
            data-testid="inventory.desk.putBack.note"
          />
          {back.takePhoto === null ? null : (
            <div className="flex items-center gap-3">
              <Button
                label={ti(
                  back.photo === null
                    ? 'inventory.use.rusakPhotoTake'
                    : 'inventory.use.rusakPhotoRetake',
                )}
                variant="secondary"
                onClick={back.takePhoto}
                data-testid="inventory.desk.putBack.photo"
              />
              {back.photo === null ? null : (
                <span className="flex items-center gap-1 text-body text-text-muted">
                  <Check aria-hidden size={16} />
                  {ti('inventory.use.rusakPhoto')}
                </span>
              )}
            </div>
          )}
        </>
      ) : null}
      {part.out > 1 ? (
        <QtyField
          label={ti('inventory.use.qty')}
          value={qty}
          onChange={setQty}
          min={1}
          max={part.out}
          hint={ti('inventory.use.out', { count: part.out })}
          testId="inventory.desk.putBack.qty"
        />
      ) : null}
    </TaskDialog>
  );
}

/** One sparepart to pick from a list: its name, what else tells it apart, and its stock here. */
export function PartOption({
  row,
  note,
  selected,
  onPick,
  testId,
}: {
  readonly row: ItemRow;
  readonly note: string | null;
  readonly selected: boolean;
  readonly onPick: () => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <li>
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        onClick={onPick}
        className={
          selected
            ? 'flex w-full cursor-pointer items-center gap-3 rounded-sm bg-info-bg px-3 py-2 text-left'
            : 'flex w-full cursor-pointer items-center gap-3 rounded-sm px-3 py-2 text-left hover:bg-surface-alt'
        }
        data-testid={testId}
      >
        <span className="min-w-0 flex-1">
          <span className="block text-body font-semibold text-text">{row.name}</span>
          {note === null ? null : (
            <OverflowText text={note} className="text-small text-text-muted" />
          )}
        </span>
        <span
          className={
            row.onHand < 0
              ? 'tabular shrink-0 text-small font-semibold text-danger'
              : 'tabular shrink-0 text-small text-text-muted'
          }
        >
          {ti('inventory.pick.stock', { count: stockText(row.onHand) })}
        </span>
        <Check
          size={16}
          aria-hidden
          className={selected ? 'shrink-0 text-primary' : 'invisible shrink-0'}
        />
      </button>
    </li>
  );
}

/**
 * The search over the store's spareparts and its list, the parts that fit the phone first: the take
 * dialog's and Tunggu sparepart's. A USB scanner types a code and presses Enter, which `onCode` gets.
 */
export function PartSearchList({
  search,
  device,
  pickedId,
  noteOf,
  onPick,
  onCode,
  testId,
}: {
  readonly search: Pick<
    ReturnType<typeof usePartSearch>,
    'text' | 'setText' | 'searchText' | 'query' | 'retry'
  >;
  readonly device?: { readonly brand: string; readonly model: string } | undefined;
  readonly pickedId: string | null;
  /** Said under a part's name instead of the phones it fits. */
  readonly noteOf?: ((row: ItemRow) => string) | undefined;
  readonly onPick: (row: ItemRow) => void;
  readonly onCode: (code: string) => void;
  readonly testId: string;
}): React.JSX.Element {
  const { text, setText, searchText, query, retry } = search;
  const typed = text.trim();

  const choice = (row: ItemRow): React.JSX.Element => (
    <PartOption
      key={row.id}
      row={row}
      note={noteOf === undefined ? row.fits : noteOf(row)}
      selected={pickedId === row.id}
      onPick={() => onPick(row)}
      testId={`${testId}.choice.${row.id}`}
    />
  );

  return (
    <>
      {/* A USB scanner types the code and presses Enter: that picks the part it names. */}
      <div
        onKeyDown={(event) => {
          if (event.key === 'Enter' && event.target instanceof HTMLInputElement && typed !== '') {
            event.preventDefault();
            onCode(typed);
          }
        }}
      >
        {/* The search has the keyboard from the start, so a scanner's code lands in it. */}
        <SearchField
          autoFocus
          value={text}
          onChange={setText}
          placeholder={ti('inventory.pick.searchHint')}
          label={t('core.action.search')}
          clearLabel={ti('inventory.list.clearSearch')}
          testId={`${testId}.search`}
        />
      </div>
      <div
        className="max-h-80 min-h-40 overflow-y-auto"
        role="radiogroup"
        aria-label={ti('inventory.use.title')}
      >
        <QueryPanel query={query} onRetry={retry}>
          {({ fitting, rest }) =>
            fitting.length === 0 && rest.length === 0 ? (
              <p className="py-6 text-center text-body text-text-muted">
                {searchText === ''
                  ? ti('inventory.list.emptyHint')
                  : ti('inventory.list.noMatches')}
              </p>
            ) : (
              <>
                {fitting.length === 0 || device === undefined ? null : (
                  <>
                    <p
                      className="px-3 pb-1 pt-2 text-small font-semibold text-text-muted"
                      data-testid={`${testId}.fitting`}
                    >
                      {ti('inventory.use.fitsDevice', {
                        model: `${device.brand} ${device.model}`.trim(),
                      })}
                    </p>
                    <ul>{fitting.map(choice)}</ul>
                    {rest.length === 0 ? null : (
                      <p className="px-3 pb-1 pt-3 text-small font-semibold text-text-muted">
                        {ti('inventory.use.otherParts')}
                      </p>
                    )}
                  </>
                )}
                <ul>{rest.map(choice)}</ul>
                {moreHint({ fitting, rest }) === null ? null : (
                  <p
                    className="px-3 py-3 text-center text-small text-text-muted"
                    data-testid={`${testId}.more`}
                  >
                    {moreHint({ fitting, rest })}
                  </p>
                )}
              </>
            )
          }
        </QueryPanel>
      </div>
    </>
  );
}
