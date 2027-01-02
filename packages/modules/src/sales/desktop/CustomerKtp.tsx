/**
 * "Foto KTP" on the PC (sales/customer-ktp.tsx): the line that says whether a customer's KTP is
 * kept, with the way to keep one; the dialog that photographs and checks it; and an owner's view.
 */
import { t } from '@bolusi/i18n';
import type { MediaRef } from '@bolusi/schemas';
import { Button, CaptureTile, Dialog, Fact, FactGrid, PhotoFace, TextField } from '@bolusi/ui-web';
import { Camera } from 'lucide-react';
import { useState } from 'react';

import { QueryPanel, TaskDialog } from '../../screen-kit/desktop/index.js';
import {
  capturedThumbnailRef,
  useThumbnailState,
  useToastScope,
  type ThumbnailLoader,
} from '../../screen-kit/index.js';
import {
  ktpAction,
  ktpKeptBy,
  ktpLineText,
  ktpText,
  useCustomerKtps,
  useKtpAccess,
  useKtpForm,
} from '../customer-ktp.js';
import { useCustomer } from '../customer-page.js';
import { tsales } from '../i18n.js';
import { formatNik } from '../ktp.js';
import { useSalesRuntime } from '../runtime.js';

const testId = 'sales.desk.ktp';

/** On a bon and a Titipan: whether this customer's KTP is kept, and "Foto KTP" beside it. */
export function KtpLine({
  customerId,
  onRead,
  testId: id,
}: {
  readonly customerId: string;
  readonly onRead: () => void;
  readonly testId: string;
}): React.JSX.Element | null {
  const access = useKtpAccess();
  const customer = useCustomer(customerId);
  const row = customer.status === 'ready' ? customer.data : null;
  if (row === null || !access.keep) return null;
  return (
    <div className="flex items-center gap-3">
      <p className="min-w-0 flex-1 text-body text-text" data-testid={`${id}.state`}>
        {ktpLineText(row)}
      </p>
      <Button
        label={ktpAction(row)}
        variant="text"
        size="sm"
        icon={Camera}
        className="-mr-2 shrink-0"
        onClick={onRead}
        data-testid={id}
      />
    </div>
  );
}

const noPhoto: ThumbnailLoader = () => Promise.resolve({ kind: 'unavailable' });

function photoLabels(): { readonly unavailable: string; readonly mismatch: string } {
  return {
    unavailable: tsales('sales.ktp.photoUnavailable'),
    mismatch: tsales('sales.ktp.photoMismatch'),
  };
}

function useKtpPhoto(photo: MediaRef | null) {
  const load = useSalesRuntime().loadThumbnail ?? noPhoto;
  return useThumbnailState(load, photo === null ? null : capturedThumbnailRef(photo));
}

/** The camera, then the NIK and name to compare with the card, then "Simpan KTP". */
export function KtpDialog({
  customer,
  onClose,
  onDone,
}: {
  readonly customer: { readonly id: string; readonly name: string };
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useKtpForm(customer.id, customer.name, { onDone, onCancel: onClose });
  return (
    <TaskDialog
      title={tsales('sales.ktp.title')}
      description={customer.name}
      runner={form.runner}
      dirty={form.dirty}
      discard={{
        title: tsales('sales.customerList.discard.title'),
        message: tsales('sales.ktp.discard'),
        confirm: tsales('sales.customerList.discard.confirm'),
        keep: tsales('sales.customerList.discard.keep'),
      }}
      onClose={onClose}
      submitLabel={tsales('sales.ktp.save')}
      submitDisabled={form.hint !== null || form.reading}
      hint={form.hint}
      onSubmit={form.save}
      size="lg"
      testId={testId}
    >
      <div className="grid grid-cols-2 gap-6">
        {form.photo === null ? (
          <CaptureTile
            label={tsales('sales.ktp.photo')}
            actionLabel={tsales('sales.ktp.takePhoto')}
            state={null}
            labels={photoLabels()}
            onCapture={form.take}
            testId={`${testId}.photo`}
          />
        ) : (
          <div className="flex min-w-0 flex-col items-start gap-2">
            <KtpFace photo={form.photo} />
            <Button
              variant="text"
              size="sm"
              icon={Camera}
              className="-ml-2"
              label={tsales('sales.ktp.takeAgain')}
              onClick={form.take}
              data-testid={`${testId}.again`}
            />
          </div>
        )}
        <div className="flex min-w-0 flex-col gap-4">
          {form.note === null ? null : (
            <p
              role="status"
              className={
                form.note.warning
                  ? 'text-small font-semibold text-warning'
                  : 'text-small text-text-muted'
              }
              data-testid={`${testId}.note`}
            >
              {form.note.text}
            </p>
          )}
          <TextField
            label={tsales('sales.ktp.nik')}
            value={form.nik}
            onChange={(event) => form.setNik(event.target.value)}
            inputMode="numeric"
            error={form.nikProblem ?? undefined}
            data-testid={`${testId}.nik`}
          />
          <TextField
            label={tsales('sales.ktp.name')}
            value={form.name}
            onChange={(event) => form.setName(event.target.value)}
            data-testid={`${testId}.name`}
          />
          <p className="text-small text-text-muted">{tsales('sales.ktp.private')}</p>
        </div>
      </div>
    </TaskDialog>
  );
}

/** An owner's view of the KTPs kept for a customer, the one in force first. */
export function KtpViewDialog({
  customer,
  onReplace,
  onClose,
}: {
  readonly customer: { readonly id: string; readonly name: string };
  /** "Ganti KTP", for who may keep one. */
  readonly onReplace: () => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  // A dialog of its own: opening it drops the toast the page showed.
  useToastScope(`task:${testId}.view`, { over: true });
  const access = useKtpAccess();
  const [retry, setRetry] = useState(0);
  const kept = useCustomerKtps(customer.id, retry);
  return (
    <Dialog
      open
      title={tsales('sales.ktp.title')}
      description={customer.name}
      onRequestClose={onClose}
      closeLabel={t('core.action.close')}
      size="lg"
      footer={
        access.keep ? (
          <Button
            label={tsales('sales.ktp.replace')}
            icon={Camera}
            onClick={onReplace}
            data-testid={`${testId}.view.replace`}
          />
        ) : undefined
      }
      testId={`${testId}.view`}
    >
      <QueryPanel query={kept} onRetry={() => setRetry((n) => n + 1)}>
        {(rows) => (
          <div className="flex flex-col gap-6">
            {rows.length === 0 ? (
              <p className="text-body text-text-muted">{tsales('sales.ktp.notYet')}</p>
            ) : null}
            {rows.map((row) => (
              <div
                key={row.id}
                className="grid grid-cols-2 gap-6"
                data-testid={`${testId}.view.row.${row.id}`}
              >
                <KtpFace photo={row.photo} />
                <div className="flex min-w-0 flex-col gap-3">
                  <FactGrid>
                    <Fact label={tsales('sales.ktp.nik')} value={formatNik(row.nik)} wide />
                    <Fact label={tsales('sales.ktp.name')} value={row.name} wide />
                  </FactGrid>
                  <p className="text-small text-text-muted">{ktpKeptBy(row)}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </QueryPanel>
    </Dialog>
  );
}

function KtpFace({ photo }: { readonly photo: MediaRef | null }): React.JSX.Element {
  const state = useKtpPhoto(photo);
  return (
    <div className="aspect-[4/3] w-full overflow-hidden rounded-md bg-surface-alt">
      <PhotoFace state={state} labels={photoLabels()} alt={tsales('sales.ktp.photo')} whole />
    </div>
  );
}

/** "KTP" among a customer's facts: kept or not, keeping one, and for owners opening it. */
export function KtpFact({
  row,
  onRead,
  onSee,
  testId: id,
}: {
  readonly row: { readonly ktpAt: number | null };
  readonly onRead: () => void;
  readonly onSee: () => void;
  readonly testId: string;
}): React.JSX.Element | null {
  const access = useKtpAccess();
  if (!access.keep && row.ktpAt === null) return null;
  return (
    <Fact
      label={tsales('sales.ktp.label')}
      value={ktpText(row)}
      // Whoever may open a kept one replaces it there, beside what it says now.
      action={
        access.see && row.ktpAt !== null ? (
          <Button
            variant="text"
            edge="end"
            label={tsales('sales.ktp.see')}
            onClick={onSee}
            data-testid={`${id}.see`}
          />
        ) : access.keep ? (
          <Button
            variant="text"
            edge="end"
            label={ktpAction(row)}
            onClick={onRead}
            data-testid={`${id}.read`}
          />
        ) : undefined
      }
      wide
      testId={id}
    />
  );
}
