/**
 * Parts on a use (a servisan): the section on its page, the step that takes a part off the shelf
 * for it, and the step that puts an unused one back. The customer never sees these: parts used are
 * the store's own record, not lines on the bill (owner decision, 2026-10-28).
 *
 * Whether the user may take or put back now is the owning module's call (the servisan screen knows
 * its state); the stock rules check it again on save and on the server.
 */
import { isNotHereCode } from '@bolusi/core';
import { formatMoney, t } from '@bolusi/i18n';
import {
  AmountRow,
  color,
  Icon,
  InlineAction,
  numeric,
  SegmentedControl,
  SearchField,
  size,
  space,
  PhotoSlot,
  Text,
  TextButton,
  TextInput,
  TileGrid,
  type,
  useRevealOnMount,
  Rows,
  bleedMargins,
  bleedPadding,
  useBleed,
} from '@bolusi/ui';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { QuantityStepper } from '../../screen-kit/screens/quantity-stepper.js';
import {
  FlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import { MAX_MOVEMENT_QTY } from '../constants.js';
import { ti } from '../i18n.js';
import type { ItemRow, UsedPartRow } from '../queries.js';
import { useInventoryRuntime } from '../runtime.js';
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

import { PartChoice, stockLabel } from './PartChoice.js';
import { RusakCausePicker } from './RusakCausePicker.js';

export type { PartUse };

export interface UsedPartsSectionProps {
  readonly use: PartUse;
  /** The user may put back parts taken for this use now. */
  readonly editable: boolean;
  /** The user may take a new part for this use now (not once a servisan is cancelled). */
  readonly takeable: boolean;
  /** The use is closed without its work (a cancelled servisan): parts still out are flagged. */
  readonly flagUnreturned: boolean;
  readonly onTake: () => void;
  readonly onPutBack: (part: UsedPartRow) => void;
  /** Opens a part taken for it on its Barang page; without it the part's name only reads. */
  readonly onOpenPart?: ((itemId: string) => void) | undefined;
  readonly testID?: string | undefined;
}

export function UsedPartsSection({
  use,
  editable,
  takeable,
  flagUnreturned,
  onTake,
  onPutBack,
  onOpenPart,
  testID = 'inventory.used',
}: UsedPartsSectionProps): React.JSX.Element | null {
  const { query, parts, hidden, retry } = useUsedParts(use, takeable);
  // What each part cost the store, for people who may see buy prices: on the same row, never a
  // second list of the same parts.
  const cost = useUseCost(use);
  const costs =
    cost.shown && cost.query.status === 'ready'
      ? new Map(cost.query.data.map((row) => [row.itemId, row.cost]))
      : null;
  if (hidden) return null;
  return (
    <Section
      title={ti('inventory.use.title')}
      action={
        takeable ? (
          <TextButton
            label={ti('inventory.use.take')}
            accessibilityLabel={ti('inventory.use.takeTitle')}
            onPress={onTake}
            testID={`${testID}.take`}
          />
        ) : undefined
      }
      testID={testID}
    >
      <QueryView query={query} onBack={() => undefined} onRetry={retry} testID={testID}>
        {() =>
          parts.length === 0 ? (
            <Text style={styles.muted}>{ti('inventory.use.none')}</Text>
          ) : (
            <View>
              <Rows>
                {parts.map((part) => {
                  const partCost = costs?.get(part.itemId);
                  return (
                    <View
                      key={part.itemId}
                      style={styles.usedRow}
                      testID={`${testID}.part.${part.itemId}`}
                    >
                      {/* The part's name and counts open its page in Barang, where that opens. */}
                      <Pressable
                        style={styles.usedText}
                        disabled={onOpenPart === undefined}
                        accessibilityRole={onOpenPart === undefined ? 'text' : 'link'}
                        onPress={() => onOpenPart?.(part.itemId)}
                        testID={`${testID}.open.${part.itemId}`}
                      >
                        <Text style={[styles.name, onOpenPart !== undefined && styles.nameLink]}>
                          {part.name}
                        </Text>
                        <Text style={styles.muted}>
                          {ti('inventory.use.out', { count: part.out })}
                        </Text>
                        {/* Its own line: on a narrow row a joined "· modal …" would wrap at the dot. */}
                        {partCost === undefined ? null : (
                          <Text
                            style={[styles.muted, numeric]}
                            testID={`${testID}.part.${part.itemId}.cost`}
                          >
                            {partCost === null
                              ? ti('inventory.useCost.missing')
                              : ti('inventory.useCost.each', { amount: formatMoney(partCost) })}
                          </Text>
                        )}
                        {flagUnreturned ? (
                          <View style={styles.flag}>
                            <Icon name="warning" size={size.iconChip} color={color.warning} />
                            <Text style={styles.flagText}>{ti('inventory.use.notReturned')}</Text>
                          </View>
                        ) : null}
                      </Pressable>
                      {editable ? (
                        <View style={styles.putBack}>
                          <TextButton
                            label={ti('inventory.use.putBack')}
                            accessibilityLabel={`${ti('inventory.use.putBack')} ${part.name}`}
                            onPress={() => onPutBack(part)}
                            edge="end"
                            testID={`${testID}.putBack.${part.itemId}`}
                          />
                        </View>
                      ) : null}
                    </View>
                  );
                })}
                {costs !== null && parts.length > 1 && cost.unpriced === 0 ? (
                  <AmountRow
                    label={ti('inventory.useCost.total')}
                    value={cost.total}
                    strong
                    testID={`${testID}.cost.total`}
                  />
                ) : null}
              </Rows>
              {renderCostNote()}
            </View>
          )
        }
      </QueryView>
    </Section>
  );

  /** What stands in for the costs when they are not all there: one line, never a section. */
  function renderCostNote(): React.JSX.Element | null {
    if (!cost.shown) return null;
    const read = cost.query;
    if (read.status === 'ready') {
      // One part says it on its own row; the line explains a missing total for several.
      return cost.unpriced === 0 || parts.length < 2 ? null : (
        <Text style={styles.costWarning} testID={`${testID}.cost.unpriced`}>
          {ti('inventory.useCost.unpriced', { count: cost.unpriced })}
        </Text>
      );
    }
    if (read.status !== 'error') return null;
    // Buy prices are read live: on a store device without them yet (offline, or the PIN not taken by
    // the server) they wait.
    return isNotHereCode(read.code) ? (
      <Text style={[styles.muted, styles.costNote]} testID={`${testID}.cost.offline`}>
        {ti('inventory.useCost.offline')}
      </Text>
    ) : (
      <InlineAction
        action={
          <TextButton
            label={t('core.action.retry')}
            onPress={cost.retry}
            testID={`${testID}.cost.retry`}
          />
        }
      >
        <Text style={styles.muted} testID={`${testID}.cost.error`}>
          {ti('inventory.useCost.failed')}
        </Text>
      </InlineAction>
    );
  }
}

export interface TakePartStepProps {
  readonly chrome: ScreenChrome;
  readonly use: PartUse;
  /** The phone being repaired: parts that fit it are offered first, before anything is typed. */
  readonly device?: { readonly brand: string; readonly model: string } | undefined;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

/** Pick a part, say how many, take it. Stock may go below zero; the owner sees it flagged. */
export function TakePartStep({
  chrome,
  use,
  device,
  onDone,
  onCancel,
  testID = 'inventory.take',
}: TakePartStepProps): React.JSX.Element {
  const bleed = useBleed();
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

  // How many is asked right under the picked row, where the finger is: a stepper at the top of a
  // long list is out of sight, and the part would be taken as one. The row already says its stock.
  const qtyStepper = (part: ItemRow, showStock: boolean): React.JSX.Element => (
    <QuantityStepper
      label={ti('inventory.use.qty')}
      value={qty}
      onChange={setQty}
      min={1}
      max={MAX_MOVEMENT_QTY}
      decreaseLabel={ti('inventory.stepper.decrease')}
      increaseLabel={ti('inventory.stepper.increase')}
      caption={overStockHint(part, qty) ?? (showStock ? stockLabel(part.onHand) : undefined)}
      testID={`${testID}.qty`}
    />
  );
  // While a search loads, no list shows either: the stepper waits for it rather than jumping.
  const listed =
    query.status !== 'ready' ||
    [...query.data.fitting, ...query.data.rest].some((row) => row.id === picked?.id);

  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.use.takeTitle')}
      dirty={picked !== null}
      onBack={onCancel}
      primaryLabel={ti('inventory.use.takeAction')}
      onPrimary={take}
      primaryDisabled={picked === null}
      primaryHint={ti('inventory.use.pickFirst')}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      {/* A new search can leave the picked part out of the list: it is named here then. */}
      {picked === null || listed ? null : (
        <View style={styles.picked} testID={`${testID}.picked`}>
          <Text style={styles.pickedName}>{picked.name}</Text>
          {qtyStepper(picked, true)}
        </View>
      )}
      <PartSearchList
        search={{ text, setText, searchText, query, retry }}
        device={device}
        pickedId={picked?.id ?? null}
        onPick={pick}
        onScanned={async (code) => {
          setText(code);
          await pickCode(code);
        }}
        underPicked={(row) => (
          <Revealed style={[styles.inlineQty, bleedPadding(bleed)]}>
            {qtyStepper(row, false)}
          </Revealed>
        )}
        onBack={onCancel}
        testID={testID}
      />
    </FlowScreen>
  );
}

/**
 * The search over the store's spareparts and its list, the parts that fit the phone first: the take
 * step's and Tunggu sparepart's. `underPicked` draws under the picked row (the take step's quantity).
 */
export function PartSearchList({
  search,
  device,
  pickedId,
  noteOf,
  onPick,
  onScanned,
  underPicked,
  onBack,
  testID,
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
  /** A scanned code; the list is searched for it, and it may pick its part. */
  readonly onScanned: (code: string) => Promise<void>;
  readonly underPicked?: ((row: ItemRow) => React.JSX.Element) | undefined;
  readonly onBack: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const runtime = useInventoryRuntime();
  const bleed = useBleed();
  const { text, setText, searchText, query, retry } = search;

  const choice = (row: ItemRow): React.JSX.Element => {
    const selected = pickedId === row.id;
    return (
      <View key={row.id}>
        <PartChoice
          row={row}
          note={noteOf === undefined ? row.fits : noteOf(row)}
          selected={selected}
          onPress={() => onPick(row)}
          testID={`${testID}.choice.${row.id}`}
        />
        {selected && underPicked !== undefined ? underPicked(row) : null}
      </View>
    );
  };

  /** A scanned code picks its part when it names exactly one; otherwise it is searched for. */
  const scan = async (): Promise<void> => {
    const code = (await runtime.scanCode?.())?.trim() ?? '';
    if (code === '') return;
    await onScanned(code);
  };

  return (
    <>
      <SearchField
        placeholder={ti('inventory.pick.searchHint')}
        accessibilityLabel={t('core.action.search')}
        clearLabel={ti('inventory.list.clearSearch')}
        value={text}
        onChangeText={setText}
        scan={
          runtime.scanCode === undefined
            ? undefined
            : {
                label: ti('inventory.list.scan'),
                onPress: () => void scan(),
                testID: `${testID}.scan`,
              }
        }
        testID={`${testID}.search`}
      />
      <QueryView query={query} onBack={onBack} onRetry={retry} testID={testID}>
        {({ fitting, rest }) =>
          fitting.length === 0 && rest.length === 0 ? (
            <Text style={[styles.muted, styles.empty]}>
              {searchText === '' ? ti('inventory.list.emptyHint') : ti('inventory.list.noMatches')}
            </Text>
          ) : (
            <View>
              {fitting.length === 0 || device === undefined ? null : (
                <>
                  <Text style={styles.group} testID={`${testID}.fitting`}>
                    {ti('inventory.use.fitsDevice', {
                      model: `${device.brand} ${device.model}`.trim(),
                    })}
                  </Text>
                  <Rows style={[styles.choices, bleedMargins(bleed)]}>{fitting.map(choice)}</Rows>
                  {rest.length === 0 ? null : (
                    <Text style={styles.group}>{ti('inventory.use.otherParts')}</Text>
                  )}
                </>
              )}
              <Rows style={[styles.choices, bleedMargins(bleed)]}>{rest.map(choice)}</Rows>
              {moreHint({ fitting, rest }) === null ? null : (
                <Text style={[styles.muted, styles.more]} testID={`${testID}.more`}>
                  {moreHint({ fitting, rest })}
                </Text>
              )}
            </View>
          )
        }
      </QueryView>
    </>
  );
}

/** Brought into sight as it appears, so it never opens behind the bottom action. */
function Revealed({
  style,
  children,
}: {
  readonly style: StyleProp<ViewStyle>;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const { anchorRef, onLayout } = useRevealOnMount();
  return (
    <View ref={anchorRef} style={style} onLayout={onLayout}>
      {children}
    </View>
  );
}

export interface PutBackStepProps {
  readonly chrome: ScreenChrome;
  readonly use: PartUse;
  readonly part: UsedPartRow;
  readonly onDone: (said: string) => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

/** Put unused parts back on the shelf: at most what this use took. */
export function PutBackStep({
  chrome,
  use,
  part,
  onDone,
  onCancel,
  testID = 'inventory.putBack',
}: PutBackStepProps): React.JSX.Element {
  const back = usePutBack(use, part, onDone);
  const { qty, setQty, condition, setCondition, message, putBack, runner } = back;
  return (
    <FlowScreen
      chrome={chrome}
      title={ti('inventory.use.putBackTitle')}
      dirty={back.dirty}
      onBack={onCancel}
      primaryLabel={ti('inventory.use.putBackAction')}
      onPrimary={putBack}
      primaryDisabled={back.missing !== null}
      primaryHint={back.missing ?? undefined}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Text style={styles.pickedName}>{part.name}</Text>
      <View style={styles.condition}>
        <Text style={styles.conditionLabel}>{ti('inventory.use.condition')}</Text>
        <SegmentedControl
          options={PUT_BACK_CONDITIONS.map((value) => ({
            value,
            label: ti(`inventory.use.${value}`),
          }))}
          value={condition}
          onChange={setCondition}
          testID={`${testID}.condition`}
        />
      </View>
      <Text style={[styles.muted, styles.message]} testID={`${testID}.message`}>
        {message}
      </Text>
      {condition === 'rusak' ? (
        <View style={styles.proof}>
          <RusakCausePicker
            value={back.cause}
            onChange={back.setCause}
            testID={`${testID}.cause`}
          />
          <TextInput
            label={ti('inventory.use.rusakNote')}
            placeholder={ti('inventory.use.rusakNotePlaceholder')}
            value={back.note}
            onChangeText={back.setNote}
            testID={`${testID}.note`}
          />
          {back.takePhoto === null ? null : (
            <TileGrid min={2} testID={`${testID}.photoTiles`}>
              <PhotoSlot
                label={ti('inventory.use.rusakPhoto')}
                actionLabel={ti(
                  back.photo === null
                    ? 'inventory.use.rusakPhotoTake'
                    : 'inventory.use.rusakPhotoRetake',
                )}
                // The photo goes with the part to the owner, who sees it in Perlu dicek.
                image={back.photo === null ? null : <View style={styles.photoTaken} />}
                onPress={back.takePhoto}
                testID={`${testID}.photo`}
              />
            </TileGrid>
          )}
        </View>
      ) : null}
      {part.out > 1 ? (
        <QuantityStepper
          label={ti('inventory.use.qty')}
          value={qty}
          onChange={setQty}
          min={1}
          max={part.out}
          decreaseLabel={ti('inventory.stepper.decrease')}
          increaseLabel={ti('inventory.stepper.increase')}
          caption={ti('inventory.use.out', { count: part.out })}
          testID={`${testID}.qty`}
        />
      ) : null}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  muted: { ...type.bodySm, color: color.textMuted },
  condition: { gap: space.sm, marginTop: space.lg },
  conditionLabel: { ...type.caption, color: color.textMuted },
  proof: { gap: space.md, marginBottom: space.lg },
  photoTaken: { flex: 1, backgroundColor: color.surfaceAlt },
  costWarning: { ...type.bodySm, color: color.warning, marginTop: space.sm },
  costNote: { marginTop: space.sm },
  empty: { marginTop: space.lg },
  name: { ...type.bodySm, fontWeight: '600', color: color.text },
  // A part that opens on its Barang page reads as a link.
  nameLink: { color: color.primary },
  usedRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: space.md,
    paddingVertical: space.sm,
  },
  // As wide as the part's name, so "Kembalikan" goes under a name it would break. Tall enough to tap when it opens the part, a lone name line included.
  usedText: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 'auto',
    maxWidth: '100%',
    minHeight: size.control,
    justifyContent: 'center',
  },
  putBack: { marginLeft: 'auto' },
  flag: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: space.xs },
  flagText: { ...type.caption, color: color.warning, flexShrink: 1 },
  picked: { marginBottom: space.xl, gap: space.md },
  inlineQty: { paddingTop: space.sm, paddingBottom: space.md },
  more: { marginTop: space.md, textAlign: 'center' },
  pickedName: { ...type.heading, color: color.text },
  message: { marginTop: space.xs, marginBottom: space.lg },
  group: { ...type.caption, fontWeight: '600', color: color.textMuted, marginTop: space.md },
  choices: { marginTop: space.md },
});
