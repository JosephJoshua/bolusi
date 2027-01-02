/**
 * "Paket" in the PC's Settings: a few items sold together at one price, for the whole business. A
 * row opens a dialog to change it or take it off the list, over the same form as the phone
 * (`usePaketForm`); "Tambah barang" searches Barang like a Kiriman's parts.
 */
import { formatMoney, t } from '@bolusi/i18n';
import {
  Banner,
  Button,
  ConfirmDialog,
  Dialog,
  IconButton,
  SettingsPanel,
  TextField,
} from '@bolusi/ui-web';
import { Plus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { QtyField } from '../../inventory/desktop/fields.js';
import { PartSearch } from '../../inventory/desktop/PartSearch.js';
import { ActionError, QueryPanel } from '../../screen-kit/desktop/index.js';
import { MoneyField } from '../../screen-kit/desktop/money-field.js';
import { useDoneNote } from '../../screen-kit/index.js';
import { UnreadFields, useHasUnread } from '../../screen-kit/unread-fields.js';

import { MAX_SALE_QTY, MAX_SELL_PRICE } from '../constants.js';
import { tsales } from '../i18n.js';
import { MAX_PAKET_ITEMS, MAX_PAKET_NAME } from '../paket.js';
import { paketItemsText, usePaketForm, usePaketList } from '../paket-settings.js';
import type { PaketRow } from '../queries.js';

export interface PaketsSettingsProps {
  /** Says whether an open edit holds unsaved changes, so Settings asks before leaving it. */
  readonly onDirtyChange?: ((dirty: boolean) => void) | undefined;
}

type Editing = { readonly row: PaketRow | null } | null;

export function PaketsSettings({ onDirtyChange }: PaketsSettingsProps): React.JSX.Element {
  const [retry, setRetry] = useState(0);
  const list = usePaketList(retry);
  const [editing, setEditing] = useState<Editing>(null);
  const { note, say } = useDoneNote();
  const testId = 'sales.desk.pakets';
  const open = (row: PaketRow | null): void => {
    say(null);
    setEditing({ row });
  };
  const rowsOf = (rows: readonly PaketRow[], label: string): React.JSX.Element => (
    <ul
      aria-label={label}
      className="rounded-md border border-border bg-surface"
      data-testid={`${testId}.rows`}
    >
      {rows.map((row) => (
        <li key={row.id} className="border-b border-border last:border-b-0">
          <button
            type="button"
            onClick={() => open(row)}
            className="flex w-full cursor-pointer items-start gap-4 px-4 py-3 text-left hover:bg-surface-alt focus-visible:bg-surface-alt focus-visible:outline-none"
            data-testid={`${testId}.row.${row.id}`}
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="break-words text-body font-semibold text-text">{row.name}</span>
              <span className="break-words text-small text-text-muted">
                {paketItemsText(row.items)}
              </span>
            </span>
            <span className="tabular shrink-0 text-right text-body font-semibold text-text">
              {formatMoney(row.price)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
  return (
    <SettingsPanel
      title={tsales('sales.pakets.title')}
      lead={tsales('sales.pakets.hint')}
      actions={
        <Button
          label={tsales('sales.pakets.add')}
          icon={Plus}
          variant="primary"
          onClick={() => open(null)}
          data-testid={`${testId}.add`}
        />
      }
      testId={testId}
    >
      {note === null ? null : (
        <Banner
          tone="success"
          message={note}
          onDismiss={() => say(null)}
          dismissLabel={t('core.action.close')}
        />
      )}
      <QueryPanel query={list.query} onRetry={() => setRetry((n) => n + 1)}>
        {() => (
          <div className="flex flex-col gap-6">
            {list.active.length === 0 ? (
              <p className="text-body text-text-muted" data-testid={`${testId}.empty`}>
                {tsales('sales.pakets.empty')}
              </p>
            ) : (
              rowsOf(list.active, tsales('sales.pakets.title'))
            )}
            {list.archived.length === 0 ? null : (
              <section className="flex flex-col gap-2">
                <h3 className="text-small font-semibold text-text-muted">
                  {tsales('sales.pakets.archived')}
                </h3>
                {rowsOf(list.archived, tsales('sales.pakets.archived'))}
              </section>
            )}
            {editing === null ? null : (
              <PaketDialog
                row={editing.row}
                onClose={() => {
                  onDirtyChange?.(false);
                  setEditing(null);
                }}
                onDone={(said) => {
                  onDirtyChange?.(false);
                  setEditing(null);
                  say(said);
                }}
                onDirtyChange={onDirtyChange}
              />
            )}
          </div>
        )}
      </QueryPanel>
    </SettingsPanel>
  );
}

interface PaketDialogProps {
  readonly row: PaketRow | null;
  readonly onClose: () => void;
  readonly onDone: (notice: string) => void;
  readonly onDirtyChange: PaketsSettingsProps['onDirtyChange'];
}

function PaketDialog(props: PaketDialogProps): React.JSX.Element {
  return (
    <UnreadFields>
      <PaketDialogFrame {...props} />
    </UnreadFields>
  );
}

function PaketDialogFrame({
  row,
  onClose,
  onDone,
  onDirtyChange,
}: PaketDialogProps): React.JSX.Element {
  const unread = useHasUnread();
  const form = usePaketForm(row);
  const [archiving, setArchiving] = useState(false);
  const report = useRef(onDirtyChange);
  report.current = onDirtyChange;
  useEffect(() => {
    report.current?.(form.dirty);
  }, [form.dirty]);
  const testId = 'sales.desk.pakets.edit';
  const busy = form.runner.busy;
  return (
    <>
      <Dialog
        open={!archiving && form.confirming === null}
        onRequestClose={() => {
          if (!busy) onClose();
        }}
        title={tsales(row === null ? 'sales.pakets.newTitle' : 'sales.pakets.editTitle')}
        closeLabel={t('core.action.close')}
        size="md"
        testId={testId}
        aside={
          row === null ? null : row.archived ? (
            <Button
              label={tsales('sales.pakets.restore')}
              variant="text"
              edge="start"
              onClick={() => form.setArchived(false, onDone)}
              disabled={busy}
              data-testid={`${testId}.restore`}
            />
          ) : (
            <Button
              label={tsales('sales.pakets.archive')}
              variant="dangerText"
              edge="start"
              onClick={() => setArchiving(true)}
              disabled={busy}
              data-testid={`${testId}.archive`}
            />
          )
        }
        footer={
          <>
            <Button label={t('core.action.back')} onClick={onClose} disabled={busy} />
            <Button
              label={tsales('sales.pakets.save')}
              variant="primary"
              onClick={() => form.save(onDone)}
              disabled={!form.canSave || unread}
              busy={busy}
              data-testid={`${testId}.save`}
            />
          </>
        }
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!unread) form.save(onDone);
          }}
        >
          <ActionError errorCode={form.runner.errorCode} onDismiss={form.runner.clearError} />
          <TextField
            label={tsales('sales.pakets.name')}
            value={form.name}
            maxLength={MAX_PAKET_NAME}
            placeholder={tsales('sales.pakets.namePlaceholder')}
            error={form.nameError ?? undefined}
            onChange={(event) => form.setName(event.target.value)}
            autoComplete="off"
            autoFocus={row === null}
            disabled={busy}
            data-testid={`${testId}.name`}
          />
          <section className="flex flex-col gap-2" data-testid={`${testId}.items`}>
            <h3 className="text-small font-semibold text-text">{tsales('sales.pakets.items')}</h3>
            {form.items.length === 0 ? null : (
              <ul className="flex flex-col">
                {form.items.map((item) => (
                  <li
                    key={item.itemId}
                    className="border-b border-border py-2"
                    data-testid={`${testId}.item.${item.itemId}`}
                  >
                    <div className="flex items-end gap-2">
                      <div className="min-w-0 flex-1">
                        <QtyField
                          label={item.name}
                          value={item.qty}
                          onChange={(qty) => form.setQty(item.itemId, qty)}
                          min={1}
                          max={MAX_SALE_QTY}
                          testId={`${testId}.item.${item.itemId}.qty`}
                        />
                      </div>
                      <div className="tabular flex h-10 w-36 shrink-0 items-center justify-end text-right text-body text-text-muted">
                        {item.price === null
                          ? ''
                          : tsales('sales.checkout.each', { price: formatMoney(item.price) })}
                      </div>
                      <div className="flex h-10 shrink-0 items-center">
                        <IconButton
                          icon={X}
                          label={`${tsales('sales.pakets.remove')} ${item.name}`}
                          onClick={() => form.removeItem(item.itemId)}
                          data-testid={`${testId}.item.${item.itemId}.remove`}
                        />
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {form.itemsError === null ? null : (
              <p
                className="text-small font-semibold text-warning"
                data-testid={`${testId}.itemsError`}
              >
                {form.itemsError}
              </p>
            )}
            {form.full ? (
              <p className="text-small text-text-muted">
                {tsales('sales.pakets.full', { max: MAX_PAKET_ITEMS })}
              </p>
            ) : (
              <PartSearch
                label={tsales('sales.pakets.addItem')}
                picked={new Set(form.items.map((item) => item.itemId))}
                onPick={(item) =>
                  form.addItem({ itemId: item.id, name: item.name, onHand: item.onHand })
                }
                testId={`${testId}.pick`}
              />
            )}
          </section>
          <MoneyField
            label={tsales('sales.pakets.price')}
            prefix={tsales('sales.amount.currency')}
            max={MAX_SELL_PRICE}
            value={form.price}
            placeholder="0"
            hint={
              form.priceLine === null || form.priceLine.tone === 'warning'
                ? undefined
                : form.priceLine.text
            }
            error={
              form.priceError ??
              (form.priceLine?.tone === 'warning' ? form.priceLine.text : undefined)
            }
            onChange={form.setPrice}
            data-testid={`${testId}.price`}
          />
          {form.steep === null ? null : (
            <p
              className="-mt-2 text-small font-semibold text-warning"
              data-testid={`${testId}.steep`}
            >
              {form.steep}
            </p>
          )}
        </form>
      </Dialog>
      <ConfirmDialog
        open={archiving}
        title={tsales('sales.pakets.archive')}
        message={row?.name ?? ''}
        confirmLabel={tsales('sales.pakets.archive')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          setArchiving(false);
          form.setArchived(true, onDone);
        }}
        onCancel={() => setArchiving(false)}
        testId={`${testId}.archiveConfirm`}
      />
      <ConfirmDialog
        open={form.confirming !== null}
        title={form.confirming?.title ?? ''}
        message={form.confirming?.message ?? ''}
        confirmLabel={tsales('sales.pakets.steepSave')}
        cancelLabel={tsales('sales.pakets.steepKeep')}
        closeLabel={t('core.action.close')}
        onConfirm={form.confirm}
        onCancel={form.keep}
        testId={`${testId}.steepConfirm`}
      />
    </>
  );
}
