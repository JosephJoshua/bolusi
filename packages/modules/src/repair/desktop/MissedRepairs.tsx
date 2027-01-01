// "Servisan tanpa nota" on the PC (Pengaturan, the main owner's alone): stores with fewer servisan
// than usual, what customers and Cek HP reported with an answer for each, and the signs to print for
// the stores' counters. The phone's MissedRepairsScreen over the same hook.
import { t } from '@bolusi/i18n';
import type { FewerServisan, LikelyServisan, MissedRepairItem } from '@bolusi/schemas';
import {
  Banner,
  Button,
  Card,
  Chip,
  ConfirmDialog,
  Dialog,
  Fact,
  FactGrid,
  PhotoViewer,
  Section,
  SettingsPanel,
  Skeleton,
  StatePanel,
} from '@bolusi/ui-web';
import {
  CircleAlert,
  CircleSlash,
  Image as ImageIcon,
  MessageCircle,
  Phone,
  Printer,
  QrCode,
  RotateCcw,
  TriangleAlert,
  WifiOff,
} from 'lucide-react';
import { useState } from 'react';

import { openLink } from '../../screen-kit/desktop/open-link.js';
import { useToastScope, type DocumentPrinter } from '../../screen-kit/index.js';
import { whatsAppLink } from '../../shared/whatsapp.js';
import { tn } from '../i18n.js';
import {
  decidedText,
  fewerLines,
  likelyDay,
  missedFailureText,
  missedLists,
  missedPhone,
  missedSource,
  missedTitle,
  reportFacts,
  type MissedRepairControls,
} from '../missed-repairs.js';
import { useMissedRepairs, useReportSign, type MissedForm } from '../missed-repairs-hook.js';
import type { SignStore } from '../report-sign.js';
import { useRepairRuntime } from '../runtime.js';
import { photoLabels } from './parts.js';

const TEST_ID = 'repair.desk.missed';

export function MissedRepairsSettings({
  controls,
  printer,
}: {
  readonly controls: MissedRepairControls;
  /** Null where this computer cannot print; no sign is offered then. */
  readonly printer: DocumentPrinter | null;
}): React.JSX.Element {
  const form = useMissedRepairs(controls);
  const site = useRepairRuntime().statusSite;
  const [signing, setSigning] = useState<SignStore | null>(null);
  const { state, photo } = form;
  return (
    <SettingsPanel
      title={tn('repair.missed.title')}
      lead={tn('repair.missed.lead')}
      testId={TEST_ID}
    >
      {form.problem === null ? null : (
        <Banner
          tone="danger"
          message={form.problem}
          onDismiss={form.clearProblem}
          dismissLabel={t('core.action.close')}
        />
      )}
      {state.status === 'loading' ? (
        <div className="flex flex-col gap-3" aria-busy>
          <Skeleton className="h-40" />
          <Skeleton className="h-40" />
        </div>
      ) : state.status === 'failed' ? (
        <StatePanel
          icon={state.reason === 'offline' ? WifiOff : CircleAlert}
          tone={state.reason === 'offline' ? 'neutral' : 'danger'}
          title={missedFailureText(state.reason)}
          action={
            <Button label={t('core.action.retry')} variant="secondary" onClick={form.reload} />
          }
          testId={`${TEST_ID}.failed`}
        />
      ) : (
        <>
          <Items
            form={form}
            {...missedLists(state.missed)}
            fewer={<Fewer stores={state.missed.fewer} />}
          />
          {printer === null || site === null || state.missed.stores.length === 0 ? null : (
            <Section
              title={tn('repair.missed.sign.title')}
              note={tn('repair.missed.sign.note')}
              testId={`${TEST_ID}.signs`}
            >
              <ul className="divide-y divide-border rounded-md border border-border bg-surface">
                {state.missed.stores.map((store) => (
                  <li key={store.id} className="flex items-center gap-4 px-4 py-2">
                    <span className="min-w-0 flex-1 break-words text-body font-semibold text-text">
                      {store.name}
                    </span>
                    <Button
                      variant="text"
                      edge="end"
                      icon={Printer}
                      label={tn('repair.missed.sign.open')}
                      aria-label={tn('repair.missed.sign.openFor', { store: store.name })}
                      onClick={() => setSigning(store)}
                      data-testid={`${TEST_ID}.sign.${store.id}`}
                    />
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>
      )}
      {signing === null || printer === null || site === null ? null : (
        <SignDialog
          controls={controls}
          store={signing}
          printer={printer}
          site={site}
          onClose={() => setSigning(null)}
        />
      )}
      <PhotoViewer
        photos={
          photo === null
            ? []
            : [
                {
                  key: photo.item.id,
                  caption: missedPhone(photo.item),
                  group: photo.item.storeName,
                  state:
                    photo.uri === null ? { kind: 'loading' } : { kind: 'ready', uri: photo.uri },
                },
              ]
        }
        index={photo === null ? null : 0}
        onIndexChange={() => undefined}
        onClose={form.closePhoto}
        labels={{
          ...photoLabels(),
          close: t('core.action.close'),
          previous: tn('repair.desk.photoPrevious'),
          next: tn('repair.desk.photoNext'),
          download: tn('repair.desk.photoDownload'),
          position: () => photo?.item.storeName ?? '',
        }}
      />
    </SettingsPanel>
  );
}

function Fewer({
  stores,
}: {
  readonly stores: readonly FewerServisan[];
}): React.JSX.Element | null {
  if (stores.length === 0) return null;
  return (
    <Section title={tn('repair.missed.fewer.title')} testId={`${TEST_ID}.fewer`}>
      <ul className="divide-y divide-border rounded-md border border-border bg-surface">
        {stores.map((store) => {
          const { line, behind } = fewerLines(store);
          return (
            <li key={store.storeId} className="flex flex-col gap-0.5 px-4 py-3">
              <p className="text-body font-semibold text-text">{store.storeName}</p>
              <p className="text-body text-text">{line}</p>
              {behind === null ? null : <p className="text-small text-text-muted">{behind}</p>}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function Items({
  form,
  waiting,
  decided,
  fewer,
}: {
  readonly form: MissedForm;
  /** Shown after what waits for an answer. */
  readonly fewer: React.ReactNode;
  readonly waiting: readonly MissedRepairItem[];
  readonly decided: readonly MissedRepairItem[];
}): React.JSX.Element {
  return (
    <>
      <Section title={tn('repair.missed.waiting.title')} testId={`${TEST_ID}.waiting`}>
        {waiting.length === 0 ? (
          <p className="text-body text-text-muted">{tn('repair.missed.waiting.empty')}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {waiting.map((item) => (
              <li key={item.id}>
                <Waiting item={item} form={form} />
              </li>
            ))}
          </ul>
        )}
      </Section>
      {fewer}
      {decided.length === 0 ? null : (
        <Section title={tn('repair.missed.decided.title')} testId={`${TEST_ID}.decided`}>
          <ul className="divide-y divide-border rounded-md border border-border bg-surface">
            {decided.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3"
                data-testid={`${TEST_ID}.decided.${item.id}`}
              >
                <div className="flex min-w-0 flex-1 basis-72 flex-col">
                  <p className="break-words text-body font-semibold text-text">
                    {missedTitle(item)}
                  </p>
                  <p className="break-words text-small text-text-muted">{missedSource(item)}</p>
                  <p className="break-words text-small text-text-muted">{decidedText(item)}</p>
                </div>
                <Chip
                  label={tn(`repair.missed.verdict.${item.decision?.verdict ?? 'unproven'}`)}
                  icon={item.decision?.verdict === 'true' ? TriangleAlert : CircleSlash}
                  tone={item.decision?.verdict === 'true' ? 'warning' : 'neutral'}
                />
                <Button
                  variant="text"
                  edge="end"
                  icon={RotateCcw}
                  label={tn('repair.missed.reopen')}
                  busy={form.deciding === item.id}
                  disabled={form.deciding !== null}
                  onClick={() => form.reopen(item)}
                  data-testid={`${TEST_ID}.reopen.${item.id}`}
                />
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

/** One report or phone, with what may explain it and the two answers. */
function Waiting({
  item,
  form,
}: {
  readonly item: MissedRepairItem;
  readonly form: MissedForm;
}): React.JSX.Element {
  const id = `${TEST_ID}.item.${item.id}`;
  const chat = item.kind === 'report' ? whatsAppLink(item.phone, '') : null;
  const busy = form.deciding !== null;
  return (
    <Card testId={id}>
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-4">
          <div className="flex min-w-0 flex-1 flex-col">
            <h4 className="break-words text-body font-semibold text-text">{missedTitle(item)}</h4>
            <p className="break-words text-small text-text-muted">{missedSource(item)}</p>
          </div>
          {item.hasPhoto ? (
            <Button
              variant="text"
              edge="end"
              icon={ImageIcon}
              label={tn('repair.missed.photo.open')}
              onClick={() => form.openPhoto(item)}
              data-testid={`${id}.photo`}
            />
          ) : null}
        </div>
        {item.kind === 'report' ? (
          <>
            <FactGrid>
              {reportFacts(item).map((fact) => (
                <Fact key={fact.label} {...fact} />
              ))}
              <Fact
                label={tn('repair.missed.phone')}
                value={<span className="select-text whitespace-nowrap">{item.phone}</span>}
              />
            </FactGrid>
            <Likely servisan={item.servisan} />
          </>
        ) : null}
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
          {chat === null ? null : (
            <Button
              variant="text"
              edge="start"
              icon={MessageCircle}
              label={tn('repair.missed.chat')}
              onClick={() => openLink(chat)}
              data-testid={`${id}.chat`}
            />
          )}
          <div className="ml-auto flex items-center gap-3">
            <p className="text-body text-text">{tn(`repair.missed.ask.${item.kind}`)}</p>
            <Button
              variant="secondary"
              label={tn('repair.missed.answer.unproven')}
              disabled={busy}
              onClick={() => form.decide(item, 'unproven')}
              data-testid={`${id}.unproven`}
            />
            <Button
              variant="secondary"
              label={tn('repair.missed.answer.true')}
              disabled={busy}
              onClick={() => form.decide(item, 'true')}
              data-testid={`${id}.true`}
            />
          </div>
        </div>
      </div>
    </Card>
  );
}

function Likely({ servisan }: { readonly servisan: readonly LikelyServisan[] }): React.JSX.Element {
  return servisan.length === 0 ? (
    <p className="text-body text-text">{tn('repair.missed.likely.none')}</p>
  ) : (
    <div className="flex flex-col gap-1">
      <p className="text-small text-text-muted">{tn('repair.missed.likely.title')}</p>
      <ul className="flex flex-col gap-1">
        {servisan.map((one) => (
          <li key={one.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body">
            <span className="select-text whitespace-nowrap font-semibold text-text">
              {one.number}
            </span>
            <span className="min-w-0 break-words text-text">
              {`${one.customer} · ${one.device} · ${likelyDay(one.createdAt)}`}
            </span>
            {one.sameNumber ? (
              <Chip label={tn('repair.missed.likely.sameNumber')} icon={Phone} />
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A store's sign: what it says, printed or as a PDF to send to the store. */
function SignDialog({
  controls,
  store,
  printer,
  site,
  onClose,
}: {
  readonly controls: MissedRepairControls;
  readonly store: SignStore;
  readonly printer: DocumentPrinter;
  readonly site: string;
  readonly onClose: () => void;
}): React.JSX.Element {
  const sign = useReportSign(controls, store, printer, site);
  const [asking, setAsking] = useState(false);
  const id = `${TEST_ID}.signDialog`;
  useToastScope(`dialog:${id}`, { over: true });
  return (
    <Dialog
      open
      onRequestClose={() => {
        if (sign.busy === null) onClose();
      }}
      title={tn('repair.missed.sign.of', { store: store.name })}
      closeLabel={t('core.action.close')}
      banner={sign.problem === null ? null : <Banner tone="danger" message={sign.problem} />}
      aside={
        <Button
          variant="dangerText"
          edge="start"
          label={tn('repair.missed.sign.replace')}
          disabled={sign.busy !== null}
          onClick={() => setAsking(true)}
          data-testid={`${id}.replace`}
        />
      }
      footer={
        <>
          <Button
            variant="secondary"
            label={tn(
              printer.pdf.goes === 'saved'
                ? 'repair.missed.sign.pdfSaved'
                : 'repair.missed.sign.pdfShared',
            )}
            busy={sign.busy === 'pdf'}
            disabled={sign.busy !== null}
            onClick={sign.pdf}
            data-testid={`${id}.pdf`}
          />
          <Button
            variant="primary"
            icon={Printer}
            label={tn('repair.missed.sign.print')}
            busy={sign.busy === 'print'}
            disabled={sign.busy !== null}
            onClick={sign.print}
            data-testid={`${id}.print`}
          />
        </>
      }
      testId={id}
    >
      <div className="flex flex-col items-center gap-2 rounded-sm border border-border bg-surface-alt px-6 py-5 text-center">
        <p className="text-heading font-bold text-text">{tn('repair.missed.sign.heading')}</p>
        <p className="text-body font-semibold text-text">{tn('repair.missed.sign.rule')}</p>
        <p className="text-body text-text">{tn('repair.missed.sign.ask')}</p>
        <QrCode className="size-20 text-text" strokeWidth={1.25} aria-hidden />
        <p className="text-small text-text-muted">{store.printedName}</p>
      </div>
      <ConfirmDialog
        open={asking}
        title={tn('repair.missed.sign.replaceAsk')}
        message={tn('repair.missed.sign.replaceBody')}
        confirmLabel={tn('repair.missed.sign.replace')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          setAsking(false);
          sign.replace();
        }}
        onCancel={() => setAsking(false)}
        testId={`${id}.confirm`}
      />
    </Dialog>
  );
}

/** Ringkasan's card of it; the caller leaves it out while there is nothing to say. */
export function MissedRepairsCard({
  lines,
  onOpen,
}: {
  readonly lines: readonly string[];
  readonly onOpen: () => void;
}): React.JSX.Element {
  return (
    <Card testId="desktop.beranda.missed">
      <div className="flex flex-col gap-1">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="min-w-0 text-body font-semibold text-text">{tn('repair.missed.title')}</h2>
          <Button
            variant="text"
            edge="end"
            size="sm"
            label={tn('repair.missed.card.open')}
            onClick={onOpen}
            data-testid="desktop.beranda.missed.open"
          />
        </div>
        {lines.map((line) => (
          <p key={line} className="break-words text-body text-text">
            {line}
          </p>
        ))}
      </div>
    </Card>
  );
}
