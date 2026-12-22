// Supplier claims on the PC: the suppliers with parts ready to claim above the returns table (two
// at most, the rest in a dialog, so the table keeps its room in a short window), one supplier's
// lots with their proof and the step that makes the return, a return's shipping in its pane, and
// the dialog that notes its courier, resi and shipping cost. The rules live in
// claims/claim-hooks.tsx and claims/claim-list.ts; these only draw them.
import { openLink } from '../../screen-kit/desktop/open-link.js';
import { formatDayInText, formatMoney, t } from '@bolusi/i18n';
import { Button, Chip, Dialog, Section, Segmented, TextField } from '@bolusi/ui-web';
import {
  CalendarDays,
  Check,
  ChevronRight,
  Clock,
  Paperclip,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';

import { recordPress } from '../../screen-kit/record-opener.js';
import type { RecordOpener } from '../../screen-kit/index.js';
import { TaskDialog, type DiscardCopy } from '../../screen-kit/desktop/index.js';
import { MoneyField } from '../../screen-kit/desktop/money-field.js';
import {
  SHIPPING_MAX,
  useClaimable,
  useReturnShipping,
  returnMessageOffered,
  shippingEditable,
  useShippingForm,
} from '../claims/claim-hooks.js';
import {
  claimChip,
  claimDraft,
  claimLateNote,
  claimSourceLine,
  returnMessage,
  returnMessageUrl,
  type ClaimGroup,
} from '../claims/claim-list.js';
import type { ClaimLotRow, ReturnShippingRow } from '../claims/queries.js';
import { MAX_PAYMENT, sendsReturns } from '../constants.js';
import { tp, type PurchasingKey } from '../i18n.js';
import { wholeParts } from '../../shared/whole-parts.js';
import type { ReturnDetailRow } from '../returns/queries.js';
import type { ReturnDraft } from '../returns/return-form.js';
import { useOrderStoreName, usePurchasingRuntime } from '../runtime.js';

const CHIP_ICON: Readonly<Record<'neutral' | 'warning' | 'danger', LucideIcon>> = {
  neutral: CalendarDays,
  warning: Clock,
  danger: TriangleAlert,
};

function groupTitle(group: Pick<ClaimGroup, 'supplierName'>): string {
  return group.supplierName ?? tp('purchasing.claim.unknownSupplier');
}

function LotChip({
  lot,
  now,
}: {
  readonly lot: ClaimLotRow;
  readonly now: number;
}): React.JSX.Element | null {
  const chip = claimChip(lot, now);
  return chip === null ? null : (
    <Chip label={chip.label} icon={CHIP_ICON[chip.tone]} tone={chip.tone} />
  );
}

// ── the suppliers with something to claim ──────────────────────────────────────────────────────

/** As many suppliers as sit above the returns table; the rest are behind "Lihat semua". */
const SHOWN_ABOVE_RETURNS = 2;

/**
 * One supplier as a row: its name, how many pieces and its soonest deadline, each in a column of
 * its own so counts and chips line up down the list.
 */
function ClaimGroupButton({
  group,
  now,
  onOpen,
  testId,
}: {
  readonly group: ClaimGroup;
  readonly now: number;
  readonly onOpen: () => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="grid min-h-10 w-full cursor-pointer grid-cols-[minmax(0,1fr)_4rem_10.5rem_1rem] items-center gap-3 rounded-sm px-2 py-1.5 text-left hover:bg-surface-alt focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
      data-testid={testId}
    >
      <span className="min-w-0 break-words text-body font-semibold text-text">
        {groupTitle(group)}
      </span>
      <span className="tabular text-right text-body text-text">
        {tp('purchasing.claim.pieces', { count: group.pieces })}
      </span>
      <span className="flex">
        <LotChip lot={group.lots[0]!} now={now} />
      </span>
      <ChevronRight aria-hidden size={16} className="text-text-muted" />
    </button>
  );
}

/**
 * "Siap diklaim" above the returns table: the two suppliers to claim from first, the soonest
 * deadline on each chip, and "Lihat semua" for the rest. Nothing is drawn while there is nothing
 * to claim.
 */
export function ClaimsPanel({
  onMakeReturn,
  openRecord,
}: {
  /** Opens the return dialog filled in for a supplier's lots. */
  readonly onMakeReturn: (draft: ReturnDraft) => void;
  readonly openRecord?: RecordOpener | undefined;
}): React.JSX.Element | null {
  const query = useClaimable();
  const [now] = useState(() => Date.now());
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [listing, setListing] = useState(false);
  if (query.status !== 'ready' || query.data.length === 0) return null;
  const groups = query.data;
  const testId = 'purchasing.desk.claims';
  const opened = groups.find((group) => group.key === openKey) ?? null;
  return (
    <section
      aria-label={tp('purchasing.view.claims')}
      className="shrink-0 border-b border-border px-6 py-2"
      data-testid={testId}
    >
      <div className="flex min-h-8 items-center justify-between gap-3">
        <h3 className="text-heading font-semibold text-text">{tp('purchasing.view.claims')}</h3>
        {groups.length > SHOWN_ABOVE_RETURNS ? (
          <Button
            label={`${tp('purchasing.claim.all')} (${String(groups.length)})`}
            variant="text"
            onClick={() => setListing(true)}
            data-testid={`${testId}.all`}
          />
        ) : null}
      </div>
      <ul className="-mx-2 flex flex-col divide-y divide-border">
        {groups.slice(0, SHOWN_ABOVE_RETURNS).map((group) => (
          <li key={group.key}>
            <ClaimGroupButton
              group={group}
              now={now}
              onOpen={() => setOpenKey(group.key)}
              testId={`${testId}.${group.key}`}
            />
          </li>
        ))}
      </ul>
      {listing ? (
        <Dialog
          open
          onRequestClose={() => setListing(false)}
          title={tp('purchasing.view.claims')}
          closeLabel={t('core.action.close')}
          size="md"
          testId={`${testId}.list`}
        >
          <ul className="-mx-2 flex flex-col divide-y divide-border">
            {groups.map((group) => (
              <li key={group.key}>
                <ClaimGroupButton
                  group={group}
                  now={now}
                  onOpen={() => {
                    setListing(false);
                    setOpenKey(group.key);
                  }}
                  testId={`${testId}.list.${group.key}`}
                />
              </li>
            ))}
          </ul>
        </Dialog>
      ) : null}
      {opened === null ? null : (
        <ClaimGroupDialog
          group={opened}
          now={now}
          openRecord={openRecord}
          onClose={() => setOpenKey(null)}
          onMakeReturn={(draft) => {
            setOpenKey(null);
            onMakeReturn(draft);
          }}
        />
      )}
    </section>
  );
}

/** One supplier's lots: each with its deadline and proof, and the step that makes the return. */
function ClaimGroupDialog({
  group,
  now,
  openRecord,
  onClose,
  onMakeReturn,
}: {
  readonly group: ClaimGroup;
  readonly now: number;
  readonly openRecord: RecordOpener | undefined;
  readonly onClose: () => void;
  readonly onMakeReturn: (draft: ReturnDraft) => void;
}): React.JSX.Element {
  const runtime = usePurchasingRuntime();
  const testId = 'purchasing.desk.claimGroup';
  const lateNote = claimLateNote(group);
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={groupTitle(group)}
      description={
        group.supplierId === null
          ? tp('purchasing.claim.unknownHint')
          : `${tp('purchasing.view.claims')} · ${tp('purchasing.claim.pieces', { count: group.pieces })}`
      }
      closeLabel={t('core.action.close')}
      size="md"
      footer={
        <>
          {/* One line beside the buttons: the supplier may refuse what is past its warranty. */}
          {lateNote === null ? null : (
            <p className="mr-auto text-small text-danger" data-testid={`${testId}.late`}>
              {lateNote}
            </p>
          )}
          <Button
            label={t('core.action.back')}
            variant="secondary"
            onClick={onClose}
            data-testid={`${testId}.close`}
          />
          {sendsReturns(runtime) ? (
            <Button
              label={tp('purchasing.claim.send')}
              variant="primary"
              onClick={() => onMakeReturn(claimDraft(group))}
              data-testid={`${testId}.send`}
            />
          ) : null}
        </>
      }
      testId={testId}
    >
      <ul className="flex flex-col">
        {group.lots.map((lot) => {
          const open = recordPress(lot.source, lot.at, openRecord);
          const source = claimSourceLine(lot);
          return (
            <li
              key={lot.movementId}
              className="flex flex-col gap-1 border-b border-border py-3 first:pt-0 last:border-b-0"
              data-testid={`${testId}.lot.${lot.movementId}`}
            >
              <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                <span className="min-w-0 flex-1 break-words text-body font-semibold text-text">
                  {lot.itemName}
                </span>
                <span className="tabular shrink-0 text-body text-text">
                  {tp('purchasing.claim.pieces', { count: lot.qty })}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <LotChip lot={lot} now={now} />
                {lot.photo === null ? null : (
                  <span className="flex items-center gap-1 text-small text-text-muted">
                    <Paperclip aria-hidden size={14} />
                    {tp('purchasing.claim.photo')}
                  </span>
                )}
              </div>
              {lot.note === null ? null : (
                <p className="break-words text-body text-text">{lot.note}</p>
              )}
              <div className="flex items-center justify-between gap-3">
                <p className="min-w-0 flex-1 text-small text-text-muted">
                  {wholeParts([
                    open === undefined ? source : null,
                    tp('purchasing.claim.into', { date: formatDayInText(lot.at) }),
                    lot.userName,
                    lot.deliveredAt === null
                      ? null
                      : `${tp('purchasing.claim.fact.delivered')} ${formatDayInText(lot.deliveredAt)}`,
                  ])}
                </p>
                {open === undefined || source === null ? null : (
                  <Button
                    label={source}
                    variant="text"
                    onClick={() => {
                      onClose();
                      open();
                    }}
                    data-testid={`${testId}.lot.${lot.movementId}.open`}
                  />
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}

// ── a return's shipping, in its pane ───────────────────────────────────────────────────────────

/**
 * "Pengiriman" on a return: its courier, resi and shipping cost, the dialog that notes them, and
 * the message about the return for the supplier's WhatsApp (copied when the supplier has no number).
 */
export function ReturnShippingBlock({
  row,
  nonce,
  onSay,
  onChanged,
}: {
  readonly row: ReturnDetailRow;
  /** Read again after the shipping is noted. */
  readonly nonce: number;
  /** What the pane says after a step: saved, copied, or that copying failed. */
  readonly onSay: (key: PurchasingKey) => void;
  readonly onChanged: () => void;
}): React.JSX.Element | null {
  const runtime = usePurchasingRuntime();
  const storeName = useOrderStoreName();
  const query = useReturnShipping(row.id, nonce);
  const [editing, setEditing] = useState(false);
  if (query.status !== 'ready') return null;
  const shipping = query.data;
  const noted = shipping.courier !== null || shipping.resi !== null || shipping.photo !== null;
  const sends = sendsReturns(runtime);
  const testId = 'purchasing.desk.return.shipping';
  const url = returnMessageUrl(returnMessage(row, shipping, storeName), shipping.supplierPhone);

  const send = (): void => {
    if (url !== null) {
      openLink(url);
      return;
    }
    navigator.clipboard.writeText(returnMessage(row, shipping, storeName)).then(
      () => onSay('purchasing.desk.copied'),
      () => onSay('purchasing.desk.copyFailed'),
    );
  };

  return (
    <Section title={tp('purchasing.shipping.title')} testId={testId}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {noted ? (
            <p
              className="break-words text-body font-semibold text-text"
              data-testid={`${testId}.travel`}
            >
              {wholeParts([shipping.courier, shipping.resi]) || tp('purchasing.shipping.photo')}
            </p>
          ) : (
            <p className="text-body text-text-muted">{tp('purchasing.shipping.none')}</p>
          )}
          {shipping.photo === null ? null : (
            <p className="flex items-center gap-1 text-small text-text-muted">
              <Paperclip aria-hidden size={14} />
              {tp('purchasing.shipping.photo')}
            </p>
          )}
        </div>
        {sends && shippingEditable(row, shipping) ? (
          <Button
            label={tp(noted ? 'purchasing.shipping.edit' : 'purchasing.shipping.add')}
            variant="text"
            onClick={() => setEditing(true)}
            data-testid={`${testId}.edit`}
          />
        ) : null}
      </div>
      {shipping.paid === null ? null : (
        <ShippingPaid amount={shipping.paid.amount} testId={testId} />
      )}
      {sends && returnMessageOffered(row) ? (
        <div className="mt-3">
          <Button
            label={tp(url === null ? 'purchasing.claim.copy' : 'purchasing.claim.whatsapp')}
            variant="secondary"
            onClick={send}
            data-testid={`${testId}.whatsapp`}
          />
        </div>
      ) : null}
      {editing ? (
        <ShippingDialog
          row={row}
          shipping={shipping}
          onClose={() => setEditing(false)}
          onDone={() => {
            setEditing(false);
            onSay('purchasing.shipping.saved');
            onChanged();
          }}
        />
      ) : null}
    </Section>
  );
}

/** The shipping cost as a fact: what it is and where it was paid from, the amount at the right. */
function ShippingPaid({
  amount,
  testId,
}: {
  readonly amount: number;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <div
      className="flex items-start justify-between gap-3 border-t border-border pt-2"
      data-testid={`${testId}.paid`}
    >
      <div className="min-w-0">
        <p className="text-body text-text">{tp('purchasing.shipping.cost')}</p>
        <p className="text-small text-text-muted">{tp('purchasing.shipping.paidFrom')}</p>
      </div>
      <p className="tabular shrink-0 text-body font-semibold text-text">{formatMoney(amount)}</p>
    </div>
  );
}

function discardCopy(): DiscardCopy {
  return {
    title: tp('purchasing.return.discard.title'),
    message: tp('purchasing.return.discard.message'),
    confirm: tp('purchasing.discard.confirm'),
    keep: tp('purchasing.discard.keep'),
  };
}

function ShippingDialog({
  row,
  shipping,
  onClose,
  onDone,
}: {
  readonly row: ReturnDetailRow;
  readonly shipping: ReturnShippingRow;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useShippingForm(row, shipping, onDone);
  const { cost } = form;
  const testId = 'purchasing.desk.shipping';
  return (
    <TaskDialog
      title={tp('purchasing.shipping.title')}
      description={`${row.supplierName} · ${row.returnNumber}`}
      runner={form.runner}
      dirty={form.dirty}
      discard={discardCopy()}
      onClose={onClose}
      submitLabel={tp('purchasing.shipping.save')}
      onSubmit={form.save}
      submitDisabled={form.problem !== null || !form.dirty}
      hint={form.dirty ? form.problem : null}
      testId={testId}
    >
      {form.tracks ? (
        <div className="grid grid-cols-2 gap-3">
          <TextField
            label={tp('purchasing.shipping.courier')}
            value={form.courier}
            onChange={(event) => form.setCourier(event.target.value)}
            maxLength={SHIPPING_MAX.courier}
            autoFocus={form.tracks}
            data-testid={`${testId}.courier`}
          />
          <TextField
            label={tp('purchasing.shipping.resi')}
            value={form.resi}
            onChange={(event) => form.setResi(event.target.value)}
            maxLength={SHIPPING_MAX.resi}
            data-testid={`${testId}.resi`}
          />
        </div>
      ) : null}
      {form.takePhoto === null || (!form.tracks && cost === null) ? null : (
        <div className="flex items-center gap-3">
          <Button
            label={tp(
              form.photo === null
                ? 'purchasing.shipping.photoTake'
                : 'purchasing.shipping.photoRetake',
            )}
            variant="secondary"
            onClick={form.takePhoto}
            data-testid={`${testId}.photo`}
          />
          {form.photo === null ? null : (
            <span className="flex items-center gap-1 text-body text-text-muted">
              <Check aria-hidden size={16} />
              {tp('purchasing.shipping.photo')}
            </span>
          )}
        </div>
      )}
      {cost === null ? null : (
        <>
          <MoneyField
            label={tp('purchasing.shipping.cost')}
            hint={tp('purchasing.shipping.costHint')}
            prefix={tp('purchasing.desk.currency')}
            value={cost.text === '' ? null : Number(cost.text)}
            onChange={(amount) => cost.setText(amount === null ? '' : String(amount))}
            max={MAX_PAYMENT}
            data-testid={`${testId}.cost`}
          />
          {cost.drawers.length > 1 ? (
            <Segmented
              label={tp('purchasing.shipping.drawer')}
              options={cost.drawers.map((drawer) => ({
                value: drawer.ref,
                label: drawer.name ?? tp('purchasing.shipping.mainDrawer'),
              }))}
              value={cost.drawer}
              onChange={cost.setDrawer}
              testId={`${testId}.drawer`}
            />
          ) : null}
        </>
      )}
      {shipping.paid === null ? null : (
        <ShippingPaid amount={shipping.paid.amount} testId={testId} />
      )}
    </TaskDialog>
  );
}
