/**
 * ToggleChip — an on/off choice among many that can be picked together (what came in with the
 * device: SIM tray, case, charger). A selected chip shows a check icon as well as the fill, so it
 * reads without colour (§6.3), and announces itself as `checked`. The check takes the room the
 * unselected chip pads its label with, so toggling never changes its width and a row of chips
 * stays put. A chip with a picture of what it stands for shows the check in the picture's place.
 * In a sideways `ChipRow` a chip just picked is brought clear of the row's faded edge.
 */
import { Text } from '../text.js';
import { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, type LayoutChangeEvent } from 'react-native';

import { useCoachTarget } from '../coach.js';
import { border, color, radius, size, space, touch, type } from '../tokens.js';
import { useRevealInRow } from './ChipRow.js';
import { Icon, type IconName } from './Icon.js';

export interface ToggleChipProps {
  /** Already-localized. */
  readonly label: string;
  readonly selected: boolean;
  readonly onToggle: () => void;
  /** What the chip stands for, pictured before its label while it is not picked. */
  readonly icon?: IconName | undefined;
  readonly testID?: string | undefined;
}

// What the check adds beside the label, split over both sides while it is hidden.
const CHECK_ROOM = (size.iconChip + space.sm) / 2;

/** Grows the 36 dp chip's touch height to the §1.4 floor without growing what is drawn. */
const CHIP_SLOP = (touch.min - size.control) / 2;

const styles = StyleSheet.create({
  chip: {
    // Sized to its label: in a column it would otherwise stretch into something that reads as a field.
    alignSelf: 'flex-start',
    // In a wrapped list (the handover checks) a label wider than the screen at a large font
    // wraps inside the chip instead of running off the edge. A sideways ChipRow never squeezes it.
    flexShrink: 1,
    // Drawn compact like a filter pill so a row of chips does not outweigh the fields around it;
    // the hit area is padded back to the 48 dp floor.
    minHeight: size.control,
    // Room above and below a label that took a second line.
    paddingVertical: space.xs,
    borderRadius: radius.full,
    borderWidth: border.hairline,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  label: { ...type.bodySm, flexShrink: 1 },
});

export function ToggleChip({
  label,
  selected,
  onToggle,
  icon,
  testID = 'ui.toggleChip',
}: ToggleChipProps): React.JSX.Element {
  const reveal = useRevealInRow();
  const coached = useCoachTarget(testID, { filled: selected });
  const box = useRef<{ x: number; width: number } | null>(null);
  const was = useRef(selected);
  useEffect(() => {
    if (selected && !was.current && reveal !== null && box.current !== null)
      reveal(box.current.x, box.current.width);
    was.current = selected;
  }, [selected, reveal]);
  return (
    <Pressable
      ref={coached}
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected }}
      onPress={onToggle}
      onLayout={
        reveal === null
          ? undefined
          : (event: LayoutChangeEvent) => {
              const { x, width } = event.nativeEvent.layout;
              box.current = { x, width };
            }
      }
      hitSlop={{ top: CHIP_SLOP, bottom: CHIP_SLOP }}
      style={[
        styles.chip,
        {
          paddingHorizontal: selected || icon !== undefined ? space.md : space.md + CHECK_ROOM,
          backgroundColor: selected ? color.infoBg : color.surface,
          borderColor: selected ? color.primary : color.border,
        },
      ]}
    >
      {selected ? (
        <Icon name="check" size={size.iconChip} color={color.info} testID={`${testID}.check`} />
      ) : icon === undefined ? null : (
        <Icon name={icon} size={size.iconChip} color={color.textMuted} />
      )}
      <Text style={[styles.label, { color: selected ? color.info : color.text }]}>{label}</Text>
    </Pressable>
  );
}
