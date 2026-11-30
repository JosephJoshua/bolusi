/**
 * On a servisan that holds parts in another Kualitas than its customer agreed to: what was taken,
 * what was agreed, and "Tandai sudah dicek" for an owner or Manajer. Nothing shows otherwise.
 */
import { Icon, Text, TextButton, color, size, space, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import type { ActionRunner } from '../../screen-kit/index.js';
import { Section } from '../../screen-kit/screens/views.js';
import { tn } from '../i18n.js';
import { useWrongGradeNotice } from '../part-grade-notice.js';
import type { TicketDetailRow } from '../queries.js';

export function WrongGradeSection({
  ticket,
  now,
  runner,
  onChecked,
  testID,
}: {
  readonly ticket: TicketDetailRow;
  readonly now: () => number;
  readonly runner: ActionRunner;
  readonly onChecked: (message: string) => void;
  readonly testID: string;
}): React.JSX.Element | null {
  const { notice, canMark, mark } = useWrongGradeNotice(ticket, now, { runner, onChecked });
  if (notice === null) return null;
  return (
    <Section title={notice.title} testID={testID}>
      <View style={styles.line}>
        <Icon name="warning" size={size.iconInline} color={color.warning} />
        <Text style={styles.taken}>{notice.taken}</Text>
      </View>
      <Text style={styles.agreed}>{notice.agreed}</Text>
      {/* Under what it marks, on the text's left edge, so the heading keeps its width. */}
      {canMark ? (
        <View style={styles.action}>
          <TextButton
            label={tn('repair.partGrade.check')}
            onPress={mark}
            disabled={runner.busy}
            testID={`${testID}.check`}
          />
        </View>
      ) : null}
    </Section>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  taken: { ...type.body, color: color.text, flex: 1 },
  // Under the part, past the icon.
  agreed: {
    ...type.bodySm,
    color: color.textMuted,
    marginTop: space.xs,
    marginLeft: size.iconInline + space.sm,
  },
  // On the text's left edge, past the button's own padding.
  action: { marginTop: space.xs, marginLeft: size.iconInline, alignItems: 'flex-start' },
});
