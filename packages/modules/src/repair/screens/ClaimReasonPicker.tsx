/**
 * "Mengapa HP ini kembali?": the four answers of a warranty claim, each with what it means, and under
 * a failed part, which of the recorded parts it was.
 */
import { color, IconChoice, SegmentedControl, space, Text, type, type IconName } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import type { ClaimReasonPick } from '../claim-reason-pick.js';
import { CLAIM_REASONS, type ClaimReasonKind } from '../claim-reason.js';
import { tn } from '../i18n.js';

const ICON: Readonly<Record<ClaimReasonKind, IconName>> = {
  part: 'partFault',
  work: 'repair',
  damage: 'customerFault',
  none: 'noFault',
};

export function ClaimReasonPicker({
  pick,
  testID,
}: {
  readonly pick: ClaimReasonPick;
  readonly testID: string;
}): React.JSX.Element {
  // Right under the tile that asks it: below all four, it would open off the screen.
  const whichPart =
    pick.parts.length === 0 ? null : (
      <View style={styles.next}>
        <Text style={styles.label}>{tn('repair.claimReason.whichPart')}</Text>
        <SegmentedControl
          options={pick.parts}
          value={pick.part ?? ''}
          onChange={pick.setPart}
          testID={`${testID}.parts`}
        />
      </View>
    );
  return (
    <View style={styles.group}>
      <IconChoice
        label={tn('repair.claimReason.question')}
        options={CLAIM_REASONS.map((reason) => ({
          value: reason,
          icon: ICON[reason],
          label: tn(`repair.claimReason.${reason}`),
          hint: tn(`repair.claimReason.${reason}Hint`),
          next: reason === 'part' ? whichPart : null,
        }))}
        value={pick.reason}
        onChange={pick.setReason}
        testID={testID}
      />
      {pick.rusakHint === null ? null : (
        <Text style={styles.warning} testID={`${testID}.rusakFirst`}>
          {pick.rusakHint}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: space.md },
  next: { paddingBottom: space.sm },
  label: { ...type.caption, color: color.textMuted, marginBottom: space.sm },
  warning: { ...type.caption, color: color.warning },
});
