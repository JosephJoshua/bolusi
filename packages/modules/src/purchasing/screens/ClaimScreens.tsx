/**
 * Supplier claims on the phone: the suppliers with parts ready to claim above the returns (two at
 * most, the rest a tap away), one supplier's lots with their proof and the step that makes the
 * return, a return's shipping on its page, and the step that notes its courier, resi and shipping
 * cost. The rules live in claims/claim-hooks.tsx and claims/claim-list.ts; these only draw them.
 */
import { openLink, shareText } from '../../screen-kit/screens/open-link.js';
import { formatDay, formatDayInText, t } from '@bolusi/i18n';
import {
  AmountRow,
  AppShell,
  Button,
  Card,
  Chip,
  EmptyState,
  Fact,
  FactGrid,
  Icon,
  InlineAction,
  PhotoSlot,
  Rows,
  SegmentedControl,
  Sheet,
  Text,
  TextButton,
  TextInput,
  ValueText,
  color,
  size,
  space,
  numeric,
  touch,
  type,
} from '@bolusi/ui';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import type { RecordOpener } from '../../screen-kit/index.js';
import { recordPress } from '../../screen-kit/record-opener.js';
import { RecordRow } from '../../screen-kit/screens/record-row.js';
import {
  FlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import { whatsAppAppUrl, whatsAppUrl } from '../../shared/whatsapp.js';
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
import { sendsReturns } from '../constants.js';
import { tp } from '../i18n.js';
import { digitsText } from '../../money/payment-entry.js';
import type { ReturnDetailRow } from '../returns/queries.js';
import type { ReturnDraft } from '../returns/return-form.js';
import { useOrderStoreName, usePurchasingRuntime } from '../runtime.js';

const CHIP_ICON = { neutral: 'calendar', warning: 'clock', danger: 'warning' } as const;

function groupTitle(group: Pick<ClaimGroup, 'supplierName'>): string {
  return group.supplierName ?? tp('purchasing.claim.unknownSupplier');
}

/** The parts of a group by name, each once: what its row finds it by. */
function partNames(group: ClaimGroup): string {
  return [...new Set(group.lots.map((lot) => lot.itemName))].join(', ');
}

// ── the suppliers with something to claim ──────────────────────────────────────────────────────

/** As many suppliers as sit above the returns; the rest are behind "Lihat semua". */
const SHOWN_ABOVE_RETURNS = 2;

/**
 * One supplier in the short list above the returns: its name with how many pieces, and its
 * soonest deadline on a chip under it.
 */
function ClaimGroupLine({
  group,
  now,
  selected,
  onPress,
  testID,
}: {
  readonly group: ClaimGroup;
  readonly now: number;
  readonly selected: boolean;
  readonly onPress: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const chip = claimChip(group.lots[0]!, now);
  const pieces = tp('purchasing.claim.pieces', { count: group.pieces });
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={[groupTitle(group), pieces, chip?.label ?? null]
        .filter((part) => part !== null)
        .join(', ')}
      accessibilityState={{ selected }}
      onPress={onPress}
      android_ripple={{ color: color.surfaceAlt }}
      style={({ pressed }) => [
        styles.groupLine,
        { backgroundColor: pressed ? color.surfaceAlt : selected ? color.infoBg : color.surface },
      ]}
    >
      <View style={styles.groupTop}>
        <ValueText lines={2} style={styles.groupName}>
          {groupTitle(group)}
        </ValueText>
        <Text style={styles.groupPieces}>{pieces}</Text>
      </View>
      {chip === null ? null : (
        <View style={styles.chipLine}>
          <Chip label={chip.label} icon={CHIP_ICON[chip.tone]} tone={chip.tone} />
        </View>
      )}
    </Pressable>
  );
}

/**
 * "Siap diklaim" above the returns: the two suppliers to claim from first, each a line with its
 * soonest deadline, and "Lihat semua" for the rest, so the returns stay in sight under it. Nothing
 * is drawn while there is nothing to claim.
 */
export function ClaimsSection({
  onOpen,
  onOpenAll,
  selectedKey,
  testID,
}: {
  readonly onOpen: (key: string) => void;
  /** Opens every supplier with something to claim. */
  readonly onOpenAll: () => void;
  readonly selectedKey: string | null;
  readonly testID: string;
}): React.JSX.Element | null {
  const query = useClaimable();
  const [now] = useState(() => Date.now());
  if (query.status !== 'ready' || query.data.length === 0) return null;
  const groups = query.data;
  return (
    <View testID={testID}>
      <Section
        title={tp('purchasing.view.claims')}
        count={groups.length}
        first
        action={
          groups.length > SHOWN_ABOVE_RETURNS ? (
            <TextButton
              label={tp('purchasing.claim.all')}
              onPress={onOpenAll}
              testID={`${testID}.all`}
            />
          ) : undefined
        }
      >
        <Rows>
          {groups.slice(0, SHOWN_ABOVE_RETURNS).map((group) => (
            <ClaimGroupLine
              key={group.key}
              group={group}
              now={now}
              selected={group.key === selectedKey}
              onPress={() => onOpen(group.key)}
              testID={`${testID}.${group.key}`}
            />
          ))}
        </Rows>
      </Section>
      {/* The returns already sent follow under their own title. */}
      <Section title={tp('purchasing.view.returns')}>{null}</Section>
    </View>
  );
}

export interface ClaimListScreenProps {
  readonly chrome: ScreenChrome;
  readonly onBack: () => void;
  readonly onOpen: (groupKey: string) => void;
  readonly hideBack?: boolean | undefined;
  readonly testID?: string | undefined;
}

/** "Lihat semua": every supplier with something to claim, each with its parts by name. */
export function ClaimListScreen({
  chrome,
  onBack,
  onOpen,
  hideBack = false,
  testID = 'purchasing.claimList',
}: ClaimListScreenProps): React.JSX.Element {
  const query = useClaimable();
  const [now] = useState(() => Date.now());
  return (
    <AppShell
      scrollable
      title={tp('purchasing.view.claims')}
      titleVariant="detail"
      onBack={hideBack ? undefined : onBack}
      backLabel={t('core.action.back')}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      testID={testID}
    >
      <QueryView query={query} onBack={onBack} onRetry={() => undefined} testID={testID}>
        {(groups) =>
          groups.length === 0 ? (
            <EmptyState
              title={tp('purchasing.claim.empty')}
              hint={tp('purchasing.claim.emptyHint')}
              testID={`${testID}.empty`}
            />
          ) : (
            <Rows testID={`${testID}.rows`}>
              {groups.map((group) => {
                const chip = claimChip(group.lots[0]!, now);
                return (
                  <RecordRow
                    key={group.key}
                    title={groupTitle(group)}
                    chip={chip === null ? null : { ...chip, icon: CHIP_ICON[chip.tone] }}
                    details={tp('purchasing.claim.pieces', { count: group.pieces })}
                    meta={partNames(group)}
                    selected={false}
                    onPress={() => onOpen(group.key)}
                    testID={`${testID}.${group.key}`}
                  />
                );
              })}
            </Rows>
          )
        }
      </QueryView>
    </AppShell>
  );
}

// ── one supplier's lots ────────────────────────────────────────────────────────────────────────

export interface ClaimGroupScreenProps {
  readonly chrome: ScreenChrome;
  /** The supplier's id, or `unknown`. */
  readonly groupKey: string;
  readonly onBack: () => void;
  /** Opens the return form filled in for this group. */
  readonly onMakeReturn: (draft: ReturnDraft) => void;
  /** Opens the servisan or sale a lot came from; other lots stay plain. */
  readonly openRecord?: RecordOpener | undefined;
  readonly hideBack?: boolean | undefined;
  readonly testID?: string | undefined;
}

export function ClaimGroupScreen({
  chrome,
  groupKey,
  onBack,
  onMakeReturn,
  openRecord,
  hideBack = false,
  testID = 'purchasing.claims',
}: ClaimGroupScreenProps): React.JSX.Element {
  const runtime = usePurchasingRuntime();
  const query = useClaimable();
  const [now] = useState(() => Date.now());
  const [opened, setOpened] = useState<ClaimLotRow | null>(null);
  const group =
    query.status === 'ready' ? query.data.find((row) => row.key === groupKey) : undefined;
  const lateNote = group === undefined ? null : claimLateNote(group);
  return (
    <AppShell
      scrollable
      title={tp('purchasing.view.claims')}
      titleVariant="detail"
      onBack={hideBack ? undefined : onBack}
      backLabel={t('core.action.back')}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      bottomAction={
        group !== undefined && sendsReturns(runtime) ? (
          <View>
            {/* One line over the button: the supplier may refuse what is past its warranty. */}
            {lateNote === null ? null : (
              <Text style={styles.lateNote} testID={`${testID}.late`}>
                {lateNote}
              </Text>
            )}
            <Button
              label={tp('purchasing.claim.send')}
              onPress={() => onMakeReturn(claimDraft(group))}
              testID={`${testID}.send`}
            />
          </View>
        ) : undefined
      }
      overlay={
        opened === null ? undefined : (
          <ClaimLotSheet
            lot={opened}
            now={now}
            openRecord={openRecord}
            onClose={() => setOpened(null)}
            testID={`${testID}.lot`}
          />
        )
      }
      testID={testID}
    >
      <QueryView query={query} onBack={onBack} onRetry={() => undefined} testID={testID}>
        {() =>
          group === undefined ? (
            <EmptyState
              title={tp('purchasing.claim.empty')}
              hint={tp('purchasing.claim.emptyHint')}
              testID={`${testID}.empty`}
            />
          ) : (
            <View testID={`${testID}.content`}>
              <Card testID={`${testID}.summary`}>
                <Text style={styles.supplier}>{groupTitle(group)}</Text>
                <Text style={styles.meta}>
                  {group.supplierId === null
                    ? tp('purchasing.claim.unknownHint')
                    : tp('purchasing.claim.pieces', { count: group.pieces })}
                </Text>
              </Card>
              <Rows style={styles.lots}>
                {group.lots.map((lot) => {
                  const chip = claimChip(lot, now);
                  return (
                    <RecordRow
                      key={lot.movementId}
                      title={lot.itemName}
                      chip={chip === null ? null : { ...chip, icon: CHIP_ICON[chip.tone] }}
                      details={[tp('purchasing.claim.pieces', { count: lot.qty }), lot.note]
                        .filter((line) => line !== null)
                        .join('\n')}
                      meta={[
                        claimSourceLine(lot),
                        tp('purchasing.claim.into', { date: formatDayInText(lot.at) }),
                      ]
                        .filter((line) => line !== null)
                        .join('\n')}
                      selected={false}
                      onPress={() => setOpened(lot)}
                      testID={`${testID}.lot.${lot.movementId}`}
                    />
                  );
                })}
              </Rows>
            </View>
          )
        }
      </QueryView>
    </AppShell>
  );
}

/** A lot's proof: what was wrong, where it came from, and the dates its claim hangs on. */
function ClaimLotSheet({
  lot,
  now,
  openRecord,
  onClose,
  testID,
}: {
  readonly lot: ClaimLotRow;
  readonly now: number;
  readonly openRecord: RecordOpener | undefined;
  readonly onClose: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const chip = claimChip(lot, now);
  const open = recordPress(lot.source, lot.at, openRecord);
  const source = claimSourceLine(lot);
  return (
    <Sheet
      title={lot.itemName}
      subtitle={tp('purchasing.claim.pieces', { count: lot.qty })}
      closeLabel={t('core.action.close')}
      onClose={onClose}
      footer={
        open === undefined || lot.source === null ? undefined : (
          <Button
            label={tp(
              lot.source.kind === 'sale'
                ? 'purchasing.claim.open.sale'
                : 'purchasing.claim.open.repair',
            )}
            variant="secondary"
            onPress={() => {
              onClose();
              open();
            }}
            fill
            testID={`${testID}.open`}
          />
        )
      }
      testID={testID}
    >
      <View style={styles.sheet}>
        {chip === null ? null : (
          <View style={styles.chipLine}>
            <Chip label={chip.label} icon={CHIP_ICON[chip.tone]} tone={chip.tone} />
          </View>
        )}
        {lot.note === null ? null : <Text style={styles.note}>{lot.note}</Text>}
        <FactGrid>
          {source === null ? null : (
            <Fact label={tp('purchasing.claim.fact.source')} value={source} />
          )}
          <Fact label={tp('purchasing.claim.fact.into')} value={formatDay(lot.at)} />
          {lot.userName === null ? null : (
            <Fact label={tp('purchasing.claim.fact.by')} value={lot.userName} />
          )}
          {lot.deliveredAt === null ? null : (
            <Fact
              label={tp('purchasing.claim.fact.delivered')}
              value={formatDay(lot.deliveredAt)}
            />
          )}
          <Fact
            label={tp('purchasing.claim.fact.deadline')}
            value={
              lot.deadline === null ? tp('purchasing.claim.noDeadline') : formatDay(lot.deadline)
            }
          />
        </FactGrid>
        {lot.photo === null ? null : (
          <View style={styles.photoLine}>
            <Icon name="attachment" size={size.iconInline} color={color.textMuted} />
            <Text style={styles.meta}>{tp('purchasing.claim.photo')}</Text>
          </View>
        )}
      </View>
    </Sheet>
  );
}

// ── a return's shipping, on its page ───────────────────────────────────────────────────────────

/**
 * "Pengiriman" on a return: its courier, resi and shipping cost, the step that notes them, and the
 * message about the return for the supplier's WhatsApp.
 */
export function ReturnShippingSection({
  row,
  nonce,
  onEdit,
  onSendFailed,
  testID,
}: {
  readonly row: ReturnDetailRow;
  /** Read again after the shipping is noted. */
  readonly nonce: number;
  readonly onEdit: (shipping: ReturnShippingRow) => void;
  /** The device has no WhatsApp to open. */
  readonly onSendFailed: () => void;
  readonly testID: string;
}): React.JSX.Element | null {
  const runtime = usePurchasingRuntime();
  const storeName = useOrderStoreName();
  const query = useReturnShipping(row.id, nonce);
  if (query.status !== 'ready') return null;
  const shipping = query.data;
  const noted = shipping.courier !== null || shipping.resi !== null || shipping.photo !== null;
  const sends = sendsReturns(runtime);

  // Opens WhatsApp on the supplier's number with the return written, or the share sheet without
  // one; the sender checks it and sends.
  const send = (): void => {
    const text = returnMessage(row, shipping, storeName);
    const url = returnMessageUrl(
      text,
      shipping.supplierPhone,
      Platform.OS === 'web' ? whatsAppUrl : whatsAppAppUrl,
    );
    (url === null ? shareText(text) : openLink(url)).catch(onSendFailed);
  };

  return (
    <Section
      title={tp('purchasing.shipping.title')}
      action={
        sends && returnMessageOffered(row) ? (
          <TextButton
            label={tp('purchasing.claim.whatsapp')}
            onPress={send}
            testID={`${testID}.whatsapp`}
          />
        ) : undefined
      }
      testID={testID}
    >
      <Rows>
        <View style={styles.travel}>
          <InlineAction
            action={
              sends && shippingEditable(row, shipping) ? (
                <TextButton
                  label={tp(noted ? 'purchasing.shipping.edit' : 'purchasing.shipping.add')}
                  onPress={() => onEdit(shipping)}
                  edge="end"
                  testID={`${testID}.edit`}
                />
              ) : null
            }
          >
            {noted ? (
              // The courier, then the resi under it: two facts, no dot to dangle at a line's end.
              <View testID={`${testID}.travel`}>
                {shipping.courier === null ? null : (
                  <Text style={styles.lineName}>{shipping.courier}</Text>
                )}
                {shipping.resi === null ? null : (
                  <Text style={shipping.courier === null ? styles.lineName : styles.resi}>
                    {shipping.resi}
                  </Text>
                )}
                {shipping.photo === null ? null : (
                  <View style={styles.photoLine}>
                    <Icon name="attachment" size={size.iconInline} color={color.textMuted} />
                    <Text style={styles.meta}>{tp('purchasing.shipping.photo')}</Text>
                  </View>
                )}
              </View>
            ) : (
              <Text style={styles.meta}>{tp('purchasing.shipping.none')}</Text>
            )}
          </InlineAction>
        </View>
        {shipping.paid === null ? null : (
          <AmountRow
            label={tp('purchasing.shipping.cost')}
            detail={tp('purchasing.shipping.paidFrom')}
            value={shipping.paid.amount}
            testID={`${testID}.paid`}
          />
        )}
      </Rows>
    </Section>
  );
}

// ── noting the shipping ────────────────────────────────────────────────────────────────────────

export interface ShippingStepProps {
  readonly chrome: ScreenChrome;
  readonly row: ReturnDetailRow;
  readonly shipping: ReturnShippingRow;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

export function ShippingStep({
  chrome,
  row,
  shipping,
  onDone,
  onCancel,
  testID = 'purchasing.shipping',
}: ShippingStepProps): React.JSX.Element {
  const form = useShippingForm(row, shipping, onDone);
  const { cost } = form;
  const needPhoto = tp('purchasing.shipping.needPhoto');
  return (
    <FlowScreen
      chrome={chrome}
      title={tp('purchasing.shipping.title')}
      onBack={onCancel}
      primaryLabel={tp('purchasing.shipping.save')}
      onPrimary={form.save}
      primaryDisabled={form.problem !== null || !form.dirty}
      primaryHint={form.problem ?? undefined}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <Text style={styles.supplier}>{row.supplierName}</Text>
      <Text style={styles.meta}>{row.returnNumber}</Text>
      <View style={styles.fields}>
        {form.tracks ? (
          <>
            <TextInput
              label={tp('purchasing.shipping.courier')}
              value={form.courier}
              onChangeText={form.setCourier}
              autoCapitalize="characters"
              maxLength={SHIPPING_MAX.courier}
              testID={`${testID}.courier`}
            />
            <TextInput
              label={tp('purchasing.shipping.resi')}
              value={form.resi}
              onChangeText={form.setResi}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={SHIPPING_MAX.resi}
              testID={`${testID}.resi`}
            />
          </>
        ) : null}
        {form.takePhoto === null || (!form.tracks && cost === null) ? null : (
          // A thumbnail, with what it proves beside it, so the cost under it stays in sight.
          <View style={styles.photoRow}>
            <View style={styles.photoTile}>
              <PhotoSlot
                label={tp('purchasing.shipping.photo')}
                actionLabel={tp(
                  form.photo === null
                    ? 'purchasing.shipping.photoTake'
                    : 'purchasing.shipping.photoRetake',
                )}
                image={form.photo === null ? null : <View style={styles.photoTaken} />}
                onPress={form.takePhoto}
                testID={`${testID}.photo`}
              />
            </View>
            {cost === null || form.photo !== null || form.problem === needPhoto ? null : (
              <Text style={styles.photoHint}>{needPhoto}</Text>
            )}
          </View>
        )}
        {cost === null ? null : (
          <View style={styles.cost}>
            <TextInput
              label={tp('purchasing.shipping.cost')}
              value={digitsText(cost.text)}
              onChangeText={cost.setText}
              keyboardType="number-pad"
              prefix={tp('purchasing.desk.currency')}
              testID={`${testID}.cost`}
            />
            <Text style={styles.hint}>{tp('purchasing.shipping.costHint')}</Text>
            {cost.drawers.length > 1 ? (
              <View style={styles.drawers}>
                <Text style={styles.hint}>{tp('purchasing.shipping.drawer')}</Text>
                <SegmentedControl
                  options={cost.drawers.map((drawer) => ({
                    value: drawer.ref,
                    label: drawer.name ?? tp('purchasing.shipping.mainDrawer'),
                  }))}
                  value={cost.drawer}
                  onChange={cost.setDrawer}
                  testID={`${testID}.drawer`}
                />
              </View>
            ) : null}
          </View>
        )}
        {shipping.paid === null ? null : (
          <AmountRow
            label={tp('purchasing.shipping.cost')}
            detail={tp('purchasing.shipping.paidFrom')}
            value={shipping.paid.amount}
            testID={`${testID}.paid`}
          />
        )}
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  groupLine: {
    minHeight: touch.rowMin,
    marginHorizontal: -space.lg,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    gap: space.xs,
  },
  groupTop: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  groupName: { ...type.bodyBold, color: color.text, flex: 1 },
  groupPieces: { ...type.bodySm, ...numeric, color: color.text },
  lateNote: { ...type.bodySm, color: color.danger, marginBottom: space.sm, textAlign: 'center' },
  supplier: { ...type.heading, color: color.text },
  meta: { ...type.bodySm, color: color.textMuted },
  note: { ...type.body, color: color.text },
  lots: { marginTop: space.md },
  sheet: { gap: space.md },
  chipLine: { flexDirection: 'row' },
  photoLine: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: space.xs },
  travel: { paddingBottom: space.md },
  lineName: { ...type.bodySm, fontWeight: '600', color: color.text },
  resi: { ...type.bodySm, color: color.text },
  fields: { gap: space.lg, marginTop: space.lg },
  photoRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  // About a third of a phone's row: a thumbnail, as photos are everywhere else.
  photoTile: { flexBasis: '30%', flexGrow: 0, flexShrink: 0 },
  photoHint: { ...type.bodySm, color: color.textMuted, flex: 1 },
  cost: { gap: space.xs },
  drawers: { gap: space.xs, marginTop: space.sm },
  hint: { ...type.caption, color: color.textMuted },
  photoTaken: { flex: 1, backgroundColor: color.surfaceAlt },
});
