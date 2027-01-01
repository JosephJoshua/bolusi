/**
 * PaperPreview — a printed document drawn small on screen before it goes to paper, so the counter
 * sees which servisan and which slip it is, and what the customer will read, before pressing Cetak.
 * It shows the content in the printed order, not the exact page: the paper itself (A4, continuous)
 * is laid out by the printer's renderer. Images (logo, signature, QR) are left out.
 */
import type { PrintBlock, PrintDocument } from '@bolusi/core';
import { keepNumbersWhole } from '@bolusi/i18n';
import {
  STACK_AMOUNT_SCALE,
  Text,
  border,
  color,
  radius,
  space,
  type,
  useViewport,
} from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

export interface PaperPreviewProps {
  readonly document: PrintDocument;
  readonly testID?: string | undefined;
}

export function PaperPreview({
  document,
  testID = 'paperPreview',
}: PaperPreviewProps): React.JSX.Element {
  const blocks = [...document.blocks, ...document.aside, ...document.closing];
  // At a large font a label beside its value has room for a few letters a line ("Pelangg/an"): each
  // label goes over its value instead, as the screens' own amount rows do.
  const { textScale } = useViewport();
  const stacked = textScale >= STACK_AMOUNT_SCALE;
  return (
    <View
      style={styles.sheet}
      accessibilityLabel={`${document.title} ${document.reference}`}
      testID={testID}
    >
      <View style={styles.header}>
        <Text style={styles.store}>{document.header.name}</Text>
        {document.header.lines.map((line, i) => (
          <Text key={i} style={styles.small}>
            {line}
          </Text>
        ))}
      </View>
      <View style={styles.titleRow}>
        <Text style={[styles.title, styles.grow]}>{document.title}</Text>
        <Text style={styles.reference} testID={`${testID}.reference`}>
          {document.reference}
        </Text>
      </View>
      {document.meta.map((line, i) => (
        <Text key={i} style={styles.small}>
          {line}
        </Text>
      ))}
      {blocks.map((block, i) => (
        <PreviewBlock key={i} block={block} stacked={stacked} textScale={textScale} />
      ))}
    </View>
  );
}

function PreviewBlock({
  block,
  stacked,
  textScale,
}: {
  readonly block: PrintBlock;
  readonly textScale: number;
  readonly stacked: boolean;
}): React.JSX.Element | null {
  switch (block.kind) {
    case 'heading':
      return <Text style={styles.heading}>{block.text}</Text>;
    case 'fields':
      return (
        <View style={styles.block}>
          {block.fields.map((field, i) => (
            <View key={i} style={stacked ? null : styles.line}>
              <Text style={[styles.small, stacked ? null : { width: labelWidth(textScale) }]}>
                {field.label}
              </Text>
              {/* On screen only: a phone or IMEI never splits across lines (slips keep plain digits). */}
              <Text style={[styles.value, styles.grow]}>{keepNumbersWhole(field.value)}</Text>
            </View>
          ))}
        </View>
      );
    case 'paragraph':
      return (
        <Text style={[block.muted === true ? styles.small : styles.value, styles.block]}>
          {block.text}
        </Text>
      );
    case 'list':
      return <Text style={[styles.value, styles.block]}>{block.items.join(' · ')}</Text>;
    case 'terms':
      return (
        <View style={styles.block}>
          {block.items.map((item, i) => (
            <Text key={i} style={styles.small}>
              {`${String(i + 1)}. ${item}`}
            </Text>
          ))}
        </View>
      );
    case 'amounts':
      return (
        <View style={styles.block}>
          {[...block.rows, ...block.totals].map((row, i) => (
            <View
              key={i}
              style={[
                styles.line,
                stacked ? styles.lineStacked : null,
                i === block.rows.length && i > 0 ? styles.totals : null,
              ]}
            >
              <Text
                style={[
                  row.strong === true ? styles.strong : styles.value,
                  styles.grow,
                  stacked ? styles.labelStacked : null,
                ]}
              >
                {row.label}
              </Text>
              <Text style={[row.strong === true ? styles.strong : styles.value, styles.amountEnd]}>
                {row.amount}
              </Text>
            </View>
          ))}
        </View>
      );
    case 'signatures':
      return (
        <View style={[styles.line, styles.block]}>
          {block.slots.map((slot, i) => (
            <View key={i} style={[styles.signature, styles.grow]}>
              <Text style={styles.small}>{slot.role}</Text>
              {/* Room to sign, then the line the name is written on. */}
              <View style={styles.signRoom} />
              <Text style={[styles.small, styles.signLine]}>{slot.name ?? ' '}</Text>
            </View>
          ))}
        </View>
      );
    case 'table':
    case 'ruler':
      return null;
  }
}

/** A label's share of the line, wider as the text grows so its longest word stays whole. */
const labelWidth = (textScale: number): `${number}%` =>
  `${Math.round(35 * Math.min(Math.max(textScale, 1), 1.35))}%`;

const styles = StyleSheet.create({
  // A sheet of paper on the page: white, hairline edge, its own margin.
  sheet: {
    backgroundColor: color.surface,
    borderWidth: border.hairline,
    borderColor: color.border,
    borderRadius: radius.sm,
    padding: space.lg,
    gap: space.xs,
  },
  header: { alignItems: 'center', paddingBottom: space.sm },
  store: { ...type.bodyBold, color: color.text, textAlign: 'center' },
  // The rule under the store's header is the top edge of the title row.
  titleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: space.sm,
    paddingTop: space.sm,
    borderTopWidth: border.hairline,
    borderTopColor: color.border,
  },
  title: { ...type.caption, fontWeight: '600', color: color.text },
  reference: { ...type.bodyBold, color: color.text },
  heading: { ...type.caption, fontWeight: '600', color: color.text, marginTop: space.sm },
  block: { gap: space.xs },
  line: { flexDirection: 'row', gap: space.sm },
  lineStacked: { flexWrap: 'wrap', rowGap: 0 },
  labelStacked: { minWidth: '100%' },
  amountEnd: { marginLeft: 'auto' },
  small: { ...type.caption, color: color.textMuted },
  value: { ...type.caption, color: color.text },
  strong: { ...type.caption, fontWeight: '600', color: color.text },
  totals: {
    paddingTop: space.xs,
    borderTopWidth: border.hairline,
    borderTopColor: color.border,
  },
  grow: { flex: 1 },
  signature: { gap: space.xs, marginTop: space.sm },
  signRoom: { height: space['2xl'] },
  signLine: {
    paddingTop: space.xs,
    borderTopWidth: border.hairline,
    borderTopColor: color.textMuted,
    marginRight: space.lg,
  },
});
