// Small pieces every repair screen shares: a verified photo thumbnail, the ticket status chip, the
// repair flow step, and the shared read-state and banner pieces (screen-kit) re-exported.
import { formatMoney } from '@bolusi/i18n';
import {
  Chip,
  color,
  Fact,
  FactGrid,
  Icon,
  type IconName,
  numeric,
  radius,
  RollingText,
  size,
  space,
  STACK_AMOUNT_SCALE,
  Text,
  type,
  useViewport,
} from '@bolusi/ui';
import { Image } from 'expo-image';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import type { ThumbnailRef } from '../../screen-kit/index.js';
import { ThumbnailView } from '../../screen-kit/screens/photo-thumb.js';
import {
  ActionErrorBanner,
  FlowScreen as BaseFlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';

import { tn, type RepairKey } from '../i18n.js';
import { SPEC_FACT_KEY, paidRow, refundLabel, staleStepMessage, statusLabel } from '../labels.js';
import type { TicketRefund } from '../queries.js';
import {
  balanceLabelKey,
  type Balance,
  statusTone,
  type StaleStep,
  type TicketStatus,
} from '../flows.js';
import type { DeviceModelPhoto } from '../device-models.js';
import { specFacts } from '../device-specs.js';
import { useCatalogModel } from '../model-picker.js';
import { useModelPhoto, useRepairThumbnail } from '../runtime.js';

/** Shared with every module's screens; re-exported so the repair screens keep importing them here. */
export { ActionErrorBanner, QueryView, Section };

/** The chrome every full-screen repair step shares: the shell's sync chip and avatar. */
export type RepairChrome = ScreenChrome;

/**
 * A full-screen repair step (screen-kit `FlowScreen`). A ticket that changed elsewhere while the
 * step was open says how, and its way back is "back to the servisan".
 */
export function FlowScreen({
  stale,
  ...props
}: Omit<Parameters<typeof BaseFlowScreen>[0], 'stale'> & {
  readonly stale?: StaleStep | null | undefined;
}): React.JSX.Element {
  return (
    <BaseFlowScreen
      {...props}
      stale={
        stale === undefined || stale === null
          ? stale
          : { message: staleStepMessage(stale), backLabel: tn('repair.action.backToTicket') }
      }
    />
  );
}

const STATUS_ICON: Readonly<Record<TicketStatus, IconName>> = {
  received: 'pending',
  in_repair: 'repair',
  waiting_for_parts: 'warning',
  repaired: 'success',
  cancelled: 'remove',
  unrepairable: 'unrepairable',
  outside: 'shipping',
  returned: 'check',
  released: 'ban',
  lost: 'ban',
};

export function StatusChip({
  status,
  testID,
}: {
  readonly status: TicketStatus;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <Chip
      label={statusLabel(status)}
      icon={STATUS_ICON[status]}
      tone={statusTone(status)}
      testID={testID}
    />
  );
}

/** A photo by its signed ref, verified before display; honest placeholders otherwise (06 §6). */
export function PhotoThumb({
  photo,
  full = false,
  testID,
}: {
  readonly photo: ThumbnailRef;
  /** Fill the parent and show the whole photo uncropped (the full-screen viewer). */
  readonly full?: boolean | undefined;
  readonly testID: string;
}): React.JSX.Element {
  return <ThumbnailView state={useRepairThumbnail(photo)} full={full} testID={testID} />;
}

/**
 * A catalog picture of a phone model, the whole phone shown uncropped. While it loads, or when there
 * is none (offline, not in the catalog), a plain phone glyph holds its place so rows do not jump.
 */
export function ModelPhoto({
  photo,
  large = false,
  testID,
}: {
  readonly photo: DeviceModelPhoto | null;
  /** The confirmation card's size; rows use the small one. */
  readonly large?: boolean;
  readonly testID: string;
}): React.JSX.Element {
  const uri = useModelPhoto(photo);
  const frame = large ? styles.modelLarge : styles.modelSmall;
  return uri === null ? (
    <View style={[frame, styles.modelEmpty]} testID={`${testID}.none`}>
      <Icon name="device" size={size.iconInline} color={color.textMuted} />
    </View>
  ) : (
    <Image source={{ uri }} contentFit="contain" style={frame} testID={`${testID}.image`} />
  );
}

/** The catalog picture of a ticket's phone, or nothing when the catalog has no picture of it. */
export function CatalogPhoto({
  brand,
  model,
  large = false,
  testID,
}: {
  readonly brand: string;
  readonly model: string;
  readonly large?: boolean;
  readonly testID: string;
}): React.JSX.Element | null {
  const found = useCatalogModel(brand, model);
  const uri = useModelPhoto(found?.photo ?? null);
  if (uri === null) return null;
  return (
    <Image
      source={{ uri }}
      contentFit="contain"
      style={large ? styles.modelLarge : styles.modelSmall}
      testID={`${testID}.image`}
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
  testID,
}: {
  readonly brand: string;
  readonly model: string;
  readonly repairs: boolean;
  readonly testID: string;
}): React.JSX.Element | null {
  const found = useCatalogModel(brand, model);
  const facts = found === null ? [] : specFacts(found.specs, repairs);
  if (facts.length === 0) return null;
  return (
    <Section title={tn('repair.spec.title')} testID={testID}>
      <FactGrid>
        {facts.map((fact) => (
          <Fact
            key={fact.key}
            label={tn(SPEC_FACT_KEY[fact.key])}
            // GSMArena's "No" for a phone without a card slot.
            value={fact.value === 'No' ? tn('repair.spec.none') : fact.value}
            testID={`${testID}.${fact.key}`}
          />
        ))}
      </FactGrid>
    </Section>
  );
}

/** A label and its value on one line, e.g. "IMEI  356789…". */
export function Field({
  label,
  value,
  below = false,
  testID,
}: {
  readonly label: string;
  readonly value: string;
  /** The value goes under its label: several lines read as a list. */
  readonly below?: boolean | undefined;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  return (
    <View style={below ? styles.fieldBelow : styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Text style={below ? styles.fieldLines : styles.fieldValue} testID={testID}>
        {value}
      </Text>
    </View>
  );
}

/** Moved to `@bolusi/ui`; re-exported so the repair screens keep importing it from here. */
export { Fact, FactGrid };

/**
 * At a large font a money row's label takes the whole line and its amount goes under it at the end,
 * the same scale `AmountRow` stacks at: a long label ("Biaya pembatalan") never breaks mid-word.
 */
export function useStackedRows(): boolean {
  return useViewport().textScale >= STACK_AMOUNT_SCALE;
}

/**
 * Under a total: what an owner took off it, the down payment taken off it, then what the customer
 * still pays, or what the store gives back when they paid more, through each method it goes back
 * by when `refunds` says. Nothing when neither was taken, unless the phone went home and is still
 * owed on. `total` is what is owed, already less `reduced`; `balance` what `ticketBalance` makes of
 * it (null: none to say yet, a DP is only held). `action` sits beside the down payment, the one
 * thing it changes.
 */
export function DownPaymentRows({
  total,
  balance,
  reduced = 0,
  downPayment,
  refunds = [],
  paidLabel = 'repair.price.downPayment',
  returned = false,
  action,
  typing = false,
  testID,
}: {
  readonly total: number;
  readonly balance: Balance | null;
  /** What an owner took off the bill (`TicketSummaryRow.reduced`), shown above what was paid. */
  readonly reduced?: number;
  readonly downPayment: number | null;
  /** What goes back through each method (`TicketDetailRow.refunds`). */
  readonly refunds?: readonly TicketRefund[];
  /** What the amount paid is called: the DP, or once the phone went home, all that was paid. */
  readonly paidLabel?: RepairKey;
  /** The phone went home: what is left to give back is still owed. */
  readonly returned?: boolean;
  readonly action?: ReactNode;
  /** The figures follow a DP being typed just above, so they change without rolling. */
  readonly typing?: boolean;
  readonly testID: string;
}): React.JSX.Element | null {
  const stacked = useStackedRows();
  const paid = downPayment ?? 0;
  const owed = returned && balance?.kind === 'due' && balance.amount > 0;
  if (paid === 0 && reduced === 0 && !owed) return null;
  const label = [repairStyles.rowText, stacked && repairStyles.rowTextStacked];
  const split = balance?.kind === 'refund' ? refunds : [];
  const paidText = paidRow(paid, paidLabel);
  return (
    <View style={styles.paidRows} testID={`${testID}.downPaymentRows`}>
      {reduced === 0 ? null : (
        <View style={[repairStyles.row, stacked && repairStyles.rowStacked, styles.paidRow]}>
          <Text style={[styles.paidText, ...label]}>{tn('repair.price.reduced')}</Text>
          <Text
            style={[styles.paidText, styles.amount, repairStyles.rowValue]}
            testID={`${testID}.reduced`}
          >
            {formatMoney(-reduced)}
          </Text>
        </View>
      )}
      {reduced === 0 ? null : (
        // What the bill is after the cut, so a fee that was cut never reads as what is billed.
        <View style={[repairStyles.row, stacked && repairStyles.rowStacked, styles.paidRow]}>
          <Text style={[styles.billedText, ...label]}>{tn('repair.price.billed')}</Text>
          <Text
            style={[styles.billedText, styles.amount, repairStyles.rowValue]}
            testID={`${testID}.billed`}
          >
            {formatMoney(total)}
          </Text>
        </View>
      )}
      {paid === 0 ? null : (
        <View style={[repairStyles.row, stacked && repairStyles.rowStacked, styles.paidRow]}>
          <View style={[styles.paidLabel, stacked && repairStyles.rowTextStacked]}>
            <Text style={styles.paidText}>{paidText.label}</Text>
            {action}
          </View>
          <RollingText
            value={paid}
            still={typing}
            style={[styles.paidText, styles.amount, repairStyles.rowValue]}
            testID={`${testID}.downPayment`}
          >
            {paidText.amount}
          </RollingText>
        </View>
      )}
      {balance === null ? null : split.length === 0 ? (
        <View style={[repairStyles.row, stacked && repairStyles.rowStacked, styles.paidRow]}>
          <Text style={[styles.balanceLabel, ...label]}>
            {tn(balanceLabelKey(balance.kind, returned))}
          </Text>
          <RollingText
            value={balance.kind === 'due' ? balance.amount : -balance.amount}
            still={typing}
            style={[styles.balanceValue, styles.amount, repairStyles.rowValue]}
            testID={`${testID}.balance`}
          >
            {formatMoney(balance.amount)}
          </RollingText>
        </View>
      ) : (
        split.map((refund) => (
          <View
            key={refund.account}
            style={[repairStyles.row, stacked && repairStyles.rowStacked, styles.paidRow]}
            testID={`${testID}.refund.${refund.account}`}
          >
            <Text style={[styles.balanceLabel, ...label]}>{refundLabel(refund, 'screen')}</Text>
            <Text style={[styles.balanceValue, styles.amount, repairStyles.rowValue]}>
              {formatMoney(refund.amount)}
            </Text>
          </View>
        ))
      )}
    </View>
  );
}

export const repairStyles = StyleSheet.create({
  caption: { ...type.caption, color: color.textMuted, marginTop: space.xs },
  muted: { ...type.bodySm, color: color.textMuted },
  body: { ...type.body, color: color.text },
  heading: { ...type.heading, color: color.text },
  gap: { marginTop: space.md },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  /** A `row` whose label sits over its amount (`useStackedRows`). */
  rowStacked: { flexWrap: 'wrap', rowGap: space.xs },
  /** The growing side of a `row`: wraps instead of pushing the amount beside it off screen. */
  rowText: { flexShrink: 1, marginRight: space.md },
  /** A label over its amount at a large font (`useStackedRows`), so no word breaks mid-word. */
  rowTextStacked: { minWidth: '100%', marginRight: 0 },
  /** The amount side of a `row`: never shrinks, so "Rp" and its number stay on one line. */
  rowValue: { flexShrink: 0, marginLeft: 'auto' },
  warning: { ...type.bodySm, color: color.warning },
  /** Choice chips that wrap, where a whole screen holds them (not a strip in a long form). */
});

/** What a field that is not a text box still needs, as text boxes say theirs. */
export function FieldError({
  text,
  testID,
}: {
  readonly text: string | undefined;
  readonly testID: string;
}): React.JSX.Element | null {
  return text === undefined ? null : (
    <View style={styles.errorRow} testID={testID}>
      <Icon name="warning" size={size.iconChip} color={color.danger} />
      <Text style={styles.errorText}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: space.xs,
    marginBottom: space.sm,
  },
  errorText: { ...type.bodySm, color: color.danger, marginLeft: space.xs, flex: 1 },
  // Room below "Sisa bayar" too, so the next row does not read as part of the sum.
  paidRows: { marginBottom: space.sm },
  paidRow: { marginTop: space.sm, minHeight: space['2xl'] },
  paidLabel: { flexDirection: 'row', alignItems: 'center', flexShrink: 1, marginRight: space.md },
  paidText: { ...type.bodySm, color: color.text },
  billedText: { ...type.bodySm, fontWeight: '600', color: color.text },
  balanceLabel: { ...type.bodyBold, color: color.text },
  balanceValue: { ...type.heading, color: color.text },
  amount: { ...numeric },
  // GSMArena's pictures are 160×212 portraits on white, so the frames keep that shape.
  modelSmall: { width: 30, height: 40 },
  modelLarge: { width: 60, height: 80 },
  modelEmpty: {
    borderRadius: radius.sm,
    backgroundColor: color.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  field: { flexDirection: 'row', justifyContent: 'space-between', marginTop: space.xs },
  fieldBelow: { marginTop: space.xs },
  fieldLines: { ...type.bodySm, color: color.text },
  fieldLabel: { ...type.bodySm, color: color.textMuted, marginRight: space.md },
  fieldValue: { ...type.bodySm, color: color.text, flexShrink: 1, textAlign: 'right' },
});
