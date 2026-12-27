/**
 * "Isi dari foto" on the phone: the shop's own price list is photographed, the server's AI reads
 * it, and each price read is listed with what it is for. Lines read whole are saved together; a
 * line in doubt opens the price form with what was read, to complete from the paper. The rules
 * live in `usePriceReadList`.
 */
import { color, Icon, Rows, size, space, Text, TextButton, type, ValueText } from '@bolusi/ui';
import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';

import { FlowScreen, Section, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { tn } from '../i18n.js';
import type { PriceReadItem, PriceReadList } from '../price-read-form.js';

export function PriceReadStep({
  chrome,
  list,
  onOpen,
  onSaved,
  onBack,
  testID = 'repair.prices.read',
}: {
  readonly chrome: ScreenChrome;
  /** Kept by the place, so a line completed in the form comes back to the rest. */
  readonly list: PriceReadList;
  /** Complete one line in the price form. */
  readonly onOpen: (item: PriceReadItem) => void;
  /** Lines were saved; `left` are still on the list. */
  readonly onSaved: (count: number, left: number) => void;
  readonly onBack: () => void;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  // The step is for a photo: with none taken yet the camera opens at once.
  const opened = useRef(false);
  const { take, pages } = list;
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    if (pages === 0) take();
  }, [take, pages]);
  const none = list.pages === 0;
  const next = list.waiting[0];
  const save = (): void =>
    void list.save().then((count) => {
      if (count !== undefined) onSaved(count, list.waiting.length);
    });
  const more = none ? undefined : (
    <TextButton
      label={tn('repair.prices.read.more')}
      icon="camera"
      disabled={list.reading}
      onPress={list.take}
      testID={`${testID}.more`}
    />
  );
  return (
    <FlowScreen
      chrome={chrome}
      title={tn('repair.prices.read.action')}
      dirty={false}
      onBack={onBack}
      // Until a page is taken, taking it is the step; with nothing ready, completing a line is.
      primaryLabel={
        none
          ? tn('repair.prices.read.take')
          : list.ready.length === 0 && next !== undefined
            ? tn('repair.prices.read.completeNext')
            : tn('repair.prices.read.save', { count: list.ready.length })
      }
      onPrimary={
        none ? list.take : list.ready.length === 0 && next !== undefined ? () => onOpen(next) : save
      }
      primaryDisabled={
        none ? list.reading : list.reading || (list.ready.length === 0 && next === undefined)
      }
      question={
        none || list.waiting.length === 0 || list.ready.length === 0
          ? undefined
          : tn('repair.prices.read.waiting', { count: list.waiting.length })
      }
      busy={list.runner.busy}
      errorCode={list.runner.errorCode}
      onClearError={list.runner.clearError}
      testID={testID}
    >
      {none ? (
        <Text style={styles.intro} testID={`${testID}.start`}>
          {tn('repair.prices.read.start')}
        </Text>
      ) : list.status === null ? null : (
        <View style={styles.status}>
          <Text
            style={list.status.problem ? styles.problem : styles.muted}
            testID={`${testID}.status`}
          >
            {list.status.text}
          </Text>
          {list.status.again ? (
            <TextButton
              label={tn('repair.prices.read.again')}
              onPress={list.again}
              edge="end"
              testID={`${testID}.again`}
            />
          ) : null}
        </View>
      )}
      {list.waiting.length === 0 ? null : (
        <Section
          title={tn('repair.prices.read.waitingTitle')}
          count={list.waiting.length}
          action={more}
          first={list.status === null}
          testID={`${testID}.waiting`}
        >
          <Rows>
            {list.waiting.map((item) => (
              <ReadRow
                key={item.key}
                item={item}
                onOpen={() => onOpen(item)}
                testID={`${testID}.line.${item.key}`}
              />
            ))}
          </Rows>
        </Section>
      )}
      {list.ready.length === 0 ? null : (
        <Section
          title={tn('repair.prices.read.readyTitle')}
          count={list.ready.length}
          action={list.waiting.length === 0 ? more : undefined}
          first={list.status === null && list.waiting.length === 0}
          testID={`${testID}.ready`}
        >
          <Rows>
            {list.ready.map((item) => (
              <ReadRow
                key={item.key}
                item={item}
                onOpen={() => onOpen(item)}
                testID={`${testID}.line.${item.key}`}
              />
            ))}
          </Rows>
        </Section>
      )}
      {none || list.waiting.length + list.ready.length > 0 || more === undefined ? null : (
        <View style={styles.alone}>{more}</View>
      )}
    </FlowScreen>
  );
}

/** One price read: the phones, the repair and price, the paper's own words, and why it waits. */
function ReadRow({
  item,
  onOpen,
  testID,
}: {
  readonly item: PriceReadItem;
  readonly onOpen: () => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.line} testID={testID}>
      <View style={styles.head}>
        <View style={styles.names}>
          <ValueText lines={3} style={styles.lineName} testID={`${testID}.phones`}>
            {item.phones}
          </ValueText>
          <ValueText lines={3} style={styles.detail} testID={`${testID}.detail`}>
            {item.detail}
          </ValueText>
        </View>
        <TextButton
          label={tn(item.ready ? 'repair.prices.read.change' : 'repair.prices.read.complete')}
          accessibilityLabel={tn('repair.prices.read.openFor', { phones: item.phones })}
          onPress={onOpen}
          edge="end"
          testID={`${testID}.open`}
        />
      </View>
      {item.why === null ? null : (
        // Under the whole row, so the paper's words and the reason keep the full width.
        <>
          <ValueText lines={3} style={styles.muted}>
            {tn('repair.prices.read.onPaper', { text: item.row.written })}
          </ValueText>
          <View style={styles.whyRow}>
            <Icon name="warning" size={size.iconInline} color={color.warning} />
            <Text style={styles.why} testID={`${testID}.why`}>
              {item.why}
            </Text>
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  intro: { ...type.body, color: color.textMuted },
  alone: { alignItems: 'flex-start' },
  status: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  problem: { ...type.bodySm, color: color.warning, flexShrink: 1 },
  muted: { ...type.bodySm, color: color.textMuted, flexShrink: 1 },
  line: { paddingVertical: space.md, gap: space.xs },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  names: { flex: 1, gap: space.xs },
  lineName: { ...type.body, color: color.text, fontWeight: '600' },
  detail: { ...type.body, color: color.text },
  whyRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs },
  why: { ...type.bodySm, color: color.warning, flexShrink: 1 },
});
