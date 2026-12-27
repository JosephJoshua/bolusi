// Pieces every desktop repair screen shares: the status chip, a verified photo's state, the
// banner for a step overtaken by a change from elsewhere, and money entry.
import { formatNumber, formatPhone, t } from '@bolusi/i18n';
import {
  Banner,
  Chip,
  Fact,
  FactGrid,
  IconButton,
  OverflowText,
  Section,
  type PhotoLabels,
  type PhotoState,
} from '@bolusi/ui-web';
import {
  Ban,
  Check,
  CircleCheck,
  CircleOff,
  Copy,
  Hourglass,
  Inbox,
  PackageCheck,
  Phone,
  Smartphone,
  Wrench,
  type LucideIcon,
  Truck,
} from 'lucide-react';
import { useCallback, useState } from 'react';

import type { ThumbnailRef } from '../../screen-kit/index.js';
import {
  MoneyField as SharedMoneyField,
  type MoneyFieldProps,
} from '../../screen-kit/desktop/money-field.js';
import { MAX_LINE_AMOUNT } from '../constants.js';
import { statusTone, type StaleStep, type TicketStatus } from '../flows.js';
import { tn, type RepairKey } from '../i18n.js';
import { SPEC_FACT_KEY, staleStepMessage, statusLabel } from '../labels.js';
import { specFacts } from '../device-specs.js';
import type { DeviceModelPhoto } from '../device-models.js';
import { useCatalogModel } from '../model-picker.js';
import { PRINTER_PROBLEM_KEY } from '../document-printer.js';
import {
  PrinterProblem,
  useModelPhoto,
  useRepairThumbnail,
  type PrinterProblemReason,
} from '../runtime.js';

const STATUS_ICON: Readonly<Record<TicketStatus, LucideIcon>> = {
  received: Inbox,
  in_repair: Wrench,
  waiting_for_parts: Hourglass,
  repaired: CircleCheck,
  cancelled: Ban,
  unrepairable: CircleOff,
  outside: Truck,
  returned: PackageCheck,
  released: Ban,
  lost: Ban,
};

export function StatusChip({ status }: { readonly status: TicketStatus }): React.JSX.Element {
  return <Chip label={statusLabel(status)} icon={STATUS_ICON[status]} tone={statusTone(status)} />;
}

/** A photo resolved through the media client, in the shape the photo components take. */
export function usePhotoState(ref: ThumbnailRef | null): PhotoState {
  return useRepairThumbnail(ref);
}

export function photoLabels(): PhotoLabels {
  return {
    unavailable: tn('repair.desk.photoUnavailable'),
    mismatch: tn('repair.desk.photoMismatch'),
  };
}

/**
 * Why the last print did not reach the printer, kept apart from other failures so the screen can
 * say what to check. `catchProblem` wraps a print: a `PrinterProblem` becomes the reason here and
 * the print reads as not done.
 */
export function usePrinterProblem(): readonly [
  PrinterProblemReason | null,
  <T>(print: Promise<T>) => Promise<T | 'cancelled'>,
  () => void,
] {
  const [problem, setProblem] = useState<PrinterProblemReason | null>(null);
  const catchProblem = useCallback(async <T,>(print: Promise<T>): Promise<T | 'cancelled'> => {
    setProblem(null);
    try {
      return await print;
    } catch (error) {
      if (!(error instanceof PrinterProblem)) throw error;
      setProblem(error.reason);
      return 'cancelled';
    }
  }, []);
  const clear = useCallback(() => setProblem(null), []);
  return [problem, catchProblem, clear];
}

export function PrinterProblemBanner({
  problem,
  onDismiss,
}: {
  readonly problem: PrinterProblemReason | null;
  /** Absent for a problem that stays until it is fixed (no printer picked). */
  readonly onDismiss?: (() => void) | undefined;
}): React.JSX.Element | null {
  if (problem === null) return null;
  return (
    <Banner
      tone={problem === 'waiting' ? 'warning' : 'danger'}
      message={tn(PRINTER_PROBLEM_KEY[problem])}
      onDismiss={onDismiss}
      dismissLabel={onDismiss === undefined ? undefined : t('core.action.close')}
    />
  );
}

/** A step the ticket can no longer finish because it changed on another device. */
export function StaleNotice({
  stale,
}: {
  readonly stale: StaleStep | null;
}): React.JSX.Element | null {
  return stale === null ? null : <Banner tone="warning" message={staleStepMessage(stale)} />;
}

/** "650.000" for 650000 and nothing for 0, so an amount reads as the customer hears it. */
export function rupiahText(amount: number | null): string {
  return amount === null || amount === 0 ? '' : formatNumber(amount);
}

/** An amount in whole rupiah, grouped as it is typed; refuses keystrokes past the line limit. */
export function MoneyField(props: Omit<MoneyFieldProps, 'max' | 'prefix'>): React.JSX.Element {
  return <SharedMoneyField {...props} max={MAX_LINE_AMOUNT} prefix={tn('repair.desk.currency')} />;
}

/**
 * A catalog picture of a phone model, the whole phone shown uncropped. While it loads, or when
 * there is none (offline, not in the catalog), a plain phone glyph holds its place.
 */
export function ModelPhoto({
  photo,
  large = false,
}: {
  readonly photo: DeviceModelPhoto | null;
  readonly large?: boolean;
}): React.JSX.Element {
  const uri = useModelPhoto(photo);
  const frame = large ? 'h-20 w-16' : 'h-10 w-8';
  return uri === null ? (
    <span
      aria-hidden
      className={`${frame} flex shrink-0 items-center justify-center rounded-xs bg-surface-alt text-text-muted`}
    >
      <Smartphone size={large ? 24 : 16} />
    </span>
  ) : (
    <img src={uri} alt="" className={`${frame} shrink-0 object-contain`} />
  );
}

/** The catalog picture of a ticket's phone, or nothing when the catalog has no picture of it. */
export function CatalogPhoto({
  brand,
  model,
}: {
  readonly brand: string;
  readonly model: string;
}): React.JSX.Element | null {
  const found = useCatalogModel(brand, model);
  const uri = useModelPhoto(found?.photo ?? null);
  if (uri === null) return null;
  return (
    <img
      src={uri}
      alt=""
      className="h-20 w-16 shrink-0 object-contain"
      data-testid="repair.desk.ticket.devicePhoto"
    />
  );
}

/**
 * The catalog's specs for a ticket's phone, as the viewer needs them (`specFacts`): memory
 * variants for everyone, the inside of the phone for someone who repairs it. Nothing when the
 * catalog does not know the model or has no specs for it.
 */
export function DeviceSpecs({
  brand,
  model,
  repairs,
}: {
  readonly brand: string;
  readonly model: string;
  readonly repairs: boolean;
}): React.JSX.Element | null {
  const found = useCatalogModel(brand, model);
  const facts = found === null ? [] : specFacts(found.specs, repairs);
  if (facts.length === 0) return null;
  return (
    <Section title={tn('repair.spec.title')} testId="repair.desk.ticket.specs">
      <FactGrid>
        {facts.map((fact) => (
          <Fact
            key={fact.key}
            label={tn(SPEC_FACT_KEY[fact.key])}
            // GSMArena's "No" for a phone without a card slot.
            value={fact.value === 'No' ? tn('repair.spec.none') : fact.value}
            testId={`repair.desk.ticket.specs.${fact.key}`}
          />
        ))}
      </FactGrid>
    </Section>
  );
}

export function TwoLines({
  first,
  second,
  strong = false,
}: {
  readonly first: string;
  readonly second: string;
  readonly strong?: boolean;
}): React.JSX.Element {
  return (
    <span className="block min-w-0">
      {/* A long name or phone wraps once before it is cut: it is how the counter finds the row. */}
      <OverflowText
        text={first}
        lines={2}
        className={`text-body ${strong ? 'font-semibold' : ''} text-text`}
      />
      {second === '' ? null : <OverflowText text={second} className="text-small text-text-muted" />}
    </span>
  );
}

const COPY_LABEL = {
  idle: 'repair.desk.copyPhone',
  copied: 'repair.desk.copied',
  failed: 'repair.desk.copyFailed',
} as const satisfies Record<string, RepairKey>;

/** A customer's number on the PC, which cannot ring them: one press copies it. */
export function CopyablePhone({
  phone,
  testId,
}: {
  readonly phone: string;
  readonly testId: string;
}): React.JSX.Element {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  return (
    <span className="inline-flex items-center gap-1" data-testid={testId}>
      <Phone size={14} aria-hidden />
      <span className="tabular whitespace-nowrap text-text">{formatPhone(phone)}</span>
      <IconButton
        icon={copy === 'copied' ? Check : Copy}
        label={tn(COPY_LABEL[copy])}
        size="sm"
        onClick={() => {
          navigator.clipboard.writeText(phone).then(
            () => setCopy('copied'),
            () => setCopy('failed'),
          );
        }}
        onBlur={() => setCopy('idle')}
      />
    </span>
  );
}
